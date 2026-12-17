import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Camera,
  CameraOff,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Flashlight,
  Repeat,
  RotateCcw,
  Square,
} from 'lucide-react';
import {
  buildMorseSteps,
  buildNativeTorchTimingsMs,
  decodeMorsePattern,
  formatMorseVisual,
  MORSE_CAM_PRESETS,
  MORSE_REFERENCE_ITEMS,
  MORSE_SPEEDS,
  resolveMorseCamPreset,
  textToMorseDisplay,
  type MorseCamPreset,
  type MorseSpeedId,
} from '../lib/morse';
import {
  isNativeAndroidApp,
  startNativeMorseTorchViaBridge,
  stopNativeMorseTorchViaBridge,
} from '../lib/nativeMeshBridge';

interface MorsePanelProps {
  isActive?: boolean;
  onSuppressFocusShield: (suppress: boolean) => void;
  onTorchStarted?: () => void;
}

type ReticleSize = 'sm' | 'md' | 'lg';

interface OpticalCamSignal {
  id: string;
  code: string;
  emoji: string;
  label: string;
  seenAt: number;
}

const RETICLE_RADIUS_RATIO: Record<ReticleSize, number> = {
  sm: 0.055,
  md: 0.095,
  lg: 0.145,
};

const CAM_SIGNAL_TTL_MS = 9_500;
const PRESET_GROUPS: Array<{id: MorseCamPreset['group']; label: string}> = [
  {id: 'clave', label: 'Frases clave'},
  {id: 'suministros', label: 'Suministros'},
  {id: 'festival', label: 'Festival'},
];

function parseCamSignal(raw: string): Omit<OpticalCamSignal, 'id' | 'seenAt'> | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  const matched = resolveMorseCamPreset(cleaned);
  if (matched) {
    return {code: matched.code, emoji: matched.emoji, label: matched.label};
  }
  return {code: cleaned, emoji: '💡', label: cleaned};
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

export const MorsePanel: React.FC<MorsePanelProps> = ({
  isActive = false,
  onSuppressFocusShield,
  onTorchStarted,
}) => {
  const isNative = useMemo(() => isNativeAndroidApp(), []);

  // --- Synchronized TX / RX optical channel ---
  const [camSpeedId, setCamSpeedId] = useState<MorseSpeedId>('medium');
  const [activePresetCode, setActivePresetCode] = useState<string | null>(null);
  const [camReplyNotice, setCamReplyNotice] = useState<string | null>(null);
  const [isCamReplyActive, setIsCamReplyActive] = useState(false);
  const [loopReply, setLoopReply] = useState(true);
  const [camSignals, setCamSignals] = useState<OpticalCamSignal[]>([]);

  const [flashOn, setFlashOn] = useState(false);
  const [activeChar, setActiveChar] = useState<string>('');
  const [showReference, setShowReference] = useState(false);
  const [showCamSettings, setShowCamSettings] = useState(false);

  const txTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const txActiveRef = useRef(false);

  // --- Morse Cam optical decoder state ---
  const [reticleSize, setReticleSize] = useState<ReticleSize>('md');
  const [reticlePos, setReticlePos] = useState<{x: number; y: number}>({x: 0.5, y: 0.5});
  const [sensitivity, setSensitivity] = useState(55);
  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [signalLightOn, setSignalLightOn] = useState(false);
  const [meterLevel, setMeterLevel] = useState(0);
  const [meterThreshold, setMeterThreshold] = useState(145);
  const [symbolBuffer, setSymbolBuffer] = useState('');
  const [decodedText, setDecodedText] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const camStartingRef = useRef(false);
  const wantCamRef = useRef(false);
  const manualPausedRef = useRef(false);

  const camUnitMsRef = useRef(260);
  const reticlePosRef = useRef(reticlePos);
  const reticleSizeRef = useRef(reticleSize);
  const sensitivityRef = useRef(sensitivity);

  const detectorRef = useRef({
    floor: 32,
    peak: 90,
    isOn: false,
    lastEdgeAt: 0,
    symbolBuf: '',
    decodedBuf: '',
    letterFlushed: true,
    wordFlushed: true,
    messageArchived: true,
    lastUiPushAt: 0,
    pendingCalibrate: false,
    warmupFrames: 12,
    warmupSamples: [] as number[],
  });

  const selectedCamSpeed = useMemo(
    () => MORSE_SPEEDS.find((s) => s.id === camSpeedId) ?? MORSE_SPEEDS[1],
    [camSpeedId]
  );

  // Synchronize TX & RX timing strictly to selected channel
  useEffect(() => {
    camUnitMsRef.current = selectedCamSpeed.unitMs;
  }, [selectedCamSpeed.unitMs]);

  useEffect(() => {
    reticlePosRef.current = reticlePos;
  }, [reticlePos]);

  useEffect(() => {
    reticleSizeRef.current = reticleSize;
  }, [reticleSize]);

  useEffect(() => {
    sensitivityRef.current = sensitivity;
  }, [sensitivity]);

  // Auto-fade optical signals shown inside the camera viewfinder when light stops
  useEffect(() => {
    if (camSignals.length === 0) return;
    const timer = setInterval(() => {
      const cutoff = Date.now() - CAM_SIGNAL_TTL_MS;
      setCamSignals((prev) => {
        const next = prev.filter((item) => item.seenAt > cutoff);
        return next.length === prev.length ? prev : next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [camSignals.length]);

  const hasTrackTorchCapability = useCallback((): boolean => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !track.getCapabilities) return false;
    try {
      const caps = track.getCapabilities() as {torch?: boolean};
      return caps?.torch === true;
    } catch {
      return false;
    }
  }, []);

  const setTrackTorch = useCallback(async (on: boolean): Promise<boolean> => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return false;
    try {
      const caps = track.getCapabilities ? (track.getCapabilities() as {torch?: boolean}) : null;
      if (caps && caps.torch !== true) return false;
      await track.applyConstraints({
        advanced: [{torch: on} as MediaTrackConstraintSet],
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  const stopTransmission = useCallback(() => {
    txActiveRef.current = false;
    if (txTimerRef.current) {
      clearTimeout(txTimerRef.current);
      txTimerRef.current = null;
    }
    void setTrackTorch(false);
    void stopNativeMorseTorchViaBridge();
    setIsCamReplyActive(false);
    setActivePresetCode(null);
    setFlashOn(false);
    setActiveChar('');
  }, [setTrackTorch]);

  const pushCamSignal = useCallback((rawDecoded: string) => {
    const parsed = parseCamSignal(rawDecoded);
    if (!parsed) return;
    const now = Date.now();
    setCamSignals((prev) => {
      const filtered = prev.filter(
        (item) => !(item.code === parsed.code && item.label === parsed.label)
      );
      return [
        ...filtered.slice(-2),
        {
          id: `${now}-${parsed.code}`,
          ...parsed,
          seenAt: now,
        },
      ];
    });
  }, []);

  // Two-way flash TX locked to the exact same frequency/unitMs as the RX optical reader
  const startSynchronizedTx = useCallback(
    async (preset: MorseCamPreset) => {
      if (txActiveRef.current && activePresetCode === preset.code) {
        stopTransmission();
        return;
      }

      const clean = preset.code.trim().toUpperCase();
      if (!clean) return;
      const unitMs = selectedCamSpeed.unitMs;
      const steps = buildMorseSteps(clean, unitMs);
      if (steps.length === 0) return;

      stopTransmission();
      setCamReplyNotice(null);

      let useTrackPulse = false;
      if (camActive) {
        if (hasTrackTorchCapability()) {
          onTorchStarted?.();
          useTrackPulse = true;
        } else if (isNative) {
          onTorchStarted?.();
          const nativeFallback = await startNativeMorseTorchViaBridge(
            buildNativeTorchTimingsMs(clean, unitMs),
            loopReply
          );
          if (!nativeFallback.hardwareTorch) {
            setCamReplyNotice(
              'Mientras la cámara lee, pulsa en pantalla; apaga la cámara para usar el flash LED.'
            );
          }
        } else {
          setCamReplyNotice('Pulso visual sincronizado activo.');
        }
      } else if (isNative) {
        onTorchStarted?.();
        const res = await startNativeMorseTorchViaBridge(
          buildNativeTorchTimingsMs(clean, unitMs),
          loopReply
        );
        if (!res.hardwareTorch) {
          setCamReplyNotice('Flash LED no disponible en este dispositivo.');
        }
      } else {
        setCamReplyNotice(
          'Pulso sincronizado activo; el flash LED físico opera en Android compatible.'
        );
      }

      txActiveRef.current = true;
      setIsCamReplyActive(true);
      setActivePresetCode(clean);

      // Deadline-corrected timer eliminates cumulative drift across loops
      let nextDeadline = performance.now();
      const runStep = (idx: number) => {
        if (!txActiveRef.current) return;
        if (idx >= steps.length) {
          if (loopReply) {
            nextDeadline = performance.now();
            runStep(0);
          } else {
            stopTransmission();
          }
          return;
        }
        const step = steps[idx];
        setActiveChar(step.char);
        setFlashOn(step.on);
        if (useTrackPulse) {
          void setTrackTorch(step.on);
        }
        nextDeadline += step.durationMs;
        const delay = Math.max(12, Math.round(nextDeadline - performance.now()));
        txTimerRef.current = setTimeout(() => runStep(idx + 1), delay);
      };

      runStep(0);
    },
    [
      activePresetCode,
      camActive,
      hasTrackTorchCapability,
      isNative,
      loopReply,
      onTorchStarted,
      selectedCamSpeed.unitMs,
      setTrackTorch,
      stopTransmission,
    ]
  );

  const clearPendingDecodedOnStop = useCallback(() => {
    const st = detectorRef.current;
    st.symbolBuf = '';
    st.decodedBuf = '';
    setSymbolBuffer('');
    setDecodedText('');
    setCamSignals([]);
  }, []);

  const stopCamera = useCallback(() => {
    wantCamRef.current = false;
    clearPendingDecodedOnStop();
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamActive(false);
    setSignalLightOn(false);
    setMeterLevel(0);
  }, [clearPendingDecodedOnStop]);

  useEffect(() => {
    return () => {
      stopTransmission();
      stopCamera();
    };
  }, [stopCamera, stopTransmission]);

  const triggerCalibrate = useCallback(() => {
    detectorRef.current.pendingCalibrate = true;
    detectorRef.current.warmupFrames = 10;
    detectorRef.current.warmupSamples = [];
    detectorRef.current.floor = 32;
    detectorRef.current.peak = 90;
    detectorRef.current.isOn = false;
    detectorRef.current.lastEdgeAt = performance.now();
    detectorRef.current.symbolBuf = '';
    detectorRef.current.letterFlushed = true;
    detectorRef.current.wordFlushed = true;
    setSymbolBuffer('');
    setSignalLightOn(false);
  }, []);

  const startCamera = useCallback(async () => {
    if (streamRef.current || camStartingRef.current) return;
    camStartingRef.current = true;
    wantCamRef.current = true;
    setCamError(null);
    stopTransmission();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camStartingRef.current = false;
      wantCamRef.current = false;
      setCamError('Este navegador no permite acceso a la cámara.');
      return;
    }

    onSuppressFocusShield(true);
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: {ideal: 'environment'},
            width: {ideal: 640},
            height: {ideal: 480},
            frameRate: {ideal: 30},
          },
          audio: false,
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {facingMode: 'environment'},
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
      }

      if (!wantCamRef.current) {
        for (const t of stream.getTracks()) {
          t.stop();
        }
        return;
      }

      const track = stream.getVideoTracks()[0];
      if (track && track.applyConstraints) {
        try {
          await track.applyConstraints({
            advanced: [
              {focusMode: 'continuous'} as unknown as MediaTrackConstraintSet,
              {exposureMode: 'continuous'} as unknown as MediaTrackConstraintSet,
            ],
          });
        } catch {
          // Ignore unsupported advanced camera constraints
        }
      }

      if (!wantCamRef.current) {
        for (const t of stream.getTracks()) {
          t.stop();
        }
        return;
      }

      streamRef.current = stream;
      detectorRef.current = {
        floor: 32,
        peak: 90,
        isOn: false,
        lastEdgeAt: performance.now(),
        symbolBuf: '',
        decodedBuf: '',
        letterFlushed: true,
        wordFlushed: true,
        messageArchived: true,
        lastUiPushAt: 0,
        pendingCalibrate: true,
        warmupFrames: 12,
        warmupSamples: [],
      };
      setCamActive(true);
    } catch {
      if (wantCamRef.current) {
        setCamError('No se pudo abrir la cámara trasera. Revisa permisos e inténtalo de nuevo.');
      }
      stopCamera();
    } finally {
      camStartingRef.current = false;
      setTimeout(() => onSuppressFocusShield(false), 900);
    }
  }, [onSuppressFocusShield, stopCamera, stopTransmission]);

  // Auto-activate camera when entering Morse Cam, auto-deactivate when leaving or backgrounding
  useEffect(() => {
    if (isActive) {
      manualPausedRef.current = false;
      if (document.visibilityState !== 'hidden') {
        void startCamera();
      }
    } else {
      manualPausedRef.current = false;
      stopCamera();
    }
  }, [isActive, startCamera, stopCamera]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stopCamera();
      } else if (isActive && !manualPausedRef.current) {
        void startCamera();
      }
    };
    const handlePageHide = () => {
      stopCamera();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [isActive, startCamera, stopCamera]);

  // Synchronized optical luminance decoder locked directly to camUnitMsRef (no frequency drift)
  useEffect(() => {
    if (!camActive) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;

    video.srcObject = stream;
    void video.play().catch(() => {});

    const canvas = sampleCanvasRef.current ?? document.createElement('canvas');
    sampleCanvasRef.current = canvas;
    const sw = 192;
    const sh = 144;
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) return;

    let cancelled = false;
    const reticleLums: number[] = [];

    const tick = (now: number) => {
      if (cancelled) return;

      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const dispW = video.clientWidth > 0 ? video.clientWidth : sw;
        const dispH = video.clientHeight > 0 ? video.clientHeight : sh;
        const dispAspect = dispW / Math.max(1, dispH);
        const vidAspect = vw / Math.max(1, vh);

        let sx = 0;
        let sy = 0;
        let sW = vw;
        let sH = vh;
        if (vidAspect > dispAspect) {
          sW = vh * dispAspect;
          sx = (vw - sW) * 0.5;
        } else if (vidAspect < dispAspect) {
          sH = vw / dispAspect;
          sy = (vh - sH) * 0.5;
        }

        ctx.drawImage(video, sx, sy, sW, sH, 0, 0, sw, sh);

        const rx = reticlePosRef.current.x * sw;
        const ry = reticlePosRef.current.y * sh;
        const r = Math.max(5, RETICLE_RADIUS_RATIO[reticleSizeRef.current] * sw);
        const outerR = r * 2.35;
        const innerRingR = r * 1.4;

        const x0 = Math.max(0, Math.floor(rx - outerR));
        const y0 = Math.max(0, Math.floor(ry - outerR));
        const x1 = Math.min(sw - 1, Math.ceil(rx + outerR));
        const y1 = Math.min(sh - 1, Math.ceil(ry + outerR));
        const boxW = Math.max(1, x1 - x0);
        const boxH = Math.max(1, y1 - y0);

        const img = ctx.getImageData(x0, y0, boxW, boxH).data;
        reticleLums.length = 0;
        let nonZero = false;
        let ringSum = 0;
        let ringCount = 0;
        const rSq = r * r;
        const innerRingSq = innerRingR * innerRingR;
        const outerRingSq = outerR * outerR;

        for (let py = 0; py < boxH; py++) {
          const dy = y0 + py - ry;
          const dySq = dy * dy;
          const rowOffset = py * boxW * 4;
          for (let px = 0; px < boxW; px++) {
            const dx = x0 + px - rx;
            const dSq = dx * dx + dySq;
            if (dSq > outerRingSq) continue;

            const idx = rowOffset + px * 4;
            const red = img[idx];
            const grn = img[idx + 1];
            const blu = img[idx + 2];
            if (red > 0 || grn > 0 || blu > 0) nonZero = true;

            const bt709 = 0.2126 * red + 0.7152 * grn + 0.0722 * blu;
            const peakRgb = Math.max(red, grn, blu) * 0.92;
            const lum = bt709 > peakRgb ? bt709 : peakRgb;

            if (dSq <= rSq) {
              reticleLums.push(lum);
            } else if (dSq >= innerRingSq) {
              ringSum += lum;
              ringCount += 1;
            }
          }
        }

        const st = detectorRef.current;

        if (!nonZero || reticleLums.length === 0) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }

        reticleLums.sort((a, b) => b - a);
        const hotCount = Math.min(4, reticleLums.length);
        let hotSum = 0;
        for (let i = 0; i < hotCount; i++) hotSum += reticleLums[i];
        const hotAvg = hotSum / hotCount;

        const pctCount = Math.max(2, Math.ceil(reticleLums.length * 0.05));
        let pctSum = 0;
        for (let i = 0; i < pctCount; i++) pctSum += reticleLums[i];
        const pctAvg = pctSum / pctCount;

        const centerPeak = hotAvg * 0.7 + pctAvg * 0.3;
        const surroundAvg = ringCount > 0 ? ringSum / ringCount : centerPeak * 0.5;
        const localContrast = Math.max(0, centerPeak - surroundAvg);

        // If LED blooms near center (>=228), trust absolute center luminance alongside contrast
        const contrastBoost = Math.min(255, localContrast * 1.65);
        const hybridSignal = centerPeak * 0.48 + contrastBoost * 0.52;
        const level = centerPeak >= 228 ? Math.max(centerPeak * 0.92, hybridSignal) : hybridSignal;

        if (st.warmupFrames > 0) {
          st.warmupFrames -= 1;
          st.warmupSamples.push(level);
          st.isOn = false;
          st.lastEdgeAt = now;
          if (st.warmupFrames === 0) {
            const med = medianOf(st.warmupSamples);
            st.floor = med;
            st.peak = Math.max(med + 38, Math.min(255, med + 56));
            st.warmupSamples = [];
            st.pendingCalibrate = false;
          }
          if (now - st.lastUiPushAt > 70) {
            st.lastUiPushAt = now;
            setMeterLevel(Math.round(level));
          }
          rafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (st.pendingCalibrate) {
          st.floor = level;
          st.peak = Math.min(255, level + 46);
          st.isOn = false;
          st.lastEdgeAt = now;
          st.pendingCalibrate = false;
        } else {
          // Freeze dark floor while LED pulse is ON so long dashes never raise threshold
          if (level < st.floor) {
            st.floor = st.floor * 0.82 + level * 0.18;
          } else if (!st.isOn) {
            st.floor = st.floor * 0.992 + level * 0.008;
          }
          if (level > st.peak) {
            st.peak = st.peak * 0.35 + level * 0.65;
          } else if (!st.isOn) {
            st.peak = Math.max(st.floor + 32, st.peak * 0.994 + (level + 24) * 0.006);
          }
        }

        const span = Math.max(30, st.peak - st.floor);
        const sensNorm = (sensitivityRef.current - 15) / 70;
        const ratio = 0.6 - sensNorm * 0.42;
        const minRise = 22 - sensNorm * 13;
        const threshold = Math.min(246, Math.max(st.floor + minRise, st.floor + span * ratio));
        const hysteresis = Math.max(3.5, span * 0.08);
        const detectedOn = st.isOn
          ? level >= threshold - hysteresis
          : level >= threshold + hysteresis;

        // Locked ITU unitMs matching TX channel identically
        const unitMs = camUnitMsRef.current;
        const minPulseMs = Math.max(45, Math.round(unitMs * 0.34));
        const minDarkMs = Math.max(40, Math.round(unitMs * 0.32));

        if (detectedOn !== st.isOn) {
          const elapsed = now - st.lastEdgeAt;
          if (!st.isOn && detectedOn) {
            if (elapsed >= minDarkMs) {
              st.isOn = true;
              st.lastEdgeAt = now;
              setSignalLightOn(true);
            }
          } else if (st.isOn && !detectedOn) {
            st.isOn = false;
            st.lastEdgeAt = now;
            setSignalLightOn(false);

            if (elapsed >= minPulseMs && elapsed < unitMs * 8) {
              // Exact ITU midpoint between 1u dot and 3u dash = 1.95u
              const sym = elapsed < unitMs * 1.95 ? '.' : '-';
              st.symbolBuf = (st.symbolBuf + sym).slice(0, 10);
              st.letterFlushed = false;
              st.wordFlushed = false;
              st.messageArchived = false;
              setSymbolBuffer(st.symbolBuf);
            }
          }
        } else if (st.isOn) {
          const litElapsed = now - st.lastEdgeAt;
          if (litElapsed > Math.max(2600, unitMs * 9.5)) {
            // Re-anchor ambient lighting if a continuous steady light stays on
            st.floor = level;
            st.peak = Math.min(255, level + 42);
            st.isOn = false;
            st.lastEdgeAt = now;
            st.symbolBuf = '';
            st.letterFlushed = true;
            setSignalLightOn(false);
            setSymbolBuffer('');
          }
        } else {
          const darkElapsed = now - st.lastEdgeAt;
          if (!st.letterFlushed && st.symbolBuf.length > 0 && darkElapsed >= unitMs * 2.1) {
            const ch = decodeMorsePattern(st.symbolBuf);
            st.symbolBuf = '';
            st.letterFlushed = true;
            st.decodedBuf = (st.decodedBuf + ch).slice(-80);
            setSymbolBuffer('');
            setDecodedText(st.decodedBuf);
          } else if (st.letterFlushed && !st.wordFlushed && darkElapsed >= unitMs * 5.2) {
            st.wordFlushed = true;
            const matchedPreset = resolveMorseCamPreset(st.decodedBuf);
            if (matchedPreset) {
              st.messageArchived = true;
              st.decodedBuf = '';
              setDecodedText('');
              pushCamSignal(matchedPreset.code);
            } else if (st.decodedBuf && !st.decodedBuf.endsWith(' ')) {
              st.decodedBuf = (st.decodedBuf + ' ').slice(-80);
              setDecodedText(st.decodedBuf);
            }
          } else if (
            st.letterFlushed &&
            !st.messageArchived &&
            darkElapsed >= Math.max(1900, unitMs * 7.8)
          ) {
            // Auto-complete & clear live buffer when transmission ends
            st.messageArchived = true;
            const finished = st.decodedBuf.trim();
            st.decodedBuf = '';
            setDecodedText('');
            if (finished.length > 0) {
              pushCamSignal(finished);
            }
          }
        }

        if (now - st.lastUiPushAt > 70) {
          st.lastUiPushAt = now;
          setMeterLevel(Math.round(level));
          setMeterThreshold(Math.round(threshold));
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [camActive, pushCamSignal]);

  const handleViewfinderTap = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(0.9, Math.max(0.1, (e.clientX - rect.left) / rect.width));
    const y = Math.min(0.9, Math.max(0.1, (e.clientY - rect.top) / rect.height));
    setReticlePos({x, y});
    detectorRef.current.pendingCalibrate = true;
  };

  const reticlePct = RETICLE_RADIUS_RATIO[reticleSize] * 200;
  const liveDecodedPreset = useMemo(() => resolveMorseCamPreset(decodedText), [decodedText]);
  const activePresetObj = useMemo(
    () => MORSE_CAM_PRESETS.find((p) => p.code === activePresetCode) ?? null,
    [activePresetCode]
  );
  const primaryCamSignal = useMemo(() => {
    if (liveDecodedPreset) {
      return {
        code: liveDecodedPreset.code,
        emoji: liveDecodedPreset.emoji,
        label: liveDecodedPreset.label,
      };
    }
    if (camSignals.length > 0) {
      return camSignals[camSignals.length - 1];
    }
    return null;
  }, [camSignals, liveDecodedPreset]);
  const secondaryCamSignals = useMemo(() => {
    if (!primaryCamSignal) return [];
    return camSignals.filter(
      (sig) => !(sig.code === primaryCamSignal.code && sig.label === primaryCamSignal.label)
    );
  }, [camSignals, primaryCamSignal]);

  return (
    <section
      id="morse-panel"
      className="rounded-2xl bg-[#0E0C2B] border border-[#2B2568] shadow-[0_12px_36px_rgba(4,3,20,0.6)] p-4 flex flex-col gap-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-base font-bold tracking-tight text-[#F8F7FF] flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-[#00E5FF]" />
            <span>Morse Cam</span>
          </h2>
          <p className="text-xs text-[#9E97CE]">
            Emisor y lector sincronizados en el mismo canal de luz
          </p>
        </div>

        <span className="px-2 py-1 rounded-lg bg-[#07061C] border border-[#2B2568] text-[10px] font-mono font-bold text-[#00E5FF] shrink-0">
          {selectedCamSpeed.unitMs}ms
        </span>
      </div>

      {/* Synchronized optical speed/frequency bar shared by both TX & RX */}
      <div className="rounded-xl bg-[#07061C] border border-[#2B2568] p-2 space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-semibold text-[#9E97CE] px-0.5">
          <span>Frecuencia TX / RX sincronizada</span>
          <span className="font-mono text-[#19F59E]">{selectedCamSpeed.hint}</span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {MORSE_SPEEDS.map((sp) => {
            const active = camSpeedId === sp.id;
            return (
              <button
                key={sp.id}
                type="button"
                onClick={() => setCamSpeedId(sp.id)}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#00E5FF] text-[#050414]'
                    : 'bg-[#121038] text-[#C8C2F0] hover:text-white'
                }`}
              >
                {sp.label} ({sp.unitMs}ms)
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        {/* Live rear-camera optical reader */}
        <div
          onPointerDown={camActive ? handleViewfinderTap : undefined}
          className={`relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-[#050414] border border-[#2B2568] select-none ${
            camActive ? 'cursor-crosshair' : ''
          }`}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`w-full h-full object-cover ${camActive ? 'opacity-100' : 'opacity-0'}`}
          />

          {camActive ? (
            <>
              <div
                style={{
                  left: `${reticlePos.x * 100}%`,
                  top: `${reticlePos.y * 100}%`,
                  width: `${reticlePct}%`,
                  aspectRatio: '1 / 1',
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 pointer-events-none flex items-center justify-center ${
                  signalLightOn
                    ? 'border-[#19F59E] bg-[#19F59E]/25 shadow-[0_0_20px_rgba(25,245,158,0.9)]'
                    : 'border-[#00E5FF] bg-[#00E5FF]/10 shadow-[0_0_12px_rgba(0,229,255,0.55)]'
                }`}
              >
                <Crosshair
                  className={`w-4 h-4 ${signalLightOn ? 'text-[#19F59E]' : 'text-[#00E5FF]'}`}
                />
              </div>

              <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-[#050414]/88 text-[10px] font-mono font-bold tracking-wider flex items-center gap-1.5 text-white">
                <span
                  className={`w-2 h-2 rounded-full ${
                    signalLightOn ? 'bg-[#19F59E]' : 'bg-[#7A73AA]'
                  }`}
                />
                {signalLightOn ? 'LUZ' : 'OSCURO'}
              </div>

              <div className="absolute top-2.5 right-2.5 px-2 py-1 rounded-lg bg-[#050414]/88 text-[10px] font-mono tabular-nums text-[#C8C2F0] pointer-events-none">
                Señal {Math.round((meterLevel / 255) * 100)}%
              </div>

              {/* Live optical HUD directly on camera feed */}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#050414]/95 via-[#050414]/70 to-transparent px-3 pt-8 pb-2.5 pointer-events-none space-y-1.5">
                {secondaryCamSignals.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {secondaryCamSignals.map((sig) => (
                      <span
                        key={sig.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#07061C]/85 border border-[#00E5FF]/40 text-[11px] font-bold text-[#D9FAFF]"
                      >
                        <span className="text-sm leading-none">{sig.emoji}</span>
                        <span>{sig.label}</span>
                      </span>
                    ))}
                  </div>
                )}

                {primaryCamSignal ? (
                  <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#07061C]/90 border border-[#19F59E]/70 shadow-[0_4px_18px_rgba(0,0,0,0.65)] max-w-full">
                    <span className="text-2xl leading-none shrink-0">{primaryCamSignal.emoji}</span>
                    <div className="min-w-0">
                      <div className="text-sm font-display font-extrabold text-white tracking-tight truncate">
                        {primaryCamSignal.label}
                      </div>
                      <div className="text-[10px] font-mono font-bold text-[#19F59E] tracking-wider">
                        {primaryCamSignal.code}
                        {decodedText && !liveDecodedPreset ? ` · ${decodedText}` : ''}
                      </div>
                    </div>
                  </div>
                ) : decodedText ? (
                  <div className="font-mono text-base font-extrabold text-white tracking-wider truncate">
                    {decodedText}
                  </div>
                ) : (
                  <div className="text-xs font-sans text-[#C8C2F0] truncate">
                    Centra la mira en la linterna · canal {selectedCamSpeed.label}
                  </div>
                )}

                <div className="font-mono text-xs font-bold text-[#19F59E] tracking-widest min-h-[16px]">
                  {symbolBuffer ? formatMorseVisual(symbolBuffer) : '· · ·'}
                </div>
              </div>
            </>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-5 gap-2">
              <Camera className="w-8 h-8 text-[#00E5FF]" />
              <p className="text-sm font-display font-bold text-[#F8F7FF]">
                Lector óptico sincronizado
              </p>
              <p className="text-xs text-[#C8C2F0] leading-relaxed">
                Apunta al flash de otro teléfono en el mismo canal ({selectedCamSpeed.unitMs}ms).
              </p>
            </div>
          )}
        </div>

        {camError && (
          <p className="text-xs font-medium text-[#FF6B81] bg-[#FF1E7A]/12 border border-[#FF1E7A]/40 rounded-xl px-3 py-2">
            {camError}
          </p>
        )}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (camActive) {
                manualPausedRef.current = true;
                stopCamera();
              } else {
                manualPausedRef.current = false;
                void startCamera();
              }
            }}
            className={`flex-1 min-h-[40px] px-3 rounded-xl font-display text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              camActive
                ? 'bg-[#1D194E] hover:bg-[#272266] text-[#F8F7FF] border border-[#3E358E]'
                : 'bg-[#00E5FF] hover:bg-[#3CEBFF] text-[#050414]'
            }`}
          >
            {camActive ? (
              <>
                <CameraOff className="w-4 h-4 text-[#FF1E7A]" />
                Apagar cámara
              </>
            ) : (
              <>
                <Camera className="w-4 h-4" />
                Activar Morse Cam
              </>
            )}
          </button>

          {camActive && (
            <button
              type="button"
              onClick={triggerCalibrate}
              title="Calibrar oscuridad de fondo"
              className="min-h-[40px] px-2.5 rounded-xl bg-[#07061C] border border-[#2B2568] text-xs font-semibold text-[#00E5FF] hover:border-[#00E5FF] flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Calibrar
            </button>
          )}
        </div>

        {/* Preset-only synchronized flash loop transmitter */}
        <div className="rounded-xl bg-[#14113B] border border-[#2F2872] p-2.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#F8F7FF] flex items-center gap-1.5">
              <Flashlight className="w-3.5 h-3.5 text-[#19F59E]" />
              Mensajes rápidos con flash
            </span>
            <div className="flex items-center gap-1.5">
              {isCamReplyActive && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-[#19F59E]">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      flashOn ? 'bg-[#19F59E] shadow-[0_0_10px_#19F59E]' : 'bg-[#2B2568]'
                    }`}
                  />
                  {activePresetObj
                    ? `${activePresetObj.emoji} ${activePresetObj.label}`
                    : activePresetCode}{' '}
                  {activeChar ? `· ${activeChar}` : ''}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  if (isCamReplyActive) stopTransmission();
                  setLoopReply((v) => !v);
                }}
                aria-pressed={loopReply}
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold border flex items-center gap-1 cursor-pointer ${
                  loopReply
                    ? 'bg-[#5B4BFF]/35 border-[#7D71FF] text-white'
                    : 'bg-[#07061C] border-[#2B2568] text-[#9E97CE]'
                }`}
              >
                <Repeat className="w-3 h-3" />
                Bucle
              </button>
              {isCamReplyActive && (
                <button
                  type="button"
                  onClick={stopTransmission}
                  className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#FF1E7A] hover:bg-[#FF3D8E] text-white flex items-center gap-1 cursor-pointer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  Parar
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            {PRESET_GROUPS.map((group) => {
              const items = MORSE_CAM_PRESETS.filter((p) => p.group === group.id);
              return (
                <div key={group.id} className="space-y-1">
                  <div className="text-[10px] font-semibold text-[#9E97CE] px-0.5">
                    {group.label}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {items.map((preset) => {
                      const isActive = isCamReplyActive && activePresetCode === preset.code;
                      return (
                        <button
                          key={preset.code}
                          type="button"
                          onClick={() => void startSynchronizedTx(preset)}
                          className={`rounded-xl px-2.5 py-2 border text-left transition-colors cursor-pointer flex items-center justify-between gap-1.5 ${
                            isActive
                              ? 'bg-[#19F59E]/18 border-[#19F59E] text-white shadow-[0_0_12px_rgba(25,245,158,0.28)]'
                              : 'bg-[#07061C] hover:bg-[#1E1A54] border-[#2E276E] text-[#E6E2FF]'
                          }`}
                        >
                          <span className="min-w-0 flex items-center gap-1.5">
                            <span className="text-sm leading-none shrink-0">{preset.emoji}</span>
                            <span className="text-[11px] font-bold truncate">{preset.label}</span>
                          </span>
                          <span
                            className={`text-[9px] font-mono font-bold shrink-0 ${
                              isActive ? 'text-[#19F59E]' : 'text-[#00E5FF]'
                            }`}
                          >
                            {preset.code} · {textToMorseDisplay(preset.code)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {camReplyNotice && (
            <p className="text-[10px] text-[#FFB800] leading-snug">{camReplyNotice}</p>
          )}
        </div>

        {/* Collapsible sensitivity & reticle size */}
        <div className="border-t border-[#26215E] pt-2">
          <button
            type="button"
            onClick={() => setShowCamSettings((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-[#9E97CE] hover:text-white cursor-pointer"
          >
            <span>Mira y sensibilidad</span>
            {showCamSettings ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          {showCamSettings && (
            <div className="mt-2.5 space-y-2.5">
              <div className="rounded-xl bg-[#07061C] border border-[#2B2568] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#C8C2F0]">
                  <span>Brillo en mira</span>
                  <span className="font-mono tabular-nums text-[#F8F7FF]">
                    {Math.round((meterLevel / 255) * 100)}%
                  </span>
                </div>
                <div className="relative h-2 w-full rounded-full bg-[#191645] overflow-hidden">
                  <div
                    style={{width: `${Math.min(100, (meterLevel / 255) * 100)}%`}}
                    className={`h-full ${signalLightOn ? 'bg-[#19F59E]' : 'bg-[#00E5FF]'}`}
                  />
                  <div
                    style={{left: `${Math.min(98, Math.max(2, (meterThreshold / 255) * 100))}%`}}
                    className="absolute inset-y-0 w-0.5 bg-[#FF1E7A]"
                  />
                </div>
                <label className="flex items-center gap-2.5 pt-1 text-[11px] text-[#C8C2F0]">
                  <span>Sensibilidad</span>
                  <input
                    type="range"
                    min={15}
                    max={85}
                    value={sensitivity}
                    onChange={(e) => setSensitivity(Number(e.target.value))}
                    className="flex-1 accent-[#FF1E7A] cursor-pointer"
                  />
                  <span className="font-mono tabular-nums w-6 text-right text-white">
                    {sensitivity}
                  </span>
                </label>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-semibold text-[#9E97CE]">Tamaño de mira</span>
                <div className="inline-flex w-full rounded-lg bg-[#07061C] p-0.5 border border-[#2B2568]">
                  {(
                    [
                      ['sm', 'Chica'],
                      ['md', 'Media'],
                      ['lg', 'Grande'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setReticleSize(id)}
                      className={`flex-1 py-1 rounded text-[10px] font-bold cursor-pointer ${
                        reticleSize === id
                          ? 'bg-[#00E5FF] text-[#050414]'
                          : 'text-[#C8C2F0]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Collapsible quick Morse reference */}
      <div className="border-t border-[#26215E] pt-2">
        <button
          type="button"
          onClick={() => setShowReference((v) => !v)}
          className="w-full flex items-center justify-between text-xs font-semibold text-[#9E97CE] hover:text-white cursor-pointer"
        >
          <span>Guía Morse (A–Z, 0–9)</span>
          {showReference ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
        {showReference && (
          <div className="mt-2 grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-4 gap-1.5 max-h-44 overflow-y-auto pr-1">
            {MORSE_REFERENCE_ITEMS.map((item) => (
              <div
                key={item.char}
                className="rounded-lg bg-[#07061C] border border-[#2B2568] px-1.5 py-1 text-center"
              >
                <span className="text-[11px] font-bold text-[#F8F7FF]">{item.char}</span>
                <span className="block font-mono text-[10px] font-bold text-[#00E5FF]">
                  {formatMorseVisual(item.code)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

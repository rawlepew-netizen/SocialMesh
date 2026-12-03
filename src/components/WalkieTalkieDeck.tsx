import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  Camera,
  Mic,
  Radio,
  Trash2,
  Vibrate,
  Volume2,
  WifiOff,
} from 'lucide-react';
import type {BandSpec} from '../lib/bands';
import {
  playPttRogerBeep,
  playPttStartBeep,
  startWalkieRecording,
  type ActiveRecording,
} from '../lib/audioRadio';
import {compressAndStripExif} from '../lib/imageEncrypt';
import {
  cancelNativeVoiceRecordingViaBridge,
  isNativeAndroidApp,
  startNativeVoiceRecordingViaBridge,
  stopNativeVoiceRecordingViaBridge,
  subscribeNativeHardwarePtt,
  subscribeNativeMicLevel,
} from '../lib/nativeMeshBridge';

const MAX_PTT_MS = 20_000;

interface WalkieTalkieDeckProps {
  band: BandSpec;
  isRadioOffline: boolean;
  isVibrationOnly: boolean;
  onToggleOffline: () => void;
  onToggleVibrationOnly: () => void;
  onSendVoice: (base64: string, mimeType: string, durationMs: number) => Promise<void>;
  onSendPhoto: (base64: string, mimeType: string, ttlSeconds: number) => Promise<void>;
  onOpenAmberComposer: () => void;
  onWipeFeed: () => void;
  onSuppressFocusShield: (suppress: boolean) => void;
}

export const WalkieTalkieDeck: React.FC<WalkieTalkieDeckProps> = ({
  band,
  isRadioOffline,
  isVibrationOnly,
  onToggleOffline,
  onToggleVibrationOnly,
  onSendVoice,
  onSendPhoto,
  onOpenAmberComposer,
  onWipeFeed,
  onSuppressFocusShield,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  const activeRecRef = useRef<ActiveRecording | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recStartRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isRecordingRef = useRef(isRecording);
  const wantRecordingRef = useRef(false);
  const startingRef = useRef(false);
  const recordingModeRef = useRef<'native' | 'web' | null>(null);

  useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    return subscribeNativeMicLevel((lvl) => {
      if (isRecordingRef.current) {
        setAudioLevel(lvl);
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      wantRecordingRef.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
      activeRecRef.current?.cancel();
      if (isNativeAndroidApp()) {
        void cancelNativeVoiceRecordingViaBridge();
      }
    };
  }, []);

  const txDisabled = isRadioOffline;

  const finishRecording = useCallback(async () => {
    wantRecordingRef.current = false;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const mode = recordingModeRef.current;
    recordingModeRef.current = null;
    isRecordingRef.current = false;
    setIsRecording(false);
    setAudioLevel(0);

    if (mode === 'native') {
      const res = await stopNativeVoiceRecordingViaBridge();
      if (res.ok && res.base64) {
        playPttRogerBeep(isVibrationOnly);
        await onSendVoice(
          res.base64,
          res.mimeType || 'audio/mp4',
          Math.min(MAX_PTT_MS, res.durationMs ?? 1000)
        );
      } else if (res.error && !res.tooShort) {
        setMicError(res.error);
      }
      return;
    }

    if (mode === 'web' && activeRecRef.current) {
      const rec = activeRecRef.current;
      activeRecRef.current = null;
      const result = await rec.stop();
      if (result) {
        playPttRogerBeep(isVibrationOnly);
        await onSendVoice(
          result.base64,
          result.mimeType,
          Math.min(MAX_PTT_MS, result.durationMs)
        );
      }
    }
  }, [isVibrationOnly, onSendVoice]);

  const beginRecording = useCallback(async () => {
    if (txDisabled || isRecordingRef.current || startingRef.current) return;
    setMicError(null);
    wantRecordingRef.current = true;
    startingRef.current = true;
    isRecordingRef.current = true;
    recStartRef.current = Date.now();
    setElapsedMs(0);
    setIsRecording(true);
    playPttStartBeep(isVibrationOnly);

    try {
      if (isNativeAndroidApp()) {
        if (!isVibrationOnly) {
          await new Promise((r) => setTimeout(r, 85));
        }
        if (!wantRecordingRef.current) {
          isRecordingRef.current = false;
          setIsRecording(false);
          return;
        }
        const nativeRes = await startNativeVoiceRecordingViaBridge();
        if (nativeRes.ok) {
          if (!wantRecordingRef.current) {
            await cancelNativeVoiceRecordingViaBridge();
            isRecordingRef.current = false;
            setIsRecording(false);
            return;
          }
          recordingModeRef.current = 'native';
        } else if (nativeRes.fallbackWeb) {
          const rec = await startWalkieRecording((lvl) => setAudioLevel(lvl));
          if (!wantRecordingRef.current) {
            rec.cancel();
            isRecordingRef.current = false;
            setIsRecording(false);
            return;
          }
          activeRecRef.current = rec;
          recordingModeRef.current = 'web';
        } else {
          setMicError(nativeRes.error || 'Permiso de micrófono requerido para transmitir audio.');
          wantRecordingRef.current = false;
          isRecordingRef.current = false;
          setIsRecording(false);
          return;
        }
      } else {
        if ('Notification' in window && Notification.permission === 'default') {
          Notification.requestPermission().catch(() => {});
        }
        const rec = await startWalkieRecording((lvl) => setAudioLevel(lvl));
        if (!wantRecordingRef.current) {
          rec.cancel();
          isRecordingRef.current = false;
          setIsRecording(false);
          return;
        }
        activeRecRef.current = rec;
        recordingModeRef.current = 'web';
      }

      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        const elapsed = Date.now() - recStartRef.current;
        if (elapsed >= MAX_PTT_MS) {
          setElapsedMs(MAX_PTT_MS);
          void finishRecording();
          return;
        }
        setElapsedMs(elapsed);
      }, 100);
    } catch {
      setMicError('Permiso de micrófono requerido para transmitir audio walkie-talkie.');
      wantRecordingRef.current = false;
      recordingModeRef.current = null;
      isRecordingRef.current = false;
      setIsRecording(false);
    } finally {
      startingRef.current = false;
    }
  }, [txDisabled, isVibrationOnly, finishRecording]);

  // Automatic headphone / Bluetooth headset inline button support via MediaSession
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }

    const toggleFromHeadset = () => {
      if (txDisabled) return;
      if (isRecordingRef.current) {
        void finishRecording();
      } else {
        void beginRecording();
      }
    };

    try {
      navigator.mediaSession.setActionHandler('play', toggleFromHeadset);
      navigator.mediaSession.setActionHandler('pause', toggleFromHeadset);
      navigator.mediaSession.setActionHandler('nexttrack', toggleFromHeadset);
      navigator.mediaSession.setActionHandler('previoustrack', toggleFromHeadset);
    } catch {
      // Some browsers restrict specific action handlers
    }

    return () => {
      try {
        navigator.mediaSession.setActionHandler('play', null);
        navigator.mediaSession.setActionHandler('pause', null);
        navigator.mediaSession.setActionHandler('nexttrack', null);
        navigator.mediaSession.setActionHandler('previoustrack', null);
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [txDisabled, beginRecording, finishRecording]);

  // Native Android physical Volume (+/-) PTT hardware button support
  const beginRecRef = useRef(beginRecording);
  const finishRecRef = useRef(finishRecording);
  const txDisabledRef = useRef(txDisabled);

  useEffect(() => {
    beginRecRef.current = beginRecording;
    finishRecRef.current = finishRecording;
    txDisabledRef.current = txDisabled;
  }, [beginRecording, finishRecording, txDisabled]);

  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    return subscribeNativeHardwarePtt((pressed) => {
      if (pressed) {
        if (!txDisabledRef.current && !isRecordingRef.current && !startingRef.current) {
          void beginRecRef.current();
        }
      } else {
        wantRecordingRef.current = false;
        if (recordingModeRef.current !== null || isRecordingRef.current) {
          void finishRecRef.current();
        }
      }
    });
  }, []);

  const handlePttPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (txDisabled) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture restriction
    }
    void beginRecording();
  };

  const handlePttPointerUp = () => {
    wantRecordingRef.current = false;
    if (recordingModeRef.current !== null || isRecordingRef.current) {
      void finishRecording();
    }
  };

  const handlePhotoClick = () => {
    if (txDisabled || photoBusy) return;
    onSuppressFocusShield(true);
    fileInputRef.current?.click();
    setTimeout(() => onSuppressFocusShield(false), 12000);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    onSuppressFocusShield(false);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    try {
      const {base64, mimeType} = await compressAndStripExif(file, 640, 0.72);
      await onSendPhoto(base64, mimeType, 45);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : 'Error al cifrar la foto.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const secFormatted = (elapsedMs / 1000).toFixed(1).padStart(4, '0');
  const ringScale = 1 + Math.min(0.28, audioLevel * 0.35);

  return (
    <div className="border-t border-[#242B26] bg-[#111412] px-4 py-4 space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />

      {micError && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300 text-center">
          {micError}
        </div>
      )}

      {/* Primary Zello Thumb Zone */}
      <div className="flex items-center justify-center gap-4 sm:gap-7 py-1">
        {/* Left Satellite: Amber Buzz */}
        <button
          type="button"
          disabled={txDisabled}
          onClick={onOpenAmberComposer}
          className="min-h-[56px] min-w-[74px] px-3 py-2.5 rounded-2xl border border-amber-500/35 bg-[#181C19] hover:border-amber-500/70 hover:bg-amber-500/10 active:scale-[0.97] transition-all flex flex-col items-center justify-center gap-1 disabled:opacity-40"
        >
          <AlertTriangle className="w-5 h-5 text-amber-400" />
          <span className="text-[11px] font-semibold text-[#F2F4F2] whitespace-nowrap">
            Zumbido
          </span>
        </button>

        {/* Center Focal Anchor: Big Zello PTT Button */}
        <div className="relative flex items-center justify-center">
          {isRecording && (
            <span
              aria-hidden="true"
              style={{transform: `scale(${ringScale})`}}
              className="absolute inset-0 rounded-full bg-red-500/25 transition-transform duration-75 pointer-events-none"
            />
          )}
          <button
            type="button"
            disabled={txDisabled}
            onPointerDown={handlePttPointerDown}
            onPointerUp={handlePttPointerUp}
            onPointerCancel={handlePttPointerUp}
            onLostPointerCapture={handlePttPointerUp}
            aria-label="Mantener pulsado para transmitir voz"
            className={`relative z-10 w-32 h-32 sm:w-36 sm:h-36 rounded-full border-4 flex flex-col items-center justify-center gap-1 select-none touch-none transition-all ${
              txDisabled
                ? 'border-[#272F2A] bg-[#161A18] text-[#667069] cursor-not-allowed'
                : isRecording
                  ? 'border-red-400 bg-red-600 text-white scale-[0.97] shadow-lg shadow-red-950/60'
                  : band.encrypted
                    ? 'border-emerald-500/70 bg-[#18211C] text-[#F2F4F2] hover:border-emerald-400 active:scale-[0.96]'
                    : 'border-amber-500/75 bg-[#201B12] text-[#F2F4F2] hover:border-amber-400 active:scale-[0.96]'
            }`}
          >
            <Mic className={`w-8 h-8 ${isRecording ? 'text-white' : 'text-amber-400'}`} />
            <span className="font-display text-sm font-bold tracking-wider uppercase">
              {isRadioOffline
                ? 'Nodo Pasivo'
                : isRecording
                  ? 'Transmitiendo'
                  : 'Mantén PTT'}
            </span>
            <span className="text-[11px] font-mono tabular-nums opacity-85">
              {isRecording ? `${secFormatted} / 20.0s` : band.name}
            </span>
          </button>
        </div>

        {/* Right Satellite: Encrypted Photo */}
        <button
          type="button"
          disabled={txDisabled || photoBusy}
          onClick={handlePhotoClick}
          className="min-h-[56px] min-w-[74px] px-3 py-2.5 rounded-2xl border border-[#2C352F] bg-[#181C19] hover:border-emerald-500/60 hover:bg-emerald-500/10 active:scale-[0.97] transition-all flex flex-col items-center justify-center gap-1 disabled:opacity-40"
        >
          <Camera className="w-5 h-5 text-emerald-400" />
          <span className="text-[11px] font-semibold text-[#F2F4F2] whitespace-nowrap">
            {photoBusy ? 'Cifrando...' : 'Foto'}
          </span>
        </button>
      </div>

      {/* Secondary Radio Controls */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={onToggleVibrationOnly}
          className={`min-h-[44px] px-2 py-1.5 rounded-xl border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 transition-colors ${
            isVibrationOnly
              ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
              : 'border-[#242B26] bg-[#161A18] text-[#C4CCC6] hover:border-[#354038]'
          }`}
        >
          {isVibrationOnly ? <Vibrate className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          <span className="truncate max-w-full">
            {isVibrationOnly ? 'Vibración' : 'Audio On'}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleOffline}
          className={`min-h-[44px] px-2 py-1.5 rounded-xl border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 transition-colors ${
            isRadioOffline
              ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
              : 'border-[#242B26] bg-[#161A18] text-[#C4CCC6] hover:border-[#354038]'
          }`}
        >
          {isRadioOffline ? <WifiOff className="w-4 h-4" /> : <Radio className="w-4 h-4 text-emerald-400" />}
          <span className="truncate max-w-full">
            {isRadioOffline ? 'Offline Nodo' : 'En Línea'}
          </span>
        </button>

        <button
          type="button"
          onClick={onWipeFeed}
          className="min-h-[44px] px-2 py-1.5 rounded-xl border border-[#242B26] bg-[#161A18] text-[#C4CCC6] hover:border-red-500/50 hover:text-red-300 text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 transition-colors"
        >
          <Trash2 className="w-4 h-4" />
          <span className="truncate max-w-full">Purgar RAM</span>
        </button>
      </div>
    </div>
  );
};

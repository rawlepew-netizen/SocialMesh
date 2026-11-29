import {abandonNativeAudioFocus, requestNativeAudioFocus} from './nativeMeshBridge';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockRadioAudio(): void {
  const ctx = getAudioContext();
  if (ctx) {
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore audio unlock error
    }
  }
}

export function playPttStartBeep(muted: boolean): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  // Crisp tactical Nextel/iDEN PTT grant chirp (two tight ascending chirps)
  const chirps = [
    {offset: 0, startFreq: 1620, endFreq: 2140, dur: 0.042},
    {offset: 0.062, startFreq: 1960, endFreq: 2420, dur: 0.048},
  ];
  for (const c of chirps) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = now + c.offset;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(c.startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(c.endFreq, t + c.dur);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.095, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, t + c.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + c.dur + 0.01);
  }
}

export function playPttRogerBeep(muted: boolean): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  // Clean radio Roger confirmation tone
  const notes = [
    {offset: 0, freq: 1860, dur: 0.045},
    {offset: 0.058, freq: 1390, dur: 0.06},
  ];
  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = now + n.offset;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq, t);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.08, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, t + n.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + n.dur + 0.01);
  }
}

export function playNextelIncomingChirp(): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return Promise.resolve();
  const now = ctx.currentTime;
  // Classic Nextel incoming radio chirp (4-pulse staccato cadence before voice)
  const pulses = [
    {offset: 0, freq: 2050, dur: 0.032},
    {offset: 0.052, freq: 2560, dur: 0.032},
    {offset: 0.104, freq: 2050, dur: 0.032},
    {offset: 0.156, freq: 2560, dur: 0.045},
  ];
  for (const p of pulses) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = now + p.offset;
    osc.type = 'square';
    osc.frequency.setValueAtTime(p.freq, t);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.055, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, t + p.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + p.dur + 0.01);
  }
  return new Promise((resolve) => {
    setTimeout(resolve, 260);
  });
}

export function playAmberBuzzTone(muted: boolean): void {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([220, 90, 220, 90, 380]);
    } catch {
      // Ignore vibration rejection
    }
  }
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  // Classic dual-tone emergency attention signal (853 Hz + 960 Hz)
  const pulses = [0, 0.28];
  for (const offset of pulses) {
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const gain = ctx.createGain();
    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';
    oscA.frequency.setValueAtTime(853, now + offset);
    oscB.frequency.setValueAtTime(960, now + offset);
    gain.gain.setValueAtTime(0.065, now + offset);
    gain.gain.setValueAtTime(0.065, now + offset + 0.19);
    gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.22);
    oscA.connect(gain);
    oscB.connect(gain);
    gain.connect(ctx.destination);
    oscA.start(now + offset);
    oscB.start(now + offset);
    oscA.stop(now + offset + 0.23);
    oscB.stop(now + offset + 0.23);
  }
}

export function triggerVibrationOnlyPulse(isAmber: boolean): void {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(isAmber ? [280, 90, 280, 90, 420] : [90]);
    } catch {
      // Ignore vibration rejection
    }
  }
}

export function speakTextTTS(text: string): void {
  if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-MX';
    utterance.rate = 1.05;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore SpeechSynthesis error
  }
}

export interface ActiveRecording {
  stop: () => Promise<{base64: string; mimeType: string; durationMs: number} | null>;
  cancel: () => void;
}

export async function startWalkieRecording(
  onLevel: (level: number) => void
): Promise<ActiveRecording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const ctx = getAudioContext();
  let rafId = 0;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;

  if (ctx) {
    sourceNode = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    sourceNode.connect(analyser);
    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      if (!analyser) return;
      analyser.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
      const avg = sum / dataArray.length / 255;
      onLevel(Math.min(1, avg * 2.4));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  const preferredMimes = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  const mimeType =
    preferredMimes.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? '';

  let recorder: MediaRecorder;
  try {
    recorder = mimeType
      ? new MediaRecorder(stream, {mimeType, audioBitsPerSecond: 20000})
      : new MediaRecorder(stream, {audioBitsPerSecond: 20000});
  } catch {
    recorder = mimeType ? new MediaRecorder(stream, {mimeType}) : new MediaRecorder(stream);
  }
  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  let cancelled = false;

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  recorder.start(100);

  const cleanup = () => {
    cancelAnimationFrame(rafId);
    onLevel(0);
    sourceNode?.disconnect();
    stream.getTracks().forEach((t) => t.stop());
  };

  return {
    cancel: () => {
      cancelled = true;
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
      cleanup();
    },
    stop: () =>
      new Promise((resolve) => {
        recorder.onstop = async () => {
          const durationMs = Date.now() - startedAt;
          cleanup();
          if (cancelled || durationMs < 250 || chunks.length === 0) {
            resolve(null);
            return;
          }
          const finalMime = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunks, {type: finalMime});
          const reader = new FileReader();
          reader.onloadend = () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            const base64 = result.includes(',') ? result.split(',')[1] : '';
            if (!base64) {
              resolve(null);
              return;
            }
            resolve({base64, mimeType: finalMime, durationMs});
          };
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        };
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          cleanup();
          resolve(null);
        }
      }),
  };
}

let currentAudioElement: HTMLAudioElement | null = null;
let currentAudioUrl: string | null = null;
let playbackChain: Promise<void> = Promise.resolve();

export function stopActiveAudioPlayback(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
  if (currentAudioElement) {
    currentAudioElement.pause();
    currentAudioElement.src = '';
    currentAudioElement = null;
  }
  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = null;
  }
}

export async function playBase64Audio(
  base64: string,
  mimeType: string,
  meta?: {senderCallsign: string; bandLabel: string},
  onAutoplayBlocked?: () => void
): Promise<void> {
  stopActiveAudioPlayback();
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], {type: mimeType || 'audio/webm'});
  const url = URL.createObjectURL(blob);
  currentAudioUrl = url;

  const audio = new Audio(url);
  currentAudioElement = audio;

  if (meta && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `Transmisión de ${meta.senderCallsign}`,
        artist: 'mesh chat · bygrind',
        album: meta.bandLabel,
      });
    } catch {
      // Ignore MediaSession errors
    }
  }

  return new Promise((resolve) => {
    const done = () => {
      void abandonNativeAudioFocus();
      if (currentAudioUrl === url) {
        URL.revokeObjectURL(url);
        currentAudioUrl = null;
      }
      if (currentAudioElement === audio) {
        currentAudioElement = null;
      }
      resolve();
    };
    audio.onended = done;
    audio.onerror = done;
    void requestNativeAudioFocus();
    audio.play().catch((err) => {
      if (err && (err.name === 'NotAllowedError' || String(err).includes('NotAllowed'))) {
        onAutoplayBlocked?.();
      }
      done();
    });
  });
}

export function enqueueBase64Audio(
  base64: string,
  mimeType: string,
  meta?: {senderCallsign: string; bandLabel: string},
  onStart?: () => void,
  onEnd?: () => void,
  onAutoplayBlocked?: () => void
): void {
  playbackChain = playbackChain.then(async () => {
    onStart?.();
    try {
      await playNextelIncomingChirp();
      await playBase64Audio(base64, mimeType, meta, onAutoplayBlocked);
    } finally {
      onEnd?.();
    }
  });
}

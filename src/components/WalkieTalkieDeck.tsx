import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  BatteryCharging,
  Camera,
  Mic,
  Radio,
  Send,
  Sparkles,
  Trash2,
  Vibrate,
  Volume2,
  WifiOff,
  Zap,
} from 'lucide-react';
import type {BandSpec} from '../lib/bands';
import {
  FESTIVAL_QUICK_CODES,
  QUICK_CODE_GROUPS,
  type QuickCodeGroupId,
} from '../lib/morse';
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
  isBatterySaver: boolean;
  onToggleOffline: () => void;
  onToggleVibrationOnly: () => void;
  onToggleBatterySaver: () => void;
  onSendChat: (text: string) => Promise<void>;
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
  isBatterySaver,
  onToggleOffline,
  onToggleVibrationOnly,
  onToggleBatterySaver,
  onSendChat,
  onSendVoice,
  onSendPhoto,
  onOpenAmberComposer,
  onWipeFeed,
  onSuppressFocusShield,
}) => {
  const [chatDraft, setChatDraft] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [showQuickCodes, setShowQuickCodes] = useState(false);
  const [quickGroup, setQuickGroup] = useState<QuickCodeGroupId>('ubicacion');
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

  const handleChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatDraft.trim();
    if (!trimmed || txDisabled || sendingChat) return;
    setSendingChat(true);
    setChatDraft('');
    try {
      await onSendChat(trimmed.slice(0, 420));
    } finally {
      setSendingChat(false);
    }
  };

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
    <div className="border-t border-[#2A1C52] bg-[#120B26] px-4 py-3.5 space-y-3.5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Ephemeral Group Chat Composer + Toggleable Festival/Camp Quick Codes */}
      {showQuickCodes && (
        <div className="rounded-xl border border-[#2F205C] bg-[#0B061A] p-2 space-y-2">
          <div className="flex items-center gap-1 overflow-x-auto">
            {QUICK_CODE_GROUPS.map((g) => {
              const active = quickGroup === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setQuickGroup(g.id)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap cursor-pointer ${
                    active ? 'bg-[#7C3AED] text-white' : 'text-[#9689BE] hover:text-white'
                  }`}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FESTIVAL_QUICK_CODES.filter((item) => item.group === quickGroup).map((item) => (
              <button
                key={item.code}
                type="button"
                disabled={txDisabled || sendingChat}
                onClick={async () => {
                  if (txDisabled || sendingChat) return;
                  setSendingChat(true);
                  try {
                    await onSendChat(item.chatPhrase);
                    setShowQuickCodes(false);
                  } finally {
                    setSendingChat(false);
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#342362] bg-[#160E30] hover:border-[#00E5FF] text-[11px] font-semibold text-[#F7F4FF] flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <span aria-hidden="true">{item.emoji}</span>
                <span>{item.meaning}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={(e) => void handleChatSubmit(e)} className="flex items-center gap-2">
        <button
          type="button"
          disabled={txDisabled}
          onClick={() => setShowQuickCodes((v) => !v)}
          title="Códigos rápidos de festival y campamento"
          aria-label="Códigos rápidos de festival y campamento"
          className={`min-h-[42px] min-w-[42px] rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-45 ${
            showQuickCodes
              ? 'border-[#BFFF00] bg-[#1A2912] text-[#BFFF00]'
              : 'border-[#2F205C] bg-[#0B061A] text-[#00E5FF] hover:border-[#7C3AED]'
          }`}
        >
          <Sparkles className="w-4 h-4" />
        </button>
        <input
          type="text"
          value={chatDraft}
          maxLength={420}
          disabled={txDisabled}
          onChange={(e) => setChatDraft(e.target.value)}
          placeholder={
            isRadioOffline ? 'Modo Offline Nodo activo...' : `Escribe a ${band.name}...`
          }
          aria-label="Enviar mensaje de texto al grupo"
          className="flex-1 min-w-0 min-h-[42px] rounded-xl border border-[#2F205C] bg-[#0B061A] focus:border-[#00E5FF] focus:outline-none px-3.5 text-sm text-[#F7F4FF] placeholder:text-[#8678B0] disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={txDisabled || !chatDraft.trim() || sendingChat}
          aria-label="Enviar mensaje"
          className="min-h-[42px] px-4 rounded-xl bg-[#E1107A] hover:bg-[#F41F8B] text-white text-xs font-bold shadow-[0_6px_18px_rgba(255,46,151,0.34)] transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Enviar</span>
        </button>
      </form>

      {micError && (
        <div className="rounded-xl border border-[#FF4757]/55 bg-[#2A0E1B] px-3 py-2 text-xs font-medium text-[#FF8A96] text-center">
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
          className="min-h-[58px] min-w-[78px] px-3 py-2.5 rounded-2xl border border-[#FF8A00]/50 bg-[#26140B] hover:bg-[#351B0E] active:scale-[0.97] transition-all flex flex-col items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
        >
          <Zap className="w-5 h-5 text-[#FF9F2E]" />
          <span className="text-[11px] font-bold text-[#FFD096] whitespace-nowrap">Zumbido</span>
        </button>

        {/* Center Focal Anchor: Big Neon PTT Button */}
        <div className="relative flex items-center justify-center">
          {isRecording && (
            <span
              aria-hidden="true"
              style={{transform: `scale(${ringScale})`}}
              className="absolute inset-0 rounded-full bg-[#FF1F6D]/40 transition-transform duration-75 pointer-events-none"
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
            className={`relative z-10 w-28 h-28 sm:w-32 sm:h-32 rounded-full border-4 flex flex-col items-center justify-center gap-0.5 select-none touch-none transition-all cursor-pointer ${
              txDisabled
                ? 'border-[#2E2157] bg-[#191033] text-[#7D6FA8] cursor-not-allowed'
                : isRecording
                  ? 'border-[#FF8DC0] bg-[#FF1F6D] text-white scale-[0.96] shadow-[0_0_38px_rgba(255,31,109,0.68)]'
                  : band.encrypted
                    ? 'border-[#E2FF80] bg-[#BFFF00] text-[#080412] hover:bg-[#CCF533] active:scale-[0.96] shadow-[0_0_32px_rgba(191,255,0,0.42)]'
                    : 'border-[#8CF4FF] bg-[#00E5FF] text-[#080412] hover:bg-[#33ECFF] active:scale-[0.96] shadow-[0_0_32px_rgba(0,229,255,0.45)]'
            }`}
          >
            <Mic className={`w-7 h-7 ${isRecording ? 'text-white' : 'text-[#080412]'}`} />
            <span className="font-display text-xs sm:text-sm font-extrabold tracking-wide uppercase">
              {isRadioOffline ? 'Pasivo' : isRecording ? 'Al aire' : 'Mantén PTT'}
            </span>
            <span className="text-[10px] font-mono font-bold tabular-nums opacity-85">
              {isRecording ? `${secFormatted}s` : band.name}
            </span>
          </button>
        </div>

        {/* Right Satellite: Encrypted Photo */}
        <button
          type="button"
          disabled={txDisabled || photoBusy}
          onClick={handlePhotoClick}
          className="min-h-[58px] min-w-[78px] px-3 py-2.5 rounded-2xl border border-[#00E5FF]/50 bg-[#082230] hover:bg-[#0C3044] active:scale-[0.97] transition-all flex flex-col items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
        >
          <Camera className="w-5 h-5 text-[#00E5FF]" />
          <span className="text-[11px] font-bold text-[#9BF5FF] whitespace-nowrap">
            {photoBusy ? 'Cifrando...' : 'Foto'}
          </span>
        </button>
      </div>

      {/* Secondary Radio Controls */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          onClick={onToggleVibrationOnly}
          className={`min-h-[42px] px-1.5 py-1.5 rounded-xl border text-[11px] font-semibold flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
            isVibrationOnly
              ? 'border-[#FFE600]/65 bg-[#29220A] text-[#FFE94D]'
              : 'border-[#2F205C] bg-[#0B061A] text-[#D8CEF5] hover:border-[#7C3AED] hover:bg-[#190F36]'
          }`}
        >
          {isVibrationOnly ? <Vibrate className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-[#00E5FF]" />}
          <span className="truncate max-w-full">
            {isVibrationOnly ? 'Vibración' : 'Audio On'}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleBatterySaver}
          aria-pressed={isBatterySaver}
          className={`min-h-[42px] px-1.5 py-1.5 rounded-xl border text-[11px] font-semibold flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
            isBatterySaver
              ? 'border-[#BFFF00]/70 bg-[#1A2912] text-[#BFFF00]'
              : 'border-[#2F205C] bg-[#0B061A] text-[#D8CEF5] hover:border-[#7C3AED] hover:bg-[#190F36]'
          }`}
        >
          <BatteryCharging
            className={`w-4 h-4 ${isBatterySaver ? 'text-[#BFFF00]' : 'text-[#9689BE]'}`}
          />
          <span className="truncate max-w-full">
            {isBatterySaver ? 'Ahorro On' : 'Batería'}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleOffline}
          className={`min-h-[42px] px-1.5 py-1.5 rounded-xl border text-[11px] font-semibold flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
            isRadioOffline
              ? 'border-[#FF2E97]/65 bg-[#2C0E24] text-[#FF7EC1]'
              : 'border-[#2F205C] bg-[#0B061A] text-[#D8CEF5] hover:border-[#7C3AED] hover:bg-[#190F36]'
          }`}
        >
          {isRadioOffline ? (
            <WifiOff className="w-4 h-4" />
          ) : (
            <Radio className="w-4 h-4 text-[#BFFF00]" />
          )}
          <span className="truncate max-w-full">
            {isRadioOffline ? 'Offline' : 'En Línea'}
          </span>
        </button>

        <button
          type="button"
          onClick={onWipeFeed}
          className="min-h-[42px] px-1.5 py-1.5 rounded-xl border border-[#2F205C] bg-[#0B061A] text-[#BDB2DC] hover:border-[#FF4757]/60 hover:bg-[#2A0E1B] hover:text-[#FF8A96] text-[11px] font-semibold flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
          <span className="truncate max-w-full">Purgar</span>
        </button>
      </div>
    </div>
  );
};

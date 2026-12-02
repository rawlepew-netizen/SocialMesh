import React, {useCallback, useEffect, useRef, useState} from 'react';
import {RotateCcw, Send, Sparkles, SwitchCamera, X, Zap, ZapOff} from 'lucide-react';
import {compressAndStripExif} from '../lib/imageEncrypt';

interface InstantCameraModalProps {
  open: boolean;
  onClose: () => void;
  onSendPhoto: (base64: string, mimeType: string, ttlSeconds: number) => Promise<void>;
  onSuppressFocusShield: (suppress: boolean) => void;
}

export const InstantCameraModal: React.FC<InstantCameraModalProps> = ({
  open,
  onClose,
  onSendPhoto,
  onSuppressFocusShield,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [hdrEnabled, setHdrEnabled] = useState(true);
  const [flashEnabled, setFlashEnabled] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [ready, setReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [captured, setCaptured] = useState<{base64: string; mimeType: string; previewUrl: string} | null>(
    null
  );
  const [sending, setSending] = useState(false);
  const [screenFlash, setScreenFlash] = useState(false);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setReady(false);
    setTorchSupported(false);
  }, []);

  const startCameraStream = useCallback(
    async (mode: 'environment' | 'user') => {
      stopCameraStream();
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Cámara instantánea no disponible en este navegador.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: {ideal: mode},
            width: {ideal: 1280},
            height: {ideal: 960},
          },
        });
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {torch?: boolean};
          setTorchSupported(Boolean(caps.torch));
        } else {
          setTorchSupported(false);
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          setReady(true);
        }
      } catch {
        setCameraError('No se pudo abrir la cámara instantánea. Revisa el permiso de cámara.');
      }
    },
    [stopCameraStream]
  );

  useEffect(() => {
    if (!open) {
      stopCameraStream();
      setCaptured(null);
      setFlashEnabled(false);
      setSending(false);
      return;
    }
    if (!captured) {
      void startCameraStream(facingMode);
    }
    return () => {
      stopCameraStream();
    };
  }, [open, facingMode, captured, startCameraStream, stopCameraStream]);

  useEffect(() => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported || facingMode !== 'environment') return;
    track
      .applyConstraints({
        advanced: [{torch: flashEnabled} as unknown as MediaTrackConstraintSet],
      })
      .catch(() => {});
  }, [flashEnabled, torchSupported, facingMode]);

  if (!open) return null;

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !ready || video.videoWidth === 0 || video.videoHeight === 0) return;

    if (flashEnabled && facingMode === 'user') {
      setScreenFlash(true);
      await new Promise((r) => setTimeout(r, 90));
    }

    const maxDimension = 720;
    const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
    const targetW = Math.max(1, Math.round(video.videoWidth * scale));
    const targetH = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    if (hdrEnabled) {
      ctx.filter = 'contrast(1.12) saturate(1.18) brightness(1.04)';
    }
    if (facingMode === 'user') {
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, targetW, targetH);
    ctx.restore();

    setScreenFlash(false);

    const mimeType = 'image/jpeg';
    const previewUrl = canvas.toDataURL(mimeType, 0.78);
    const base64 = previewUrl.split(',')[1] ?? '';
    if (!base64) return;

    stopCameraStream();
    setCaptured({base64, mimeType, previewUrl});
  };

  const handleSendCaptured = async () => {
    if (!captured || sending) return;
    setSending(true);
    try {
      await onSendPhoto(captured.base64, captured.mimeType, 45);
      setCaptured(null);
      onClose();
    } finally {
      setSending(false);
    }
  };

  const handleFallbackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    onSuppressFocusShield(false);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSending(true);
    try {
      const {base64, mimeType} = await compressAndStripExif(file, 720, 0.76);
      await onSendPhoto(base64, mimeType, 45);
      onClose();
    } catch {
      setCameraError('Error al procesar la imagen.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className="shield-protected fixed inset-0 z-50 bg-black flex flex-col justify-between select-none"
    >
      <input
        ref={fallbackInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFallbackFile}
        className="hidden"
      />

      {screenFlash && <div className="fixed inset-0 z-50 bg-white pointer-events-none" />}

      {/* Top Overlay Controls */}
      <div className="relative z-20 flex items-center justify-between px-4 pt-4 pb-3 bg-gradient-to-b from-black/80 to-transparent">
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar cámara"
          className="w-11 h-11 rounded-full bg-black/50 border border-white/15 text-white flex items-center justify-center hover:bg-black/75 active:scale-95 transition-all"
        >
          <X className="w-5 h-5" />
        </button>

        {!captured && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHdrEnabled((v) => !v)}
              className={`h-10 px-3 rounded-full border text-xs font-mono font-bold tracking-wider flex items-center gap-1.5 transition-colors ${
                hdrEnabled
                  ? 'border-amber-400/70 bg-amber-500/25 text-amber-200'
                  : 'border-white/20 bg-black/50 text-white/75'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>HDR</span>
            </button>

            {(torchSupported || facingMode === 'user') && (
              <button
                type="button"
                onClick={() => setFlashEnabled((v) => !v)}
                aria-label="Flash"
                className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors ${
                  flashEnabled
                    ? 'border-amber-400/70 bg-amber-500/25 text-amber-200'
                    : 'border-white/20 bg-black/50 text-white/80'
                }`}
              >
                {flashEnabled ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Live Camera Viewfinder or Instant Snapshot Preview */}
      <div className="relative flex-1 flex items-center justify-center overflow-hidden bg-black">
        {captured ? (
          <img
            src={captured.previewUrl}
            alt="Vista previa"
            draggable={false}
            className="w-full h-full object-contain"
          />
        ) : cameraError ? (
          <div className="px-6 text-center space-y-4 max-w-sm">
            <p className="text-sm text-red-300">{cameraError}</p>
            <button
              type="button"
              onClick={() => {
                onSuppressFocusShield(true);
                fallbackInputRef.current?.click();
                setTimeout(() => onSuppressFocusShield(false), 4000);
              }}
              className="min-h-[46px] px-5 rounded-xl bg-emerald-500 text-[#0C0E0D] text-sm font-bold hover:bg-emerald-400 transition-colors"
            >
              Usar cámara del sistema
            </button>
          </div>
        ) : (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{
              filter: hdrEnabled ? 'contrast(1.1) saturate(1.16) brightness(1.03)' : 'none',
              transform: facingMode === 'user' ? 'scaleX(-1)' : 'none',
            }}
            className="w-full h-full object-cover"
          />
        )}
      </div>

      {/* Bottom Shutter / Send Bar */}
      <div className="relative z-20 px-6 pb-8 pt-5 bg-gradient-to-t from-black/90 via-black/60 to-transparent flex items-center justify-between">
        {captured ? (
          <>
            <button
              type="button"
              disabled={sending}
              onClick={() => setCaptured(null)}
              className="min-h-[48px] px-5 rounded-full border border-white/25 bg-black/60 text-white text-sm font-semibold flex items-center gap-2 hover:bg-white/10 active:scale-95 transition-all disabled:opacity-40"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Repetir</span>
            </button>

            <button
              type="button"
              disabled={sending}
              onClick={() => void handleSendCaptured()}
              className="min-h-[52px] px-6 rounded-full bg-emerald-500 text-[#090D0B] text-sm font-bold flex items-center gap-2 hover:bg-emerald-400 active:scale-95 transition-all shadow-lg disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span>{sending ? 'Enviando...' : 'Enviar Foto'}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                onSuppressFocusShield(true);
                fallbackInputRef.current?.click();
                setTimeout(() => onSuppressFocusShield(false), 4000);
              }}
              className="w-12 h-12 rounded-full border border-white/20 bg-black/50 text-white/85 text-[10px] font-mono uppercase flex items-center justify-center hover:bg-white/10"
            >
              File
            </button>

            <button
              type="button"
              disabled={!ready}
              onClick={() => void handleCapture()}
              aria-label="Tomar foto instantánea"
              className="w-20 h-20 rounded-full border-4 border-white p-1 flex items-center justify-center active:scale-90 transition-transform disabled:opacity-40"
            >
              <span className="w-full h-full rounded-full bg-white block" />
            </button>

            <button
              type="button"
              onClick={() => {
                setFlashEnabled(false);
                setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'));
              }}
              aria-label="Cambiar cámara"
              className="w-12 h-12 rounded-full border border-white/20 bg-black/50 text-white flex items-center justify-center hover:bg-white/10 active:scale-95 transition-all"
            >
              <SwitchCamera className="w-5 h-5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};

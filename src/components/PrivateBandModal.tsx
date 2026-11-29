import React, {useCallback, useEffect, useRef, useState} from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {Camera, ImageUp, KeyRound, Lock, Plus, QrCode, ScanLine, X} from 'lucide-react';
import type {PrivateBandConfig} from '../lib/bands';
import {decodePrivateInviteFromQr, encodePrivateInviteHash} from '../lib/crypto';

type ModalMode = 'create' | 'scan';

interface PrivateBandModalProps {
  open: boolean;
  initialShareBand?: PrivateBandConfig | null;
  onClose: () => void;
  onRegisterPrivateBand: (shortName: string, password: string) => Promise<PrivateBandConfig>;
  onSuppressFocusShield: (suppress: boolean) => void;
}

export const PrivateBandModal: React.FC<PrivateBandModalProps> = ({
  open,
  initialShareBand,
  onClose,
  onRegisterPrivateBand,
  onSuppressFocusShield,
}) => {
  const [mode, setMode] = useState<ModalMode>('create');
  const [shortName, setShortName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [activeShareBand, setActiveShareBand] = useState<PrivateBandConfig | null>(
    initialShareBand ?? null
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanLoopRef = useRef<number | null>(null);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);
  const handlingScanRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (scanLoopRef.current !== null) {
      cancelAnimationFrame(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    setActiveShareBand(initialShareBand ?? null);
    setError(null);
    setScanStatus(null);
    setMode('create');
    handlingScanRef.current = false;
    if (!initialShareBand) {
      setShortName('');
      setPassword('');
    }
    if (!open) {
      stopCamera();
    }
  }, [initialShareBand, open, stopCamera]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    if (!activeShareBand || typeof window === 'undefined') {
      setQrDataUrl('');
      return;
    }
    const hash = encodePrivateInviteHash(activeShareBand.shortName, activeShareBand.password);
    const inviteUrl = `${window.location.origin}/${hash}`;
    QRCode.toDataURL(inviteUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#F2F4F2',
        light: '#141816',
      },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [activeShareBand]);

  const handleDecodedQrText = useCallback(
    async (rawText: string): Promise<boolean> => {
      const invite = decodePrivateInviteFromQr(rawText);
      if (!invite) {
        setScanStatus('QR detectado, pero no corresponde a una banda privada de mesh chat.');
        return false;
      }
      if (handlingScanRef.current) return true;
      handlingScanRef.current = true;
      stopCamera();
      setError(null);
      setScanStatus(null);
      try {
        const joined = await onRegisterPrivateBand(invite.shortName, invite.password);
        setActiveShareBand(joined);
      } catch (err) {
        handlingScanRef.current = false;
        setError(err instanceof Error ? err.message : 'No se pudo unir a la banda privada.');
      }
      return true;
    },
    [onRegisterPrivateBand, stopCamera]
  );

  // Start / stop camera QR scanner automatically when switching into Scan mode
  useEffect(() => {
    if (!open || activeShareBand || mode !== 'scan') {
      stopCamera();
      return;
    }

    let cancelled = false;

    async function startCameraScanner() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('La cámara en vivo no está disponible aquí. Usa "Elegir imagen QR" o ingresa nombre y contraseña.');
        return;
      }

      setError(null);
      setScanStatus('Activando cámara...');
      onSuppressFocusShield(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {facingMode: {ideal: 'environment'}},
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraActive(true);
        setScanStatus('Apunta la cámara al código QR de la banda privada...');

        let lastScanAt = 0;
        const scanFrame = (ts: number) => {
          if (cancelled || handlingScanRef.current) return;
          const video = videoRef.current;
          if (video && video.readyState >= video.HAVE_ENOUGH_DATA && ts - lastScanAt >= 120) {
            lastScanAt = ts;
            const w = video.videoWidth;
            const h = video.videoHeight;
            if (w > 0 && h > 0) {
              const canvas = canvasRef.current ?? document.createElement('canvas');
              canvasRef.current = canvas;
              if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
              }
              const ctx = canvas.getContext('2d', {willReadFrequently: true});
              if (ctx) {
                ctx.drawImage(video, 0, 0, w, h);
                const imageData = ctx.getImageData(0, 0, w, h);
                const result = jsQR(imageData.data, w, h, {
                  inversionAttempts: 'attemptBoth',
                });
                if (result?.data) {
                  void handleDecodedQrText(result.data);
                  return;
                }
              }
            }
          }
          scanLoopRef.current = requestAnimationFrame(scanFrame);
        };

        scanLoopRef.current = requestAnimationFrame(scanFrame);
      } catch {
        if (!cancelled) {
          setCameraActive(false);
          setScanStatus(null);
          setError('No se pudo abrir la cámara. Concede permiso de cámara o elige una imagen QR.');
        }
      } finally {
        setTimeout(() => onSuppressFocusShield(false), 600);
      }
    }

    void startCameraScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, activeShareBand, mode, handleDecodedQrText, onSuppressFocusShield, stopCamera]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = shortName.trim();
    if (cleanName.length < 2) {
      setError('Usa un nombre corto de al menos 2 caracteres.');
      return;
    }
    if (password.length < 4) {
      setError('La contraseña debe tener al menos 4 caracteres.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await onRegisterPrivateBand(cleanName, password);
      setActiveShareBand(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo activar la banda privada.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePickQrImage = () => {
    setError(null);
    onSuppressFocusShield(true);
    qrFileInputRef.current?.click();
    setTimeout(() => onSuppressFocusShield(false), 4000);
  };

  const handleQrImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onSuppressFocusShield(false);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const imgUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setError('No se pudo leer la imagen QR.');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, img.width, img.height);
        const decoded = jsQR(data.data, img.width, img.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (!decoded?.data) {
          setError('No se detectó ningún código QR válido en la imagen.');
          return;
        }
        void handleDecodedQrText(decoded.data);
      } finally {
        URL.revokeObjectURL(imgUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(imgUrl);
      setError('No se pudo cargar la imagen seleccionada.');
    };
    img.src = imgUrl;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm">
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-[#2C352F] bg-[#141816] p-5 space-y-4">
        <div className="w-10 h-1.5 bg-[#2C352F] rounded-full mx-auto sm:hidden" />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {activeShareBand ? (
              <QrCode className="w-5 h-5 text-emerald-400 shrink-0" />
            ) : mode === 'scan' ? (
              <ScanLine className="w-5 h-5 text-amber-400 shrink-0" />
            ) : (
              <Lock className="w-5 h-5 text-emerald-400 shrink-0" />
            )}
            <h3 className="font-display text-lg font-bold tracking-wide uppercase text-[#F2F4F2]">
              {activeShareBand
                ? `Banda Privada · ${activeShareBand.shortName}`
                : mode === 'scan'
                  ? 'Escanear QR Privado'
                  : 'Banda Privada Oculta'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#949E97] hover:text-[#F2F4F2]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {activeShareBand ? (
          <div className="space-y-4">
            <p className="text-xs text-[#949E97] leading-relaxed">
              Esta banda no aparece en ninguna lista pública y vive solo en la caché de los equipos registrados. Si todos se salen o desconectan, deja de existir. Comparte este QR para unir dispositivos incluso desde puntos lejanos:
            </p>

            {qrDataUrl && (
              <div className="rounded-2xl border border-[#262D28] bg-[#0C0E0D] p-4 flex flex-col items-center gap-2.5">
                <img
                  src={qrDataUrl}
                  alt={`QR banda privada ${activeShareBand.shortName}`}
                  className="w-48 h-48 rounded-lg"
                />
                <div className="text-xs font-mono text-[#C4CCC6] text-center">
                  Nombre: {activeShareBand.shortName}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[46px] rounded-xl bg-emerald-500 text-[#0C0E0D] text-sm font-bold hover:bg-emerald-400 transition-colors"
            >
              Entrar a transmitir en esta banda
            </button>
          </div>
        ) : (
          <>
            {/* Switch between Create/Password and Scan QR Camera */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0C0E0D] border border-[#242B26]">
              <button
                type="button"
                onClick={() => {
                  setMode('create');
                  setError(null);
                  setScanStatus(null);
                }}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  mode === 'create'
                    ? 'bg-[#1D241F] text-emerald-400'
                    : 'text-[#949E97] hover:text-[#F2F4F2]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>Crear / Clave</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('scan');
                  setError(null);
                }}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  mode === 'scan'
                    ? 'bg-[#1D241F] text-amber-400'
                    : 'text-[#949E97] hover:text-[#F2F4F2]'
                }`}
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>Escanear QR</span>
              </button>
            </div>

            {mode === 'scan' ? (
              <div className="space-y-3">
                <p className="text-xs text-[#949E97] leading-relaxed">
                  Escanea con tu cámara el código QR de una banda privada ya creada para unirte al instante sin escribir la contraseña.
                </p>

                <div className="relative overflow-hidden rounded-2xl border border-[#2C352F] bg-[#0C0E0D] aspect-square max-h-[270px] w-full flex items-center justify-center">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className={`w-full h-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
                  />
                  {cameraActive ? (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-44 h-44 rounded-2xl border-2 border-amber-400/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
                    </div>
                  ) : (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-xs text-[#848F87]">
                      <Camera className="w-7 h-7 text-amber-400/80 mb-2" />
                      <span>{scanStatus || 'Cámara en espera'}</span>
                    </div>
                  )}
                </div>

                {scanStatus && cameraActive && (
                  <p className="text-xs text-amber-300 text-center">{scanStatus}</p>
                )}

                {error && <p className="text-xs text-red-400 text-center">{error}</p>}

                <input
                  ref={qrFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleQrImageChange}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={handlePickQrImage}
                  className="w-full min-h-[44px] rounded-xl border border-[#2C352F] bg-[#171B18] text-xs font-semibold text-[#F2F4F2] hover:border-amber-500/60 transition-colors flex items-center justify-center gap-2"
                >
                  <ImageUp className="w-4 h-4 text-amber-400" />
                  <span>Elegir imagen con QR</span>
                </button>
              </div>
            ) : (
              <>
                <p className="text-xs text-[#949E97] leading-relaxed">
                  Crea una sala privada o ingresa el nombre corto y contraseña de una existente. Queda oculta para todos y solo funciona mientras haya nodos conectados.
                </p>

                <form onSubmit={handleSubmit} className="space-y-3">
                  <div>
                    <label className="block text-xs text-[#949E97] mb-1">
                      Nombre corto (máx. 16 caracteres)
                    </label>
                    <input
                      type="text"
                      maxLength={16}
                      value={shortName}
                      onChange={(e) => setShortName(e.target.value)}
                      placeholder="Ej. Delta-9"
                      className="w-full min-h-[44px] rounded-xl border border-[#2C352F] bg-[#0C0E0D] px-3.5 text-sm text-[#F2F4F2] placeholder:text-[#667069] focus:outline-none focus:border-emerald-500"
                      autoFocus
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-[#949E97] mb-1">
                      Contraseña de cifrado
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#6B756E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Mínimo 4 caracteres"
                        className="w-full min-h-[44px] rounded-xl border border-[#2C352F] bg-[#0C0E0D] pl-10 pr-3.5 text-sm text-[#F2F4F2] placeholder:text-[#667069] focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>

                  {error && <p className="text-xs text-red-400">{error}</p>}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[48px] rounded-xl bg-emerald-500 text-[#0C0E0D] text-sm font-bold hover:bg-emerald-400 active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{submitting ? 'Cifrando...' : 'Crear / Entrar y Generar QR'}</span>
                  </button>
                </form>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};

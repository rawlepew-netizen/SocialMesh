import React, {useEffect} from 'react';
import {AlertTriangle, ArrowLeft, ShieldAlert} from 'lucide-react';
import type {DecodedMessage} from '../hooks/useMeshNetwork';

interface EphemeralPushOverlayProps {
  push: DecodedMessage | null;
  selfCallsign: string;
  onDismiss: (packetId: string) => void;
}

const AMBER_PUSH_MS = 7000;
const PHOTO_PUSH_MS = 8500;

export const EphemeralPushOverlay: React.FC<EphemeralPushOverlayProps> = ({
  push,
  selfCallsign,
  onDismiss,
}) => {
  useEffect(() => {
    if (!push) return;
    const duration = push.packet.kind === 'amber' ? AMBER_PUSH_MS : PHOTO_PUSH_MS;
    const timer = setTimeout(() => {
      onDismiss(push.packet.id);
    }, duration);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss(push.packet.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [push, onDismiss]);

  if (!push) return null;

  const {packet} = push;

  if (packet.kind === 'amber') {
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="Alerta urgente"
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm select-none"
      >
        <div className="w-full max-w-lg rounded-3xl border-2 border-orange-300/80 bg-gradient-to-br from-orange-600 via-red-600 to-red-800 p-6 sm:p-8 shadow-2xl text-white space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-black/25 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6 text-orange-100" />
              </div>
              <div className="min-w-0">
                <div className="font-display text-xs font-bold tracking-[0.2em] uppercase text-orange-100">
                  Alerta Urgente
                </div>
                <div className="text-sm font-semibold text-white/95 truncate">
                  {packet.senderCallsign}
                </div>
              </div>
            </div>
          </div>

          <p className="text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight break-words text-white">
            {push.text}
          </p>

          <button
            type="button"
            onClick={() => onDismiss(packet.id)}
            className="w-full min-h-[52px] px-5 rounded-2xl bg-[#0C0E0D] text-white font-display text-sm font-bold tracking-wider uppercase flex items-center justify-center gap-2 hover:bg-black/90 active:scale-[0.98] transition-all"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Regresar</span>
          </button>
        </div>
      </div>
    );
  }

  if (packet.kind === 'photo') {
    const imgSrc =
      push.mediaBase64 && push.mimeType
        ? `data:${push.mimeType};base64,${push.mediaBase64}`
        : null;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Foto efímera"
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected fixed inset-0 z-50 flex flex-col justify-between bg-[#090B0A]/95 p-4 sm:p-6 backdrop-blur-sm select-none"
      >
        <div className="max-w-3xl w-full mx-auto flex items-center justify-between gap-3 pt-1">
          <div className="min-w-0">
            <div className="font-display text-xs font-bold tracking-wider uppercase text-amber-400">
              Foto Push · 1 Vista
            </div>
            <div className="text-sm font-semibold text-[#F2F4F2] truncate">
              {packet.senderCallsign}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onDismiss(packet.id)}
            className="min-h-[44px] px-4 rounded-xl bg-amber-500 text-[#0C0E0D] font-display text-xs font-bold tracking-wider uppercase flex items-center gap-1.5 hover:bg-amber-400 active:scale-[0.98] transition-all shrink-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Regresar</span>
          </button>
        </div>

        <div className="flex-1 flex items-center justify-center my-3 overflow-hidden">
          {imgSrc ? (
            <div className="relative max-w-3xl w-full flex items-center justify-center rounded-2xl overflow-hidden border border-[#2C352F] bg-[#0C0E0D]">
              <img
                src={imgSrc}
                alt="Foto efímera"
                draggable={false}
                className="w-full max-h-[72vh] object-contain"
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between px-3 py-2 bg-gradient-to-t from-black/75 to-transparent">
                <span className="text-[10px] font-mono text-white/75 tracking-wider">
                  PROHIBIDA CAPTURA · {selfCallsign}
                </span>
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400/80" />
              </div>
            </div>
          ) : (
            <div className="text-sm text-red-300">
              No se pudo descifrar la imagen en esta banda.
            </div>
          )}
        </div>

        <div className="max-w-3xl w-full mx-auto pb-1">
          <button
            type="button"
            onClick={() => onDismiss(packet.id)}
            className="w-full min-h-[50px] rounded-2xl border border-[#2C352F] bg-[#161A18] text-[#F2F4F2] font-display text-sm font-bold tracking-wider uppercase flex items-center justify-center gap-2 hover:border-amber-500/60 active:scale-[0.98] transition-all"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Regresar</span>
          </button>
        </div>
      </div>
    );
  }

  return null;
};

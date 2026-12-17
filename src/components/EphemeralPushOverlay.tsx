import React, {useEffect} from 'react';
import {MapPin, X, Zap} from 'lucide-react';
import type {DecodedMessage} from '../hooks/useMeshNetwork';

interface EphemeralPushOverlayProps {
  push: DecodedMessage | null;
  selfCallsign: string;
  onDismiss: (packetId: string) => void;
  onGoToFlashMap?: (flashId: string) => void;
}

const PUSH_AUTO_CLOSE_MS = 10_000;

export const EphemeralPushOverlay: React.FC<EphemeralPushOverlayProps> = ({
  push,
  selfCallsign,
  onDismiss,
  onGoToFlashMap,
}) => {
  useEffect(() => {
    if (!push) return;
    const packetId = push.packet.id;
    const timer = setTimeout(() => {
      onDismiss(packetId);
    }, PUSH_AUTO_CLOSE_MS);

    const onKeyDown = () => {
      onDismiss(packetId);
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
    const hasWaypoint = Boolean(push.flash);
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="Alert Flash"
        onClick={() => onDismiss(packet.id)}
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected fixed inset-0 z-50 flex items-center justify-center bg-[#06030E]/88 p-4 backdrop-blur-sm select-none cursor-pointer"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-lg rounded-3xl border-2 border-[#3B82F6] bg-gradient-to-br from-[#0F2461] via-[#1B0B3B] to-[#081938] p-6 sm:p-8 shadow-[0_0_56px_rgba(37,99,235,0.48)] text-white space-y-5 cursor-default"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono font-bold uppercase tracking-wider text-[#93C5FD]">
              <Zap className="w-4 h-4 text-[#60A5FA]" />
              <span>Alert Flash · 30s</span>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(packet.id)}
              aria-label="Cerrar Alert Flash"
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight break-words text-white">
            {push.text}
          </p>

          <div className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            {hasWaypoint && onGoToFlashMap && (
              <button
                type="button"
                onClick={() => {
                  onDismiss(packet.id);
                  onGoToFlashMap(packet.id);
                }}
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#2563EB] border border-[#60A5FA]/70 text-white font-display text-sm font-extrabold shadow-[0_6px_20px_rgba(37,99,235,0.45)] flex items-center justify-center gap-2 cursor-pointer"
              >
                <MapPin className="w-4 h-4 shrink-0" />
                <span>Ir al punto en mapa</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(packet.id)}
              className="min-h-[46px] px-4 rounded-xl border border-white/20 bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
            >
              Cerrar
            </button>
          </div>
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
        onClick={() => onDismiss(packet.id)}
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected fixed inset-0 z-50 flex flex-col justify-between bg-[#06030E]/95 p-4 sm:p-6 backdrop-blur-sm select-none cursor-pointer"
      >
        <div className="max-w-3xl w-full mx-auto flex items-center justify-between gap-3 pt-1">
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#F7F4FF] truncate">
              {packet.senderCallsign}
            </div>
          </div>
        </div>

        <div className="flex-1 flex items-center justify-center my-3 overflow-hidden">
          {imgSrc ? (
            <div className="relative max-w-3xl w-full flex items-center justify-center rounded-2xl overflow-hidden border border-[#3B2878] bg-[#0B061A]">
              <img
                src={imgSrc}
                alt="Foto efímera"
                draggable={false}
                className="w-full max-h-[78vh] object-contain"
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between px-3 py-2 bg-gradient-to-t from-black/75 to-transparent">
                <span className="text-[10px] font-mono text-white/75 tracking-wider">
                  {selfCallsign}
                </span>
                <span className="text-[10px] font-mono text-[#00E5FF]">Solo 1 vista</span>
              </div>
            </div>
          ) : (
            <div className="text-sm text-[#FF7A87]">
              No se pudo descifrar la imagen en esta banda.
            </div>
          )}
        </div>
      </div>
    );
  }

  return null;
};

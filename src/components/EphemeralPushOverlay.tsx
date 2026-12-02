import React, {useEffect} from 'react';
import {AlertTriangle, ShieldAlert} from 'lucide-react';
import type {DecodedMessage} from '../hooks/useMeshNetwork';

interface EphemeralPushOverlayProps {
  push: DecodedMessage | null;
  selfCallsign: string;
  onDismiss: (packetId: string) => void;
}

const PUSH_AUTO_CLOSE_MS = 10_000;

export const EphemeralPushOverlay: React.FC<EphemeralPushOverlayProps> = ({
  push,
  selfCallsign,
  onDismiss,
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
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="Alerta urgente"
        onClick={() => onDismiss(packet.id)}
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm select-none cursor-pointer"
      >
        <div className="w-full max-w-lg rounded-3xl border-2 border-red-400/90 bg-gradient-to-br from-red-700 via-red-800 to-red-950 p-6 sm:p-8 shadow-2xl text-white space-y-6">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-red-100/95 truncate">
              {packet.senderCallsign}
            </div>
          </div>

          <p className="text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight break-words text-white">
            {push.text}
          </p>

          <div className="pt-2 flex items-center justify-center">
            <div className="w-16 h-16 rounded-2xl bg-red-950/70 border border-red-300/60 flex items-center justify-center shadow-inner">
              <AlertTriangle className="w-10 h-10 text-red-200 stroke-[2.4]" />
            </div>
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
        className="shield-protected fixed inset-0 z-50 flex flex-col justify-between bg-[#090B0A]/95 p-4 sm:p-6 backdrop-blur-sm select-none cursor-pointer"
      >
        <div className="max-w-3xl w-full mx-auto flex items-center justify-between gap-3 pt-1">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#F2F4F2] truncate">
              {packet.senderCallsign}
            </div>
          </div>
        </div>

        <div className="flex-1 flex items-center justify-center my-3 overflow-hidden">
          {imgSrc ? (
            <div className="relative max-w-3xl w-full flex items-center justify-center rounded-2xl overflow-hidden border border-[#2C352F] bg-[#0C0E0D]">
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
                <ShieldAlert className="w-3.5 h-3.5 text-red-400/80" />
              </div>
            </div>
          ) : (
            <div className="text-sm text-red-300">
              No se pudo descifrar la imagen en esta banda.
            </div>
          )}
        </div>
      </div>
    );
  }

  return null;
};

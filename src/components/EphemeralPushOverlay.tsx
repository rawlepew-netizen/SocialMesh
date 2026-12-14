import React, {useEffect} from 'react';
import {Zap} from 'lucide-react';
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
        aria-label="Zumbido rápido"
        onClick={() => onDismiss(packet.id)}
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected fixed inset-0 z-50 flex items-center justify-center bg-[#06030E]/88 p-4 backdrop-blur-sm select-none cursor-pointer"
      >
        <div className="w-full max-w-lg rounded-3xl border-2 border-[#FF2E97] bg-gradient-to-br from-[#3D0D3B] via-[#210935] to-[#3B170A] p-6 sm:p-8 shadow-[0_0_56px_rgba(255,46,151,0.45)] text-white space-y-6">
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#FFAED6] truncate">
              {packet.senderCallsign}
            </div>
          </div>

          <p className="text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight break-words text-white">
            {push.text}
          </p>

          <div className="pt-2 flex items-center justify-center">
            <div className="w-16 h-16 rounded-2xl bg-[#FF2E97]/20 border border-[#FF9F2E]/75 flex items-center justify-center shadow-[0_0_24px_rgba(255,159,46,0.35)]">
              <Zap className="w-9 h-9 text-[#FFBE4F] stroke-[2.4]" />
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

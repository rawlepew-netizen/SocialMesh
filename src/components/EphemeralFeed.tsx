import React, {useState} from 'react';
import {AlertTriangle, Eye, Lock, Play, ShieldAlert, Volume2} from 'lucide-react';
import type {DecodedMessage} from '../hooks/useMeshNetwork';
import type {BandSpec} from '../lib/bands';

interface EphemeralFeedProps {
  band: BandSpec;
  messages: DecodedMessage[];
  selfDeviceId: string;
  selfCallsign: string;
  playingPacketId: string | null;
  isVibrationOnly: boolean;
  onReplayVoice: (msg: DecodedMessage) => void;
}

function formatDuration(ms?: number): string {
  const totalSec = Math.max(1, Math.round((ms ?? 1000) / 1000));
  const m = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, '0');
  const s = (totalSec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export const EphemeralFeed: React.FC<EphemeralFeedProps> = ({
  band,
  messages,
  selfDeviceId,
  selfCallsign,
  playingPacketId,
  isVibrationOnly,
  onReplayVoice,
}) => {
  const [revealedPhotoId, setRevealedPhotoId] = useState<string | null>(null);

  if (messages.length === 0) {
    return (
      <div
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected flex-1 min-h-[240px] flex flex-col items-center justify-center text-center px-6 py-10"
      >
        <div className="w-12 h-12 rounded-2xl border border-[#262D28] bg-[#161A18] flex items-center justify-center mb-3">
          {band.encrypted ? (
            <Lock className="w-5 h-5 text-emerald-400" />
          ) : (
            <Volume2 className="w-5 h-5 text-amber-400" />
          )}
        </div>
        <h3 className="font-display text-base font-semibold tracking-wide uppercase text-[#F2F4F2]">
          {band.name} · {band.codename}
        </h3>
        <p className="mt-1.5 max-w-sm text-xs text-[#949E97] leading-relaxed">
          Sin transmisiones activas. Todo mensaje de voz, foto cifrada o zumbido Amber existe solo en memoria RAM y se borra automáticamente sin tocar la nube.
        </p>
      </div>
    );
  }

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className="shield-protected flex-1 min-h-[240px] max-h-[420px] lg:max-h-[460px] overflow-y-auto px-4 py-3 space-y-2.5"
    >
      {messages.map((msg) => {
        const {packet} = msg;
        const isSelf = packet.senderDeviceId === selfDeviceId;
        const isPlaying = playingPacketId === packet.id;

        if (packet.kind === 'amber') {
          return (
            <article
              key={packet.id}
              className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-amber-400 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Alerta Amber · {packet.senderCallsign}
                    {isSelf ? ' (Tú)' : ''}
                  </span>
                </div>
              </div>
              <p className="text-sm font-medium text-[#F2F4F2] leading-snug break-words">
                {msg.text}
              </p>
              <div className="text-[11px] font-mono tabular-nums text-[#949E97]">
                {packet.hops} {packet.hops === 1 ? 'salto mesh' : 'saltos mesh'} ·{' '}
                {packet.encrypted ? 'Cifrado por banda' : 'Abierto'}
              </div>
            </article>
          );
        }

        if (packet.kind === 'photo') {
          const isRevealed = revealedPhotoId === packet.id;
          const imgSrc =
            msg.mediaBase64 && msg.mimeType
              ? `data:${msg.mimeType};base64,${msg.mediaBase64}`
              : null;

          return (
            <article
              key={packet.id}
              className={`rounded-xl border p-3.5 space-y-2.5 ${
                isSelf
                  ? 'border-[#2D3630] bg-[#181D1A]'
                  : 'border-[#242B26] bg-[#141816]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#F2F4F2] truncate">
                  {packet.senderCallsign}
                  {isSelf ? ' (Tú)' : ''} · Foto cifrada
                </span>
              </div>

              {imgSrc ? (
                <div
                  onPointerDown={() => setRevealedPhotoId(packet.id)}
                  onPointerUp={() => setRevealedPhotoId(null)}
                  onPointerLeave={() => setRevealedPhotoId(null)}
                  onPointerCancel={() => setRevealedPhotoId(null)}
                  className="relative overflow-hidden rounded-xl border border-[#262D28] bg-[#0C0E0D] select-none touch-none cursor-pointer"
                >
                  <img
                    src={imgSrc}
                    alt="Foto efímera cifrada"
                    draggable={false}
                    className={`w-full max-h-60 object-cover transition-all duration-150 ${
                      isRevealed ? 'blur-0 scale-100 opacity-100' : 'blur-2xl scale-105 opacity-25'
                    }`}
                  />

                  {!isRevealed ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-[#0C0E0D]/55">
                      <Eye className="w-5 h-5 text-amber-400 mb-1.5" />
                      <span className="text-xs font-semibold text-[#F2F4F2]">
                        Mantén pulsado para revelar foto
                      </span>
                      <span className="mt-0.5 text-[11px] text-[#949E97]">
                        Se oculta al soltar · Anti-captura activo
                      </span>
                    </div>
                  ) : (
                    <div className="pointer-events-none absolute inset-0 flex items-end justify-between p-2.5 bg-gradient-to-t from-black/70 via-transparent to-transparent">
                      <span className="text-[10px] font-mono text-white/75 tracking-wider">
                        PROHIBIDA CAPTURA · {selfCallsign}
                      </span>
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-400/80" />
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-red-400">
                  No se pudo descifrar la imagen en esta banda.
                </div>
              )}

              <div className="text-[11px] font-mono tabular-nums text-[#848F87]">
                {packet.hops} {packet.hops === 1 ? 'salto mesh' : 'saltos mesh'} ·{' '}
                {packet.encrypted ? 'AES-256-GCM · Sin EXIF' : 'Canal Público · Sin EXIF'}
              </div>
            </article>
          );
        }

        // Voice Walkie-Talkie message
        return (
          <article
            key={packet.id}
            className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
              isPlaying
                ? 'border-emerald-500/70 bg-emerald-500/10'
                : isSelf
                  ? 'border-[#2D3630] bg-[#181D1A]'
                  : 'border-[#242B26] bg-[#141816]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                disabled={isVibrationOnly || !msg.mediaBase64}
                onClick={() => onReplayVoice(msg)}
                aria-label={`Reproducir voz de ${packet.senderCallsign}`}
                className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                  isPlaying
                    ? 'bg-emerald-500 text-[#0C0E0D]'
                    : 'bg-[#0C0E0D] border border-[#2C352F] text-[#F2F4F2] hover:border-emerald-500/60'
                } disabled:opacity-40`}
              >
                {isPlaying ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4 ml-0.5" />
                )}
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-medium text-[#F2F4F2]">
                  <span className="truncate">
                    {packet.senderCallsign}
                    {isSelf ? ' (Tú)' : ''}
                  </span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#848F87] truncate">
                  Voz {formatDuration(packet.durationMs)} · {packet.hops}{' '}
                  {packet.hops === 1 ? 'salto' : 'saltos'} ·{' '}
                  {packet.encrypted ? 'Cifrado' : 'Pública'}
                </div>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
};

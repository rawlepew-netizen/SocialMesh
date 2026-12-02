import React from 'react';
import {Check, CheckCheck, Lock, Radio, Volume2} from 'lucide-react';
import type {DecodedMessage} from '../hooks/useMeshNetwork';
import type {BandSpec} from '../lib/bands';

interface EphemeralFeedProps {
  band: BandSpec;
  messages: DecodedMessage[];
  selfDeviceId: string;
  playingPacketId: string | null;
  ackedPacketIds: Set<string>;
  isVibrationOnly: boolean;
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
  playingPacketId,
  ackedPacketIds,
  isVibrationOnly,
}) => {
  const voiceMessages = messages.filter((m) => m.packet.kind === 'voice');

  if (voiceMessages.length === 0) {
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
          Sin transmisiones activas. La voz suena una sola vez, las fotos y alertas aparecen en push temporal y todo se borra de la RAM sin tocar la nube.
        </p>
      </div>
    );
  }

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className="shield-protected flex-1 min-h-[240px] max-h-[420px] lg:max-h-[460px] overflow-y-auto px-4 py-3 space-y-2.5"
    >
      {voiceMessages.map((msg) => {
        const {packet} = msg;
        const isSelf = packet.senderDeviceId === selfDeviceId;
        const isPlaying = playingPacketId === packet.id;
        const isAcked = isSelf && ackedPacketIds.has(packet.id);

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
              <div
                className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center shrink-0 ${
                  isPlaying
                    ? 'bg-emerald-500 text-[#0C0E0D]'
                    : 'bg-[#0C0E0D] border border-[#2C352F] text-[#949E97]'
                }`}
              >
                {isPlaying ? (
                  <Volume2 className="w-4 h-4" />
                ) : isSelf ? (
                  isAcked ? (
                    <CheckCheck className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Check className="w-4 h-4 text-[#949E97]" />
                  )
                ) : (
                  <Radio className="w-4 h-4 text-amber-400" />
                )}
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-medium text-[#F2F4F2]">
                  <span className="truncate">
                    {packet.senderCallsign}
                    {isSelf ? ' (Tú)' : ''}
                  </span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#848F87] truncate">
                  {isSelf
                    ? isAcked
                      ? `Confirmado en malla (${formatDuration(packet.durationMs)})`
                      : `Enviado (${formatDuration(packet.durationMs)}) · Solo 1 uso`
                    : isPlaying
                      ? `Reproduciendo en vivo (${formatDuration(packet.durationMs)})`
                      : isVibrationOnly
                        ? 'Recibido en vibración · 1 uso'
                        : `En cola (${formatDuration(packet.durationMs)}) · 1 sola reproducción`}
                </div>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
};

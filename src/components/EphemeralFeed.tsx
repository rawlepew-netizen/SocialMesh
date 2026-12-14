import React, {useEffect, useRef} from 'react';
import {
  Check,
  CheckCheck,
  Lock,
  MessageCircle,
  Radar,
  Radio,
  UserPlus,
  Volume2,
} from 'lucide-react';
import type {DecodedMessage} from '../hooks/useMeshNetwork';
import type {BandSpec} from '../lib/bands';
import {getPeerColor} from '../lib/peerColors';
import {getGenderSpec, type UserGender} from '../lib/socialSpots';

interface EphemeralFeedProps {
  band: BandSpec;
  messages: DecodedMessage[];
  selfDeviceId: string;
  playingPacketId: string | null;
  ackedPacketIds: Set<string>;
  isVibrationOnly: boolean;
  isRadioOffline: boolean;
  peerGenders: Record<string, UserGender>;
  linkedPeerIds: string[];
  outgoingRadarTargetIds: string[];
  onRequestRadarLink: (deviceId: string) => Promise<void>;
  onOpenRadarPeer: (deviceId: string) => void;
}

function formatDuration(ms?: number): string {
  const totalSec = Math.max(1, Math.round((ms ?? 1000) / 1000));
  const m = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, '0');
  const s = (totalSec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function formatClockTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  } catch {
    return '';
  }
}

export const EphemeralFeed: React.FC<EphemeralFeedProps> = ({
  band,
  messages,
  selfDeviceId,
  playingPacketId,
  ackedPacketIds,
  isVibrationOnly,
  isRadioOffline,
  peerGenders,
  linkedPeerIds,
  outgoingRadarTargetIds,
  onRequestRadarLink,
  onOpenRadarPeer,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const feedItems = messages.filter(
    (m) => m.packet.kind === 'voice' || m.packet.kind === 'chat'
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({top: el.scrollHeight, behavior: 'smooth'});
  }, [feedItems.length]);

  const linkedSet = new Set(linkedPeerIds);
  const outgoingSet = new Set(outgoingRadarTargetIds);

  const renderEncounterAction = (senderId: string) => {
    const isLinked = linkedSet.has(senderId);
    const isPending = outgoingSet.has(senderId);

    if (isLinked) {
      return (
        <button
          type="button"
          onClick={() => onOpenRadarPeer(senderId)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#BFFF00]/18 border border-[#BFFF00]/65 text-[#BFFF00] hover:bg-[#BFFF00]/28 text-[10px] font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Radar className="w-3 h-3 shrink-0" />
          <span>Ver radar</span>
        </button>
      );
    }

    if (isPending) {
      return (
        <span className="text-[10px] font-mono text-[#00E5FF] whitespace-nowrap shrink-0">
          Pendiente…
        </span>
      );
    }

    return (
      <button
        type="button"
        disabled={isRadioOffline}
        onClick={() => void onRequestRadarLink(senderId)}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FF2E97]/15 border border-[#FF2E97]/50 text-[#FF7EC1] hover:bg-[#FF2E97]/28 hover:text-white text-[10px] font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <UserPlus className="w-3 h-3 shrink-0" />
        <span>Encuentro</span>
      </button>
    );
  };

  if (feedItems.length === 0) {
    return (
      <div
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected flex-1 min-h-[210px] flex flex-col items-center justify-center text-center px-6 py-8 bg-[#0B061A]"
      >
        <div className="w-12 h-12 rounded-2xl border border-[#342366] bg-[#160E2E] shadow-[0_0_24px_rgba(255,46,151,0.18)] flex items-center justify-center mb-3">
          {band.encrypted ? (
            <Lock className="w-5 h-5 text-[#BFFF00]" />
          ) : (
            <MessageCircle className="w-5 h-5 text-[#FF2E97]" />
          )}
        </div>
        <h3 className="font-display text-base font-bold tracking-tight text-[#F7F4FF]">
          {band.name} · {band.codename}
        </h3>
        <p className="mt-1.5 max-w-sm text-xs text-[#BDB2DC] leading-relaxed">
          Escribe un mensaje rápido o mantén PTT para hablar. Desde cualquier mensaje puedes enviar
          una invitación de encuentro para abrir el radar mutuo.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onContextMenu={(e) => e.preventDefault()}
      className="shield-protected flex-1 min-h-[210px] max-h-[370px] lg:max-h-[410px] overflow-y-auto px-4 py-3.5 space-y-2.5 bg-[#0B061A]"
    >
      {feedItems.map((msg) => {
        const {packet} = msg;
        const isSelf = packet.senderDeviceId === selfDeviceId;
        const peerColor = getPeerColor(packet.senderDeviceId);
        const genderSpec = !isSelf ? getGenderSpec(peerGenders[packet.senderDeviceId]) : null;

        if (packet.kind === 'chat') {
          const body = msg.decryptionFailed
            ? 'Mensaje cifrado con otra clave.'
            : (msg.text ?? '').trim();
          if (!body) return null;

          return (
            <div
              key={packet.id}
              className={`flex ${isSelf ? 'justify-end' : 'justify-start'}`}
            >
              <article
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 ${
                  isSelf
                    ? 'bg-gradient-to-br from-[#7C3AED] to-[#6324D4] text-white rounded-br-sm shadow-[0_6px_18px_rgba(124,58,237,0.3)]'
                    : 'bg-[#180F33] border border-[#30205C] text-[#F7F4FF] rounded-bl-sm'
                }`}
              >
                {!isSelf && (
                  <div className="flex items-center justify-between gap-2.5 mb-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        style={{
                          backgroundColor: peerColor.neon,
                          boxShadow: `0 0 8px ${peerColor.neon}`,
                        }}
                        className="w-2 h-2 rounded-full shrink-0"
                      />
                      <span
                        style={{color: peerColor.neon}}
                        className="text-[11px] font-extrabold truncate"
                      >
                        {packet.senderCallsign}
                      </span>
                      {genderSpec && (
                        <span
                          style={{color: genderSpec.accent}}
                          className="text-[10px] font-semibold opacity-90 shrink-0"
                        >
                          · {genderSpec.label}
                        </span>
                      )}
                    </div>
                    {renderEncounterAction(packet.senderDeviceId)}
                  </div>
                )}
                <p className="text-sm leading-snug whitespace-pre-wrap break-words">{body}</p>
                <div
                  className={`mt-1 text-[10px] font-mono tabular-nums text-right ${
                    isSelf ? 'text-white/75' : 'text-[#9689BE]'
                  }`}
                >
                  {formatClockTime(packet.createdAt)}
                </div>
              </article>
            </div>
          );
        }

        // Ephemeral 1-use voice transmission
        const isPlaying = playingPacketId === packet.id;
        const isAcked = isSelf && ackedPacketIds.has(packet.id);

        return (
          <article
            key={packet.id}
            className={`rounded-xl border p-3 flex items-center justify-between gap-2.5 transition-colors ${
              isPlaying
                ? 'border-[#BFFF00] bg-[#1C2A12] shadow-[0_0_20px_rgba(191,255,0,0.16)]'
                : isSelf
                  ? 'border-[#5B35B5] bg-[#1E1340]'
                  : 'border-[#30205C] bg-[#180F33]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div
                className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center shrink-0 ${
                  isPlaying
                    ? 'bg-[#BFFF00] text-[#080412]'
                    : isSelf
                      ? 'bg-[#7C3AED] text-white'
                      : 'bg-[#FF2E97]/18 border border-[#FF2E97]/55 text-[#FF5CAE]'
                }`}
              >
                {isPlaying ? (
                  <Volume2 className="w-4 h-4" />
                ) : isSelf ? (
                  isAcked ? (
                    <CheckCheck className="w-4 h-4 text-[#BFFF00]" />
                  ) : (
                    <Check className="w-4 h-4 text-white/85" />
                  )
                ) : (
                  <Radio className="w-4 h-4" />
                )}
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-bold text-[#F7F4FF]">
                  {!isSelf && (
                    <span
                      style={{
                        backgroundColor: peerColor.neon,
                        boxShadow: `0 0 8px ${peerColor.neon}`,
                      }}
                      className="w-2 h-2 rounded-full shrink-0"
                    />
                  )}
                  <span
                    style={!isSelf ? {color: peerColor.neon} : undefined}
                    className="truncate"
                  >
                    {packet.senderCallsign}
                    {isSelf ? ' (Tú)' : ''}
                  </span>
                  {genderSpec && (
                    <span
                      style={{color: genderSpec.accent}}
                      className="text-[10px] font-semibold opacity-90 shrink-0"
                    >
                      · {genderSpec.label}
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#BDB2DC] truncate">
                  {isSelf
                    ? isAcked
                      ? `Confirmado en malla (${formatDuration(packet.durationMs)})`
                      : `Enviado (${formatDuration(packet.durationMs)}) · Solo 1 uso`
                    : isPlaying
                      ? `Reproduciendo en vivo (${formatDuration(packet.durationMs)})`
                      : isVibrationOnly
                        ? 'Recibido en vibración · 1 uso'
                        : `En cola (${formatDuration(packet.durationMs)}) · 1 uso`}
                </div>
              </div>
            </div>

            {!isSelf && renderEncounterAction(packet.senderDeviceId)}
          </article>
        );
      })}
    </div>
  );
};

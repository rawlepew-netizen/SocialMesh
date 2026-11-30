import React, {useEffect, useState} from 'react';
import {AlertTriangle, ArrowLeft, BookmarkPlus, MapPin, Navigation, ShieldAlert} from 'lucide-react';
import type {DecodedMessage} from '../hooks/useMeshNetwork';
import type {SharedWaypointPayload} from '../lib/bands';
import type {NativeGnssFix} from '../lib/nativeMeshBridge';
import {bearingDegrees, formatCardinal, formatDistance, haversineMeters} from '../lib/offlineTopoEngine';

interface EphemeralPushOverlayProps {
  push: DecodedMessage | null;
  selfCallsign: string;
  bandName?: string;
  currentFix?: NativeGnssFix | null;
  onDismiss: (packetId: string) => void;
  onSaveWaypoint?: (wp: SharedWaypointPayload) => {ok: boolean; error?: string};
  onSaveAndFollowWaypoint?: (wp: SharedWaypointPayload) => {ok: boolean; error?: string};
  onFollowOnlyWaypoint?: (wp: SharedWaypointPayload) => void;
}

const AMBER_PUSH_MS = 7000;
const WAYPOINT_PUSH_MS = 28000;
const PHOTO_PUSH_MS = 8500;

export const EphemeralPushOverlay: React.FC<EphemeralPushOverlayProps> = ({
  push,
  selfCallsign,
  bandName,
  currentFix,
  onDismiss,
  onSaveWaypoint,
  onSaveAndFollowWaypoint,
  onFollowOnlyWaypoint,
}) => {
  const [wpActionFeedback, setWpActionFeedback] = useState<string | null>(null);

  useEffect(() => {
    setWpActionFeedback(null);
  }, [push?.packet.id]);

  useEffect(() => {
    if (!push) return;
    const duration =
      push.packet.kind === 'amber'
        ? push.waypoint
          ? WAYPOINT_PUSH_MS
          : AMBER_PUSH_MS
        : PHOTO_PUSH_MS;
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

  if (packet.kind === 'amber' && push.waypoint) {
    const wp = push.waypoint;
    const dist = currentFix ? haversineMeters(currentFix.lat, currentFix.lon, wp.lat, wp.lon) : null;
    const brg = currentFix ? bearingDegrees(currentFix.lat, currentFix.lon, wp.lat, wp.lon) : null;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Waypoint compartido por mesh"
        onContextMenu={(e) => e.preventDefault()}
        className="shield-protected fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm select-none"
      >
        <div className="w-full max-w-lg rounded-3xl border-2 border-emerald-400/70 bg-[#121814] p-6 shadow-2xl text-[#F2F4F2] space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
                <MapPin className="w-6 h-6 text-emerald-400" />
              </div>
              <div className="min-w-0">
                <div className="font-display text-xs font-bold tracking-[0.18em] uppercase text-emerald-400">
                  Acceso Directo · Waypoint Mesh
                </div>
                <div className="text-sm font-semibold text-[#F2F4F2] truncate">
                  De: {packet.senderCallsign}
                  {bandName ? ` · ${bandName}` : ''}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#28332B] bg-[#0B0E0C] p-4 space-y-1.5">
            <div className="text-xl font-bold text-amber-300 truncate">{wp.name}</div>
            <div className="text-xs font-mono tabular-nums text-[#C4CCC6]">
              {wp.lat.toFixed(5)}, {wp.lon.toFixed(5)}
              {typeof wp.alt === 'number' ? ` · ${Math.round(wp.alt)} m` : ''}
            </div>
            {dist !== null && brg !== null && (
              <div className="text-xs font-mono tabular-nums text-emerald-400 pt-0.5">
                A {formatDistance(dist)} · Rumbo {Math.round(brg)}° {formatCardinal(brg)}
              </div>
            )}
          </div>

          {wpActionFeedback && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-xs text-amber-200">
              {wpActionFeedback}
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => {
                if (!onSaveAndFollowWaypoint) return;
                const res = onSaveAndFollowWaypoint(wp);
                if (!res.ok) {
                  setWpActionFeedback(res.error ?? 'No se pudo guardar el waypoint.');
                  return;
                }
                onDismiss(packet.id);
              }}
              className="w-full min-h-[48px] px-4 rounded-2xl bg-emerald-500 text-[#090D0B] font-display text-sm font-bold tracking-wider uppercase flex items-center justify-center gap-2 hover:bg-emerald-400 active:scale-[0.98] transition-all"
            >
              <Navigation className="w-4 h-4 shrink-0" />
              <span>Guardar y Seguir Ruta</span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onFollowOnlyWaypoint?.(wp);
                  onDismiss(packet.id);
                }}
                className="min-h-[46px] px-4 rounded-2xl border border-amber-500/60 bg-amber-500/12 text-amber-300 font-display text-xs font-bold tracking-wider uppercase flex items-center justify-center gap-2 hover:bg-amber-500/20 active:scale-[0.98] transition-all"
              >
                <Navigation className="w-4 h-4 shrink-0" />
                <span>Solo Seguir Ruta</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!onSaveWaypoint) return;
                  const res = onSaveWaypoint(wp);
                  if (!res.ok) {
                    setWpActionFeedback(res.error ?? 'Límite de waypoints alcanzado.');
                    return;
                  }
                  setWpActionFeedback('Guardado en tu lista de waypoints.');
                  setTimeout(() => onDismiss(packet.id), 900);
                }}
                className="min-h-[46px] px-4 rounded-2xl border border-[#2E3931] bg-[#171C19] text-[#F2F4F2] font-display text-xs font-bold tracking-wider uppercase flex items-center justify-center gap-2 hover:border-emerald-500/50 active:scale-[0.98] transition-all"
              >
                <BookmarkPlus className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>Solo Guardar</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => onDismiss(packet.id)}
              className="w-full min-h-[44px] px-4 rounded-2xl border border-[#242B26] bg-[#0B0E0C] text-[#949E97] font-display text-xs font-bold tracking-wider uppercase flex items-center justify-center gap-2 hover:text-[#F2F4F2]"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>Cerrar</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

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

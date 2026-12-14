import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  BatteryCharging,
  Check,
  Compass,
  Flashlight,
  LogOut,
  Navigation2,
  Radar,
  RefreshCw,
  Vibrate,
  X,
} from 'lucide-react';
import type {BandSpec} from '../lib/bands';
import type {LinkedRadarPeer, RadarRequest} from '../hooks/useMeshNetwork';
import type {GpsStatus} from '../hooks/useTacticalNav';
import {assignDistinctPeerColors} from '../lib/peerColors';
import {haversineMeters} from '../lib/tacticalMap';
import {
  startNativeMorseTorchViaBridge,
  stopNativeMorseTorchViaBridge,
} from '../lib/nativeMeshBridge';

export interface RadarNavSnapshot {
  hasFix: boolean;
  gpsStatus: GpsStatus;
  lat: number;
  lng: number;
  accuracyM: number;
  hasHeading: boolean;
  headingDeg: number;
  retryGps: () => void;
}

interface FestivalRadarPanelProps {
  band: BandSpec;
  nav: RadarNavSnapshot;
  isRadioOffline: boolean;
  isBatterySaver: boolean;
  proximityVibeOn: boolean;
  onToggleProximityVibe: () => void;
  closestProximityM: number | null;
  incomingRadarRequests: RadarRequest[];
  linkedRadarPeers: LinkedRadarPeer[];
  selectedPeerId: string | null;
  onSelectPeerId: (deviceId: string | null) => void;
  onAcceptRadarRequest: (requestId: string) => Promise<void>;
  onRejectRadarRequest: (requestId: string) => Promise<void>;
  onUnlinkRadarPeer: (peerDeviceId: string) => Promise<void>;
  onStopAllRadarLinks: () => Promise<void>;
}

interface PlottedPeerHit {
  deviceId: string;
  x: number;
  y: number;
}

const RADAR_RANGES_M = [30, 60, 120, 250, 500, 1000, 2000, 5000];

function bearingDegrees(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = Math.PI / 180;
  const phi1 = lat1 * toRad;
  const phi2 = lat2 * toRad;
  const dLambda = (lng2 - lng1) * toRad;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function normalizeSignedDeg(deg: number): number {
  let d = (((deg + 180) % 360) + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

function cardinalLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

function formatMeters(meters: number): string {
  if (meters < 1000) return `${Math.max(1, Math.round(meters))} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

function estimateWalkMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / 72));
}

function describeTurnCue(
  distanceM: number,
  absBearingDeg: number,
  headingDeg: number,
  hasHeading: boolean
): string {
  if (distanceM <= 8) return '¡Ya están casi juntos!';
  if (!hasHeading) {
    return `Camina rumbo ${cardinalLabel(absBearingDeg)} (${Math.round(absBearingDeg)}°)`;
  }
  const rel = normalizeSignedDeg(absBearingDeg - headingDeg);
  const abs = Math.abs(rel);
  if (abs <= 22) return 'Camina derecho';
  if (abs <= 65) return rel > 0 ? 'Un poco a la derecha' : 'Un poco a la izquierda';
  if (abs <= 118) return rel > 0 ? 'Gira a la derecha' : 'Gira a la izquierda';
  if (abs <= 155) return rel > 0 ? 'Atrás a la derecha' : 'Atrás a la izquierda';
  return 'Date la vuelta';
}

function pickRadarRange(maxDistM: number): number {
  const desired = Math.max(24, maxDistM * 1.28);
  for (const r of RADAR_RANGES_M) {
    if (desired <= r) return r;
  }
  return RADAR_RANGES_M[RADAR_RANGES_M.length - 1];
}

function shortenLabel(name: string): string {
  return name.length > 13 ? `${name.slice(0, 12)}…` : name;
}

export const FestivalRadarPanel: React.FC<FestivalRadarPanelProps> = ({
  band,
  nav,
  isRadioOffline,
  isBatterySaver,
  proximityVibeOn,
  onToggleProximityVibe,
  closestProximityM,
  incomingRadarRequests,
  linkedRadarPeers,
  selectedPeerId,
  onSelectPeerId,
  onAcceptRadarRequest,
  onRejectRadarRequest,
  onUnlinkRadarPeer,
  onStopAllRadarLinks,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitsRef = useRef<PlottedPeerHit[]>([]);
  const smoothHeadingRef = useRef<number>(nav.headingDeg);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [compassRequested, setCompassRequested] = useState(false);
  const [beaconOn, setBeaconOn] = useState(false);
  const [beaconVisualFlash, setBeaconVisualFlash] = useState(false);

  useEffect(() => {
    if (!beaconOn) {
      setBeaconVisualFlash(false);
      void stopNativeMorseTorchViaBridge();
      return;
    }
    let cancelled = false;
    void startNativeMorseTorchViaBridge([140, 180, 140, 820], true).then((res) => {
      if (cancelled) return;
      if (!res.hardwareTorch) {
        setBeaconVisualFlash(true);
      }
    });
    const pulseTimer = setInterval(() => {
      setBeaconVisualFlash((v) => !v);
    }, 450);
    return () => {
      cancelled = true;
      clearInterval(pulseTimer);
      setBeaconVisualFlash(false);
      void stopNativeMorseTorchViaBridge();
    };
  }, [beaconOn]);

  const handleToggleBeacon = () => {
    setBeaconOn((prev) => !prev);
  };

  const handleExitRadar = () => {
    setBeaconOn(false);
    void stopNativeMorseTorchViaBridge();
    void onStopAllRadarLinks();
  };

  const canRequestIosCompass =
    typeof window !== 'undefined' &&
    typeof DeviceOrientationEvent !== 'undefined' &&
    'requestPermission' in DeviceOrientationEvent &&
    !nav.hasHeading &&
    !compassRequested;

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const allColorIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of linkedRadarPeers) ids.add(p.deviceId);
    for (const r of incomingRadarRequests) ids.add(r.fromDeviceId);
    return Array.from(ids);
  }, [incomingRadarRequests, linkedRadarPeers]);

  const peerColors = useMemo(() => assignDistinctPeerColors(allColorIds), [allColorIds]);

  const peerMetrics = useMemo(() => {
    const map: Record<string, {distanceM: number; bearingDeg: number; stale: boolean}> = {};
    for (const peer of linkedRadarPeers) {
      if (nav.hasFix && peer.hasPos && typeof peer.lat === 'number' && typeof peer.lng === 'number') {
        const distanceM = haversineMeters(nav.lat, nav.lng, peer.lat, peer.lng);
        const bearingDeg = bearingDegrees(nav.lat, nav.lng, peer.lat, peer.lng);
        const stale = typeof peer.updatedAt === 'number' ? nowMs - peer.updatedAt > 25_000 : false;
        map[peer.deviceId] = {distanceM, bearingDeg, stale};
      }
    }
    return map;
  }, [linkedRadarPeers, nav.hasFix, nav.lat, nav.lng, nowMs]);

  const maxDistanceM = useMemo(() => {
    let maxD = 0;
    for (const m of Object.values(peerMetrics)) {
      if (m.distanceM > maxD) maxD = m.distanceM;
    }
    return maxD;
  }, [peerMetrics]);

  const radarRangeM = useMemo(() => pickRadarRange(maxDistanceM), [maxDistanceM]);

  const activeSelectedPeer = useMemo(() => {
    if (linkedRadarPeers.length === 0) return null;
    if (selectedPeerId) {
      const found = linkedRadarPeers.find((p) => p.deviceId === selectedPeerId);
      if (found) return found;
    }
    return linkedRadarPeers[0];
  }, [linkedRadarPeers, selectedPeerId]);

  const drawStateRef = useRef({
    nav,
    linkedRadarPeers,
    peerColors,
    peerMetrics,
    radarRangeM,
    selectedId: activeSelectedPeer?.deviceId ?? null,
  });

  useEffect(() => {
    drawStateRef.current = {
      nav,
      linkedRadarPeers,
      peerColors,
      peerMetrics,
      radarRangeM,
      selectedId: activeSelectedPeer?.deviceId ?? null,
    };
  }, [activeSelectedPeer?.deviceId, linkedRadarPeers, nav, peerColors, peerMetrics, radarRangeM]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let saverTimer: ReturnType<typeof setInterval> | null = null;
    let sweepRad = -Math.PI / 2;
    let lastTs = performance.now();

    const draw = (ts: number) => {
      const dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssSize = Math.max(220, canvas.clientWidth || 300);
      const targetPx = Math.round(cssSize * dpr);
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssSize, cssSize);

      const cx = cssSize / 2;
      const cy = cssSize / 2;
      const outerR = cssSize / 2 - 4;

      const state = drawStateRef.current;
      const targetHeading = state.nav.hasHeading ? state.nav.headingDeg : 0;
      const deltaHeading = normalizeSignedDeg(targetHeading - smoothHeadingRef.current);
      smoothHeadingRef.current =
        (smoothHeadingRef.current +
          deltaHeading * (prefersReducedMotion ? 1 : Math.min(1, dt * 8)) +
          360) %
        360;
      const headingRad = (smoothHeadingRef.current * Math.PI) / 180;

      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.fillStyle = '#070312';
      ctx.fill();

      ctx.save();
      ctx.clip();

      if (state.nav.hasHeading) {
        const coneGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, outerR);
        coneGrad.addColorStop(0, 'rgba(191, 255, 0, 0.22)');
        coneGrad.addColorStop(0.75, 'rgba(191, 255, 0, 0.04)');
        coneGrad.addColorStop(1, 'rgba(191, 255, 0, 0)');
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, outerR, -Math.PI / 2 - 0.34, -Math.PI / 2 + 0.34);
        ctx.closePath();
        ctx.fillStyle = coneGrad;
        ctx.fill();
      }

      if (!prefersReducedMotion && !isBatterySaver) {
        sweepRad = (sweepRad + dt * 1.15) % (Math.PI * 2);
        const wedgeSpan = 0.68;
        const segments = 12;
        for (let i = 0; i < segments; i++) {
          const a0 = sweepRad - (wedgeSpan * (i + 1)) / segments;
          const a1 = sweepRad - (wedgeSpan * i) / segments;
          const alpha = (1 - i / segments) * 0.13;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, outerR, a0, a1);
          ctx.closePath();
          ctx.fillStyle = `rgba(0, 229, 255, ${alpha.toFixed(3)})`;
          ctx.fill();
        }
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(sweepRad) * outerR, cy + Math.sin(sweepRad) * outerR);
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.72)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-headingRad);
      ctx.strokeStyle = 'rgba(196, 181, 253, 0.16)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * -outerR, Math.sin(ang) * -outerR);
        ctx.lineTo(Math.cos(ang) * outerR, Math.sin(ang) * outerR);
        ctx.stroke();
      }
      ctx.restore();

      const plotMaxR = outerR - 22;
      const ringFractions = [0.33, 0.66, 1];
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      for (const frac of ringFractions) {
        const r = plotMaxR * frac;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle =
          frac === 1 ? 'rgba(0, 229, 255, 0.48)' : 'rgba(196, 181, 253, 0.24)';
        ctx.lineWidth = frac === 1 ? 1.4 : 1;
        ctx.stroke();

        const labelDist = Math.round(state.radarRangeM * frac);
        ctx.fillStyle = 'rgba(221, 214, 243, 0.78)';
        ctx.fillText(formatMeters(labelDist), cx, cy - r + 13);
      }

      const cardinals = [
        {label: 'N', deg: 0, color: '#FF2E97'},
        {label: 'E', deg: 90, color: '#DDD6F3'},
        {label: 'S', deg: 180, color: '#DDD6F3'},
        {label: 'O', deg: 270, color: '#DDD6F3'},
      ];
      const cardinalR = outerR - 11;
      ctx.font = '800 11px "Bricolage Grotesque", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const c of cardinals) {
        const rad = ((c.deg - smoothHeadingRef.current - 90) * Math.PI) / 180;
        ctx.fillStyle = c.color;
        ctx.fillText(c.label, cx + Math.cos(rad) * cardinalR, cy + Math.sin(rad) * cardinalR);
      }

      const hits: PlottedPeerHit[] = [];
      for (const peer of state.linkedRadarPeers) {
        const metric = state.peerMetrics[peer.deviceId];
        if (!metric) continue;
        const color = state.peerColors[peer.deviceId]?.neon ?? '#FF2E97';
        const isSelected = peer.deviceId === state.selectedId;

        const normDist = Math.min(1, metric.distanceM / state.radarRangeM);
        const r = metric.distanceM <= 2 ? 0 : Math.max(28, normDist * plotMaxR);
        const relRad = ((metric.bearingDeg - smoothHeadingRef.current - 90) * Math.PI) / 180;
        const px = cx + Math.cos(relRad) * r;
        const py = cy + Math.sin(relRad) * r;

        hits.push({deviceId: peer.deviceId, x: px, y: py});

        if (r > 18) {
          const startR = 11;
          const endR = Math.max(startR + 6, r - (isSelected ? 15 : 12));
          const sx = cx + Math.cos(relRad) * startR;
          const sy = cy + Math.sin(relRad) * startR;
          const ex = cx + Math.cos(relRad) * endR;
          const ey = cy + Math.sin(relRad) * endR;

          ctx.save();
          ctx.beginPath();
          if (!isSelected) ctx.setLineDash([4, 5]);
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.strokeStyle = color;
          ctx.globalAlpha = metric.stale ? 0.35 : isSelected ? 0.95 : 0.58;
          ctx.lineWidth = isSelected ? 2.6 : 1.5;
          ctx.stroke();

          const headLen = isSelected ? 10 : 7;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(ex + Math.cos(relRad) * 3, ey + Math.sin(relRad) * 3);
          ctx.lineTo(
            ex - Math.cos(relRad - 0.52) * headLen,
            ey - Math.sin(relRad - 0.52) * headLen
          );
          ctx.lineTo(
            ex - Math.cos(relRad + 0.52) * headLen,
            ey - Math.sin(relRad + 0.52) * headLen
          );
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
          ctx.restore();
        }

        const glowR = isSelected ? 24 : 16;
        const glow = ctx.createRadialGradient(px, py, 2, px, py, glowR);
        glow.addColorStop(0, color);
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalAlpha = metric.stale ? 0.28 : isSelected ? 0.65 : 0.42;
        ctx.beginPath();
        ctx.arc(px, py, glowR, 0, Math.PI * 2);
        ctx.fillStyle = glow;
        ctx.fill();
        ctx.restore();

        if (isSelected) {
          ctx.beginPath();
          ctx.arc(px, py, 12, 0, Math.PI * 2);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(px, py, isSelected ? 8 : 6.2, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.globalAlpha = metric.stale ? 0.65 : 1;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#070312';
        ctx.stroke();
        ctx.globalAlpha = 1;

        const label = `${shortenLabel(peer.callsign)} · ${formatMeters(metric.distanceM)}`;
        ctx.font = '700 10px "DM Sans", sans-serif';
        const tw = ctx.measureText(label).width;
        const bw = tw + 10;
        const bh = 18;
        const bx = Math.max(10, Math.min(cssSize - bw - 10, px - bw / 2));
        const by = py > cy + plotMaxR * 0.65 ? py - bh - 12 : py + 11;

        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 6);
        ctx.fillStyle = 'rgba(7, 3, 18, 0.92)';
        ctx.fill();
        ctx.strokeStyle = isSelected ? color : 'rgba(221, 214, 243, 0.34)';
        ctx.lineWidth = isSelected ? 1.5 : 1;
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
      }

      hitsRef.current = hits;

      const selfGlow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 16);
      selfGlow.addColorStop(0, 'rgba(191, 255, 0, 0.78)');
      selfGlow.addColorStop(1, 'rgba(191, 255, 0, 0)');
      ctx.beginPath();
      ctx.arc(cx, cy, 16, 0, Math.PI * 2);
      ctx.fillStyle = selfGlow;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#BFFF00';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.restore();
      ctx.restore();
      if (!isBatterySaver) {
        rafId = requestAnimationFrame(draw);
      }
    };

    if (isBatterySaver) {
      draw(performance.now());
      saverTimer = setInterval(() => draw(performance.now()), 1200);
      return () => {
        if (saverTimer) clearInterval(saverTimer);
      };
    }

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [isBatterySaver, nav.lat, nav.lng, nav.headingDeg, peerMetrics, selectedPeerId, radarRangeM]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let closest: PlottedPeerHit | null = null;
    let bestDist = 32;
    for (const hit of hitsRef.current) {
      const d = Math.hypot(hit.x - x, hit.y - y);
      if (d < bestDist) {
        bestDist = d;
        closest = hit;
      }
    }
    if (closest) {
      onSelectPeerId(closest.deviceId);
    }
  };

  const handleRequestCompass = async () => {
    setCompassRequested(true);
    try {
      const ctor = DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (ctor.requestPermission) {
        await ctor.requestPermission();
      }
    } catch {
      // Ignore rejection
    }
  };

  const selectedMetric = activeSelectedPeer ? peerMetrics[activeSelectedPeer.deviceId] : undefined;
  const selectedColor = activeSelectedPeer ? peerColors[activeSelectedPeer.deviceId] : undefined;
  const relativeArrowDeg = selectedMetric
    ? nav.hasHeading
      ? selectedMetric.bearingDeg - nav.headingDeg
      : selectedMetric.bearingDeg
    : 0;

  return (
    <section className="rounded-2xl bg-[#120B26] border border-[#BFFF00]/55 shadow-[0_12px_36px_rgba(191,255,0,0.12)] p-4 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold tracking-tight text-[#F7F4FF] flex items-center gap-2">
            <Radar className="w-5 h-5 shrink-0 text-[#BFFF00]" />
            <span>Radar de Encuentro</span>
          </h2>
          <p className="text-xs text-[#9689BE] font-mono tabular-nums truncate mt-0.5">
            {band.name} · {linkedRadarPeers.length}{' '}
            {linkedRadarPeers.length === 1 ? 'conectado' : 'conectados'}
            {nav.hasFix ? ` · GPS ±${Math.round(nav.accuracyM)}m` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleBeacon}
            aria-pressed={beaconOn}
            title="Parpadea la linterna LED para que tu grupo te ubique en la oscuridad"
            className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors ${
              beaconOn
                ? 'bg-[#FFE600] border-[#FFE600] text-[#080412] shadow-[0_0_16px_rgba(255,230,0,0.45)]'
                : 'bg-[#170F30] border-[#38276B] text-[#E6DFFF] hover:border-[#FFE600]/65'
            }`}
          >
            <Flashlight className="w-3.5 h-3.5" />
            <span>{beaconOn ? 'Faro ON' : 'Faro LED'}</span>
          </button>
          <button
            type="button"
            onClick={onToggleProximityVibe}
            aria-pressed={proximityVibeOn}
            title={
              proximityVibeOn
                ? 'Vibración de proximidad activa'
                : 'Vibración de proximidad silenciada'
            }
            className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-bold flex items-center gap-1 cursor-pointer ${
              proximityVibeOn
                ? 'bg-[#1D2D12] border-[#BFFF00]/65 text-[#D8FF70]'
                : 'bg-[#170F30] border-[#38276B] text-[#9689BE]'
            }`}
          >
            <Vibrate className="w-3.5 h-3.5" />
            <span>{proximityVibeOn ? 'Vibra' : 'Mute'}</span>
          </button>
          <button
            type="button"
            onClick={handleExitRadar}
            className="min-h-[34px] px-3 rounded-lg bg-[#2A0E1B] hover:bg-[#3A1324] border border-[#FF4757]/60 text-[#FF8FA3] text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Salir</span>
          </button>
        </div>
      </div>

      {((closestProximityM !== null && closestProximityM <= 60 && proximityVibeOn) ||
        isBatterySaver) && (
        <div className="flex flex-wrap items-center gap-2">
          {closestProximityM !== null && closestProximityM <= 60 && proximityVibeOn && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#1A2D11] border border-[#BFFF00]/60 text-[11px] font-bold text-[#E7FF9E]">
              <Vibrate className="w-3.5 h-3.5 text-[#BFFF00]" />
              <span>
                {closestProximityM <= 8
                  ? `¡Al lado (${Math.round(closestProximityM)}m)!`
                  : `Cerca (${Math.round(closestProximityM)}m) · Vibrando más rápido`}
              </span>
            </div>
          )}
          {isBatterySaver && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#261A0A] border border-[#FF9F2E]/55 text-[11px] font-bold text-[#FFD599]">
              <BatteryCharging className="w-3.5 h-3.5 text-[#FF9F2E]" />
              <span>Ahorro de batería activo</span>
            </div>
          )}
        </div>
      )}

      {!nav.hasFix && (
        <div className="rounded-xl bg-[#0B061A] border border-[#FF8A00]/50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
          <span className="text-[#FFD199]">
            {nav.gpsStatus === 'denied'
              ? 'Activa el permiso de GPS para que las flechas apunten a tus amigos.'
              : 'Buscando señal GPS del teléfono...'}
          </span>
          <button
            type="button"
            onClick={nav.retryGps}
            className="text-[#BFFF00] font-bold flex items-center gap-1 shrink-0 hover:underline cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Activar GPS
          </button>
        </div>
      )}

      {/* Additional incoming invite while already inside radar */}
      {incomingRadarRequests.length > 0 && (
        <div className="space-y-2">
          {incomingRadarRequests.map((req) => (
            <div
              key={req.id}
              className="rounded-xl bg-[#FF2E97]/15 border border-[#FF2E97]/75 p-2.5 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">
                  {req.fromCallsign} también quiere entrar
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isRadioOffline}
                  onClick={() => void onAcceptRadarRequest(req.id)}
                  className="min-h-[32px] px-2.5 rounded-lg bg-[#BFFF00] text-[#080412] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Unir
                </button>
                <button
                  type="button"
                  onClick={() => void onRejectRadarRequest(req.id)}
                  aria-label="Rechazar"
                  className="min-h-[32px] px-2 rounded-lg bg-[#0B061A] border border-[#FF2E97]/50 text-[#FFC7E3] text-xs cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Circular Encounter Radar Dish */}
      <div className="flex flex-col items-center gap-2">
        <div
          className={`relative w-full max-w-[310px] aspect-square rounded-full p-[2.5px] transition-shadow duration-150 ${
            beaconOn && beaconVisualFlash
              ? 'bg-[#FFE600] shadow-[0_0_46px_rgba(255,230,0,0.68)]'
              : 'bg-gradient-to-br from-[#BFFF00] via-[#00E5FF] to-[#FF2E97] shadow-[0_14px_38px_rgba(0,229,255,0.28)]'
          }`}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            aria-label="Radar circular de encuentro activo"
            className="w-full h-full block rounded-full cursor-pointer touch-manipulation bg-[#070312]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-[#9689BE]">
          <span className="font-mono tabular-nums">
            {nav.hasHeading
              ? `Brújula ${Math.round(nav.headingDeg)}° ${cardinalLabel(nav.headingDeg)}`
              : 'Norte arriba'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">Escala {formatMeters(radarRangeM)}</span>
          {canRequestIosCompass && (
            <button
              type="button"
              onClick={() => void handleRequestCompass()}
              className="text-[#00E5FF] font-semibold underline underline-offset-2 flex items-center gap-1 cursor-pointer"
            >
              <Compass className="w-3 h-3" />
              Activar brújula
            </button>
          )}
        </div>
      </div>

      {/* Accepted friends switcher */}
      {linkedRadarPeers.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {linkedRadarPeers.map((peer) => {
            const c = peerColors[peer.deviceId]?.neon ?? '#FF2E97';
            const focused = activeSelectedPeer?.deviceId === peer.deviceId;
            const m = peerMetrics[peer.deviceId];
            return (
              <button
                key={peer.deviceId}
                type="button"
                onClick={() => onSelectPeerId(peer.deviceId)}
                style={{
                  borderColor: focused ? c : '#2D1F57',
                  backgroundColor: focused ? 'rgba(255,255,255,0.08)' : '#0B061A',
                }}
                className="px-2.5 py-1.5 rounded-xl border text-xs font-bold text-[#F7F4FF] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span style={{backgroundColor: c}} className="w-2.5 h-2.5 rounded-full shrink-0" />
                <span>{shortenLabel(peer.callsign)}</span>
                {m && (
                  <span className="font-mono text-[10px] text-[#BDB2DC]">
                    {formatMeters(m.distanceM)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Focused directional guidance card */}
      {activeSelectedPeer && (
        <div
          style={{borderColor: selectedColor?.neon ?? '#FF2E97'}}
          className="rounded-xl border bg-[#0B061A] p-3.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-xl bg-[#1A0F38] flex items-center justify-center shrink-0">
              <Navigation2
                style={{
                  color: selectedColor?.neon ?? '#FF2E97',
                  transform: `rotate(${relativeArrowDeg}deg)`,
                }}
                className="w-6 h-6 fill-current transition-transform duration-150"
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  style={{color: selectedColor?.neon ?? '#FF2E97'}}
                  className="text-xs font-extrabold truncate"
                >
                  {activeSelectedPeer.callsign}
                </span>
                {selectedMetric?.stale && (
                  <span className="text-[10px] text-[#9689BE]">· señal pausada</span>
                )}
              </div>
              {selectedMetric ? (
                <>
                  <div className="font-display text-sm font-bold text-[#F7F4FF] leading-snug">
                    {describeTurnCue(
                      selectedMetric.distanceM,
                      selectedMetric.bearingDeg,
                      nav.headingDeg,
                      nav.hasHeading
                    )}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#BDB2DC]">
                    Rumbo {Math.round(selectedMetric.bearingDeg)}°{' '}
                    {cardinalLabel(selectedMetric.bearingDeg)} · ~
                    {estimateWalkMinutes(selectedMetric.distanceM)} min a pie
                  </div>
                </>
              ) : (
                <div className="text-xs text-[#BDB2DC] leading-snug">
                  {nav.hasFix
                    ? `Aceptado · esperando ubicación de ${activeSelectedPeer.callsign}...`
                    : 'Aceptado · activa tu GPS para apuntar hacia tu amigo.'}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end gap-1 shrink-0">
            {selectedMetric && (
              <div className="font-display text-lg font-extrabold font-mono tabular-nums text-[#BFFF00] leading-none">
                {formatMeters(selectedMetric.distanceM)}
              </div>
            )}
            <button
              type="button"
              onClick={() => void onUnlinkRadarPeer(activeSelectedPeer.deviceId)}
              className="text-[11px] font-semibold text-[#FF6B81] hover:underline cursor-pointer"
            >
              Quitar
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

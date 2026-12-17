import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Camera,
  Clock,
  Compass,
  MapPin,
  Navigation2,
  Plus,
  Radar,
  RotateCcw,
  Satellite,
  Trash2,
  UserPlus,
  Vibrate,
  X,
} from 'lucide-react';
import type {BandSpec} from '../lib/bands';
import type {TacticalNavState} from '../hooks/useTacticalNav';
import {compressAndStripExif} from '../lib/imageEncrypt';
import {haversineMeters} from '../lib/tacticalMap';
import {
  formatSpotHashtag,
  getSocialSpotCategory,
  loadPrivateTentPin,
  sanitizeSpotNote,
  sanitizeSpotNoteInput,
  savePrivateTentPin,
  SOCIAL_SPOT_CATEGORIES,
  SPOT_NOTE_MAX_LEN,
  type FlashAlertWaypoint,
  type PrivateTentPin,
  type SocialSpot,
  type SocialSpotCategoryId,
  type SpotReactionId,
} from '../lib/socialSpots';

interface SocialSpotRadarMapProps {
  band: BandSpec;
  nav: TacticalNavState;
  selfDeviceId: string;
  isRadioOffline: boolean;
  spots: SocialSpot[];
  flashAlerts: FlashAlertWaypoint[];
  focusedFlashId?: string | null;
  onClearFocusedFlash?: () => void;
  spotReactions: Record<string, Partial<Record<SpotReactionId, string[]>>>;
  nearbySpotAlert: {spotId: string; label: string; distM: number} | null;
  linkedPeerIds: string[];
  outgoingRadarTargetIds: string[];
  onPublishSpot: (
    category: SocialSpotCategoryId,
    note: string,
    lat: number,
    lng: number,
    accM: number,
    photoBase64: string,
    mimeType: string
  ) => Promise<boolean>;
  onToggleSpotReaction: (
    spotId: string,
    reactionId: SpotReactionId,
    spotExpiresAt: number
  ) => Promise<void>;
  onRequestRadarLink: (targetDeviceId: string) => Promise<void>;
  onOpenRadarPeer: (deviceId: string) => void;
  onSuppressFocusShield: (suppress: boolean) => void;
}

const ZOOM_OPTIONS_M = [50, 100, 200] as const;

interface DiagonalStripe {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  opacity: number;
}

// Vibrant diagonal capsule lines inspired by crisp white pop-art street maps
// Extended far past [0..400] so full 360° compass rotation stays seamless edge-to-edge
const COLOR_LINE_STRIPES: DiagonalStripe[] = [
  {x1: -180, y1: 110, x2: 120, y2: -190, color: '#FF1E7A', width: 11, opacity: 0.25},
  {x1: -150, y1: 195, x2: 205, y2: -160, color: '#00E5FF', width: 10, opacity: 0.28},
  {x1: -140, y1: 270, x2: 280, y2: -150, color: '#FFB800', width: 8, opacity: 0.24},
  {x1: -110, y1: 360, x2: 370, y2: -120, color: '#19F59E', width: 13, opacity: 0.25},
  {x1: -60, y1: 430, x2: 430, y2: -60, color: '#5B4BFF', width: 9, opacity: 0.22},
  {x1: 15, y1: 480, x2: 480, y2: 15, color: '#FF1E7A', width: 12, opacity: 0.24},
  {x1: 95, y1: 510, x2: 520, y2: 85, color: '#00E5FF', width: 11, opacity: 0.27},
  {x1: 180, y1: 540, x2: 550, y2: 170, color: '#1D4ED8', width: 9, opacity: 0.22},
  {x1: 265, y1: 555, x2: 565, y2: 255, color: '#19F59E', width: 12, opacity: 0.24},
  {x1: 345, y1: 560, x2: 575, y2: 330, color: '#FFB800', width: 8, opacity: 0.25},
  // Secondary broken accent segments for organic street-capsule rhythm
  {x1: 30, y1: 150, x2: 135, y2: 45, color: '#FF1E7A', width: 12, opacity: 0.32},
  {x1: 225, y1: 165, x2: 330, y2: 60, color: '#00E5FF', width: 11, opacity: 0.34},
  {x1: 85, y1: 340, x2: 195, y2: 230, color: '#5B4BFF', width: 10, opacity: 0.28},
  {x1: 255, y1: 365, x2: 365, y2: 255, color: '#FF1E7A', width: 12, opacity: 0.30},
  {x1: 140, y1: 225, x2: 235, y2: 130, color: '#19F59E', width: 9, opacity: 0.32},
];

function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = Math.PI / 180;
  const p1 = lat1 * toRad;
  const p2 = lat2 * toRad;
  const dl = (lng2 - lng1) * toRad;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function normalizeSigned(deg: number): number {
  let d = (((deg + 180) % 360) + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

function cardinalShort(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function formatDist(m: number): string {
  if (m < 1000) return `${Math.max(1, Math.round(m))}m`;
  return `${(m / 1000).toFixed(1)}km`;
}

function formatRemaining(expiresAt: number, nowMs: number): string {
  const sec = Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
  if (sec < 60) return `${sec}s`;
  return `${Math.ceil(sec / 60)}m`;
}

function walkHint(distM: number, absBearing: number, heading: number, hasHeading: boolean): string {
  if (distM <= 8) return 'Justo aquí';
  if (!hasHeading) return `Hacia el ${cardinalShort(absBearing)} (${Math.round(absBearing)}°)`;
  const rel = normalizeSigned(absBearing - heading);
  const abs = Math.abs(rel);
  if (abs <= 24) return 'Derecho frente a ti';
  if (abs <= 68) return rel > 0 ? 'Un poco a la derecha' : 'Un poco a la izquierda';
  if (abs <= 118) return rel > 0 ? 'A tu derecha' : 'A tu izquierda';
  return 'Detrás de ti';
}

export const SocialSpotRadarMap: React.FC<SocialSpotRadarMapProps> = ({
  band,
  nav,
  selfDeviceId,
  isRadioOffline,
  spots,
  flashAlerts,
  focusedFlashId,
  onClearFocusedFlash,
  spotReactions,
  nearbySpotAlert,
  linkedPeerIds,
  outgoingRadarTargetIds,
  onPublishSpot,
  onToggleSpotReaction,
  onRequestRadarLink,
  onOpenRadarPeer,
  onSuppressFocusShield,
}) => {
  const [rangeM, setRangeM] = useState<(typeof ZOOM_OPTIONS_M)[number]>(100);
  const [filterCat, setFilterCat] = useState<SocialSpotCategoryId | 'all'>('all');
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const [selectedFlashId, setSelectedFlashId] = useState<string | null>(null);
  const [tentPin, setTentPin] = useState<PrivateTentPin | null>(() => loadPrivateTentPin());
  const [tentModalOpen, setTentModalOpen] = useState(false);
  const [tentNotice, setTentNotice] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [category, setCategory] = useState<SocialSpotCategoryId>('fiesta');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<{base64: string; mimeType: string} | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Compass follow + optional touch-spin manual offset
  const [compassFollow, setCompassFollow] = useState(true);
  const [manualOffsetDeg, setManualOffsetDeg] = useState(0);
  const [unwrappedCompassDeg, setUnwrappedCompassDeg] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mapFrameRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{active: boolean; lastAngle: number}>({active: false, lastAngle: 0});
  const lastRawHeadingRef = useRef<number | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Unwrap compass degrees continuously across 0/360° so SVG background rotates shortest-path
  useEffect(() => {
    if (!nav.hasHeading) return;
    const target = ((nav.headingDeg % 360) + 360) % 360;
    if (lastRawHeadingRef.current === null) {
      lastRawHeadingRef.current = target;
      setUnwrappedCompassDeg(target);
      return;
    }
    const delta = ((target - lastRawHeadingRef.current + 540) % 360) - 180;
    if (Math.abs(delta) < 0.25) return;
    lastRawHeadingRef.current = target;
    setUnwrappedCompassDeg((prev) => prev + delta);
  }, [nav.hasHeading, nav.headingDeg]);

  useEffect(() => {
    if (focusedFlashId) {
      setSelectedSpotId(null);
      setSelectedFlashId(focusedFlashId);
      onClearFocusedFlash?.();
    }
  }, [focusedFlashId, onClearFocusedFlash]);

  const liveSpots = useMemo(
    () => spots.filter((s) => s.expiresAt > nowMs),
    [spots, nowMs]
  );

  const liveFlashAlerts = useMemo(
    () => flashAlerts.filter((f) => f.expiresAt > nowMs),
    [flashAlerts, nowMs]
  );

  const visibleSpots = useMemo(() => {
    if (filterCat === 'all') return liveSpots;
    return liveSpots.filter((s) => getSocialSpotCategory(s.category).id === filterCat);
  }, [filterCat, liveSpots]);

  const presentCategories = useMemo(() => {
    const set = new Set(liveSpots.map((s) => getSocialSpotCategory(s.category).id));
    return SOCIAL_SPOT_CATEGORIES.filter((c) => set.has(c.id));
  }, [liveSpots]);

  const selectedSpot = useMemo(
    () => liveSpots.find((s) => s.id === selectedSpotId) ?? null,
    [liveSpots, selectedSpotId]
  );

  const selectedFlash = useMemo(
    () => liveFlashAlerts.find((f) => f.id === selectedFlashId) ?? null,
    [liveFlashAlerts, selectedFlashId]
  );

  const effectiveHeading = (compassFollow && nav.hasHeading ? unwrappedCompassDeg : 0) + manualOffsetDeg;
  const headingMod360 = ((effectiveHeading % 360) + 360) % 360;
  const hasEffectiveOrientation = (compassFollow && nav.hasHeading) || manualOffsetDeg !== 0;

  // Dynamic spot sizing proportional to selected meter range (50m = big, 100m = medium, 200m = compact)
  const scaleSizes = useMemo(() => {
    if (rangeM === 50) {
      return {
        spotPx: 64,
        flashPx: 48,
        tentPx: 40,
        auraScale: 1.18,
      };
    }
    if (rangeM === 200) {
      return {
        spotPx: 34,
        flashPx: 32,
        tentPx: 28,
        auraScale: 0.82,
      };
    }
    return {
      spotPx: 48,
      flashPx: 40,
      tentPx: 34,
      auraScale: 1.0,
    };
  }, [rangeM]);

  // Group nearby spots (<= 38m) into "Zona en llamas" flame clusters when 2+ spots overlap an area
  // and crown the spot with the most ❤️ Likes (min 1 like) inside each flame zone
  const {hotZones, crownedMap} = useMemo(() => {
    const clusters: Array<{spots: typeof visibleSpots; lat: number; lng: number}> = [];
    for (const spot of visibleSpots) {
      let matched = clusters.find(
        (c) => haversineMeters(c.lat, c.lng, spot.lat, spot.lng) <= 38
      );
      if (!matched) {
        matched = {spots: [spot], lat: spot.lat, lng: spot.lng};
        clusters.push(matched);
      } else {
        matched.spots.push(spot);
        const n = matched.spots.length;
        matched.lat = matched.spots.reduce((acc, s) => acc + s.lat, 0) / n;
        matched.lng = matched.spots.reduce((acc, s) => acc + s.lng, 0) / n;
      }
    }

    const nextCrowned = new Map<string, {spotCount: number; likeCount: number}>();
    const zones = clusters
      .filter((c) => c.spots.length >= 2)
      .map((c, idx) => {
        const distM = haversineMeters(nav.lat, nav.lng, c.lat, c.lng);
        const bearing = bearingDeg(nav.lat, nav.lng, c.lat, c.lng);
        const clamped = distM > rangeM;
        const norm = clamped ? 0.92 : distM <= 2 ? 0.04 : Math.max(0.14, distM / rangeM);
        const radiusPct = norm * 37;
        const relRad = ((bearing - headingMod360 - 90) * Math.PI) / 180;
        const xPct = Math.max(16, Math.min(84, 50 + Math.cos(relRad) * radiusPct));
        const yPct = Math.max(16, Math.min(84, 50 + Math.sin(relRad) * radiusPct));

        const ranked = [...c.spots]
          .map((s) => {
            const likes = spotReactions[s.id]?.like?.length ?? 0;
            return {spot: s, likes};
          })
          .sort((a, b) => {
            if (b.likes !== a.likes) return b.likes - a.likes;
            return b.spot.createdAt - a.spot.createdAt;
          });

        const top = ranked[0];
        const crowned = top && top.likes >= 1 ? top : null;
        if (crowned) {
          nextCrowned.set(crowned.spot.id, {
            spotCount: c.spots.length,
            likeCount: crowned.likes,
          });
        }

        const leadSpot = crowned ? crowned.spot : [...c.spots].sort((a, b) => b.createdAt - a.createdAt)[0];
        const totalLikes = ranked.reduce((sum, r) => sum + r.likes, 0);
        return {
          id: `flame-${leadSpot.id}-${idx}`,
          spotCount: c.spots.length,
          totalLikes,
          leadSpotId: leadSpot.id,
          crownedCallsign: crowned ? crowned.spot.senderCallsign : null,
          xPct,
          yPct,
          auraSizePx: Math.round(Math.min(148, 88 + (c.spots.length - 2) * 20) * scaleSizes.auraScale),
          flames: c.spots.length >= 5 ? '🔥🔥🔥' : c.spots.length >= 3 ? '🔥🔥' : '🔥',
        };
      });

    return {hotZones: zones, crownedMap: nextCrowned};
  }, [headingMod360, nav.lat, nav.lng, rangeM, scaleSizes.auraScale, spotReactions, visibleSpots]);

  const orderedLiveSpots = useMemo(() => {
    if (crownedMap.size === 0) return liveSpots;
    return [...liveSpots].sort((a, b) => {
      const ca = crownedMap.has(a.id) ? 1 : 0;
      const cb = crownedMap.has(b.id) ? 1 : 0;
      if (cb !== ca) return cb - ca;
      return b.createdAt - a.createdAt;
    });
  }, [crownedMap, liveSpots]);

  // Map each spot into rotated map coordinates centered on your dot
  const plottedSpots = useMemo(() => {
    return visibleSpots.map((spot) => {
      const distM = haversineMeters(nav.lat, nav.lng, spot.lat, spot.lng);
      const bearing = bearingDeg(nav.lat, nav.lng, spot.lat, spot.lng);
      const clamped = distM > rangeM;
      const norm = clamped ? 0.94 : distM <= 2 ? 0.04 : Math.max(0.14, distM / rangeM);
      const radiusPct = norm * 37;
      const relRad = ((bearing - headingMod360 - 90) * Math.PI) / 180;
      const xPct = Math.max(13, Math.min(87, 50 + Math.cos(relRad) * radiusPct));
      const yPct = Math.max(14, Math.min(86, 50 + Math.sin(relRad) * radiusPct));
      const remainingMs = Math.max(0, spot.expiresAt - nowMs);
      const ghostOpacity =
        remainingMs < 180_000 ? Math.max(0.55, 0.55 + (remainingMs / 180_000) * 0.45) : 1;
      return {spot, distM, bearing, clamped, xPct, yPct, ghostOpacity};
    });
  }, [headingMod360, nav.lat, nav.lng, nowMs, rangeM, visibleSpots]);

  // Map 30s anonymous Alert Flash waypoints into the same radar grid
  const plottedFlashAlerts = useMemo(() => {
    return liveFlashAlerts.map((flash) => {
      const distM = haversineMeters(nav.lat, nav.lng, flash.lat, flash.lng);
      const bearing = bearingDeg(nav.lat, nav.lng, flash.lat, flash.lng);
      const clamped = distM > rangeM;
      const norm = clamped ? 0.94 : distM <= 2 ? 0.04 : Math.max(0.14, distM / rangeM);
      const radiusPct = norm * 37;
      const relRad = ((bearing - headingMod360 - 90) * Math.PI) / 180;
      const xPct = Math.max(13, Math.min(87, 50 + Math.cos(relRad) * radiusPct));
      const yPct = Math.max(14, Math.min(86, 50 + Math.sin(relRad) * radiusPct));
      const remainingMs = Math.max(0, flash.expiresAt - nowMs);
      const fadeOpacity =
        remainingMs < 6_000 ? Math.max(0.45, 0.45 + (remainingMs / 6_000) * 0.55) : 1;
      return {flash, distM, bearing, clamped, xPct, yPct, fadeOpacity};
    });
  }, [headingMod360, liveFlashAlerts, nav.lat, nav.lng, nowMs, rangeM]);

  const plottedTent = useMemo(() => {
    if (!tentPin) return null;
    const distM = haversineMeters(nav.lat, nav.lng, tentPin.lat, tentPin.lng);
    const bearing = bearingDeg(nav.lat, nav.lng, tentPin.lat, tentPin.lng);
    const clamped = distM > rangeM;
    const norm = clamped ? 0.94 : distM <= 2 ? 0.04 : Math.max(0.14, distM / rangeM);
    const radiusPct = norm * 37;
    const relRad = ((bearing - headingMod360 - 90) * Math.PI) / 180;
    const xPct = Math.max(13, Math.min(87, 50 + Math.cos(relRad) * radiusPct));
    const yPct = Math.max(14, Math.min(86, 50 + Math.sin(relRad) * radiusPct));
    return {pin: tentPin, distM, bearing, clamped, xPct, yPct};
  }, [headingMod360, nav.lat, nav.lng, rangeM, tentPin]);

  const handleMapPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    const rect = mapFrameRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const angle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
    dragStateRef.current = {active: true, lastAngle: angle};
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleMapPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    const rect = mapFrameRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const angle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
    const delta = normalizeSigned(angle - dragStateRef.current.lastAngle);
    if (Math.abs(delta) > 0.2) {
      dragStateRef.current.lastAngle = angle;
      setManualOffsetDeg((prev) => prev - delta);
    }
  };

  const handleMapPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    dragStateRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleSaveTentHere = () => {
    setTentNotice(null);
    if (!nav.hasFix) {
      nav.retryGps();
      setTentNotice('Esperando GPS para guardar tu tienda aquí...');
      return;
    }
    const next: PrivateTentPin = {
      lat: nav.lat,
      lng: nav.lng,
      accM: nav.accuracyM,
      savedAt: Date.now(),
    };
    savePrivateTentPin(next);
    setTentPin(next);
  };

  const handleDeleteTent = () => {
    savePrivateTentPin(null);
    setTentPin(null);
    setTentModalOpen(false);
  };

  const openPhotoPicker = () => {
    setComposerError(null);
    onSuppressFocusShield(true);
    fileInputRef.current?.click();
    setTimeout(() => onSuppressFocusShield(false), 15_000);
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    onSuppressFocusShield(false);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    setComposerError(null);
    try {
      const compressed = await compressAndStripExif(file, 420, 0.62);
      setPhoto(compressed);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'No se pudo procesar la foto.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleOpenComposer = () => {
    setComposerError(null);
    setComposerOpen(true);
    if (!nav.hasFix) {
      nav.retryGps();
    }
  };

  const handleSubmitSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRadioOffline || submitting) return;
    if (!photo) {
      setComposerError('Necesitas tomar o elegir una foto obligatoria para marcar el spot.');
      return;
    }
    if (!nav.hasFix) {
      setComposerError('Espera a que tu GPS ubique dónde estás.');
      nav.retryGps();
      return;
    }

    setSubmitting(true);
    setComposerError(null);
    try {
      const ok = await onPublishSpot(
        category,
        sanitizeSpotNote(note),
        nav.lat,
        nav.lng,
        nav.accuracyM,
        photo.base64,
        photo.mimeType
      );
      if (ok) {
        setPhoto(null);
        setNote('');
        setComposerOpen(false);
      } else {
        setComposerError('No se pudo publicar el spot. Verifica que sigas en línea.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const cardinals = [
    {label: 'N', deg: 0, color: '#FF1E7A'},
    {label: 'E', deg: 90, color: '#1E1B4B'},
    {label: 'S', deg: 180, color: '#1E1B4B'},
    {label: 'O', deg: 270, color: '#1E1B4B'},
  ];

  const cleanComposerNote = sanitizeSpotNote(note);

  return (
    <section className="rounded-2xl bg-[#0E0C2B] border border-[#2B2568] shadow-[0_12px_36px_rgba(4,3,20,0.6)] p-4 flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold tracking-tight text-[#F8F7FF] flex items-center gap-2">
            <MapPin className="w-5 h-5 text-[#00E5FF] shrink-0" />
            <span>Mapa Fantasma</span>
          </h2>
          <p className="text-xs text-[#9E97CE] font-mono tabular-nums truncate mt-0.5">
            Abierto a todo {band.name} · {liveSpots.length}{' '}
            {liveSpots.length === 1 ? 'spot' : 'spots'}
            {liveFlashAlerts.length > 0 ? ` · ⚡ ${liveFlashAlerts.length} flash` : ''}
            {hotZones.length > 0
              ? ` · 🔥 ${hotZones.length} ${hotZones.length === 1 ? 'zona en llamas' : 'zonas en llamas'}`
              : ' · desaparecen en 20 min'}
          </p>
        </div>

        {/* Satellite GPS icon + tight meter zoom selector */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={nav.retryGps}
            title={nav.hasFix ? 'GPS activo' : 'Buscando satélite GPS (toca para reintentar)'}
            aria-label={nav.hasFix ? 'Satélite GPS funcionando' : 'Buscando satélite GPS'}
            className={`w-8 h-8 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
              nav.hasFix
                ? 'bg-[#07271F] border-[#22C55E]/70 text-[#22C55E] shadow-[0_0_12px_rgba(34,197,94,0.35)]'
                : 'bg-[#292107] border-[#FACC15]/60 text-[#FDE047]'
            }`}
          >
            <Satellite className={`w-4 h-4 ${nav.hasFix ? '' : 'animate-pulse'}`} />
          </button>

          <div className="inline-flex rounded-xl bg-[#07061C] p-1 border border-[#2B2568]">
            {ZOOM_OPTIONS_M.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setRangeM(m)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                  rangeM === m
                    ? 'bg-[#00E5FF] text-[#050414]'
                    : 'text-[#C8C2F0] hover:text-white'
                }`}
              >
                {m}m
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Category emoji filter bar when 2+ types are live */}
      {presentCategories.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setFilterCat('all')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
              filterCat === 'all'
                ? 'bg-[#7C3AED] border-[#A78BFA] text-white'
                : 'bg-[#0B061A] border-[#2A1C52] text-[#BDB2DC] hover:text-white'
            }`}
          >
            Todos ({liveSpots.length})
          </button>
          {presentCategories.map((cat) => {
            const active = filterCat === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCat(cat.id)}
                style={{
                  borderColor: active ? cat.color : '#2A1C52',
                  backgroundColor: active ? cat.color : '#0B061A',
                  color: active ? (cat.darkInk ? '#080412' : '#FFFFFF') : '#DDD6F3',
                }}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer border inline-flex items-center gap-1"
              >
                <span aria-hidden="true">{cat.emoji}</span>
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* White Canvas Rotating Map with Colorful Capsule Stripes */}
      <div className="flex flex-col items-center gap-2">
        <div className="w-full max-w-[400px] aspect-square rounded-[2.2rem] p-[2.5px] bg-gradient-to-br from-[#FF1E7A] via-[#00E5FF] to-[#5B4BFF] shadow-[0_14px_38px_rgba(0,229,255,0.22),0_10px_28px_rgba(255,30,122,0.2)]">
          <div
            ref={mapFrameRef}
            onPointerDown={handleMapPointerDown}
            onPointerMove={handleMapPointerMove}
            onPointerUp={handleMapPointerEnd}
            onPointerCancel={handleMapPointerEnd}
            className="relative w-full h-full rounded-[calc(2.2rem-2.5px)] bg-[#FFFFFF] overflow-hidden select-none touch-none"
          >
            <svg
              viewBox="0 0 400 400"
              aria-hidden="true"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              {/* Static white-and-color capsule texture + crisp static square grid */}
              <g>
                {COLOR_LINE_STRIPES.map((line, i) => (
                  <line
                    key={i}
                    x1={line.x1}
                    y1={line.y1}
                    x2={line.x2}
                    y2={line.y2}
                    stroke={line.color}
                    strokeWidth={line.width}
                    strokeLinecap="round"
                    opacity={line.opacity}
                  />
                ))}

                {[40, 80, 120, 160, 200, 240, 280, 320, 360].map((pos) => {
                  const isCenterAxis = pos === 200;
                  return (
                    <React.Fragment key={pos}>
                      <line
                        x1={pos}
                        y1="0"
                        x2={pos}
                        y2="400"
                        stroke={
                          isCenterAxis
                            ? 'rgba(30, 27, 75, 0.22)'
                            : 'rgba(30, 27, 75, 0.11)'
                        }
                        strokeWidth={isCenterAxis ? 1.4 : 1}
                      />
                      <line
                        x1="0"
                        y1={pos}
                        x2="400"
                        y2={pos}
                        stroke={
                          isCenterAxis
                            ? 'rgba(30, 27, 75, 0.22)'
                            : 'rgba(30, 27, 75, 0.11)'
                        }
                        strokeWidth={isCenterAxis ? 1.4 : 1}
                      />
                    </React.Fragment>
                  );
                })}
              </g>

              {/* Cardinal compass markers rotating smoothly around rim */}
              {cardinals.map((c) => {
                const rad = ((c.deg - headingMod360 - 90) * Math.PI) / 180;
                const tx = 200 + Math.cos(rad) * 181;
                const ty = 200 + Math.sin(rad) * 181;
                const isNorth = c.label === 'N';
                return (
                  <g key={c.label}>
                    <circle
                      cx={tx}
                      cy={ty}
                      r={isNorth ? 11 : 9.5}
                      fill={isNorth ? '#FF1E7A' : 'rgba(255,255,255,0.92)'}
                      stroke={isNorth ? '#FFFFFF' : 'rgba(30, 27, 75, 0.25)'}
                      strokeWidth="1.2"
                    />
                    <text
                      x={tx}
                      y={ty}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill={isNorth ? '#FFFFFF' : c.color}
                      fontSize="11"
                      fontFamily="Bricolage Grotesque, sans-serif"
                      fontWeight="800"
                    >
                      {c.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Top-right compact meter badge & compass reset toggle */}
            <div className="absolute top-3 right-3 z-30 flex items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-full bg-[#0F172A]/90 text-white text-[10px] font-mono font-extrabold shadow-sm pointer-events-none">
                {rangeM}m
              </span>
              <button
                type="button"
                onClick={() => {
                  if (manualOffsetDeg !== 0 || !compassFollow) {
                    setManualOffsetDeg(0);
                    setCompassFollow(true);
                  } else {
                    setCompassFollow(false);
                  }
                }}
                title={
                  compassFollow && manualOffsetDeg === 0
                    ? 'Brújula activa (toca para fijar Norte)'
                    : 'Volver a brújula automática'
                }
                className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold flex items-center gap-1 shadow-sm cursor-pointer transition-colors ${
                  compassFollow && manualOffsetDeg === 0
                    ? 'bg-[#0F172A]/90 border-[#00E5FF] text-[#00E5FF]'
                    : 'bg-white/95 border-[#FF1E7A] text-[#FF1E7A]'
                }`}
              >
                {manualOffsetDeg !== 0 ? (
                  <>
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>Centrar</span>
                  </>
                ) : (
                  <>
                    <Compass className="w-2.5 h-2.5" />
                    <span>{compassFollow ? `${Math.round(headingMod360)}°` : 'Norte'}</span>
                  </>
                )}
              </button>
            </div>

            {/* Single blinking green center dot for your exact location */}
            <div
              aria-label="Tu ubicación actual"
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none z-10 flex items-center justify-center"
            >
              <span className="w-4 h-4 rounded-full bg-[#22C55E] ring-[2.5px] ring-white center-dot-blink" />
            </div>

            {/* Private local tent / basecamp pin (strictly on-device) */}
            {plottedTent && (
              <button
                type="button"
                onClick={() => setTentModalOpen(true)}
                style={{
                  left: `${plottedTent.xPct}%`,
                  top: `${plottedTent.yPct}%`,
                  opacity: plottedTent.clamped ? 0.9 : 1,
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-0.5 cursor-pointer transition-transform hover:scale-110 active:scale-95"
              >
                <span
                  style={{
                    width: `${scaleSizes.tentPx}px`,
                    height: `${scaleSizes.tentPx}px`,
                  }}
                  className="rounded-full bg-[#0F172A] border-2 border-[#19F59E] shadow-[0_4px_14px_rgba(15,23,42,0.3)] flex items-center justify-center text-base transition-[width,height] duration-200"
                >
                  ⛺
                </span>
                <span className="px-1.5 py-0.5 rounded-md bg-[#0F172A]/90 text-[9px] font-bold text-[#8EFFD1] whitespace-nowrap shadow-sm">
                  Mi tienda · {nav.hasFix ? formatDist(plottedTent.distM) : 'Local'}
                </span>
              </button>
            )}

            {/* "Zona en llamas" animated flame clusters */}
            {hotZones.map((zone) => (
              <React.Fragment key={zone.id}>
                <div
                  aria-hidden="true"
                  style={{
                    left: `${zone.xPct}%`,
                    top: `${zone.yPct}%`,
                    width: `${zone.auraSizePx}px`,
                    height: `${zone.auraSizePx}px`,
                    background:
                      'radial-gradient(circle, rgba(255,107,0,0.35) 0%, rgba(255,30,122,0.18) 50%, rgba(255,107,0,0) 75%)',
                  }}
                  className="absolute rounded-full pointer-events-none z-10 flame-zone-aura"
                />
                <button
                  type="button"
                  onClick={() => setSelectedSpotId(zone.leadSpotId)}
                  style={{left: `${zone.xPct}%`, top: `${zone.yPct}%`}}
                  title={`Zona en llamas: ${zone.spotCount} spots activos aquí`}
                  className="absolute -translate-x-1/2 -translate-y-1/2 z-[15] flex flex-col items-center gap-0.5 cursor-pointer group"
                >
                  <span
                    aria-hidden="true"
                    className="text-lg leading-none drop-shadow-[0_2px_6px_rgba(255,107,0,0.75)] flame-symbol-flicker"
                  >
                    {zone.flames}
                  </span>
                </button>
              </React.Fragment>
            ))}

            {/* Clean Photo-Only Spots scaled dynamically by selected meters, showing #hashtag ONLY if entered */}
            {plottedSpots.map(({spot, clamped, xPct, yPct, ghostOpacity}) => {
              const cat = getSocialSpotCategory(spot.category);
              const hashtag = formatSpotHashtag(spot.note);
              const rxMap = spotReactions[spot.id];
              const likeSenders = rxMap?.like ?? [];
              const likeCount = likeSenders.length;
              const userLiked = likeSenders.includes(selfDeviceId);
              const isCrowned = crownedMap.has(spot.id);
              return (
                <div
                  key={spot.id}
                  style={{
                    left: `${xPct}%`,
                    top: `${yPct}%`,
                    opacity: clamped ? ghostOpacity * 0.88 : ghostOpacity,
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1 ${
                    isCrowned ? 'z-[25]' : 'z-20'
                  }`}
                >
                  <div className="relative">
                    {isCrowned && (
                      <span
                        aria-label="Coronado de la zona en llamas"
                        title="Coronado de la zona en llamas"
                        className="absolute -top-4 left-1/2 -translate-x-1/2 text-base leading-none drop-shadow-[0_2px_6px_rgba(255,184,0,0.9)] crown-float pointer-events-none z-30"
                      >
                        👑
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedSpotId(spot.id)}
                      className="block group cursor-pointer transition-transform hover:scale-110 active:scale-95"
                    >
                      <span
                        style={{
                          width: `${scaleSizes.spotPx}px`,
                          height: `${scaleSizes.spotPx}px`,
                          backgroundColor: isCrowned ? '#FFD600' : cat.color,
                          boxShadow: isCrowned
                            ? '0 4px 18px rgba(255, 184, 0, 0.7)'
                            : '0 4px 14px rgba(15, 23, 42, 0.28)',
                        }}
                        className="rounded-full p-[2.5px] block transition-[width,height] duration-200"
                      >
                        <img
                          src={`data:${spot.mimeType};base64,${spot.photoBase64}`}
                          alt={hashtag || 'Spot'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full rounded-full object-cover bg-white"
                        />
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isRadioOffline}
                      onClick={() =>
                        void onToggleSpotReaction(spot.id, 'like', spot.expiresAt)
                      }
                      aria-label={
                        userLiked
                          ? `Quitar like (${likeCount})`
                          : `Dar like a este spot (${likeCount})`
                      }
                      className={`absolute -bottom-1.5 -right-2 px-1.5 py-0.5 rounded-full border text-[9px] font-mono font-extrabold shadow-sm flex items-center gap-0.5 cursor-pointer transition-transform active:scale-90 disabled:opacity-45 ${
                        userLiked
                          ? 'bg-[#FF1E7A] border-[#FF1E7A] text-white'
                          : 'bg-[#0F172A] border-[#FF1E7A]/80 text-[#FF85B7] hover:bg-[#1E293B]'
                      }`}
                    >
                      <span aria-hidden="true">❤️</span>
                      {likeCount > 0 && <span>{likeCount}</span>}
                    </button>
                  </div>

                  {hashtag && (
                    <button
                      type="button"
                      onClick={() => setSelectedSpotId(spot.id)}
                      style={{borderColor: isCrowned ? '#FFD600' : cat.color}}
                      className={`max-w-[118px] px-2 py-0.5 rounded-full border text-[10px] font-extrabold leading-tight truncate shadow-sm cursor-pointer ${
                        isCrowned
                          ? 'bg-[#241904] text-[#FFF2B2]'
                          : 'bg-[#0F172A]/92 text-white'
                      }`}
                    >
                      {hashtag}
                    </button>
                  )}
                </div>
              );
            })}

            {/* 30-second anonymous Alert Flash emoji waypoints */}
            {plottedFlashAlerts.map(({flash, clamped, xPct, yPct, fadeOpacity}) => {
              const isSelected = selectedFlashId === flash.id;
              return (
                <button
                  key={flash.id}
                  type="button"
                  onClick={() =>
                    setSelectedFlashId((cur) => (cur === flash.id ? null : flash.id))
                  }
                  aria-label={`Alert Flash ${flash.emoji}`}
                  style={{
                    left: `${xPct}%`,
                    top: `${yPct}%`,
                    width: `${scaleSizes.flashPx}px`,
                    height: `${scaleSizes.flashPx}px`,
                    opacity: clamped ? fadeOpacity * 0.88 : fadeOpacity,
                    borderColor: isSelected ? '#0F172A' : flash.color,
                    boxShadow: isSelected
                      ? `0 0 20px ${flash.color}`
                      : `0 4px 14px rgba(15, 23, 42, 0.28)`,
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 z-[26] rounded-full border-2 bg-[#0F172A]/95 flex items-center justify-center text-lg leading-none cursor-pointer transition-all hover:scale-110 active:scale-95 ${
                    isSelected ? 'scale-115 ring-2 ring-[#0F172A]/60' : ''
                  }`}
                >
                  <span aria-hidden="true">{flash.emoji}</span>
                </button>
              );
            })}

            {/* Minimal empty hint at bottom of white canvas */}
            {liveSpots.length === 0 && liveFlashAlerts.length === 0 && (
              <div className="absolute inset-x-6 bottom-4 pointer-events-none rounded-full bg-[#0F172A]/88 px-3.5 py-1.5 text-center text-[11px] font-medium text-white shadow-md">
                Mapa despejado en {band.name}. Sube la primera foto para marcar el ambiente.
              </div>
            )}
          </div>
        </div>

        {/* Walking marquee legend */}
        <div className="w-full max-w-[400px] overflow-hidden rounded-xl border border-[#2B2568] bg-[#07061C] py-1.5">
          <div className="marquee-walk-track text-xs font-display font-extrabold tracking-wider uppercase text-[#19F59E]">
            <span className="px-6">🎉 Anima la fiesta</span>
            <span className="px-6">🔥 Anima la fiesta</span>
            <span className="px-6">🎉 Anima la fiesta</span>
            <span className="px-6">🔥 Anima la fiesta</span>
          </div>
        </div>
      </div>

      {selectedFlash && (
        <div
          style={{borderColor: selectedFlash.color}}
          className="w-full rounded-xl bg-[#0B122C] border px-3.5 py-2.5 flex items-center justify-between gap-3 shadow-[0_0_20px_rgba(37,99,235,0.28)]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-full bg-[#07061C] border border-white/25 flex items-center justify-center text-lg shrink-0"
            >
              {selectedFlash.emoji}
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate">
                {nav.hasFix
                  ? walkHint(
                      haversineMeters(nav.lat, nav.lng, selectedFlash.lat, selectedFlash.lng),
                      bearingDeg(nav.lat, nav.lng, selectedFlash.lat, selectedFlash.lng),
                      headingMod360,
                      hasEffectiveOrientation
                    )
                  : 'Activa tu GPS para guiarte'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#93C5FD]">
                {nav.hasFix
                  ? `${formatDist(
                      haversineMeters(nav.lat, nav.lng, selectedFlash.lat, selectedFlash.lng)
                    )} · Rumbo ${Math.round(
                      bearingDeg(nav.lat, nav.lng, selectedFlash.lat, selectedFlash.lng)
                    )}° · ${formatRemaining(selectedFlash.expiresAt, nowMs)}`
                  : `Expira en ${formatRemaining(selectedFlash.expiresAt, nowMs)}`}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSelectedFlashId(null)}
            aria-label="Cerrar guía de punto"
            className="w-8 h-8 rounded-lg text-[#93C5FD] hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {nearbySpotAlert && (
        <button
          type="button"
          onClick={() => setSelectedSpotId(nearbySpotAlert.spotId)}
          className="w-full rounded-xl bg-[#0C2630] border border-[#00E5FF] px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-bold text-[#DCFAFF] shadow-[0_0_20px_rgba(0,229,255,0.22)] cursor-pointer"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Vibrate className="w-4 h-4 text-[#00E5FF] shrink-0" />
            <span className="truncate">
              Spot cerca ({Math.round(nearbySpotAlert.distM)}m) · {nearbySpotAlert.label}
            </span>
          </span>
          <span className="text-[10px] font-mono text-[#BFFF00] shrink-0">2 vibraciones</span>
        </button>
      )}

      {/* Primary CTA + Private Local Tent Pin */}
      <div className="flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          disabled={isRadioOffline}
          onClick={handleOpenComposer}
          className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#19F59E] hover:bg-[#49FFBA] text-[#050414] font-display text-sm font-extrabold shadow-[0_8px_22px_rgba(25,245,158,0.28)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Plus className="w-4 h-4 stroke-[2.75]" />
          <span>Marcar spot con foto (20 min)</span>
        </button>

        <button
          type="button"
          onClick={() => (tentPin ? setTentModalOpen(true) : handleSaveTentHere())}
          title="Guardado solo en tu teléfono, invisible para los demás"
          className={`min-h-[46px] px-3.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
            tentPin
              ? 'bg-[#07271F] border-[#19F59E]/75 text-[#8EFFD1] hover:bg-[#0D382C]'
              : 'bg-[#07061C] border-[#2E276E] text-[#DDD6F3] hover:border-[#19F59E]'
          }`}
        >
          <MapPin className="w-3.5 h-3.5 shrink-0" />
          <span>
            {tentPin
              ? `Mi tienda · ${plottedTent && nav.hasFix ? formatDist(plottedTent.distM) : 'Privada'}`
              : 'Guardar tienda'}
          </span>
        </button>
      </div>

      {tentNotice && (
        <p className="text-xs text-[#FFD199]">{tentNotice}</p>
      )}

      {/* Scrollable quick thumbnail strip of active ghost spots */}
      {orderedLiveSpots.length > 0 && (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {orderedLiveSpots.map((spot) => {
            const cat = getSocialSpotCategory(spot.category);
            const hashtag = formatSpotHashtag(spot.note);
            const distM = haversineMeters(nav.lat, nav.lng, spot.lat, spot.lng);
            const likeSenders = spotReactions[spot.id]?.like ?? [];
            const likeCount = likeSenders.length;
            const userLiked = likeSenders.includes(selfDeviceId);
            const crownedInfo = crownedMap.get(spot.id);
            return (
              <div
                key={spot.id}
                className={`w-40 shrink-0 rounded-xl bg-[#07061C] border overflow-hidden flex flex-col transition-colors ${
                  crownedInfo
                    ? 'border-[#FFD600] shadow-[0_0_16px_rgba(255,214,0,0.22)]'
                    : 'border-[#2B2568] hover:border-[#00E5FF]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedSpotId(spot.id)}
                  className="text-left cursor-pointer w-full"
                >
                  <div className="relative h-20 w-full bg-[#15123B]">
                    <img
                      src={`data:${spot.mimeType};base64,${spot.photoBase64}`}
                      alt={hashtag || cat.label}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    {crownedInfo ? (
                      <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-[#241904]/94 border border-[#FFD600] text-[9px] font-extrabold text-[#FFE875]">
                        👑 Coronado
                      </span>
                    ) : (
                      likeCount > 0 && (
                        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-[#050414]/88 border border-[#FF1E7A]/70 text-[9px] font-mono font-bold text-[#FF85B7]">
                          ❤️ {likeCount}
                        </span>
                      )
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-2 pt-4 pb-1 flex items-center justify-between text-[10px] font-bold">
                      <span style={{color: hashtag ? '#FFFFFF' : cat.color}} className="truncate">
                        {hashtag || `${cat.emoji} ${cat.label}`}
                      </span>
                      <span className="font-mono tabular-nums text-white/90 shrink-0 ml-1">
                        {formatRemaining(spot.expiresAt, nowMs)}
                      </span>
                    </div>
                  </div>
                  <div className="px-2 pt-1.5 pb-1 text-[10px] text-[#C8C2F0] truncate font-mono tabular-nums">
                    {nav.hasFix ? formatDist(distM) : 'GPS…'} · {spot.senderCallsign}
                  </div>
                </button>

                <div className="px-1.5 pb-1.5">
                  <button
                    type="button"
                    disabled={isRadioOffline}
                    aria-label={userLiked ? `Quitar like (${likeCount})` : `Dar like (${likeCount})`}
                    onClick={() =>
                      void onToggleSpotReaction(spot.id, 'like', spot.expiresAt)
                    }
                    className={`w-full py-1 px-2 rounded-md border text-[10px] font-mono font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors disabled:opacity-45 ${
                      userLiked
                        ? 'bg-[#FF1E7A] border-[#FF1E7A] text-white'
                        : 'bg-[#1D0B21] border-[#FF1E7A]/55 text-[#FF8BB9] hover:border-[#FF1E7A]'
                    }`}
                  >
                    <span aria-hidden="true">❤️</span>
                    <span>{likeCount > 0 ? likeCount : 'Like'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Mandatory-Photo Social Spot Creator Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#05020C]/82 p-0 sm:p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => void handleSubmitSpot(e)}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-[#38266B] bg-[#130B29] p-5 max-h-[92vh] overflow-y-auto space-y-4"
          >
            <div className="w-10 h-1.5 bg-[#38266B] rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-bold text-[#F7F4FF]">
                  Marcar spot en el mapa
                </h3>
                <p className="text-xs text-[#9689BE]">
                  Lo verán todos en {band.name} y se borra solo en 20 min
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label="Cerrar"
                className="min-h-[40px] min-w-[40px] rounded-xl text-[#BDB2DC] hover:text-white hover:bg-[#1E1240] flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handlePhotoChange(e)}
              className="hidden"
            />

            {/* Mandatory photo capture box */}
            <div>
              <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                <span className="text-[#F7F4FF]">Foto obligatoria</span>
                <span className={photo ? 'text-[#BFFF00]' : 'text-[#FF2E97]'}>
                  {photo ? 'Lista' : 'Obligatoria'}
                </span>
              </div>

              {photo ? (
                <div className="relative rounded-2xl overflow-hidden border border-[#BFFF00]/75 bg-[#060310] aspect-[16/10]">
                  <img
                    src={`data:${photo.mimeType};base64,${photo.base64}`}
                    alt="Vista previa del spot"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={openPhotoPicker}
                    className="absolute bottom-2.5 right-2.5 px-3 py-1.5 rounded-lg bg-[#060310]/85 border border-white/25 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#00E5FF]" />
                    Cambiar foto
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={openPhotoPicker}
                  className="w-full aspect-[16/9] rounded-2xl border-2 border-dashed border-[#FF2E97]/75 bg-[#1B0F3A] hover:bg-[#24144D] flex flex-col items-center justify-center gap-2 text-center px-4 transition-colors cursor-pointer"
                >
                  <Camera className="w-8 h-8 text-[#FF2E97]" />
                  <span className="font-display text-sm font-bold text-white">
                    {photoBusy ? 'Comprimiendo foto...' : 'Tomar o elegir foto'}
                  </span>
                  <span className="text-xs text-[#BDB2DC]">
                    Sin foto no se puede publicar el waypoint
                  </span>
                </button>
              )}
            </div>

            {/* Simple emoji color ring picker */}
            <div>
              <span className="block text-xs font-semibold text-[#F7F4FF] mb-1.5">
                Ambiente rápido
              </span>
              <div className="grid grid-cols-4 gap-2">
                {SOCIAL_SPOT_CATEGORIES.map((cat) => {
                  const active = category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.id)}
                      style={{
                        borderColor: active ? cat.color : '#2D1F57',
                        backgroundColor: active ? cat.color : '#0B061A',
                        color: active ? (cat.darkInk ? '#080412' : '#FFFFFF') : '#F7F4FF',
                      }}
                      className="min-h-[46px] px-1.5 py-1.5 rounded-xl border text-[11px] font-bold transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 truncate"
                    >
                      <span aria-hidden="true" className="text-base leading-none">
                        {cat.emoji}
                      </span>
                      <span className="truncate">{cat.label}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-[#9689BE]">
                {getSocialSpotCategory(category).emoji} {getSocialSpotCategory(category).hint}
              </p>
            </div>

            {/* Optional #hashtag phrase (strict 12 character limit) */}
            <div>
              <label
                htmlFor="spot-note"
                className="flex items-center justify-between text-xs font-semibold text-[#BDB2DC] mb-1"
              >
                <span>Frase #hashtag (opcional)</span>
                <span className="font-mono tabular-nums">
                  {cleanComposerNote.length}/{SPOT_NOTE_MAX_LEN}
                </span>
              </label>
              <div className="flex items-center rounded-xl border border-[#2F205A] bg-[#0B061A] px-3 focus-within:border-[#00E5FF]">
                <span className="text-sm font-mono font-extrabold text-[#00E5FF] mr-1 select-none">
                  #
                </span>
                <input
                  id="spot-note"
                  type="text"
                  maxLength={SPOT_NOTE_MAX_LEN}
                  value={note}
                  onChange={(e) => setNote(sanitizeSpotNoteInput(e.target.value))}
                  placeholder="aftercamp"
                  className="w-full min-h-[42px] bg-transparent text-sm text-[#F7F4FF] placeholder:text-[#7D6FAD] focus:outline-none"
                />
              </div>
            </div>

            {!nav.hasFix && (
              <div className="rounded-xl border border-[#FF8A00]/60 bg-[#FF8A00]/12 px-3 py-2 text-xs text-[#FFD199] flex items-center justify-between gap-2">
                <span>
                  {nav.gpsStatus === 'denied'
                    ? 'Permite el GPS para fijar este spot aquí.'
                    : 'Esperando tu señal GPS actual...'}
                </span>
                <button
                  type="button"
                  onClick={nav.retryGps}
                  className="font-bold text-[#BFFF00] underline shrink-0 cursor-pointer"
                >
                  Reintentar
                </button>
              </div>
            )}

            {composerError && (
              <p className="text-xs font-medium text-[#FF6B81]">{composerError}</p>
            )}

            <button
              type="submit"
              disabled={!photo || !nav.hasFix || submitting || isRadioOffline}
              className="w-full min-h-[46px] rounded-xl bg-[#BFFF00] hover:bg-[#CCF533] text-[#080412] font-display text-sm font-extrabold transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              {submitting ? 'Publicando...' : 'Publicar spot (20 min)'}
            </button>
          </form>
        </div>
      )}

      {/* Spot Photo Detail Lightbox */}
      {selectedSpot && (
        <div
          onClick={() => setSelectedSpotId(null)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/84 p-0 sm:p-4 backdrop-blur-sm"
        >
          {(() => {
            const cat = getSocialSpotCategory(selectedSpot.category);
            const hashtag = formatSpotHashtag(selectedSpot.note);
            const distM = haversineMeters(nav.lat, nav.lng, selectedSpot.lat, selectedSpot.lng);
            const absBearing = bearingDeg(nav.lat, nav.lng, selectedSpot.lat, selectedSpot.lng);
            const arrowDeg = hasEffectiveOrientation ? absBearing - headingMod360 : absBearing;
            const isSelf = selectedSpot.senderDeviceId === selfDeviceId;
            const isLinked = linkedPeerIds.includes(selectedSpot.senderDeviceId);
            const isPending = outgoingRadarTargetIds.includes(selectedSpot.senderDeviceId);

            return (
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-[#3B2870] bg-[#130B29] overflow-hidden shadow-2xl"
              >
                <div className="relative aspect-[4/3] w-full bg-[#060310]">
                  <img
                    src={`data:${selectedSpot.mimeType};base64,${selectedSpot.photoBase64}`}
                    alt={hashtag || cat.label}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedSpotId(null)}
                    aria-label="Cerrar foto"
                    className="absolute top-3 right-3 w-10 h-10 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#060310] via-[#060310]/75 to-transparent px-4 pt-10 pb-3">
                    {(() => {
                      const crownedInfo = crownedMap.get(selectedSpot.id);
                      if (!crownedInfo) return null;
                      return (
                        <div className="mb-1 text-xs font-extrabold text-[#FFE875] flex items-center gap-1.5 font-mono tabular-nums">
                          <span aria-hidden="true">👑</span>
                          <span>
                            Coronado de zona en llamas · {crownedInfo.spotCount} spots ·{' '}
                            {crownedInfo.likeCount} ❤️
                          </span>
                        </div>
                      );
                    })()}
                    <div
                      style={{color: hashtag ? '#FFFFFF' : cat.color}}
                      className="font-display text-xl font-extrabold leading-tight flex items-center gap-2"
                    >
                      {hashtag ? (
                        <span>{hashtag}</span>
                      ) : (
                        <>
                          <span aria-hidden="true">{cat.emoji}</span>
                          <span>{cat.label}</span>
                        </>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-[#DDD6F3] flex items-center gap-2 font-mono tabular-nums">
                      <span>
                        {selectedSpot.senderCallsign}
                        {isSelf ? ' (Tú)' : ''}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Se borra en {formatRemaining(selectedSpot.expiresAt, nowMs)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="p-4 space-y-3">
                  {/* Single ❤️ Like reaction */}
                  {(() => {
                    const likeSenders = spotReactions[selectedSpot.id]?.like ?? [];
                    const userLiked = likeSenders.includes(selfDeviceId);
                    return (
                      <button
                        type="button"
                        disabled={isRadioOffline}
                        onClick={() =>
                          void onToggleSpotReaction(
                            selectedSpot.id,
                            'like',
                            selectedSpot.expiresAt
                          )
                        }
                        className={`w-full min-h-[42px] px-3 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-45 ${
                          userLiked
                            ? 'bg-[#FF1E7A] border-[#FF1E7A] text-white shadow-[0_6px_18px_rgba(255,30,122,0.35)]'
                            : 'bg-[#1D0B21] border-[#FF1E7A]/55 text-[#FFD1E3] hover:border-[#FF1E7A]'
                        }`}
                      >
                        <span aria-hidden="true">❤️</span>
                        <span>
                          {userLiked ? 'Te gusta este spot' : 'Dar Like'} ·{' '}
                          {likeSenders.length}
                        </span>
                      </button>
                    );
                  })()}

                  {nav.hasFix && (
                    <div className="rounded-xl bg-[#0B061A] border border-[#2D1F57] p-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#1A0F38] flex items-center justify-center shrink-0">
                          <Navigation2
                            style={{
                              color: cat.color,
                              transform: `rotate(${arrowDeg}deg)`,
                            }}
                            className="w-5 h-5 fill-current"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[#F7F4FF]">
                            {walkHint(distM, absBearing, headingMod360, hasEffectiveOrientation)}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-[#9689BE]">
                            Rumbo {Math.round(absBearing)}° {cardinalShort(absBearing)}
                          </div>
                        </div>
                      </div>
                      <div className="font-display text-lg font-extrabold font-mono tabular-nums text-[#BFFF00] shrink-0">
                        {formatDist(distM)}
                      </div>
                    </div>
                  )}

                  {!isSelf && !isRadioOffline && (
                    <div className="flex items-center gap-2">
                      {isLinked ? (
                        <button
                          type="button"
                          onClick={() => {
                            const id = selectedSpot.senderDeviceId;
                            setSelectedSpotId(null);
                            onOpenRadarPeer(id);
                          }}
                          className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#BFFF00] hover:bg-[#CCF533] text-[#080412] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Radar className="w-4 h-4" />
                          <span>Ver en radar</span>
                        </button>
                      ) : isPending ? (
                        <div className="flex-1 min-h-[42px] px-3 rounded-xl border border-[#7C3AED]/60 bg-[#1B113B] text-[#DDD6F3] text-xs font-bold flex items-center justify-center">
                          Esperando que acepte…
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onRequestRadarLink(selectedSpot.senderDeviceId)}
                          className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#FF1E7A] hover:bg-[#FF3B8D] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <UserPlus className="w-4 h-4" />
                          <span>Encuentro en radar</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Private Local Tent / Basecamp Pin Modal */}
      {tentModalOpen && plottedTent && (
        <div
          onClick={() => setTentModalOpen(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/84 p-0 sm:p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl border border-[#BFFF00]/65 bg-[#130B29] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-10 h-10 rounded-xl bg-[#1C2A09] border border-[#BFFF00] flex items-center justify-center text-xl">
                  ⛺
                </span>
                <div>
                  <h3 className="font-display text-base font-bold text-[#F7F4FF]">
                    Mi tienda / Punto base
                  </h3>
                  <p className="text-xs text-[#9689BE]">
                    Pin privado · solo guardado en tu teléfono
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTentModalOpen(false)}
                aria-label="Cerrar"
                className="w-9 h-9 rounded-xl text-[#BDB2DC] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {nav.hasFix && (
              <div className="rounded-xl bg-[#0B061A] border border-[#2D1F57] p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#1C2A09] flex items-center justify-center shrink-0">
                    <Navigation2
                      style={{
                        color: '#BFFF00',
                        transform: `rotate(${hasEffectiveOrientation ? plottedTent.bearing - headingMod360 : plottedTent.bearing}deg)`,
                      }}
                      className="w-5 h-5 fill-current"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#F7F4FF]">
                      {walkHint(
                        plottedTent.distM,
                        plottedTent.bearing,
                        headingMod360,
                        hasEffectiveOrientation
                      )}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#9689BE]">
                      Rumbo {Math.round(plottedTent.bearing)}° {cardinalShort(plottedTent.bearing)}
                    </div>
                  </div>
                </div>
                <div className="font-display text-lg font-extrabold font-mono tabular-nums text-[#BFFF00] shrink-0">
                  {formatDist(plottedTent.distM)}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveTentHere}
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#BFFF00] hover:bg-[#CCF533] text-[#080412] text-xs font-extrabold cursor-pointer"
              >
                Actualizar aquí
              </button>
              <button
                type="button"
                onClick={handleDeleteTent}
                className="min-h-[42px] px-3 rounded-xl border border-[#FF4757]/55 bg-[#2A0E1B] text-[#FF8FA3] text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Borrar
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

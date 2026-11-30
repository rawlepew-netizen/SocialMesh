import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  isNativeAndroidApp,
  startNativeGnssTracking,
  stopNativeGnssTracking,
  subscribeNativeGnssEvents,
  type NativeGnssFix,
  type NativeGnssSatellites,
} from '../lib/nativeMeshBridge';
import {
  bearingDegrees,
  computeGarminWeightedAverage,
  haversineMeters,
  MAX_WAYPOINTS,
  type GnssSample,
  type TopoWaypoint,
  type TrackPoint,
  type WaypointIcon,
} from '../lib/offlineTopoEngine';

const WAYPOINTS_STORAGE_KEY = 'mesh_chat_topo_waypoints_v1';
const TRACK_STORAGE_KEY = 'mesh_chat_topo_track_v1';
export const TRANSIENT_WP_ID = '__shared_route_target__';

function loadWaypoints(): TopoWaypoint[] {
  try {
    const raw = localStorage.getItem(WAYPOINTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (w): w is TopoWaypoint =>
          Boolean(w) &&
          typeof w === 'object' &&
          typeof (w as TopoWaypoint).id === 'string' &&
          typeof (w as TopoWaypoint).lat === 'number' &&
          typeof (w as TopoWaypoint).lon === 'number'
      )
      .slice(0, MAX_WAYPOINTS);
  } catch {
    return [];
  }
}

function loadTrack(): TrackPoint[] {
  try {
    const raw = localStorage.getItem(TRACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is TrackPoint =>
        Boolean(p) &&
        typeof p === 'object' &&
        typeof (p as TrackPoint).lat === 'number' &&
        typeof (p as TrackPoint).lon === 'number'
    );
  } catch {
    return [];
  }
}

export function useTopoNavigation(active: boolean) {
  const [fix, setFix] = useState<NativeGnssFix | null>(null);
  const [satellites, setSatellites] = useState<NativeGnssSatellites>({
    providerEnabled: true,
    permissionMissing: false,
  });
  const [headingDeg, setHeadingDeg] = useState<number>(0);
  const [waypoints, setWaypoints] = useState<TopoWaypoint[]>(() => loadWaypoints());
  const [trackPoints, setTrackPoints] = useState<TrackPoint[]>(() => loadTrack());
  const [isRecordingTrack, setIsRecordingTrack] = useState(false);
  const [targetWaypointId, setTargetWaypointIdRaw] = useState<string | null>(null);
  const [transientTargetWaypoint, setTransientTargetWaypoint] = useState<TopoWaypoint | null>(null);
  const [averagingState, setAveragingState] = useState<{
    active: boolean;
    collected: number;
    target: number;
    bestAcc?: number;
  }>({active: false, collected: 0, target: 8});
  const [retryToken, setRetryToken] = useState(0);

  const isRecordingRef = useRef(isRecordingTrack);
  const waypointsRef = useRef(waypoints);
  const avgActiveRef = useRef(false);
  const avgSamplesRef = useRef<GnssSample[]>([]);
  const avgMetaRef = useRef<{name: string; icon: WaypointIcon}>({name: 'Punto', icon: 'pin'});
  const avgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isRecordingRef.current = isRecordingTrack;
  }, [isRecordingTrack]);

  useEffect(() => {
    waypointsRef.current = waypoints;
    try {
      localStorage.setItem(WAYPOINTS_STORAGE_KEY, JSON.stringify(waypoints));
    } catch {
      // Ignore storage error
    }
  }, [waypoints]);

  useEffect(() => {
    try {
      localStorage.setItem(TRACK_STORAGE_KEY, JSON.stringify(trackPoints));
    } catch {
      // Ignore storage error
    }
  }, [trackPoints]);

  const setTargetWaypointId = useCallback((id: string | null) => {
    setTargetWaypointIdRaw(id);
    if (id !== TRANSIENT_WP_ID) {
      setTransientTargetWaypoint(null);
    }
  }, []);

  const saveWaypoint = useCallback(
    (
      wp: Omit<TopoWaypoint, 'id' | 'createdAt'>
    ): {ok: boolean; error?: string; waypoint?: TopoWaypoint} => {
      if (waypointsRef.current.length >= MAX_WAYPOINTS) {
        return {ok: false, error: `Límite máximo alcanzado (${MAX_WAYPOINTS} waypoints).`};
      }
      const id =
        typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `wp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const nextItem: TopoWaypoint = {
        ...wp,
        id,
        createdAt: Date.now(),
      };
      const nextList = [nextItem, ...waypointsRef.current].slice(0, MAX_WAYPOINTS);
      waypointsRef.current = nextList;
      setWaypoints(nextList);
      return {ok: true, waypoint: nextItem};
    },
    []
  );

  const followTransientWaypoint = useCallback(
    (wp: Omit<TopoWaypoint, 'id' | 'createdAt'>): TopoWaypoint => {
      const transient: TopoWaypoint = {
        ...wp,
        id: TRANSIENT_WP_ID,
        createdAt: Date.now(),
      };
      setTransientTargetWaypoint(transient);
      setTargetWaypointIdRaw(TRANSIENT_WP_ID);
      return transient;
    },
    []
  );

  const saveAndFollowWaypoint = useCallback(
    (
      wp: Omit<TopoWaypoint, 'id' | 'createdAt'>
    ): {ok: boolean; error?: string; waypoint?: TopoWaypoint} => {
      const res = saveWaypoint(wp);
      if (res.ok && res.waypoint) {
        setTransientTargetWaypoint(null);
        setTargetWaypointIdRaw(res.waypoint.id);
      }
      return res;
    },
    [saveWaypoint]
  );

  const finishAveraging = useCallback(() => {
    if (!avgActiveRef.current) return;
    avgActiveRef.current = false;
    if (avgTimerRef.current) {
      clearTimeout(avgTimerRef.current);
      avgTimerRef.current = null;
    }
    const result = computeGarminWeightedAverage(avgSamplesRef.current);
    const meta = avgMetaRef.current;
    avgSamplesRef.current = [];
    setAveragingState({active: false, collected: 0, target: 8});

    if (result) {
      saveWaypoint({
        name: meta.name,
        icon: meta.icon,
        lat: result.lat,
        lon: result.lon,
        alt: result.alt,
        accuracy: result.accuracy,
        averagedSamples: result.sampleCount,
      });
    }
  }, [saveWaypoint]);

  const cancelAveraging = useCallback(() => {
    avgActiveRef.current = false;
    avgSamplesRef.current = [];
    if (avgTimerRef.current) {
      clearTimeout(avgTimerRef.current);
      avgTimerRef.current = null;
    }
    setAveragingState({active: false, collected: 0, target: 8});
  }, []);

  const handleIncomingFix = useCallback(
    (newFix: NativeGnssFix) => {
      setFix(newFix);

      if (typeof newFix.bearing === 'number' && (newFix.speed ?? 0) > 1.1 && !isNativeAndroidApp()) {
        setHeadingDeg(newFix.bearing);
      }

      if (avgActiveRef.current) {
        const acc = typeof newFix.accuracy === 'number' ? newFix.accuracy : 15;
        avgSamplesRef.current.push({
          lat: newFix.lat,
          lon: newFix.lon,
          alt: newFix.alt,
          accuracy: acc,
        });
        const bestAcc = Math.min(...avgSamplesRef.current.map((s) => s.accuracy));
        const count = avgSamplesRef.current.length;
        setAveragingState({
          active: true,
          collected: count,
          target: 8,
          bestAcc: Number(bestAcc.toFixed(1)),
        });
        if (count >= 8) {
          finishAveraging();
        }
      }

      if (isRecordingRef.current) {
        const acc = typeof newFix.accuracy === 'number' ? newFix.accuracy : 15;
        if (acc <= 30) {
          setTrackPoints((prev) => {
            const last = prev[prev.length - 1];
            if (last) {
              const dist = haversineMeters(last.lat, last.lon, newFix.lat, newFix.lon);
              if (dist < 5) return prev;
            }
            const nextPt: TrackPoint = {
              lat: newFix.lat,
              lon: newFix.lon,
              alt: newFix.alt,
              accuracy: newFix.accuracy,
              time: newFix.time ?? Date.now(),
            };
            // Keep up to 10,000 breadcrumb points in local storage safely
            const sliced = prev.length >= 10000 ? prev.slice(prev.length - 9999) : prev;
            return [...sliced, nextPt];
          });
        }
      }
    },
    [finishAveraging]
  );

  // Start/stop GNSS + Compass only when Mapa tab is active (or recording a route)
  const shouldKeepGnssRunning = active || isRecordingTrack;

  useEffect(() => {
    if (!shouldKeepGnssRunning) return;

    if (isNativeAndroidApp()) {
      const unsub = subscribeNativeGnssEvents({
        onFix: handleIncomingFix,
        onSatellites: (sats) => setSatellites((prev) => ({...prev, ...sats})),
        onHeading: (deg) => setHeadingDeg(deg),
      });
      void startNativeGnssTracking();
      return () => {
        unsub();
        void stopNativeGnssTracking();
      };
    }

    // Browser / PWA Geolocation fallback
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setSatellites({providerEnabled: false, permissionMissing: true});
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setSatellites({providerEnabled: true, permissionMissing: false});
        handleIncomingFix({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          alt: typeof pos.coords.altitude === 'number' ? pos.coords.altitude : undefined,
          accuracy: pos.coords.accuracy,
          speed: typeof pos.coords.speed === 'number' ? pos.coords.speed : 0,
          bearing: typeof pos.coords.heading === 'number' ? pos.coords.heading : undefined,
          time: pos.timestamp,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setSatellites({providerEnabled: false, permissionMissing: true});
        } else {
          setSatellites({providerEnabled: false, permissionMissing: false});
        }
      },
      {enableHighAccuracy: true, maximumAge: 0, timeout: 15000}
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [shouldKeepGnssRunning, handleIncomingFix, retryToken]);

  const retryGnss = useCallback(() => {
    setSatellites((prev) => ({...prev, permissionMissing: false, providerEnabled: true}));
    setRetryToken((t) => t + 1);
  }, []);

  useEffect(() => {
    return () => {
      if (avgTimerRef.current) clearTimeout(avgTimerRef.current);
    };
  }, []);

  const startAveragingWaypoint = useCallback(
    (name: string, icon: WaypointIcon): {ok: boolean; error?: string} => {
      if (waypoints.length >= MAX_WAYPOINTS) {
        return {ok: false, error: `Límite máximo alcanzado (${MAX_WAYPOINTS} waypoints).`};
      }
      if (!fix) {
        return {ok: false, error: 'Esperando señal de satélites GPS/GLONASS.'};
      }

      avgMetaRef.current = {
        name: name.trim().slice(0, 28) || `WP-${waypoints.length + 1}`,
        icon,
      };
      avgSamplesRef.current = [
        {
          lat: fix.lat,
          lon: fix.lon,
          alt: fix.alt,
          accuracy: typeof fix.accuracy === 'number' ? fix.accuracy : 15,
        },
      ];
      avgActiveRef.current = true;
      setAveragingState({
        active: true,
        collected: 1,
        target: 8,
        bestAcc: typeof fix.accuracy === 'number' ? Number(fix.accuracy.toFixed(1)) : undefined,
      });

      if (avgTimerRef.current) clearTimeout(avgTimerRef.current);
      avgTimerRef.current = setTimeout(() => {
        finishAveraging();
      }, 7500);

      return {ok: true};
    },
    [fix, waypoints.length, finishAveraging]
  );

  const markInstantWaypoint = useCallback(
    (name: string, icon: WaypointIcon): {ok: boolean; error?: string} => {
      if (!fix) {
        return {ok: false, error: 'Sin señal GNSS aún. Usa "Guardar en Mapa" para marcar en la mira.'};
      }
      return saveWaypoint({
        name: name.trim().slice(0, 28) || `WP-${waypoints.length + 1}`,
        icon,
        lat: fix.lat,
        lon: fix.lon,
        alt: fix.alt,
        accuracy: typeof fix.accuracy === 'number' ? Number(fix.accuracy.toFixed(1)) : undefined,
      });
    },
    [fix, waypoints.length, saveWaypoint]
  );

  const markManualWaypoint = useCallback(
    (name: string, icon: WaypointIcon, lat: number, lon: number): {ok: boolean; error?: string} => {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return {ok: false, error: 'Coordenada inválida en el mapa.'};
      }
      return saveWaypoint({
        name: name.trim().slice(0, 28) || `WP-${waypoints.length + 1}`,
        icon,
        lat,
        lon,
      });
    },
    [waypoints.length, saveWaypoint]
  );

  const importWaypoints = useCallback(
    (items: Array<Omit<TopoWaypoint, 'id' | 'createdAt'>>): number => {
      const room = Math.max(0, MAX_WAYPOINTS - waypointsRef.current.length);
      const slice = items.slice(0, room);
      const created = slice.map((item, idx) => ({
        ...item,
        id: `imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: Date.now(),
      }));
      const nextList = [...created, ...waypointsRef.current].slice(0, MAX_WAYPOINTS);
      waypointsRef.current = nextList;
      setWaypoints(nextList);
      return created.length;
    },
    []
  );

  const deleteWaypoint = useCallback((id: string) => {
    setWaypoints((prev) => {
      const next = prev.filter((w) => w.id !== id);
      waypointsRef.current = next;
      return next;
    });
    setTargetWaypointIdRaw((cur) => (cur === id ? null : cur));
  }, []);

  const clearTrack = useCallback(() => {
    setIsRecordingTrack(false);
    setTrackPoints([]);
  }, []);

  const trackStats = useMemo(() => {
    let distanceM = 0;
    let gainM = 0;
    for (let i = 1; i < trackPoints.length; i++) {
      const a = trackPoints[i - 1];
      const b = trackPoints[i];
      distanceM += haversineMeters(a.lat, a.lon, b.lat, b.lon);
      if (typeof a.alt === 'number' && typeof b.alt === 'number') {
        const diff = b.alt - a.alt;
        if (diff > 1.5) gainM += diff;
      }
    }
    return {
      distanceMeters: distanceM,
      elevationGainMeters: Math.round(gainM),
      pointCount: trackPoints.length,
    };
  }, [trackPoints]);

  const targetWaypoint = useMemo(() => {
    if (targetWaypointId === TRANSIENT_WP_ID && transientTargetWaypoint) {
      return transientTargetWaypoint;
    }
    return waypoints.find((w) => w.id === targetWaypointId) ?? null;
  }, [waypoints, targetWaypointId, transientTargetWaypoint]);

  const targetNavigation = useMemo(() => {
    if (!fix || !targetWaypoint) return null;
    const distanceMeters = haversineMeters(fix.lat, fix.lon, targetWaypoint.lat, targetWaypoint.lon);
    const bearingDeg = bearingDegrees(fix.lat, fix.lon, targetWaypoint.lat, targetWaypoint.lon);
    return {
      waypoint: targetWaypoint,
      distanceMeters,
      bearingDeg,
    };
  }, [fix, targetWaypoint]);

  return {
    fix,
    satellites,
    headingDeg,
    waypoints,
    transientTargetWaypoint,
    trackPoints,
    trackStats,
    isRecordingTrack,
    setIsRecordingTrack,
    clearTrack,
    targetWaypointId,
    setTargetWaypointId,
    targetWaypoint,
    targetNavigation,
    averagingState,
    saveWaypoint,
    followTransientWaypoint,
    saveAndFollowWaypoint,
    markInstantWaypoint,
    markManualWaypoint,
    startAveragingWaypoint,
    cancelAveraging,
    importWaypoints,
    deleteWaypoint,
    retryGnss,
  };
}

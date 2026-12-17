import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  isNativeAndroidApp,
  startNativeNavigationViaBridge,
  stopNativeNavigationViaBridge,
  subscribeNativeNavTelemetry,
} from '../lib/nativeMeshBridge';

export type GpsStatus = 'searching' | 'ready' | 'denied' | 'unavailable';

export interface TacticalNavState {
  hasFix: boolean;
  gpsStatus: GpsStatus;
  lat: number;
  lng: number;
  accuracyM: number;
  altitudeM: number;
  hasBarometer: boolean;
  hasHeading: boolean;
  headingDeg: number;
  speedMps: number;
  retryGps: () => void;
}

export const DEFAULT_TACTICAL_LAT = 19.432608;
export const DEFAULT_TACTICAL_LNG = -99.133209;

export function useTacticalNav(batterySaver = false): TacticalNavState {
  const [attempt, setAttempt] = useState(0);
  const [nav, setNav] = useState<Omit<TacticalNavState, 'retryGps'>>({
    hasFix: false,
    gpsStatus: 'searching',
    lat: DEFAULT_TACTICAL_LAT,
    lng: DEFAULT_TACTICAL_LNG,
    accuracyM: 999,
    altitudeM: 0,
    hasBarometer: false,
    hasHeading: false,
    headingDeg: 0,
    speedMps: 0,
  });

  const retryGps = useCallback(() => {
    setNav((prev) => {
      const nextStatus = prev.hasFix ? 'ready' : 'searching';
      return prev.gpsStatus === nextStatus ? prev : {...prev, gpsStatus: nextStatus};
    });
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (isNativeAndroidApp()) {
      void startNativeNavigationViaBridge();
      const unsub = subscribeNativeNavTelemetry((t) => {
        setNav({
          hasFix: t.hasFix,
          gpsStatus: t.hasFix ? 'ready' : 'searching',
          lat: t.hasFix ? t.lat : DEFAULT_TACTICAL_LAT,
          lng: t.hasFix ? t.lng : DEFAULT_TACTICAL_LNG,
          accuracyM: t.accuracyM,
          altitudeM: t.altitudeM,
          hasBarometer: t.hasBarometer,
          hasHeading: t.hasHeading,
          headingDeg: t.headingDeg,
          speedMps: t.speedMps,
        });
      });
      return () => {
        unsub();
        void stopNativeNavigationViaBridge();
      };
    }

    let watchId: number | null = null;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setNav((prev) => ({...prev, gpsStatus: 'unavailable'}));
    } else {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const acc = typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : 25;
          const alt = typeof pos.coords.altitude === 'number' ? pos.coords.altitude : 0;
          const spd =
            typeof pos.coords.speed === 'number' && !Number.isNaN(pos.coords.speed)
              ? pos.coords.speed
              : 0;
          setNav((prev) => ({
            ...prev,
            hasFix: true,
            gpsStatus: 'ready',
            lat,
            lng,
            accuracyM: acc,
            altitudeM: alt,
            speedMps: spd,
            headingDeg:
              typeof pos.coords.heading === 'number' &&
              !Number.isNaN(pos.coords.heading) &&
              !prev.hasHeading
                ? pos.coords.heading
                : prev.headingDeg,
          }));
        },
        (err) => {
          setNav((prev) => ({
            ...prev,
            gpsStatus: prev.hasFix
              ? 'ready'
              : err.code === err.PERMISSION_DENIED
                ? 'denied'
                : 'searching',
          }));
        },
        batterySaver
          ? {enableHighAccuracy: false, maximumAge: 15000, timeout: 20000}
          : {enableHighAccuracy: true, maximumAge: 1500, timeout: 12000}
      );
    }

    const onOrientation = (e: DeviceOrientationEvent) => {
      const webkitHeading = (e as unknown as {webkitCompassHeading?: number}).webkitCompassHeading;
      let deg: number | null = null;
      if (typeof webkitHeading === 'number' && !Number.isNaN(webkitHeading)) {
        deg = webkitHeading;
      } else if (typeof e.alpha === 'number' && !Number.isNaN(e.alpha)) {
        deg = (360 - e.alpha) % 360;
      }
      if (deg !== null) {
        setNav((prev) => ({
          ...prev,
          hasHeading: true,
          headingDeg: deg as number,
        }));
      }
    };

    window.addEventListener('deviceorientationabsolute', onOrientation as EventListener, true);
    window.addEventListener('deviceorientation', onOrientation, true);

    return () => {
      if (watchId !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchId);
      }
      window.removeEventListener('deviceorientationabsolute', onOrientation as EventListener, true);
      window.removeEventListener('deviceorientation', onOrientation, true);
    };
  }, [attempt, batterySaver]);

  return useMemo(() => ({...nav, retryGps}), [nav, retryGps]);
}

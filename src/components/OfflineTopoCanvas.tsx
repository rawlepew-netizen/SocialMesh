import React, {useEffect, useRef} from 'react';
import type {FeatureCollection, Geometry, Position} from 'geojson';
import type {PMTiles} from 'pmtiles';
import type {NativeGnssFix} from '../lib/nativeMeshBridge';
import {
  OFFLINE_COUNTRY_BORDERS,
  OFFLINE_LANDMARKS,
  OFFLINE_TOPO_RELIEF,
  OFFLINE_WORLD_LANDMASS,
} from '../lib/offlineBaseMap';
import type {TopoWaypoint, TrackPoint, WaypointIcon} from '../lib/offlineTopoEngine';

interface OfflineTopoCanvasProps {
  centerLat: number;
  centerLon: number;
  zoom: number;
  onViewportChange: (lat: number, lon: number, zoom: number, fromUser: boolean) => void;
  fix: NativeGnssFix | null;
  headingDeg: number;
  waypoints: TopoWaypoint[];
  targetWaypointId: string | null;
  onSelectWaypoint: (id: string) => void;
  trackPoints: TrackPoint[];
  customGeoJson: FeatureCollection<Geometry>;
  rasterPmtiles: PMTiles | null;
  rasterBounds?: {minZoom: number; maxZoom: number} | null;
}

const WAYPOINT_COLORS: Record<WaypointIcon, string> = {
  pin: '#F59E0B',
  camp: '#10B981',
  water: '#38BDF8',
  peak: '#E2E8F0',
  alert: '#EF4444',
};

const MAX_LAT = 85.05112878;

function clampLat(lat: number): number {
  return Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
}

function normLon(lon: number): number {
  let l = ((lon + 180) % 360 + 360) % 360 - 180;
  if (l === -180 && lon > 0) l = 180;
  return l;
}

function lonToWorldX(lon: number): number {
  return (lon + 180) / 360;
}

function latToWorldY(lat: number): number {
  const rad = (clampLat(lat) * Math.PI) / 180;
  return 0.5 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / (2 * Math.PI);
}

function worldXToLon(wx: number): number {
  return normLon(wx * 360 - 180);
}

function worldYToLat(wy: number): number {
  const n = Math.PI - 2 * Math.PI * Math.max(0, Math.min(1, wy));
  return clampLat((180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))));
}

const MAX_ZOOM = 22;

function getGridStepDegrees(zoom: number): number {
  if (zoom < 3.2) return 20;
  if (zoom < 5) return 10;
  if (zoom < 7) return 5;
  if (zoom < 9) return 1;
  if (zoom < 11) return 0.25;
  if (zoom < 13) return 0.05;
  if (zoom < 15) return 0.01;
  if (zoom < 17) return 0.002;
  if (zoom < 19) return 0.0005;
  return 0.0001;
}

function chooseNiceScaleMeters(targetMeters: number): number {
  const steps = [
    1, 2, 3, 5, 10, 20, 50, 100, 200, 500,
    1000, 2000, 5000, 10000, 20000, 50000,
    100000, 200000, 500000, 1000000, 2000000,
  ];
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i] <= targetMeters) return steps[i];
  }
  return 1;
}

export const OfflineTopoCanvas: React.FC<OfflineTopoCanvasProps> = ({
  centerLat,
  centerLon,
  zoom,
  onViewportChange,
  fix,
  headingDeg,
  waypoints,
  targetWaypointId,
  onSelectWaypoint,
  trackPoints,
  customGeoJson,
  rasterPmtiles,
  rasterBounds,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stateRef = useRef({
    centerLat,
    centerLon,
    zoom,
    fix,
    headingDeg,
    waypoints,
    targetWaypointId,
    trackPoints,
    customGeoJson,
    rasterPmtiles,
    rasterBounds,
  });
  stateRef.current = {
    centerLat,
    centerLon,
    zoom,
    fix,
    headingDeg,
    waypoints,
    targetWaypointId,
    trackPoints,
    customGeoJson,
    rasterPmtiles,
    rasterBounds,
  };

  const tileCacheRef = useRef<Map<string, ImageBitmap | 'pending' | 'empty'>>(new Map());
  const lastArchiveRef = useRef<PMTiles | null>(null);
  const rafRef = useRef<number | null>(null);
  const renderRef = useRef<() => void>(() => {});

  const pointersRef = useRef<Map<number, {x: number; y: number}>>(new Map());
  const dragStartRef = useRef<{x: number; y: number; moved: boolean} | null>(null);
  const pinchRef = useRef<{dist: number} | null>(null);

  // Clear cached raster bitmaps when user loads a new PMTiles file
  useEffect(() => {
    if (lastArchiveRef.current !== rasterPmtiles) {
      for (const val of tileCacheRef.current.values()) {
        if (val && typeof val === 'object' && 'close' in val) {
          val.close();
        }
      }
      tileCacheRef.current.clear();
      lastArchiveRef.current = rasterPmtiles;
    }
  }, [rasterPmtiles]);

  useEffect(() => {
    const drawFrame = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const cssW = container.clientWidth;
      const cssH = container.clientHeight;
      if (cssW <= 0 || cssH <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      const {
        centerLat: cLat,
        centerLon: cLon,
        zoom: z,
        fix: curFix,
        headingDeg: curHeading,
        waypoints: wps,
        targetWaypointId: targetId,
        trackPoints: trk,
        customGeoJson: customFc,
        rasterPmtiles: archive,
        rasterBounds: rBounds,
      } = stateRef.current;

      const worldSize = 256 * Math.pow(2, z);
      const cx = lonToWorldX(cLon) * worldSize;
      const cy = latToWorldY(cLat) * worldSize;

      const toScreen = (lon: number, lat: number): [number, number] => {
        let dx = lonToWorldX(lon) * worldSize - cx;
        if (dx > worldSize / 2) dx -= worldSize;
        if (dx < -worldSize / 2) dx += worldSize;
        const dy = latToWorldY(lat) * worldSize - cy;
        return [cssW / 2 + dx, cssH / 2 + dy];
      };

      // 1. Ocean background
      ctx.fillStyle = '#091824';
      ctx.fillRect(0, 0, cssW, cssH);

      // Helper to trace GeoJSON rings & lines
      const drawRingPath = (ring: Position[]) => {
        if (ring.length < 2) return;
        for (let i = 0; i < ring.length; i++) {
          const [sx, sy] = toScreen(ring[i][0], ring[i][1]);
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
      };

      const drawFeatureCollection = (
        fc: FeatureCollection<Geometry>,
        opts: {
          fillStyle?: string | ((props: Record<string, unknown> | null | undefined) => string);
          strokeStyle?: string;
          lineWidth?: number;
          dash?: number[];
          pointColor?: string;
        }
      ) => {
        for (const feat of fc.features) {
          const geom = feat.geometry;
          if (!geom) continue;
          const props = (feat.properties ?? null) as Record<string, unknown> | null;

          if (geom.type === 'Polygon') {
            ctx.beginPath();
            for (const ring of geom.coordinates) drawRingPath(ring);
            ctx.closePath();
            if (opts.fillStyle) {
              ctx.fillStyle =
                typeof opts.fillStyle === 'function' ? opts.fillStyle(props) : opts.fillStyle;
              ctx.fill();
            }
            if (opts.strokeStyle) {
              ctx.strokeStyle = opts.strokeStyle;
              ctx.lineWidth = opts.lineWidth ?? 1;
              ctx.setLineDash(opts.dash ?? []);
              ctx.stroke();
            }
          } else if (geom.type === 'MultiPolygon') {
            ctx.beginPath();
            for (const poly of geom.coordinates) {
              for (const ring of poly) drawRingPath(ring);
            }
            if (opts.fillStyle) {
              ctx.fillStyle =
                typeof opts.fillStyle === 'function' ? opts.fillStyle(props) : opts.fillStyle;
              ctx.fill();
            }
            if (opts.strokeStyle) {
              ctx.strokeStyle = opts.strokeStyle;
              ctx.lineWidth = opts.lineWidth ?? 1;
              ctx.setLineDash(opts.dash ?? []);
              ctx.stroke();
            }
          } else if (geom.type === 'LineString') {
            ctx.beginPath();
            drawRingPath(geom.coordinates);
            if (opts.strokeStyle) {
              ctx.strokeStyle = opts.strokeStyle;
              ctx.lineWidth = opts.lineWidth ?? 1.2;
              ctx.setLineDash(opts.dash ?? []);
              ctx.stroke();
            }
          } else if (geom.type === 'MultiLineString') {
            ctx.beginPath();
            for (const line of geom.coordinates) drawRingPath(line);
            if (opts.strokeStyle) {
              ctx.strokeStyle = opts.strokeStyle;
              ctx.lineWidth = opts.lineWidth ?? 1.2;
              ctx.setLineDash(opts.dash ?? []);
              ctx.stroke();
            }
          } else if (geom.type === 'Point' && opts.pointColor) {
            const [px, py] = toScreen(geom.coordinates[0], geom.coordinates[1]);
            ctx.beginPath();
            ctx.arc(px, py, 4, 0, Math.PI * 2);
            ctx.fillStyle = opts.pointColor;
            ctx.fill();
          }
        }
        ctx.setLineDash([]);
      };

      // 2. Built-in World Landmasses
      drawFeatureCollection(OFFLINE_WORLD_LANDMASS, {
        fillStyle: '#1B2F23',
        strokeStyle: '#4B8B66',
        lineWidth: 1.5,
      });

      // 3. Built-in Mountain & Highland Relief Bands
      drawFeatureCollection(OFFLINE_TOPO_RELIEF, {
        fillStyle: (props) => (props?.tier === 2 ? '#3A6047' : '#284533'),
        strokeStyle: '#5C8A6D',
        lineWidth: 0.9,
      });

      // 4. Country Borders
      drawFeatureCollection(OFFLINE_COUNTRY_BORDERS, {
        strokeStyle: '#7C93A6',
        lineWidth: 1.1,
        dash: [5, 4],
      });

      // 5. Optional Raster PMTiles overlay (decoded directly via archive.getZxy)
      if (archive) {
        const minZ = rBounds?.minZoom ?? 0;
        const maxZ = rBounds?.maxZoom ?? 16;
        const tz = Math.max(minZ, Math.min(maxZ, Math.round(z)));
        const nTiles = 1 << tz;
        const tileScale = worldSize / nTiles;

        const minX = Math.floor((cx - cssW / 2) / tileScale);
        const maxX = Math.floor((cx + cssW / 2) / tileScale);
        const minY = Math.max(0, Math.floor((cy - cssH / 2) / tileScale));
        const maxY = Math.min(nTiles - 1, Math.floor((cy + cssH / 2) / tileScale));

        for (let tx = minX; tx <= maxX; tx++) {
          const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
          for (let ty = minY; ty <= maxY; ty++) {
            const key = `${tz}/${wrappedX}/${ty}`;
            const cached = tileCacheRef.current.get(key);
            const drawX = cssW / 2 + (tx * tileScale - cx);
            const drawY = cssH / 2 + (ty * tileScale - cy);

            if (cached && typeof cached === 'object') {
              ctx.drawImage(cached, drawX, drawY, tileScale + 0.5, tileScale + 0.5);
            } else if (!cached) {
              tileCacheRef.current.set(key, 'pending');
              archive
                .getZxy(tz, wrappedX, ty)
                .then(async (res) => {
                  if (!res?.data) {
                    tileCacheRef.current.set(key, 'empty');
                    return;
                  }
                  const bmp = await createImageBitmap(new Blob([res.data]));
                  if (tileCacheRef.current.size > 160) {
                    const firstKey = tileCacheRef.current.keys().next().value;
                    if (firstKey) {
                      const old = tileCacheRef.current.get(firstKey);
                      if (old && typeof old === 'object' && 'close' in old) old.close();
                      tileCacheRef.current.delete(firstKey);
                    }
                  }
                  tileCacheRef.current.set(key, bmp);
                  renderRef.current();
                })
                .catch(() => {
                  tileCacheRef.current.set(key, 'empty');
                });
            }
          }
        }
      }

      // 6. Adaptive Coordinate Grid + Labels (never floods the screen)
      const stepDeg = getGridStepDegrees(z);
      const decimals =
        stepDeg >= 1 ? 0 : stepDeg >= 0.1 ? 1 : stepDeg >= 0.01 ? 2 : stepDeg >= 0.001 ? 3 : 4;
      const viewLeftLon = worldXToLon((cx - cssW / 2) / worldSize);
      const viewRightLon = worldXToLon((cx + cssW / 2) / worldSize);
      const viewTopLat = worldYToLat((cy - cssH / 2) / worldSize);
      const viewBottomLat = worldYToLat((cy + cssH / 2) / worldSize);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 0.8;
      ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
      ctx.fillStyle = 'rgba(196, 204, 198, 0.65)';

      // Latitude parallels
      const startLat = Math.floor(viewBottomLat / stepDeg) * stepDeg;
      for (let lat = startLat; lat <= viewTopLat + stepDeg; lat += stepDeg) {
        if (lat < -80 || lat > 80) continue;
        const [, sy] = toScreen(cLon, lat);
        if (sy < 0 || sy > cssH) continue;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(cssW, sy);
        ctx.stroke();
        ctx.fillText(`${lat.toFixed(decimals)}°`, 6, Math.max(12, sy - 3));
      }

      // Longitude meridians (only draw when non-wrapping or narrow span)
      if (viewRightLon > viewLeftLon) {
        const startLon = Math.floor(viewLeftLon / stepDeg) * stepDeg;
        for (let lon = startLon; lon <= viewRightLon + stepDeg; lon += stepDeg) {
          const [sx] = toScreen(lon, cLat);
          if (sx < 0 || sx > cssW) continue;
          ctx.beginPath();
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, cssH);
          ctx.stroke();
          ctx.fillText(`${lon.toFixed(decimals)}°`, sx + 3, 12);
        }
      }

      // 7. Custom .gpx / .geojson layers
      if (customFc.features.length > 0) {
        drawFeatureCollection(customFc, {
          fillStyle: 'rgba(16, 185, 129, 0.16)',
          strokeStyle: '#F59E0B',
          lineWidth: 1.6,
          pointColor: '#F59E0B',
        });
      }

      // 8. Reference Cities & Peaks
      ctx.font = '11px system-ui, -apple-system, sans-serif';
      for (const lm of OFFLINE_LANDMARKS) {
        if (z < lm.minZoom) continue;
        const [lx, ly] = toScreen(lm.lon, lm.lat);
        if (lx < -40 || lx > cssW + 40 || ly < -20 || ly > cssH + 20) continue;

        if (lm.kind === 'peak') {
          ctx.beginPath();
          ctx.moveTo(lx, ly - 5);
          ctx.lineTo(lx - 4.5, ly + 3);
          ctx.lineTo(lx + 4.5, ly + 3);
          ctx.closePath();
          ctx.fillStyle = '#E2E8F0';
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(lx, ly, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = '#CBD5E1';
          ctx.fill();
        }

        ctx.fillStyle = 'rgba(9, 13, 11, 0.78)';
        ctx.fillText(lm.name, lx + 7, ly + 4);
        ctx.fillStyle = lm.kind === 'peak' ? '#FDE68A' : '#CBD5E1';
        ctx.fillText(lm.name, lx + 6, ly + 3);
      }

      // 9. Recorded GPS Route Track
      if (trk.length >= 2) {
        ctx.beginPath();
        for (let i = 0; i < trk.length; i++) {
          const [tx, ty] = toScreen(trk[i].lon, trk[i].lat);
          if (i === 0) ctx.moveTo(tx, ty);
          else ctx.lineTo(tx, ty);
        }
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      // 10. Go-To Bearing Dashed Amber Line
      const targetWp = targetId ? wps.find((w) => w.id === targetId) : null;
      if (curFix && targetWp) {
        const [ux, uy] = toScreen(curFix.lon, curFix.lat);
        const [wx, wy] = toScreen(targetWp.lon, targetWp.lat);
        ctx.beginPath();
        ctx.setLineDash([7, 5]);
        ctx.moveTo(ux, uy);
        ctx.lineTo(wx, wy);
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 11. Waypoints (up to 100)
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      for (const wp of wps) {
        const [wx, wy] = toScreen(wp.lon, wp.lat);
        if (wx < -30 || wx > cssW + 30 || wy < -30 || wy > cssH + 30) continue;
        const isTarget = wp.id === targetId;
        const color = WAYPOINT_COLORS[wp.icon] ?? '#F59E0B';

        if (isTarget) {
          ctx.beginPath();
          ctx.arc(wx, wy, 12, 0, Math.PI * 2);
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(wx, wy, isTarget ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#090D0B';
        ctx.stroke();

        ctx.fillStyle = 'rgba(9, 13, 11, 0.85)';
        ctx.fillText(wp.name, wx + 9, wy + 4);
        ctx.fillStyle = '#F2F4F2';
        ctx.fillText(wp.name, wx + 8, wy + 3);
      }

      // 12. Live User GNSS Fix + Compass Cone
      if (curFix) {
        const [ux, uy] = toScreen(curFix.lon, curFix.lat);
        const metersPerPx =
          (156543.03392 * Math.cos((curFix.lat * Math.PI) / 180)) / Math.pow(2, z);
        const accPx =
          typeof curFix.accuracy === 'number'
            ? Math.max(12, Math.min(160, curFix.accuracy / Math.max(0.005, metersPerPx)))
            : 16;

        // Accuracy halo
        ctx.beginPath();
        ctx.arc(ux, uy, accPx, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.7)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Heading directional cone
        const rad = ((curHeading - 90) * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(ux, uy);
        ctx.arc(ux, uy, 22, rad - 0.35, rad + 0.35);
        ctx.closePath();
        ctx.fillStyle = 'rgba(52, 211, 153, 0.32)';
        ctx.fill();

        // Center GNSS dot
        ctx.beginPath();
        ctx.arc(ux, uy, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#34D399';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#090D0B';
        ctx.stroke();
      }

      // 13. Metric Scale Bar (bottom-left, supports down to 1m / 3m Garmin zoom)
      const metersPerPxCenter =
        (156543.03392 * Math.cos((cLat * Math.PI) / 180)) / Math.pow(2, z);
      const scaleMeters = chooseNiceScaleMeters(metersPerPxCenter * 96);
      const barPx = Math.max(24, Math.round(scaleMeters / Math.max(0.005, metersPerPxCenter)));
      const scaleLabel =
        scaleMeters >= 1000 ? `${scaleMeters / 1000} km` : `${scaleMeters} m`;

      ctx.fillStyle = 'rgba(9, 13, 11, 0.78)';
      ctx.fillRect(8, cssH - 28, barPx + 12, 20);
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(14, cssH - 18);
      ctx.lineTo(14, cssH - 13);
      ctx.lineTo(14 + barPx, cssH - 13);
      ctx.lineTo(14 + barPx, cssH - 18);
      ctx.stroke();
      ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText(scaleLabel, 16, cssH - 17);

      ctx.restore();
    };

    renderRef.current = drawFrame;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(drawFrame);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [
    centerLat,
    centerLon,
    zoom,
    fix,
    headingDeg,
    waypoints,
    targetWaypointId,
    trackPoints,
    customGeoJson,
    rasterPmtiles,
    rasterBounds,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => renderRef.current());
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, {x: e.clientX, y: e.clientY});

    if (pointersRef.current.size === 1) {
      dragStartRef.current = {x: e.clientX, y: e.clientY, moved: false};
      pinchRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchRef.current = {dist};
      dragStartRef.current = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const prev = pointersRef.current.get(e.pointerId);
    if (!prev) return;

    pointersRef.current.set(e.pointerId, {x: e.clientX, y: e.clientY});

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchRef.current.dist > 10 && dist > 10) {
        const deltaZoom = Math.log2(dist / pinchRef.current.dist);
        const nextZoom = Math.max(1.5, Math.min(MAX_ZOOM, stateRef.current.zoom + deltaZoom));
        onViewportChange(stateRef.current.centerLat, stateRef.current.centerLon, nextZoom, true);
      }
      pinchRef.current = {dist};
      return;
    }

    if (pointersRef.current.size === 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (dragStartRef.current && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
        dragStartRef.current.moved = true;
      }

      const worldSize = 256 * Math.pow(2, stateRef.current.zoom);
      const wx = lonToWorldX(stateRef.current.centerLon) - dx / worldSize;
      const wy = latToWorldY(stateRef.current.centerLat) - dy / worldSize;
      onViewportChange(worldYToLat(wy), worldXToLon(wx), stateRef.current.zoom, true);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;

    if (dragStartRef.current && !dragStartRef.current.moved) {
      // Tap without drag -> check if user tapped near a waypoint to set Go-To
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const tapX = e.clientX - rect.left;
        const tapY = e.clientY - rect.top;
        const worldSize = 256 * Math.pow(2, stateRef.current.zoom);
        const cx = lonToWorldX(stateRef.current.centerLon) * worldSize;
        const cy = latToWorldY(stateRef.current.centerLat) * worldSize;

        for (const wp of stateRef.current.waypoints) {
          let dx = lonToWorldX(wp.lon) * worldSize - cx;
          if (dx > worldSize / 2) dx -= worldSize;
          if (dx < -worldSize / 2) dx += worldSize;
          const dy = latToWorldY(wp.lat) * worldSize - cy;
          const wx = rect.width / 2 + dx;
          const wy = rect.height / 2 + dy;
          if (Math.hypot(tapX - wx, tapY - wy) <= 20) {
            onSelectWaypoint(wp.id);
            break;
          }
        }
      }
    }
    dragStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.5 : -0.5;
    const nextZoom = Math.max(1.5, Math.min(MAX_ZOOM, stateRef.current.zoom + step));
    onViewportChange(stateRef.current.centerLat, stateRef.current.centerLon, nextZoom, true);
  };

  return (
    <div ref={containerRef} className="w-full h-full relative overflow-hidden">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className="w-full h-full block touch-none cursor-grab active:cursor-grabbing"
      />
    </div>
  );
};

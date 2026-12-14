import {PMTiles, TileType, type Source} from 'pmtiles';
import {isNativeAndroidApp, shareGpxViaBridge} from './nativeMeshBridge';

export interface RoutePoint {
  lat: number;
  lng: number;
  altM: number;
  accM: number;
  ts: number;
  difficultAccess?: boolean;
  overWater?: boolean;
}

export interface SavedRoute {
  id: string;
  name: string;
  createdAt: number;
  points: RoutePoint[];
  minAltM: number;
  maxAltM: number;
  totalDistanceM: number;
  senderCallsign?: string;
  shared?: boolean;
  visible?: boolean;
}

export type WaypointCategory = 'normal' | 'water' | 'danger';

export interface SavedWaypoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  altM: number;
  accM: number;
  category: WaypointCategory;
  createdAt: number;
  senderCallsign?: string;
  shared?: boolean;
}

export interface TopoFeature {
  id: string;
  kind: 'contour' | 'trail' | 'water' | 'water-poly';
  coords: Array<[number, number]>; // [lng, lat]
  rings?: Array<Array<[number, number]>>;
  label?: string;
  elevationM?: number;
}

export interface LoadedTopoMap {
  name: string;
  format: 'pmtiles' | 'geojson' | 'gpx';
  bounds?: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  features: TopoFeature[];
  pmtiles?: PMTiles;
  minZoom?: number;
  maxZoom?: number;
  isRasterTiles?: boolean;
}

export const GARMIN_ERROR_MARGIN_M = 32;

const ROUTES_STORAGE_KEY = 'mesh_chat_routes_v1';
const WAYPOINTS_STORAGE_KEY = 'mesh_chat_waypoints_v1';

export function loadSavedRoutes(): SavedRoute[] {
  try {
    const raw = localStorage.getItem(ROUTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is SavedRoute =>
        Boolean(r) &&
        typeof r === 'object' &&
        typeof (r as SavedRoute).id === 'string' &&
        Array.isArray((r as SavedRoute).points)
    );
  } catch {
    return [];
  }
}

export function saveRoutesToStorage(routes: SavedRoute[]): void {
  try {
    localStorage.setItem(ROUTES_STORAGE_KEY, JSON.stringify(routes));
  } catch {
    // Ignore storage quota error
  }
}

export function loadSavedWaypoints(): SavedWaypoint[] {
  try {
    const raw = localStorage.getItem(WAYPOINTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (w): w is SavedWaypoint =>
        Boolean(w) &&
        typeof w === 'object' &&
        typeof (w as SavedWaypoint).id === 'string' &&
        typeof (w as SavedWaypoint).lat === 'number' &&
        typeof (w as SavedWaypoint).lng === 'number'
    );
  } catch {
    return [];
  }
}

export function saveWaypointsToStorage(waypoints: SavedWaypoint[]): void {
  try {
    localStorage.setItem(WAYPOINTS_STORAGE_KEY, JSON.stringify(waypoints));
  } catch {
    // Ignore storage quota error
  }
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) *
      Math.cos(lat2 * toRad) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function computeRouteStats(points: RoutePoint[]): {
  minAltM: number;
  maxAltM: number;
  totalDistanceM: number;
} {
  if (points.length === 0) {
    return {minAltM: 0, maxAltM: 0, totalDistanceM: 0};
  }
  let minAltM = points[0].altM;
  let maxAltM = points[0].altM;
  let totalDistanceM = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.altM < minAltM) minAltM = p.altM;
    if (p.altM > maxAltM) maxAltM = p.altM;
    if (i > 0) {
      totalDistanceM += haversineMeters(
        points[i - 1].lat,
        points[i - 1].lng,
        p.lat,
        p.lng
      );
    }
  }
  return {minAltM, maxAltM, totalDistanceM};
}

/**
 * Red at low altitude -> Orange at mid altitude -> Yellow at high altitude
 */
export function altitudeToRouteColor(
  altM: number,
  minAltM: number,
  maxAltM: number
): string {
  const span = Math.max(25, maxAltM - minAltM);
  const effectiveMin = maxAltM - minAltM < 25 ? Math.max(0, minAltM - 5) : minAltM;
  const t = Math.max(0, Math.min(1, (altM - effectiveMin) / span));

  // t=0 => #EF4444 (239, 68, 68) Red
  // t=0.5 => #F97316 (249, 115, 22) Orange
  // t=1 => #FACC15 (250, 204, 21) Yellow
  let r: number;
  let g: number;
  let b: number;
  if (t < 0.5) {
    const k = t * 2;
    r = Math.round(239 + (249 - 239) * k);
    g = Math.round(68 + (115 - 68) * k);
    b = Math.round(68 + (22 - 68) * k);
  } else {
    const k = (t - 0.5) * 2;
    r = Math.round(249 + (250 - 249) * k);
    g = Math.round(115 + (204 - 115) * k);
    b = Math.round(22 + (21 - 22) * k);
  }
  return `rgb(${r}, ${g}, ${b})`;
}

export function metersPerPixelAtZoom(lat: number, zoom: number): number {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  return (156543.03392 * Math.cos((clampedLat * Math.PI) / 180)) / Math.pow(2, zoom);
}

export function pickGarminScaleBar(metersPerPx: number): {
  meters: number;
  widthPx: number;
  label: string;
} {
  const candidates = [
    10, 20, 32, 50, 100, 200, 300, 500, 1000, 2000, 5000, 10000, 25000, 50000,
  ];
  for (const m of candidates) {
    const px = m / Math.max(0.01, metersPerPx);
    if (px >= 46 && px <= 125) {
      return {
        meters: m,
        widthPx: px,
        label: m >= 1000 ? `${m / 1000} km` : `${m} m`,
      };
    }
  }
  const fallbackM = candidates[candidates.length - 1];
  return {
    meters: fallbackM,
    widthPx: Math.max(46, Math.min(125, fallbackM / Math.max(0.01, metersPerPx))),
    label: `${fallbackM / 1000} km`,
  };
}

export function formatCoordPair(lat: number, lng: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'O';
  return `${Math.abs(lat).toFixed(5)}°${ns} ${Math.abs(lng).toFixed(5)}°${ew}`;
}

export function formatDistanceLabel(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

export function bearingDegrees(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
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

export function cardinalShortLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return dirs[idx];
}

export function computeElevationGainLoss(points: RoutePoint[]): {
  gainM: number;
  lossM: number;
} {
  let gainM = 0;
  let lossM = 0;
  for (let i = 1; i < points.length; i++) {
    const diff = points[i].altM - points[i - 1].altM;
    if (diff > 1.2) gainM += diff;
    else if (diff < -1.2) lossM += Math.abs(diff);
  }
  return {gainM: Math.round(gainM), lossM: Math.round(lossM)};
}

export function estimateWalkMinutes(distanceM: number, elevationDiffM = 0): number {
  // Tactical foot pace ~4.2 km/h (70 m/min) + 10 min per 100m climb
  const climbM = Math.max(0, elevationDiffM);
  const mins = distanceM / 70 + climbM / 10;
  return Math.max(1, Math.round(mins));
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildRouteGpx(route: SavedRoute): string {
  const trkPts = route.points
    .map((p) => {
      const flags: string[] = [];
      if (p.difficultAccess) flags.push('DificilAcceso');
      if (p.overWater) flags.push('SobreAgua');
      const desc = flags.length > 0 ? `<desc>${flags.join(',')}</desc>` : '';
      return `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lng.toFixed(7)}"><ele>${p.altM.toFixed(1)}</ele><time>${new Date(p.ts).toISOString()}</time>${desc}</trkpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="social mesh tactical" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(route.name)}</name>
    <time>${new Date(route.createdAt).toISOString()}</time>
  </metadata>
  <trk>
    <name>${escapeXml(route.name)}</name>
    <trkseg>
${trkPts}
    </trkseg>
  </trk>
</gpx>`;
}

export function buildWaypointsGpx(waypoints: SavedWaypoint[], title = 'Waypoints social mesh'): string {
  const wpts = waypoints
    .map((w) => {
      const sym =
        w.category === 'danger'
          ? 'Skull and Crossbones'
          : w.category === 'water'
            ? 'Drinking Water'
            : 'Flag, Yellow';
      return `  <wpt lat="${w.lat.toFixed(7)}" lon="${w.lng.toFixed(7)}">
    <ele>${w.altM.toFixed(1)}</ele>
    <time>${new Date(w.createdAt).toISOString()}</time>
    <name>${escapeXml(w.name)}</name>
    <sym>${sym}</sym>
    <type>${w.category}</type>
  </wpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="social mesh tactical" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(title)}</name>
  </metadata>
${wpts}
</gpx>`;
}

export async function downloadOrShareGpx(
  fileName: string,
  gpxContent: string
): Promise<boolean> {
  if (isNativeAndroidApp()) {
    const res = await shareGpxViaBridge(fileName, gpxContent);
    if (res.handled && res.ok) {
      return true;
    }
  }
  try {
    const blob = new Blob([gpxContent], {type: 'application/gpx+xml;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName.toLowerCase().endsWith('.gpx') ? fileName : `${fileName}.gpx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return true;
  } catch {
    return false;
  }
}

class BlobFileSource implements Source {
  private readonly file: File;

  constructor(file: File) {
    this.file = file;
  }

  getKey(): string {
    return `${this.file.name}-${this.file.size}`;
  }

  async getBytes(offset: number, length: number): Promise<{data: ArrayBuffer}> {
    const slice = this.file.slice(offset, offset + length);
    const data = await slice.arrayBuffer();
    return {data};
  }
}

function isWaterProperty(props: Record<string, unknown> | null | undefined): boolean {
  if (!props) return false;
  const raw = JSON.stringify(props).toLowerCase();
  return (
    raw.includes('water') ||
    raw.includes('lake') ||
    raw.includes('sea') ||
    raw.includes('ocean') ||
    raw.includes('river') ||
    raw.includes('coast') ||
    raw.includes('reservoir') ||
    raw.includes('lago') ||
    raw.includes('laguna') ||
    raw.includes('mar') ||
    raw.includes('río') ||
    raw.includes('rio') ||
    raw.includes('bahía') ||
    raw.includes('bahia') ||
    raw.includes('estero') ||
    raw.includes('presa')
  );
}

function expandBounds(
  bounds: [number, number, number, number] | undefined,
  lng: number,
  lat: number
): [number, number, number, number] {
  if (!bounds) return [lng, lat, lng, lat];
  return [
    Math.min(bounds[0], lng),
    Math.min(bounds[1], lat),
    Math.max(bounds[2], lng),
    Math.max(bounds[3], lat),
  ];
}

export async function parseTopoFile(file: File): Promise<LoadedTopoMap> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.pmtiles')) {
    const pm = new PMTiles(new BlobFileSource(file));
    const header = await pm.getHeader();
    const bounds: [number, number, number, number] = [
      header.minLon,
      header.minLat,
      header.maxLon,
      header.maxLat,
    ];
    const isRaster =
      header.tileType === TileType.Png ||
      header.tileType === TileType.Jpeg ||
      header.tileType === TileType.Webp ||
      header.tileType === TileType.Avif;

    return {
      name: file.name,
      format: 'pmtiles',
      bounds,
      features: [],
      pmtiles: pm,
      minZoom: header.minZoom,
      maxZoom: header.maxZoom,
      isRasterTiles: isRaster,
    };
  }

  const text = await file.text();

  if (lowerName.endsWith('.gpx')) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const features: TopoFeature[] = [];
    let bounds: [number, number, number, number] | undefined;

    const trks = Array.from(doc.querySelectorAll('trk, rte'));
    trks.forEach((trk, idx) => {
      const name = trk.querySelector('name')?.textContent?.trim() || `Topo-${idx + 1}`;
      const pts = Array.from(trk.querySelectorAll('trkpt, rtept'));
      const coords: Array<[number, number]> = [];
      for (const pt of pts) {
        const lat = Number(pt.getAttribute('lat'));
        const lng = Number(pt.getAttribute('lon'));
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          coords.push([lng, lat]);
          bounds = expandBounds(bounds, lng, lat);
        }
      }
      if (coords.length >= 2) {
        const lowerLabel = name.toLowerCase();
        features.push({
          id: `gpx-trk-${idx}`,
          kind:
            lowerLabel.includes('agua') || lowerLabel.includes('río') || lowerLabel.includes('lago')
              ? 'water'
              : 'trail',
          coords,
          label: name,
        });
      }
    });

    return {
      name: file.name,
      format: 'gpx',
      bounds,
      features,
    };
  }

  // Default: GeoJSON (.geojson / .json)
  const json = JSON.parse(text) as {
    type?: string;
    features?: Array<{
      properties?: Record<string, unknown>;
      geometry?: {
        type?: string;
        coordinates?: unknown;
      };
    }>;
  };

  const features: TopoFeature[] = [];
  let bounds: [number, number, number, number] | undefined;
  const rawList = Array.isArray(json.features) ? json.features : [];

  rawList.forEach((feat, idx) => {
    const geom = feat.geometry;
    if (!geom || !geom.coordinates) return;
    const props = feat.properties ?? {};
    const water = isWaterProperty(props);
    const ele =
      typeof props.ele === 'number'
        ? props.ele
        : typeof props.elevation === 'number'
          ? props.elevation
          : undefined;
    const label =
      typeof props.name === 'string'
        ? props.name
        : ele !== undefined
          ? `${Math.round(ele)}m`
          : undefined;

    const pushLine = (ring: Array<[number, number]>, kind: TopoFeature['kind'], suffix: string) => {
      const clean: Array<[number, number]> = [];
      for (const pt of ring) {
        if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
          clean.push([Number(pt[0]), Number(pt[1])]);
          bounds = expandBounds(bounds, Number(pt[0]), Number(pt[1]));
        }
      }
      if (clean.length >= 2) {
        features.push({
          id: `gj-${idx}-${suffix}`,
          kind,
          coords: clean,
          label,
          elevationM: ele,
        });
      }
    };

    if (geom.type === 'LineString') {
      pushLine(
        geom.coordinates as Array<[number, number]>,
        water ? 'water' : ele !== undefined ? 'contour' : 'trail',
        'ls'
      );
    } else if (geom.type === 'MultiLineString') {
      (geom.coordinates as Array<Array<[number, number]>>).forEach((line, li) =>
        pushLine(line, water ? 'water' : ele !== undefined ? 'contour' : 'trail', `mls-${li}`)
      );
    } else if (geom.type === 'Polygon') {
      const polyRings = geom.coordinates as Array<Array<[number, number]>>;
      if (polyRings.length > 0) {
        const outer = polyRings[0];
        if (water) {
          const cleanOuter: Array<[number, number]> = [];
          for (const pt of outer) {
            if (Array.isArray(pt) && pt.length >= 2) {
              cleanOuter.push([Number(pt[0]), Number(pt[1])]);
              bounds = expandBounds(bounds, Number(pt[0]), Number(pt[1]));
            }
          }
          if (cleanOuter.length >= 3) {
            features.push({
              id: `gj-${idx}-wp`,
              kind: 'water-poly',
              coords: cleanOuter,
              rings: [cleanOuter],
              label,
            });
          }
        } else {
          pushLine(outer, ele !== undefined ? 'contour' : 'trail', 'poly');
        }
      }
    } else if (geom.type === 'MultiPolygon') {
      (geom.coordinates as Array<Array<Array<[number, number]>>>).forEach((poly, pi) => {
        if (poly.length > 0) {
          const outer = poly[0];
          if (water) {
            const cleanOuter: Array<[number, number]> = [];
            for (const pt of outer) {
              if (Array.isArray(pt) && pt.length >= 2) {
                cleanOuter.push([Number(pt[0]), Number(pt[1])]);
                bounds = expandBounds(bounds, Number(pt[0]), Number(pt[1]));
              }
            }
            if (cleanOuter.length >= 3) {
              features.push({
                id: `gj-${idx}-mwp-${pi}`,
                kind: 'water-poly',
                coords: cleanOuter,
                rings: [cleanOuter],
                label,
              });
            }
          } else {
            pushLine(outer, ele !== undefined ? 'contour' : 'trail', `mp-${pi}`);
          }
        }
      });
    }
  });

  return {
    name: file.name,
    format: 'geojson',
    bounds,
    features,
  };
}

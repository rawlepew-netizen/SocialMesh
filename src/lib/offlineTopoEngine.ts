import type {FeatureCollection, Geometry} from 'geojson';

export type WaypointIcon = 'pin' | 'camp' | 'water' | 'peak' | 'alert';

export interface TopoWaypoint {
  id: string;
  name: string;
  icon: WaypointIcon;
  lat: number;
  lon: number;
  alt?: number;
  accuracy?: number;
  averagedSamples?: number;
  createdAt: number;
}

export interface TrackPoint {
  lat: number;
  lon: number;
  alt?: number;
  accuracy?: number;
  time: number;
}

export interface GnssSample {
  lat: number;
  lon: number;
  alt?: number;
  accuracy: number;
}

export const MAX_WAYPOINTS = 100;

const EARTH_RADIUS_M = 6_371_000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export function bearingDegrees(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lon2 - lon1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const theta = Math.atan2(y, x);
  return ((theta * 180) / Math.PI + 360) % 360;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  if (meters < 10_000) return `${(meters / 1000).toFixed(2)} km`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatCardinal(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

// Garmin-style weighted GNSS waypoint averaging (filters accuracy outliers and weights by 1/acc^2)
export function computeGarminWeightedAverage(samples: GnssSample[]): {
  lat: number;
  lon: number;
  alt?: number;
  accuracy: number;
  sampleCount: number;
} | null {
  if (samples.length === 0) return null;
  if (samples.length === 1) {
    return {
      lat: samples[0].lat,
      lon: samples[0].lon,
      alt: samples[0].alt,
      accuracy: samples[0].accuracy,
      sampleCount: 1,
    };
  }

  const sortedAcc = [...samples].map((s) => s.accuracy).sort((a, b) => a - b);
  const medianAcc = sortedAcc[Math.floor(sortedAcc.length / 2)];
  const valid = samples.filter((s) => s.accuracy <= Math.max(25, medianAcc * 2.2));
  const pool = valid.length > 0 ? valid : samples;

  let wSum = 0;
  let latSum = 0;
  let lonSum = 0;
  let altWSum = 0;
  let altSum = 0;
  let bestAcc = Infinity;

  for (const s of pool) {
    const acc = Math.max(1.5, s.accuracy);
    const w = 1 / (acc * acc);
    wSum += w;
    latSum += s.lat * w;
    lonSum += s.lon * w;
    if (typeof s.alt === 'number' && Number.isFinite(s.alt)) {
      altWSum += w;
      altSum += s.alt * w;
    }
    if (s.accuracy < bestAcc) bestAcc = s.accuracy;
  }

  return {
    lat: latSum / wSum,
    lon: lonSum / wSum,
    alt: altWSum > 0 ? altSum / altWSum : undefined,
    accuracy: Number(Math.max(1.5, bestAcc * 0.85).toFixed(1)),
    sampleCount: pool.length,
  };
}

export async function isGarminImgFile(file: File): Promise<boolean> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.img')) {
    return true;
  }
  try {
    const slice = await file.slice(0, 64).arrayBuffer();
    const bytes = new Uint8Array(slice);
    const sig = String.fromCharCode(...bytes.slice(16, 22));
    return sig === 'DSKIMG';
  } catch {
    return false;
  }
}

export function parseGpxToTopoData(xmlText: string): {
  waypoints: Array<Omit<TopoWaypoint, 'id' | 'createdAt'>>;
  geoJson: FeatureCollection<Geometry>;
} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const waypoints: Array<Omit<TopoWaypoint, 'id' | 'createdAt'>> = [];
  const features: FeatureCollection<Geometry>['features'] = [];

  const wpts = Array.from(doc.getElementsByTagName('wpt'));
  for (const w of wpts) {
    const lat = Number(w.getAttribute('lat'));
    const lon = Number(w.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const nameEl = w.getElementsByTagName('name')[0];
    const eleEl = w.getElementsByTagName('ele')[0];
    const alt = eleEl ? Number(eleEl.textContent) : undefined;
    waypoints.push({
      name: (nameEl?.textContent?.trim() || `WP-${waypoints.length + 1}`).slice(0, 28),
      icon: 'pin',
      lat,
      lon,
      alt: Number.isFinite(alt) ? alt : undefined,
    });
  }

  const trks = Array.from(doc.getElementsByTagName('trk'));
  for (const trk of trks) {
    const trkSegs = Array.from(trk.getElementsByTagName('trkseg'));
    for (const seg of trkSegs) {
      const pts = Array.from(seg.getElementsByTagName('trkpt'));
      const coords: number[][] = [];
      for (const pt of pts) {
        const lat = Number(pt.getAttribute('lat'));
        const lon = Number(pt.getAttribute('lon'));
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          coords.push([lon, lat]);
        }
      }
      if (coords.length >= 2) {
        features.push({
          type: 'Feature',
          properties: {source: 'gpx'},
          geometry: {type: 'LineString', coordinates: coords},
        });
      }
    }
  }

  const rtes = Array.from(doc.getElementsByTagName('rte'));
  for (const rte of rtes) {
    const pts = Array.from(rte.getElementsByTagName('rtept'));
    const coords: number[][] = [];
    for (const pt of pts) {
      const lat = Number(pt.getAttribute('lat'));
      const lon = Number(pt.getAttribute('lon'));
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        coords.push([lon, lat]);
      }
    }
    if (coords.length >= 2) {
      features.push({
        type: 'Feature',
        properties: {source: 'gpx'},
        geometry: {type: 'LineString', coordinates: coords},
      });
    }
  }

  return {
    waypoints,
    geoJson: {type: 'FeatureCollection', features},
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportWaypointsAndTrackGpx(
  waypoints: TopoWaypoint[],
  trackPoints: TrackPoint[]
): string {
  const wptXml = waypoints
    .map(
      (w) =>
        `  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}">\n` +
        (typeof w.alt === 'number' ? `    <ele>${w.alt.toFixed(1)}</ele>\n` : '') +
        `    <name>${escapeXml(w.name)}</name>\n` +
        `    <sym>${w.icon}</sym>\n` +
        `  </wpt>`
    )
    .join('\n');

  const trkXml =
    trackPoints.length >= 2
      ? `  <trk>\n    <name>Ruta mesh chat</name>\n    <trkseg>\n` +
        trackPoints
          .map(
            (p) =>
              `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">` +
              (typeof p.alt === 'number' ? `<ele>${p.alt.toFixed(1)}</ele>` : '') +
              `<time>${new Date(p.time).toISOString()}</time></trkpt>`
          )
          .join('\n') +
        `\n    </trkseg>\n  </trk>`
      : '';

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<gpx version="1.1" creator="mesh chat bygrind" xmlns="http://www.topografix.com/GPX/1/1">\n` +
    (wptXml ? `${wptXml}\n` : '') +
    (trkXml ? `${trkXml}\n` : '') +
    `</gpx>\n`
  );
}

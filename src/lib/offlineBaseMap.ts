import type {FeatureCollection, Geometry} from 'geojson';

// Compact offline simplified world landmass polygons (100% offline, zero network)
// Includes refined North/Central America, Baja California, Yucatan, South America,
// Europe, Africa, Asia, Japan, UK, Madagascar, Indonesia, Australia & Greenland.
export const OFFLINE_WORLD_LANDMASS: FeatureCollection<Geometry> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {name: 'North & Central America'},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [-168, 65.5], [-164, 59], [-161, 55.5], [-152, 60], [-146, 60.5], [-138, 59],
          [-132, 55], [-128, 51], [-125, 48.5], [-124.5, 42], [-122.5, 37.5], [-120.5, 34.5],
          [-117.1, 32.5], [-115.6, 30.8], [-114.2, 28.0], [-112.1, 25.0], [-110.1, 22.9], [-109.4, 23.4],
          [-110.5, 24.4], [-111.5, 26.2], [-112.7, 28.0], [-114.4, 31.3], [-112.6, 29.2],
          [-110.8, 27.9], [-108.4, 25.2], [-106.2, 22.8], [-105.2, 20.5],
          [-104, 19], [-101, 17.3], [-97, 15.8], [-94.5, 16.2], [-92.2, 14.5], [-90, 13.8],
          [-87.6, 12.9], [-85.7, 11.1], [-83.5, 8.6], [-80, 7.5], [-77.5, 8.2],
          [-77.3, 9.4], [-80, 9.4], [-82.5, 9.5], [-83.7, 10.9], [-83.5, 14.8], [-86, 15.8],
          [-88.3, 15.9], [-87.9, 18.5], [-86.8, 21.2], [-89.5, 21.3], [-90.5, 20], [-92, 18.6],
          [-95.8, 19.1], [-97.3, 21.4], [-97.8, 25.9], [-97, 27.8], [-94.8, 29.3], [-90, 29.1],
          [-88, 30.3], [-85, 29.7], [-82.7, 27.7], [-81.2, 25.2], [-80.1, 26], [-80.5, 28.5],
          [-81.4, 30.8], [-78.5, 33.8], [-75.5, 35.5], [-75.9, 38], [-74, 40.6], [-70.2, 41.9],
          [-67, 45], [-64.5, 44.5], [-60, 46.5], [-64.5, 48.5], [-61, 50.5], [-55.6, 52],
          [-61, 59], [-68, 62.5], [-78, 62.5], [-79, 55], [-82, 53], [-92, 57],
          [-94, 61], [-85, 66], [-82, 70], [-96, 71.5], [-115, 70], [-135, 69.5],
          [-156, 71.3], [-166, 68.5], [-168, 65.5],
        ]],
      },
    },
    {
      type: 'Feature',
      properties: {name: 'Greenland'},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [-52, 60], [-43, 60], [-36, 66], [-21, 71], [-18, 78], [-32, 83],
          [-58, 82], [-72, 77], [-56, 70], [-52, 60],
        ]],
      },
    },
    {
      type: 'Feature',
      properties: {name: 'Caribbean'},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[[-84.9, 21.9], [-82.5, 23.1], [-77.5, 21.8], [-74.1, 20.2], [-76.5, 19.9], [-81, 21.5], [-84.9, 21.9]]],
          [[[-74.4, 19.7], [-71.5, 19.9], [-68.4, 18.5], [-71.5, 17.6], [-74.4, 18.4], [-74.4, 19.7]]],
          [[[-67.2, 18.4], [-65.6, 18.4], [-65.8, 17.9], [-67.2, 18], [-67.2, 18.4]]],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {name: 'South America'},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [-77.5, 8.2], [-75.5, 10.6], [-71.5, 12.2], [-68, 10.6], [-62, 10.5], [-55, 6],
          [-50, 1], [-44, -2.5], [-35, -5.8], [-35, -9], [-38.5, -13.5], [-40.5, -21.5],
          [-48.5, -26.5], [-53.3, -33.8], [-57.5, -35.5], [-62, -40], [-65, -43],
          [-67.5, -48], [-68.5, -54.5], [-71, -55.5], [-74.5, -52.5], [-74, -44],
          [-72.5, -36], [-71.5, -30], [-70.5, -18.5], [-77.2, -12], [-81.3, -4.7],
          [-79.9, -2.2], [-78.2, 4], [-77.5, 8.2],
        ]],
      },
    },
    {
      type: 'Feature',
      properties: {name: 'Europe & UK'},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[
            [-9.5, 37], [-9.2, 43], [-2, 43.4], [-4.5, 48.4], [2, 51], [8.5, 54],
            [8.2, 57], [12.5, 56], [5.5, 59], [6, 62.5], [14, 67], [21, 70.5], [29, 71],
            [42, 68], [58, 69], [58, 52], [44, 43], [36, 45.5], [29, 41.2],
            [24, 38], [22.5, 36.5], [19.5, 39.5], [16, 38], [13, 41.2], [9, 44.3],
            [4, 43.3], [-1, 37.5], [-5.6, 36], [-9.5, 37],
          ]],
          [[[-5.5, 50.1], [-3, 51.4], [-5, 54.5], [-5.8, 58.5], [-2, 57.6], [1.6, 52.5], [-1, 50.8], [-5.5, 50.1]]],
          [[[-10.2, 51.6], [-9.5, 54.3], [-6, 55.2], [-6.2, 52.2], [-10.2, 51.6]]],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {name: 'Africa & Madagascar'},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[
            [-5.8, 35.9], [10.5, 37.2], [15, 32.3], [25, 31.7], [32.5, 31.3], [38, 21.5],
            [43.4, 12.6], [51.3, 11.9], [48, 4], [41, -2], [40.5, -11], [35.5, -20],
            [32.9, -26], [28, -33], [18.4, -34.4], [14.5, -24], [12, -16], [12, -6],
            [9.4, 4], [2.5, 6.2], [-7.8, 4.4], [-13.5, 9], [-17.5, 14.7], [-16, 21],
            [-13, 27.5], [-9.5, 32], [-5.8, 35.9],
          ]],
          [[[49.3, -12], [50.4, -15.5], [47.5, -25], [43.5, -25], [44.2, -17], [49.3, -12]]],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {name: 'Asia & Archipelago'},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[
            [26.2, 40], [36, 36.5], [34.5, 31.3], [43.5, 12.7], [54, 17], [59.8, 22.5],
            [56, 26], [50, 29], [56.5, 27], [62, 25], [68, 24], [72.8, 19], [77.5, 8.1],
            [80.3, 13], [88.5, 22], [92.3, 20.5], [97.5, 16], [100.3, 13.5], [103.8, 1.3],
            [104.5, 10], [109.3, 13], [107.8, 17], [108.5, 21.5], [114.2, 22.3], [120, 26],
            [121.8, 31.2], [119.5, 35], [122.5, 37.5], [126.5, 35], [129, 35.1], [130.5, 42.3],
            [141, 52], [156.5, 51], [162, 59], [178, 66], [140, 72], [105, 77],
            [73, 73], [58, 69], [58, 52], [44, 43], [36, 45.5], [29, 41.2], [26.2, 40],
          ]],
          [[[130, 31.5], [135.5, 33.5], [140.8, 35.7], [145, 43.3], [141, 45.4], [139.5, 40], [136, 37], [130, 33.5], [130, 31.5]]],
          [[[95.3, 5.5], [105.5, -5.8], [114.5, -8.5], [106, -6.2], [99, 1], [95.3, 5.5]]],
          [[[109, 1.5], [117.5, 6.5], [118.5, 1], [115, -3.8], [110, -2.8], [109, 1.5]]],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {name: 'Australia & New Zealand'},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[
            [113.5, -22], [122.2, -17.5], [130.8, -12.4], [136.8, -12.3], [142.5, -10.8],
            [146, -18], [153.5, -28], [150, -37.5], [141, -38.3], [135.5, -34.8],
            [128, -32], [121.8, -33.9], [115.1, -34.3], [113.5, -22],
          ]],
          [[[172.7, -34.5], [178.5, -37.7], [175, -41.5], [166.5, -46.2], [171, -43], [174, -39], [172.7, -34.5]]],
        ],
      },
    },
  ],
};

// Built-in continental relief elevation tiers & mountain cordillera bands (real geography, offline)
export const OFFLINE_TOPO_RELIEF: FeatureCollection<Geometry> = {
  type: 'FeatureCollection',
  features: [
    // Sierra Madre Occidental & Mexican Altiplano
    {
      type: 'Feature',
      properties: {tier: 1, name: 'Altiplano & Sierras MX'},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [-110.2, 30.8], [-107.2, 31.2], [-104.5, 29], [-102, 26], [-99.5, 22],
          [-97.2, 19.2], [-96.5, 16.8], [-99.2, 17.6], [-102.5, 19], [-104.8, 21],
          [-106.5, 24.2], [-108.5, 27.5], [-110.2, 30.8],
        ]],
      },
    },
    {
      type: 'Feature',
      properties: {tier: 2, name: 'Eje Neovolcánico & Cumbres'},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[[-103.5, 20.4], [-100.8, 19.9], [-97.2, 19.3], [-97.6, 18.7], [-100.5, 19], [-103.5, 19.7], [-103.5, 20.4]]],
          [[[-108.4, 28.5], [-106.9, 28.2], [-105.6, 25.4], [-106.7, 24.8], [-108.1, 27.2], [-108.4, 28.5]]],
        ],
      },
    },
    // Rocky Mountains
    {
      type: 'Feature',
      properties: {tier: 1, name: 'Rocky Mountains'},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [-123, 55], [-116, 52], [-111, 46], [-105.5, 41], [-105.5, 34.5],
          [-108.5, 33.5], [-112, 38], [-115, 44], [-120, 50], [-123, 55],
        ]],
      },
    },
    // Andes Cordillera
    {
      type: 'Feature',
      properties: {tier: 1, name: 'Cordillera de los Andes'},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [-76, 5], [-74, -4], [-76, -12], [-68, -16], [-66, -24],
          [-68.5, -34], [-71, -46], [-73, -46], [-71.5, -33], [-70, -21],
          [-78.5, -10], [-79, -1], [-76, 5],
        ]],
      },
    },
    {
      type: 'Feature',
      properties: {tier: 2, name: 'Altiplano Andino'},
      geometry: {
        type: 'Polygon',
        coordinates: [[[-70.8, -14.5], [-67.5, -16], [-67.2, -23.5], [-69.5, -24], [-70.8, -14.5]]],
      },
    },
    // Alps & Pyrenees
    {
      type: 'Feature',
      properties: {tier: 1, name: 'Alps'},
      geometry: {
        type: 'Polygon',
        coordinates: [[[6, 44.5], [7, 46.8], [13.5, 47.7], [15.5, 46.6], [11.5, 45.8], [6, 44.5]]],
      },
    },
    // Himalayas & Tibetan Plateau
    {
      type: 'Feature',
      properties: {tier: 1, name: 'Tibetan Plateau'},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [73, 36], [82, 36], [95, 36], [103, 33], [100, 27], [88, 27.5], [78, 30.5], [73, 36],
        ]],
      },
    },
    {
      type: 'Feature',
      properties: {tier: 2, name: 'Himalaya Ridge'},
      geometry: {
        type: 'Polygon',
        coordinates: [[[75, 34.5], [82, 30.5], [92, 28.2], [93, 29.5], [83, 31.8], [75, 34.5]]],
      },
    },
  ],
};

// Real political borders (simplified major boundaries so orientation is effortless offline)
export const OFFLINE_COUNTRY_BORDERS: FeatureCollection<Geometry> = {
  type: 'FeatureCollection',
  features: [
    // Mexico - USA border
    {
      type: 'Feature',
      properties: {name: 'MX-US'},
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.1, 32.5], [-114.8, 32.7], [-111, 31.3], [-108.2, 31.3],
          [-106.5, 31.8], [-104.6, 30.6], [-102.9, 29.1], [-101.4, 29.8],
          [-99.5, 27.5], [-97.1, 25.95],
        ],
      },
    },
    // Mexico - Guatemala / Belize border
    {
      type: 'Feature',
      properties: {name: 'MX-GT'},
      geometry: {
        type: 'LineString',
        coordinates: [
          [-92.2, 14.5], [-92.1, 15.2], [-90.5, 16.5], [-91, 17.8], [-89.1, 17.8], [-88.3, 18.5],
        ],
      },
    },
    // USA - Canada border
    {
      type: 'Feature',
      properties: {name: 'US-CA'},
      geometry: {
        type: 'LineString',
        coordinates: [
          [-124.7, 48.4], [-123, 49], [-95.1, 49], [-89.5, 48], [-84, 46.5],
          [-82.4, 42.3], [-79, 43], [-75, 45], [-67, 45],
        ],
      },
    },
  ],
};

// Build offline tactical graticule (global 15° grid + local ~1.1km tactical topo grid when fix/center exists)
export function buildOfflineGraticuleGeoJson(
  centerLat?: number,
  centerLon?: number
): FeatureCollection<Geometry> {
  const features: FeatureCollection<Geometry>['features'] = [];

  for (let lon = -180; lon <= 180; lon += 15) {
    features.push({
      type: 'Feature',
      properties: {kind: 'major'},
      geometry: {
        type: 'LineString',
        coordinates: [[lon, -80], [lon, 80]],
      },
    });
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    features.push({
      type: 'Feature',
      properties: {kind: 'major'},
      geometry: {
        type: 'LineString',
        coordinates: [[-180, lat], [180, lat]],
      },
    });
  }

  if (typeof centerLat === 'number' && typeof centerLon === 'number') {
    const step = 0.01; // ~1.1 km tactical topo grid
    const span = 0.08;
    const baseLat = Math.round(centerLat / step) * step;
    const baseLon = Math.round(centerLon / step) * step;

    for (let d = -8; d <= 8; d++) {
      const lat = baseLat + d * step;
      const lon = baseLon + d * step;
      features.push({
        type: 'Feature',
        properties: {kind: 'local'},
        geometry: {
          type: 'LineString',
          coordinates: [[baseLon - span, lat], [baseLon + span, lat]],
        },
      });
      features.push({
        type: 'Feature',
        properties: {kind: 'local'},
        geometry: {
          type: 'LineString',
          coordinates: [[lon, baseLat - span], [lon, baseLat + span]],
        },
      });
    }
  }

  return {type: 'FeatureCollection', features};
}

export interface OfflineLandmark {
  name: string;
  lat: number;
  lon: number;
  kind: 'city' | 'peak';
  minZoom: number;
}

export const OFFLINE_LANDMARKS: OfflineLandmark[] = [
  {name: 'CDMX', lat: 19.4326, lon: -99.1332, kind: 'city', minZoom: 2.5},
  {name: 'Guadalajara', lat: 20.6597, lon: -103.3496, kind: 'city', minZoom: 3.5},
  {name: 'Monterrey', lat: 25.6866, lon: -100.3161, kind: 'city', minZoom: 3.5},
  {name: 'Tijuana', lat: 32.5149, lon: -117.0382, kind: 'city', minZoom: 4},
  {name: 'Chihuahua', lat: 28.633, lon: -106.0691, kind: 'city', minZoom: 4.5},
  {name: 'Hermosillo', lat: 29.0729, lon: -110.9559, kind: 'city', minZoom: 4.8},
  {name: 'Mazatlán', lat: 23.2494, lon: -106.4111, kind: 'city', minZoom: 5},
  {name: 'León', lat: 21.125, lon: -101.686, kind: 'city', minZoom: 5.2},
  {name: 'Querétaro', lat: 20.5888, lon: -100.3899, kind: 'city', minZoom: 5.5},
  {name: 'Puebla', lat: 19.0414, lon: -98.2063, kind: 'city', minZoom: 5.5},
  {name: 'Veracruz', lat: 19.1738, lon: -96.1342, kind: 'city', minZoom: 4.8},
  {name: 'Oaxaca', lat: 17.0732, lon: -96.7266, kind: 'city', minZoom: 4.5},
  {name: 'Tuxtla', lat: 16.7521, lon: -93.1167, kind: 'city', minZoom: 5},
  {name: 'Mérida', lat: 20.9674, lon: -89.5926, kind: 'city', minZoom: 4.2},
  {name: 'Cancún', lat: 21.1619, lon: -86.8515, kind: 'city', minZoom: 4.5},
  {name: 'Pico de Orizaba 5636m', lat: 19.0303, lon: -97.2681, kind: 'peak', minZoom: 5},
  {name: 'Popocatépetl 5426m', lat: 19.0225, lon: -98.6278, kind: 'peak', minZoom: 5},
  {name: 'Nevado Toluca 4680m', lat: 19.1086, lon: -99.758, kind: 'peak', minZoom: 5.5},
  {name: 'Los Angeles', lat: 34.0522, lon: -118.2437, kind: 'city', minZoom: 3},
  {name: 'New York', lat: 40.7128, lon: -74.006, kind: 'city', minZoom: 2.5},
  {name: 'Houston', lat: 29.7604, lon: -95.3698, kind: 'city', minZoom: 4},
  {name: 'Bogotá', lat: 4.711, lon: -74.0721, kind: 'city', minZoom: 2.5},
  {name: 'Lima', lat: -12.0464, lon: -77.0428, kind: 'city', minZoom: 2.5},
  {name: 'Santiago', lat: -33.4489, lon: -70.6693, kind: 'city', minZoom: 2.5},
  {name: 'Buenos Aires', lat: -34.6037, lon: -58.3816, kind: 'city', minZoom: 2.5},
  {name: 'Madrid', lat: 40.4168, lon: -3.7038, kind: 'city', minZoom: 2.5},
  {name: 'London', lat: 51.5072, lon: -0.1276, kind: 'city', minZoom: 2.5},
  {name: 'Tokyo', lat: 35.6762, lon: 139.6503, kind: 'city', minZoom: 2.5},
];


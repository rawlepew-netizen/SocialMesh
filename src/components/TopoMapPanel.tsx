import React, {useCallback, useEffect, useRef, useState} from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import {PMTiles, FileSource, Protocol, TileType} from 'pmtiles';
import type {FeatureCollection, Geometry} from 'geojson';
import {
  BookmarkPlus,
  Check,
  Compass,
  Copy,
  Crosshair,
  Download,
  FolderOpen,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Satellite,
  Share2,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {OfflineTopoCanvas} from './OfflineTopoCanvas';
import {TRANSIENT_WP_ID, type useTopoNavigation} from '../hooks/useTopoNavigation';
import {getBandSpec, type BandId, type PrivateBandConfig} from '../lib/bands';
import {isNativeAndroidApp} from '../lib/nativeMeshBridge';
import {
  buildOfflineGraticuleGeoJson,
  OFFLINE_COUNTRY_BORDERS,
  OFFLINE_TOPO_RELIEF,
  OFFLINE_WORLD_LANDMASS,
} from '../lib/offlineBaseMap';
import {
  bearingDegrees,
  exportWaypointsAndTrackGpx,
  formatCardinal,
  formatDistance,
  haversineMeters,
  isGarminImgFile,
  MAX_WAYPOINTS,
  parseGpxToTopoData,
  type TopoWaypoint,
  type WaypointIcon,
} from '../lib/offlineTopoEngine';

interface TopoMapPanelProps {
  topo: ReturnType<typeof useTopoNavigation>;
  activeBandId: BandId;
  privateBands: PrivateBandConfig[];
  isRadioOffline: boolean;
  onEnableRadio: () => void;
  onShareWaypointOverMesh: (wp: TopoWaypoint, targetBandId: BandId) => Promise<boolean>;
  onSuppressFocusShield: (suppress: boolean) => void;
}

const WAYPOINT_ICONS: Array<{id: WaypointIcon; label: string; color: string}> = [
  {id: 'pin', label: 'Punto', color: '#F59E0B'},
  {id: 'camp', label: 'Base', color: '#10B981'},
  {id: 'water', label: 'Agua', color: '#38BDF8'},
  {id: 'peak', label: 'Cumbre', color: '#E2E8F0'},
  {id: 'alert', label: 'Peligro', color: '#EF4444'},
];

const EMPTY_FC: FeatureCollection<Geometry> = {type: 'FeatureCollection', features: []};

let sharedPmtilesProtocol: Protocol | null = null;
function ensureMapLibreConfigured(): Protocol {
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
  if (!sharedPmtilesProtocol) {
    sharedPmtilesProtocol = new Protocol();
    maplibregl.addProtocol('pmtiles', sharedPmtilesProtocol.tile);
  }
  return sharedPmtilesProtocol;
}

function computeGeoJsonBounds(fc: FeatureCollection<Geometry>): [[number, number], [number, number]] | null {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  const visitCoord = (c: unknown) => {
    if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
      if (c[0] < minLon) minLon = c[0];
      if (c[0] > maxLon) maxLon = c[0];
      if (c[1] < minLat) minLat = c[1];
      if (c[1] > maxLat) maxLat = c[1];
    } else if (Array.isArray(c)) {
      for (const child of c) visitCoord(child);
    }
  };

  for (const f of fc.features) {
    if (f.geometry && 'coordinates' in f.geometry) {
      visitCoord(f.geometry.coordinates);
    }
  }

  if (!Number.isFinite(minLon) || !Number.isFinite(minLat)) return null;
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

function computeCenterAndZoomFromBounds(
  bounds: [[number, number], [number, number]],
  widthPx = 360,
  heightPx = 300
): {lat: number; lon: number; zoom: number} {
  const [[minLon, minLat], [maxLon, maxLat]] = bounds;
  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  const latRad = (lat: number) => {
    const sin = Math.sin((lat * Math.PI) / 180);
    const radX2 = Math.log((1 + sin) / (1 - sin)) / 2;
    return Math.max(Math.min(radX2, Math.PI), -Math.PI) / 2;
  };
  const latFraction = Math.max(0.0001, (latRad(maxLat) - latRad(minLat)) / Math.PI);
  const lonDiff = maxLon - minLon;
  const lonFraction = Math.max(0.0001, (lonDiff < 0 ? lonDiff + 360 : lonDiff) / 360);
  const latZoom = Math.log2(heightPx / 256 / latFraction);
  const lonZoom = Math.log2(widthPx / 256 / lonFraction);
  const zoom = Math.max(2, Math.min(16, Math.min(latZoom, lonZoom) - 0.3));
  return {lat: centerLat, lon: centerLon, zoom};
}

interface VectorPmtilesState {
  url: string;
  minZoom: number;
  maxZoom: number;
  fillLayer?: string;
  lineLayer?: string;
}

interface RasterPmtilesState {
  archive: PMTiles;
  minZoom: number;
  maxZoom: number;
}

export const TopoMapPanel: React.FC<TopoMapPanelProps> = ({
  topo,
  activeBandId,
  privateBands,
  isRadioOffline,
  onEnableRadio,
  onShareWaypointOverMesh,
  onSuppressFocusShield,
}) => {
  const {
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
    markInstantWaypoint,
    markManualWaypoint,
    startAveragingWaypoint,
    cancelAveraging,
    importWaypoints,
    deleteWaypoint,
    retryGnss,
  } = topo;

  const isNativeAndroid = isNativeAndroidApp();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const centeredOnceRef = useRef(false);

  const [followUser, setFollowUser] = useState(true);
  const [webglFallback, setWebglFallback] = useState(false);
  const [mapNotice, setMapNotice] = useState<{ok: boolean; text: string} | null>(null);
  const [loadedMapName, setLoadedMapName] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [wpName, setWpName] = useState('');
  const [wpIcon, setWpIcon] = useState<WaypointIcon>('pin');
  const [shareModalWp, setShareModalWp] = useState<TopoWaypoint | null>(null);
  const [shareFeedback, setShareFeedback] = useState<{ok: boolean; text: string} | null>(null);
  const [isSendingShare, setIsSendingShare] = useState(false);
  const [customGeoJson, setCustomGeoJson] = useState<FeatureCollection<Geometry>>(EMPTY_FC);
  const [rasterPmtiles, setRasterPmtiles] = useState<RasterPmtilesState | null>(null);
  const [vectorPmtiles, setVectorPmtiles] = useState<VectorPmtilesState | null>(null);
  const [mapCenter, setMapCenter] = useState<{lat: number; lon: number}>(() =>
    fix ? {lat: fix.lat, lon: fix.lon} : {lat: 23.6345, lon: -102.5528}
  );
  const [mapZoom, setMapZoom] = useState<number>(() => (fix ? 14 : 4.2));

  const activeBandSpec = getBandSpec(activeBandId, privateBands);

  const allMapWaypoints = React.useMemo(
    () => (transientTargetWaypoint ? [transientTargetWaypoint, ...waypoints] : waypoints),
    [transientTargetWaypoint, waypoints]
  );

  // Center map onto newly selected target waypoint when no live GPS fix is active yet
  useEffect(() => {
    if (!targetWaypoint || fix) return;
    setFollowUser(false);
    setMapCenter({lat: targetWaypoint.lat, lon: targetWaypoint.lon});
    setMapZoom((z) => (z < 11 ? 13 : z));
  }, [targetWaypoint, fix]);

  // Mount MapLibre GL ONLY when a vector MVT .pmtiles map is loaded (with preserveDrawingBuffer: true)
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!vectorPmtiles || !container) return;

    setWebglFallback(false);
    ensureMapLibreConfigured();
    let resizeObs: ResizeObserver | null = null;

    try {
      const styleSources: maplibregl.StyleSpecification['sources'] = {
        'offline-land': {
          type: 'geojson',
          data: OFFLINE_WORLD_LANDMASS,
        },
        'offline-relief': {
          type: 'geojson',
          data: OFFLINE_TOPO_RELIEF,
        },
        'offline-borders': {
          type: 'geojson',
          data: OFFLINE_COUNTRY_BORDERS,
        },
        'offline-grid': {
          type: 'geojson',
          data: buildOfflineGraticuleGeoJson(fix?.lat, fix?.lon),
        },
        'custom-pmtiles': {
          type: 'vector',
          url: vectorPmtiles.url,
          minzoom: vectorPmtiles.minZoom,
          maxzoom: vectorPmtiles.maxZoom,
        },
        'custom-vector': {
          type: 'geojson',
          data: customGeoJson,
        },
        'topo-track': {
          type: 'geojson',
          data: EMPTY_FC,
        },
        'goto-line': {
          type: 'geojson',
          data: EMPTY_FC,
        },
        'topo-waypoints': {
          type: 'geojson',
          data: EMPTY_FC,
        },
        'user-fix': {
          type: 'geojson',
          data: EMPTY_FC,
        },
      };

      const styleLayers: maplibregl.LayerSpecification[] = [
        {
          id: 'bg-sea',
          type: 'background',
          paint: {'background-color': '#091824'},
        },
        {
          id: 'grid-major',
          type: 'line',
          source: 'offline-grid',
          filter: ['==', ['get', 'kind'], 'major'],
          paint: {'line-color': '#122938', 'line-width': 0.8},
        },
        {
          id: 'landmass-fill',
          type: 'fill',
          source: 'offline-land',
          paint: {'fill-color': '#1D3025'},
        },
        {
          id: 'relief-tier-1',
          type: 'fill',
          source: 'offline-relief',
          filter: ['==', ['get', 'tier'], 1],
          paint: {'fill-color': '#2B4635', 'fill-opacity': 0.85},
        },
        {
          id: 'relief-tier-2',
          type: 'fill',
          source: 'offline-relief',
          filter: ['==', ['get', 'tier'], 2],
          paint: {'fill-color': '#3C6149', 'fill-opacity': 0.9},
        },
        {
          id: 'relief-contours',
          type: 'line',
          source: 'offline-relief',
          paint: {'line-color': '#5C8A6D', 'line-width': 1, 'line-opacity': 0.75},
        },
        {
          id: 'landmass-outline',
          type: 'line',
          source: 'offline-land',
          paint: {'line-color': '#4B8B66', 'line-width': 1.6},
        },
        {
          id: 'country-borders',
          type: 'line',
          source: 'offline-borders',
          paint: {
            'line-color': '#94A3B8',
            'line-width': 1.1,
            'line-dasharray': [3, 2],
            'line-opacity': 0.8,
          },
        },
        ...(vectorPmtiles.fillLayer
          ? [
              {
                id: 'custom-pmtiles-fill',
                type: 'fill',
                source: 'custom-pmtiles',
                'source-layer': vectorPmtiles.fillLayer,
                paint: {'fill-color': '#182A21', 'fill-opacity': 0.55},
              } as maplibregl.LayerSpecification,
            ]
          : []),
        ...(vectorPmtiles.lineLayer
          ? [
              {
                id: 'custom-pmtiles-line',
                type: 'line',
                source: 'custom-pmtiles',
                'source-layer': vectorPmtiles.lineLayer,
                paint: {'line-color': '#D97706', 'line-width': 1.2, 'line-opacity': 0.85},
              } as maplibregl.LayerSpecification,
            ]
          : []),
        {
          id: 'custom-vector-fill',
          type: 'fill',
          source: 'custom-vector',
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: {'fill-color': '#10B981', 'fill-opacity': 0.16},
        },
        {
          id: 'custom-vector-line',
          type: 'line',
          source: 'custom-vector',
          paint: {'line-color': '#F59E0B', 'line-width': 1.5, 'line-opacity': 0.9},
        },
        {
          id: 'topo-track-line',
          type: 'line',
          source: 'topo-track',
          paint: {'line-color': '#10B981', 'line-width': 3},
        },
        {
          id: 'goto-bearing-line',
          type: 'line',
          source: 'goto-line',
          paint: {
            'line-color': '#F59E0B',
            'line-width': 2.4,
            'line-dasharray': [3, 2],
          },
        },
        {
          id: 'waypoints-circle',
          type: 'circle',
          source: 'topo-waypoints',
          paint: {
            'circle-radius': ['case', ['==', ['get', 'isTarget'], true], 9, 6.5],
            'circle-color': ['get', 'color'],
            'circle-stroke-width': 2,
            'circle-stroke-color': '#090D0B',
          },
        },
        {
          id: 'user-accuracy-ring',
          type: 'circle',
          source: 'user-fix',
          paint: {
            'circle-radius': 14,
            'circle-color': '#10B981',
            'circle-opacity': 0.22,
            'circle-stroke-width': 1.2,
            'circle-stroke-color': '#34D399',
          },
        },
        {
          id: 'user-dot',
          type: 'circle',
          source: 'user-fix',
          paint: {
            'circle-radius': 6,
            'circle-color': '#34D399',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#090D0B',
          },
        },
      ];

      const map = new maplibregl.Map({
        container,
        attributionControl: false,
        canvasContextAttributes: {
          preserveDrawingBuffer: true,
          antialias: true,
        },
        center: [mapCenter.lon, mapCenter.lat],
        zoom: mapZoom,
        style: {
          version: 8,
          sources: styleSources,
          layers: styleLayers,
        },
      });

      map.on('load', () => {
        map.resize();
      });
      map.on('dragstart', () => setFollowUser(false));
      map.on('move', () => {
        const c = map.getCenter();
        setMapCenter({lat: c.lat, lon: c.lng});
        setMapZoom(map.getZoom());
      });
      map.on('click', 'waypoints-circle', (e: maplibregl.MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === 'string') {
          setTargetWaypointId(id);
        }
      });

      map.on('error', (evt) => {
        const msg = evt?.error instanceof Error ? evt.error.message : String(evt?.error ?? '');
        if (/worker|webgl|context/i.test(msg)) {
          setWebglFallback(true);
        }
      });

      mapRef.current = map;

      resizeObs =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              mapRef.current?.resize();
            })
          : null;
      resizeObs?.observe(container);
    } catch {
      setWebglFallback(true);
    }

    return () => {
      resizeObs?.disconnect();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vectorPmtiles]);

  // Auto-follow live GNSS fix on 2D Canvas or sync onto MapLibre when active
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      if (fix && (followUser || !centeredOnceRef.current)) {
        centeredOnceRef.current = true;
        setMapCenter({lat: fix.lat, lon: fix.lon});
        setMapZoom((z) => (z < 10 ? 15 : z));
      }
      return;
    }

    const updateSources = () => {
      const gridSrc = map.getSource('offline-grid') as maplibregl.GeoJSONSource | undefined;
      if (gridSrc && fix) {
        gridSrc.setData(buildOfflineGraticuleGeoJson(fix.lat, fix.lon));
      }

      const userSrc = map.getSource('user-fix') as maplibregl.GeoJSONSource | undefined;
      if (userSrc) {
        userSrc.setData(
          fix
            ? {
                type: 'FeatureCollection',
                features: [
                  {
                    type: 'Feature',
                    properties: {},
                    geometry: {type: 'Point', coordinates: [fix.lon, fix.lat]},
                  },
                ],
              }
            : EMPTY_FC
        );
      }

      const trackSrc = map.getSource('topo-track') as maplibregl.GeoJSONSource | undefined;
      if (trackSrc) {
        trackSrc.setData(
          trackPoints.length >= 2
            ? {
                type: 'FeatureCollection',
                features: [
                  {
                    type: 'Feature',
                    properties: {},
                    geometry: {
                      type: 'LineString',
                      coordinates: trackPoints.map((p) => [p.lon, p.lat]),
                    },
                  },
                ],
              }
            : EMPTY_FC
        );
      }

      const wpSrc = map.getSource('topo-waypoints') as maplibregl.GeoJSONSource | undefined;
      if (wpSrc) {
        wpSrc.setData({
          type: 'FeatureCollection',
          features: allMapWaypoints.map((w) => {
            const iconMeta = WAYPOINT_ICONS.find((i) => i.id === w.icon) ?? WAYPOINT_ICONS[0];
            return {
              type: 'Feature',
              properties: {
                id: w.id,
                name: w.name,
                color: iconMeta.color,
                isTarget: w.id === targetWaypointId,
              },
              geometry: {type: 'Point', coordinates: [w.lon, w.lat]},
            };
          }),
        });
      }

      const gotoSrc = map.getSource('goto-line') as maplibregl.GeoJSONSource | undefined;
      if (gotoSrc) {
        gotoSrc.setData(
          fix && targetNavigation
            ? {
                type: 'FeatureCollection',
                features: [
                  {
                    type: 'Feature',
                    properties: {},
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [fix.lon, fix.lat],
                        [targetNavigation.waypoint.lon, targetNavigation.waypoint.lat],
                      ],
                    },
                  },
                ],
              }
            : EMPTY_FC
        );
      }

      const customSrc = map.getSource('custom-vector') as maplibregl.GeoJSONSource | undefined;
      if (customSrc) {
        customSrc.setData(customGeoJson);
      }
    };

    if (map.isStyleLoaded()) {
      updateSources();
    } else {
      map.once('load', updateSources);
    }

    if (fix && (followUser || !centeredOnceRef.current)) {
      centeredOnceRef.current = true;
      map.easeTo({
        center: [fix.lon, fix.lat],
        zoom: map.getZoom() < 10 ? 15 : map.getZoom(),
        duration: 450,
      });
    }
  }, [
    fix,
    trackPoints,
    allMapWaypoints,
    targetWaypointId,
    targetNavigation,
    customGeoJson,
    followUser,
    vectorPmtiles,
  ]);

  const handleCanvasViewportChange = useCallback(
    (lat: number, lon: number, zoom: number, fromUser: boolean) => {
      if (fromUser) setFollowUser(false);
      setMapCenter({lat, lon});
      setMapZoom(zoom);
    },
    []
  );

  const handleZoomDelta = (delta: number) => {
    if (mapRef.current) {
      const next = Math.max(1.5, Math.min(22, mapRef.current.getZoom() + delta));
      mapRef.current.zoomTo(next, {duration: 200});
    } else {
      setMapZoom((z) => Math.max(1.5, Math.min(22, z + delta)));
    }
  };

  const handleCenterOnGps = () => {
    setFollowUser(true);
    if (fix) {
      if (mapRef.current) {
        mapRef.current.flyTo({
          center: [fix.lon, fix.lat],
          zoom: Math.max(15, mapRef.current.getZoom()),
          duration: 500,
        });
      } else {
        setMapCenter({lat: fix.lat, lon: fix.lon});
        setMapZoom((z) => Math.max(15, z));
      }
    }
  };

  const handleOpenFilePicker = () => {
    onSuppressFocusShield(true);
    fileInputRef.current?.click();
    setTimeout(() => onSuppressFocusShield(false), 4000);
  };

  const handleMapFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    onSuppressFocusShield(false);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMapNotice(null);

    if (await isGarminImgFile(file)) {
      setMapNotice({
        ok: false,
        text:
          'Archivo Garmin .img detectado: ese formato binario propietario de Garmin no se decodifica en WebView. Convierte o exporta tu mapa a .pmtiles, .geojson o .gpx para verlo offline con relieve y curvas.',
      });
      return;
    }

    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.pmtiles')) {
        const archive = new PMTiles(new FileSource(file));
        const header = await archive.getHeader();
        const metadata = (await archive.getMetadata().catch(() => ({}))) as {
          vector_layers?: Array<{id: string}>;
        };

        const hasHeaderCenter =
          Number.isFinite(header.centerLon) &&
          Number.isFinite(header.centerLat) &&
          (header.centerLon !== 0 || header.centerLat !== 0);
        const nextZoom = Math.max(header.minZoom || 4, Math.min(14, header.centerZoom || 10));

        if (header.tileType === TileType.Mvt) {
          const protocol = ensureMapLibreConfigured();
          protocol.add(archive);
          const layers = Array.isArray(metadata?.vector_layers) ? metadata.vector_layers : [];
          const lineLayer =
            layers.find((l) => /contour|road|path|trail|transport/i.test(l.id))?.id ??
            layers[0]?.id;
          const fillLayer = layers.find((l) => /water|land|earth|park|hill/i.test(l.id))?.id;

          setRasterPmtiles(null);
          if (hasHeaderCenter) {
            setFollowUser(false);
            setMapCenter({lat: header.centerLat, lon: header.centerLon});
            setMapZoom(nextZoom);
          }
          setVectorPmtiles({
            url: `pmtiles://${archive.source.getKey()}`,
            minZoom: header.minZoom ?? 0,
            maxZoom: header.maxZoom ?? 16,
            fillLayer,
            lineLayer,
          });
        } else {
          setVectorPmtiles(null);
          setRasterPmtiles({
            archive,
            minZoom: header.minZoom ?? 0,
            maxZoom: header.maxZoom ?? 16,
          });
          if (hasHeaderCenter) {
            setFollowUser(false);
            setMapCenter({lat: header.centerLat, lon: header.centerLon});
            setMapZoom(nextZoom);
          }
        }

        setLoadedMapName(file.name);
        setMapNotice({ok: true, text: `Mapa offline cargado: ${file.name}`});
        return;
      }

      if (lower.endsWith('.gpx')) {
        const text = await file.text();
        const parsed = parseGpxToTopoData(text);
        const importedCount = importWaypoints(parsed.waypoints);
        setCustomGeoJson(parsed.geoJson);
        const bounds = computeGeoJsonBounds(parsed.geoJson);
        if (bounds) {
          setFollowUser(false);
          if (mapRef.current) {
            mapRef.current.fitBounds(bounds, {padding: 28, duration: 500});
          } else {
            const fit = computeCenterAndZoomFromBounds(bounds);
            setMapCenter({lat: fit.lat, lon: fit.lon});
            setMapZoom(fit.zoom);
          }
        }
        setLoadedMapName(file.name);
        setMapNotice({
          ok: true,
          text: `GPX cargado (${importedCount} waypoints importados).`,
        });
        return;
      }

      if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
        const text = await file.text();
        const json = JSON.parse(text) as FeatureCollection<Geometry>;
        if (json?.type !== 'FeatureCollection' || !Array.isArray(json.features)) {
          throw new Error('GeoJSON inválido.');
        }
        setCustomGeoJson(json);
        const bounds = computeGeoJsonBounds(json);
        if (bounds) {
          setFollowUser(false);
          if (mapRef.current) {
            mapRef.current.fitBounds(bounds, {padding: 28, duration: 500});
          } else {
            const fit = computeCenterAndZoomFromBounds(bounds);
            setMapCenter({lat: fit.lat, lon: fit.lon});
            setMapZoom(fit.zoom);
          }
        }
        setLoadedMapName(file.name);
        setMapNotice({ok: true, text: `Capa offline cargada: ${file.name}`});
        return;
      }

      setMapNotice({
        ok: false,
        text: 'Formato no reconocido. Usa archivos .pmtiles, .gpx o .geojson.',
      });
    } catch (err) {
      setMapNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'No se pudo leer el archivo de mapa.',
      });
    }
  };

  const handleExportGpx = () => {
    const gpx = exportWaypointsAndTrackGpx(waypoints, trackPoints);
    const blob = new Blob([gpx], {type: 'application/gpx+xml;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mesh-chat-ruta-${new Date().toISOString().slice(0, 10)}.gpx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setMapNotice({ok: true, text: 'Archivo GPX exportado con tus waypoints y ruta.'});
  };

  const openMarkModal = () => {
    setWpName(`WP-${waypoints.length + 1}`);
    setMapNotice(null);
    setComposerOpen(true);
  };

  const handleSaveInstant = () => {
    const res = markInstantWaypoint(wpName, wpIcon);
    if (!res.ok && res.error) {
      setMapNotice({ok: false, text: res.error});
    } else {
      setComposerOpen(false);
    }
  };

  const handleSaveCrosshair = () => {
    const res = markManualWaypoint(wpName, wpIcon, mapCenter.lat, mapCenter.lon);
    if (!res.ok && res.error) {
      setMapNotice({ok: false, text: res.error});
    } else {
      setComposerOpen(false);
      setMapNotice({ok: true, text: `Waypoint guardado en mira (${mapCenter.lat.toFixed(4)}, ${mapCenter.lon.toFixed(4)}).`});
    }
  };

  const handleStartAveraging = () => {
    const res = startAveragingWaypoint(wpName, wpIcon);
    if (!res.ok && res.error) {
      setMapNotice({ok: false, text: res.error});
    } else {
      setComposerOpen(false);
    }
  };

  const openShareModal = (wp: TopoWaypoint) => {
    setShareModalWp(wp);
    setShareFeedback(null);
  };

  const handleConfirmMeshShare = async () => {
    if (!shareModalWp) return;
    setIsSendingShare(true);
    setShareFeedback(null);
    try {
      if (isRadioOffline) {
        onEnableRadio();
      }
      const ok = await onShareWaypointOverMesh(shareModalWp, activeBandId);
      if (ok) {
        setShareFeedback({
          ok: true,
          text: `Enviado a ${activeBandSpec.name}. A los miembros de este grupo les aparecerá el acceso directo para guardar o seguir la ruta.`,
        });
        setMapNotice({
          ok: true,
          text: `Waypoint "${shareModalWp.name}" compartido en ${activeBandSpec.name}.`,
        });
      } else {
        setShareFeedback({
          ok: false,
          text: 'No se pudo transmitir por radio mesh. Verifica que el radio esté activo.',
        });
      }
    } finally {
      setIsSendingShare(false);
    }
  };

  const handleExternalShareOrCopy = async (wp: TopoWaypoint) => {
    const altPart = typeof wp.alt === 'number' ? ` · Alt ${Math.round(wp.alt)} m` : '';
    const shareText = `Waypoint "${wp.name}" (${wp.lat.toFixed(5)}, ${wp.lon.toFixed(5)}${altPart})`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        onSuppressFocusShield(true);
        await navigator.share({title: `Waypoint: ${wp.name}`, text: shareText});
        setShareFeedback({ok: true, text: 'Coordenadas compartidas.'});
        return;
      } catch {
        // Fallback to clipboard copy if user cancelled or share sheet failed
      } finally {
        setTimeout(() => onSuppressFocusShield(false), 600);
      }
    }
    try {
      await navigator.clipboard.writeText(shareText);
      setShareFeedback({ok: true, text: 'Coordenadas copiadas al portapapeles.'});
    } catch {
      setShareFeedback({ok: false, text: shareText});
    }
  };

  const satUsed = satellites.used ?? 0;
  const satTotal = satellites.total ?? 0;
  const formatSatPair = (label: string, used?: number, vis?: number) => {
    if ((vis ?? 0) === 0 && (used ?? 0) === 0) return null;
    return typeof vis === 'number' ? `${label} ${used ?? 0}/${vis}` : `${label}:${used ?? 0}`;
  };
  const constellationSummary = [
    formatSatPair('GPS', satellites.gps, satellites.gpsVis),
    formatSatPair('GLO', satellites.glonass, satellites.glonassVis),
    formatSatPair('GAL', satellites.galileo, satellites.galileoVis),
    formatSatPair('BDS', satellites.beidou, satellites.beidouVis),
  ]
    .filter(Boolean)
    .join(' · ');

  const relativeArrowDeg = targetNavigation
    ? ((targetNavigation.bearingDeg - headingDeg + 360) % 360)
    : 0;

  return (
    <section className="rounded-2xl border border-[#242B26] bg-[#131614] overflow-hidden flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pmtiles,.geojson,.json,.gpx,.img"
        onChange={(e) => void handleMapFileChange(e)}
        className="hidden"
      />

      {/* Top GNSS & Compass Telemetry Bar */}
      <div className="px-4 py-3 border-b border-[#222924] bg-[#151917] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Satellite className="w-4 h-4 text-emerald-400 shrink-0" />
            <h1 className="font-display text-base sm:text-lg font-bold tracking-wide uppercase text-[#F2F4F2] truncate">
              Mapa Topo · GNSS Offline
            </h1>
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#949E97] truncate">
            {fix
              ? `${fix.lat.toFixed(5)}, ${fix.lon.toFixed(5)} · ±${
                  typeof fix.accuracy === 'number' ? fix.accuracy.toFixed(1) : '?'
                } m${typeof fix.alt === 'number' ? ` · ${Math.round(fix.alt)} m` : ''}`
              : satellites.permissionMissing
                ? 'Permiso de ubicación requerido'
                : !satellites.providerEnabled
                  ? isNativeAndroid
                    ? 'Activa el GPS del teléfono'
                    : 'Sin GPS del navegador (mueve el mapa para marcar puntos)'
                  : isNativeAndroid
                    ? 'Buscando satélites GPS / GLONASS...'
                    : 'Buscando ubicación del navegador...'}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums">
          <span className="px-2 py-1 rounded-lg border border-[#262D28] bg-[#0C0E0D] text-[#C4CCC6]">
            {Math.round(headingDeg)}° {formatCardinal(headingDeg)}
          </span>
          <span
            className={`px-2 py-1 rounded-lg border ${
              satUsed >= 4 || fix
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            {satTotal > 0 ? `Sats ${satUsed}/${satTotal}` : fix ? 'GNSS Fijo' : 'Sin Fix'}
          </span>
        </div>
      </div>

      {/* Satellite Constellation & Map Status Strip */}
      <div className="px-4 py-1.5 border-b border-[#1D231F] bg-[#101311] text-[11px] font-mono tabular-nums text-[#949E97] flex flex-wrap items-center justify-between gap-2">
        <span className="truncate">
          {constellationSummary
            ? `Satélites (fijos/vistos): ${constellationSummary}`
            : isNativeAndroid
              ? satTotal > 0
                ? `${satTotal} satélites detectados · espera vista abierta al cielo`
                : 'Chip GNSS en espera · sal a cielo abierto para fijar GPS/GLONASS'
              : 'Vista Web: el navegador no muestra satélites crudos (usa el APK en Android)'}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {loadedMapName && (
            <span className="text-emerald-400 truncate max-w-[160px]">Mapa: {loadedMapName}</span>
          )}
          {!fix && (
            <button
              type="button"
              onClick={retryGnss}
              className="text-amber-400 hover:text-amber-300 flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Reintentar GPS</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Garmin Go-To Compass Navigation Banner */}
      {targetWaypoint && (
        <div className="px-4 py-2.5 border-b border-amber-500/40 bg-amber-500/12 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-[#0C0E0D] flex items-center justify-center shrink-0">
              <Navigation
                className="w-5 h-5 transition-transform duration-150"
                style={{transform: `rotate(${relativeArrowDeg}deg)`}}
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-amber-300 truncate">
                {targetWaypoint.id === TRANSIENT_WP_ID ? 'Ruta temporal: ' : 'Ruta a: '}
                {targetWaypoint.name}
              </div>
              <div className="text-xs font-mono tabular-nums text-[#F2F4F2]">
                {targetNavigation
                  ? `${formatDistance(targetNavigation.distanceMeters)} · Rumbo ${Math.round(
                      targetNavigation.bearingDeg
                    )}° ${formatCardinal(targetNavigation.bearingDeg)}`
                  : `${targetWaypoint.lat.toFixed(4)}, ${targetWaypoint.lon.toFixed(4)} · Esperando GPS`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {targetWaypoint.id === TRANSIENT_WP_ID && (
              <button
                type="button"
                onClick={() => {
                  const res = saveWaypoint({
                    name: targetWaypoint.name,
                    icon: targetWaypoint.icon,
                    lat: targetWaypoint.lat,
                    lon: targetWaypoint.lon,
                    alt: targetWaypoint.alt,
                    accuracy: targetWaypoint.accuracy,
                  });
                  if (res.ok && res.waypoint) {
                    setTargetWaypointId(res.waypoint.id);
                    setMapNotice({
                      ok: true,
                      text: `"${res.waypoint.name}" guardado en tus waypoints.`,
                    });
                  } else if (res.error) {
                    setMapNotice({ok: false, text: res.error});
                  }
                }}
                className="min-h-[36px] px-2.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 flex items-center gap-1"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Guardar</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTargetWaypointId(null)}
              className="min-h-[36px] px-2.5 rounded-lg border border-amber-500/40 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
            >
              Detener
            </button>
          </div>
        </div>
      )}

      {/* Garmin Averaging Progress Bar */}
      {averagingState.active && (
        <div className="px-4 py-2.5 border-b border-emerald-500/40 bg-emerald-500/10 flex items-center justify-between gap-3 text-xs">
          <div className="text-emerald-200 font-medium">
            Promediando señal Garmin ({averagingState.collected}/{averagingState.target} lecturas
            {typeof averagingState.bestAcc === 'number' ? ` · ±${averagingState.bestAcc} m` : ''})
          </div>
          <button
            type="button"
            onClick={cancelAveraging}
            className="px-2.5 py-1 rounded-lg border border-emerald-500/40 text-emerald-200 font-semibold"
          >
            Cancelar
          </button>
        </div>
      )}

      {mapNotice && (
        <div
          className={`px-4 py-2 border-b text-xs flex items-center justify-between gap-2 ${
            mapNotice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          <span>{mapNotice.text}</span>
          <button
            type="button"
            onClick={() => setMapNotice(null)}
            aria-label="Cerrar aviso"
            className="p-1 rounded text-current/80 hover:text-current shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Offline Map Canvas */}
      <div className="relative h-[300px] sm:h-[340px] w-full bg-[#091824]">
        {vectorPmtiles ? (
          !webglFallback ? (
            <div ref={mapContainerRef} className="w-full h-full" />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-[#091824]">
              <Compass className="w-10 h-10 text-emerald-400 mb-2" />
              <p className="text-xs text-[#C4CCC6] max-w-xs">
                Vista táctica GNSS sin WebGL. Las coordenadas, brújula, ruta y 100 waypoints siguen activos offline.
              </p>
            </div>
          )
        ) : (
          <OfflineTopoCanvas
            centerLat={mapCenter.lat}
            centerLon={mapCenter.lon}
            zoom={mapZoom}
            onViewportChange={handleCanvasViewportChange}
            fix={fix}
            headingDeg={headingDeg}
            waypoints={allMapWaypoints}
            targetWaypointId={targetWaypointId}
            onSelectWaypoint={(id) => setTargetWaypointId(id)}
            trackPoints={trackPoints}
            customGeoJson={customGeoJson}
            rasterPmtiles={rasterPmtiles?.archive ?? null}
            rasterBounds={
              rasterPmtiles
                ? {minZoom: rasterPmtiles.minZoom, maxZoom: rasterPmtiles.maxZoom}
                : null
            }
          />
        )}

        {/* Center Targeting Crosshair */}
        {(!vectorPmtiles || !webglFallback) && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-[5]">
            <Crosshair className="w-5 h-5 text-amber-400/75 drop-shadow" />
          </div>
        )}

        {/* Crosshair Coordinates Readout */}
        <div className="pointer-events-none absolute bottom-2 right-2 z-10 px-2 py-1 rounded-md bg-[#090D0B]/80 border border-[#243029] text-[10px] font-mono tabular-nums text-[#C4CCC6]">
          Mira: {mapCenter.lat.toFixed(4)}, {mapCenter.lon.toFixed(4)}
        </div>

        {/* Map Floating Controls */}
        <div className="absolute top-3 right-3 z-10 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={handleCenterOnGps}
            title="Centrar en mi GPS"
            aria-label="Centrar en mi GPS"
            className={`min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center shadow-lg transition-colors ${
              followUser
                ? 'border-emerald-500/70 bg-[#131A16]/95 text-emerald-400'
                : 'border-[#2C352F] bg-[#131614]/90 text-[#F2F4F2]'
            }`}
          >
            <LocateFixed className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => handleZoomDelta(1)}
            title="Acercar mapa"
            aria-label="Acercar mapa"
            className="min-h-[38px] min-w-[38px] rounded-xl border border-[#2C352F] bg-[#131614]/90 text-[#F2F4F2] flex items-center justify-center shadow-lg hover:border-emerald-500/60"
          >
            <Plus className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => handleZoomDelta(-1)}
            title="Alejar mapa"
            aria-label="Alejar mapa"
            className="min-h-[38px] min-w-[38px] rounded-xl border border-[#2C352F] bg-[#131614]/90 text-[#F2F4F2] flex items-center justify-center shadow-lg hover:border-emerald-500/60"
          >
            <Minus className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleOpenFilePicker}
            title="Cargar mapa (.pmtiles / .gpx / .geojson)"
            aria-label="Cargar archivo de mapa"
            className="min-h-[38px] min-w-[38px] rounded-xl border border-[#2C352F] bg-[#131614]/90 text-amber-400 flex items-center justify-center shadow-lg hover:border-amber-500/60"
          >
            <FolderOpen className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Garmin Action Bar */}
      <div className="p-3.5 border-t border-[#222924] bg-[#111412] space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            disabled={waypoints.length >= MAX_WAYPOINTS || averagingState.active}
            onClick={openMarkModal}
            className="min-h-[44px] px-3 rounded-xl bg-amber-500 text-[#0C0E0D] text-xs font-bold hover:bg-amber-400 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <MapPin className="w-4 h-4 shrink-0" />
            <span>Marcar Punto</span>
          </button>

          <button
            type="button"
            onClick={() => setIsRecordingTrack((v) => !v)}
            className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
              isRecordingTrack
                ? 'border-red-500/60 bg-red-500/15 text-red-300'
                : 'border-[#2C352F] bg-[#171B18] text-[#F2F4F2] hover:border-emerald-500/60'
            }`}
          >
            {isRecordingTrack ? (
              <>
                <Square className="w-3.5 h-3.5 shrink-0" />
                <span>Pausar Ruta</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Grabar Ruta</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleOpenFilePicker}
            className="min-h-[44px] px-3 rounded-xl border border-[#2C352F] bg-[#171B18] text-xs font-medium text-[#F2F4F2] hover:border-amber-500/60 transition-colors flex items-center justify-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>Cargar Mapa</span>
          </button>

          <button
            type="button"
            disabled={waypoints.length === 0 && trackPoints.length < 2}
            onClick={handleExportGpx}
            className="min-h-[44px] px-3 rounded-xl border border-[#2C352F] bg-[#171B18] text-xs font-medium text-[#F2F4F2] hover:border-emerald-500/60 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Exportar GPX</span>
          </button>
        </div>

        {/* Route Track Summary */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#222924] bg-[#151917] text-[11px] font-mono tabular-nums text-[#C4CCC6]">
          <span>
            Ruta: {formatDistance(trackStats.distanceMeters)} · +{trackStats.elevationGainMeters} m ·{' '}
            {trackStats.pointCount} pts
          </span>
          {trackStats.pointCount > 0 && (
            <button
              type="button"
              onClick={clearTrack}
              className="text-red-300 hover:text-red-200 font-semibold"
            >
              Limpiar ruta
            </button>
          )}
        </div>

        {/* Mark Waypoint Inline Modal */}
        {composerOpen && (
          <div className="rounded-xl border border-amber-500/40 bg-[#171B18] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                Nuevo Waypoint ({waypoints.length}/{MAX_WAYPOINTS})
              </span>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="text-[#949E97] hover:text-[#F2F4F2]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              value={wpName}
              onChange={(e) => setWpName(e.target.value.slice(0, 28))}
              placeholder="Nombre del punto (ej. Campamento)"
              className="w-full min-h-[40px] rounded-lg border border-[#2C352F] bg-[#0C0E0D] px-3 text-sm text-[#F2F4F2] focus:outline-none focus:border-amber-500"
            />

            <div className="flex flex-wrap gap-1.5">
              {WAYPOINT_ICONS.map((ic) => (
                <button
                  key={ic.id}
                  type="button"
                  onClick={() => setWpIcon(ic.id)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 ${
                    wpIcon === ic.id
                      ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                      : 'border-[#262D28] bg-[#121614] text-[#C4CCC6]'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{backgroundColor: ic.color}}
                  />
                  <span>{ic.label}</span>
                </button>
              ))}
            </div>

            {fix ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleSaveInstant}
                  className="min-h-[42px] rounded-xl bg-amber-500 text-[#0C0E0D] text-xs font-bold hover:bg-amber-400"
                >
                  Guardar Mi GPS
                </button>
                <button
                  type="button"
                  onClick={handleStartAveraging}
                  className="min-h-[42px] rounded-xl border border-emerald-500/60 bg-emerald-500/15 text-emerald-200 text-xs font-bold hover:bg-emerald-500/25 flex items-center justify-center gap-1.5"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>Promediar Garmin</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveCrosshair}
                  className="min-h-[42px] rounded-xl border border-[#2C352F] bg-[#121614] text-[#F2F4F2] text-xs font-semibold hover:border-amber-500/50"
                >
                  Guardar en Mira
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] text-[#949E97]">
                  Sin fix satelital aún: puedes guardar este punto usando las coordenadas de la mira del mapa ({mapCenter.lat.toFixed(4)}, {mapCenter.lon.toFixed(4)}).
                </p>
                <button
                  type="button"
                  onClick={handleSaveCrosshair}
                  className="w-full min-h-[42px] rounded-xl bg-amber-500 text-[#0C0E0D] text-xs font-bold hover:bg-amber-400 flex items-center justify-center gap-1.5"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>Guardar en Mira del Mapa</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Waypoints List (up to 100) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-[#949E97]">
            <span className="font-semibold uppercase tracking-wider">Waypoints guardados</span>
            <span className="font-mono tabular-nums">
              {waypoints.length} / {MAX_WAYPOINTS}
            </span>
          </div>

          {waypoints.length === 0 ? (
            <p className="text-xs text-[#78837B] py-2">
              Sin waypoints aún. Marca tu ubicación actual o carga un archivo .gpx / .pmtiles / .geojson.
            </p>
          ) : (
            <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
              {waypoints.map((wp) => {
                const iconMeta = WAYPOINT_ICONS.find((i) => i.id === wp.icon) ?? WAYPOINT_ICONS[0];
                const isTarget = wp.id === targetWaypointId;
                const dist = fix ? haversineMeters(fix.lat, fix.lon, wp.lat, wp.lon) : null;
                const brg = fix ? bearingDegrees(fix.lat, fix.lon, wp.lat, wp.lon) : null;

                return (
                  <div
                    key={wp.id}
                    className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${
                      isTarget
                        ? 'border-amber-500/60 bg-amber-500/10'
                        : 'border-[#222924] bg-[#151917]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{backgroundColor: iconMeta.color}}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F2F4F2] truncate">
                          {wp.name}
                          {wp.averagedSamples ? ` · Prom(${wp.averagedSamples})` : ''}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#848F87] truncate">
                          {wp.lat.toFixed(5)}, {wp.lon.toFixed(5)}
                          {typeof wp.alt === 'number' ? ` · ${Math.round(wp.alt)}m` : ''}
                          {dist !== null && brg !== null
                            ? ` · ${formatDistance(dist)} ${formatCardinal(brg)}`
                            : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setTargetWaypointId(isTarget ? null : wp.id)}
                        title="Navegar a este waypoint"
                        className={`min-h-[34px] px-2 rounded-lg text-[11px] font-semibold ${
                          isTarget
                            ? 'bg-amber-500 text-[#0C0E0D]'
                            : 'border border-[#2C352F] text-amber-300 hover:border-amber-500/60'
                        }`}
                      >
                        {isTarget ? 'En ruta' : 'Ir'}
                      </button>

                      <button
                        type="button"
                        onClick={() => openShareModal(wp)}
                        title="Compartir waypoint por radio mesh o copiar"
                        aria-label={`Compartir ${wp.name} por radio`}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#2C352F] text-emerald-400 flex items-center justify-center hover:border-emerald-500/60"
                      >
                        <Radio className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => deleteWaypoint(wp.id)}
                        title="Eliminar waypoint"
                        aria-label={`Eliminar ${wp.name}`}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#2C352F] text-[#848F87] flex items-center justify-center hover:border-red-500/50 hover:text-red-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Share Waypoint Modal */}
      {shareModalWp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Compartir waypoint por radio"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-emerald-500/40 bg-[#131715] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-display text-xs font-bold tracking-wider uppercase text-emerald-400">
                  Compartir Waypoint por Radio Mesh
                </div>
                <h2 className="text-base font-bold text-[#F2F4F2] mt-0.5 truncate">
                  {shareModalWp.name}
                </h2>
                <div className="text-xs font-mono tabular-nums text-[#949E97]">
                  {shareModalWp.lat.toFixed(5)}, {shareModalWp.lon.toFixed(5)}
                  {typeof shareModalWp.alt === 'number' ? ` · ${Math.round(shareModalWp.alt)} m` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareModalWp(null)}
                aria-label="Cerrar compartir"
                className="p-1.5 rounded-lg text-[#949E97] hover:text-[#F2F4F2]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#949E97]">
                Grupo / banda de radio activa
              </div>
              <div className="rounded-xl border border-emerald-500/50 bg-emerald-500/10 px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-emerald-300 truncate">
                    {activeBandSpec.isPrivate ? '🔒 ' : ''}
                    {activeBandSpec.name} · {activeBandSpec.codename}
                  </div>
                  <div className="text-[11px] font-mono text-[#949E97] truncate">
                    {activeBandSpec.frequency} · {activeBandSpec.cipherLabel}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-[10px] font-bold uppercase text-emerald-300 shrink-0">
                  Solo este grupo
                </span>
              </div>
              <p className="text-[11px] text-[#848F87]">
                Se enviará únicamente al grupo de radio que tienes sintonizado. Quienes estén en él verán el acceso directo para guardar o seguir la ruta.
              </p>
            </div>

            {isRadioOffline && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                Tu radio está en modo pasivo. Al enviar por mesh se activará automáticamente.
              </div>
            )}

            {shareFeedback && (
              <div
                className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 ${
                  shareFeedback.ok
                    ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-200'
                    : 'border-amber-500/40 bg-amber-500/12 text-amber-200'
                }`}
              >
                {shareFeedback.ok && <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />}
                <span>{shareFeedback.text}</span>
              </div>
            )}

            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={isSendingShare}
                onClick={() => void handleConfirmMeshShare()}
                className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-500 text-[#090D0B] text-xs font-bold uppercase tracking-wider hover:bg-emerald-400 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Radio className="w-4 h-4 shrink-0" />
                <span>
                  {isRadioOffline
                    ? `Activar Radio y Enviar a ${activeBandSpec.name}`
                    : `Enviar a ${activeBandSpec.name}`}
                </span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleExternalShareOrCopy(shareModalWp)}
                  className="min-h-[40px] px-3 rounded-xl border border-[#2C352F] bg-[#171B18] text-xs font-medium text-[#F2F4F2] hover:border-amber-500/50 flex items-center justify-center gap-1.5"
                >
                  {typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (
                    <Share2 className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span>Copiar / Compartir</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShareModalWp(null)}
                  className="min-h-[40px] px-3 rounded-xl border border-[#262D28] bg-[#0D100E] text-xs font-medium text-[#949E97] hover:text-[#F2F4F2]"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

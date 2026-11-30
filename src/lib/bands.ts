export type PresetBandId =
  | 'public'
  | 'band-01'
  | 'band-02'
  | 'band-03'
  | 'band-04'
  | 'band-05'
  | 'band-06';

export type PrivateBandId = `priv-${string}`;
export type BandId = PresetBandId | PrivateBandId;

export interface BandSpec {
  id: BandId;
  channelNumber: number;
  name: string;
  codename: string;
  frequency: string;
  encrypted: boolean;
  cipherLabel: string;
  isPrivate?: boolean;
}

export interface PrivateBandConfig {
  bandId: PrivateBandId;
  shortName: string;
  password: string;
  createdAt: number;
}

export const BANDS: BandSpec[] = [
  {
    id: 'public',
    channelNumber: 0,
    name: 'Pública',
    codename: 'Canal Abierto',
    frequency: '446.0062 MHz',
    encrypted: false,
    cipherLabel: 'Abierta · Sin cifrado',
  },
  { id: 'band-01', channelNumber: 1, name: 'Banda 01', codename: 'Alfa', frequency: '462.5625 MHz', encrypted: true, cipherLabel: 'AES-256-GCM' },
  { id: 'band-02', channelNumber: 2, name: 'Banda 02', codename: 'Bravo', frequency: '462.5875 MHz', encrypted: true, cipherLabel: 'AES-256-GCM' },
  { id: 'band-03', channelNumber: 3, name: 'Banda 03', codename: 'Charlie', frequency: '462.6125 MHz', encrypted: true, cipherLabel: 'AES-256-GCM' },
  { id: 'band-04', channelNumber: 4, name: 'Banda 04', codename: 'Delta', frequency: '462.6375 MHz', encrypted: true, cipherLabel: 'AES-256-GCM' },
  { id: 'band-05', channelNumber: 5, name: 'Banda 05', codename: 'Eco', frequency: '462.6625 MHz', encrypted: true, cipherLabel: 'AES-256-GCM' },
  { id: 'band-06', channelNumber: 6, name: 'Banda 06', codename: 'Foxtrot', frequency: '462.6875 MHz', encrypted: true, cipherLabel: 'AES-256-GCM' },
];

export function isPrivateBandId(id: string): id is PrivateBandId {
  return /^priv-[a-f0-9]{16}$/.test(id);
}

export function isValidBandId(id: string): id is BandId {
  return BANDS.some((b) => b.id === id) || isPrivateBandId(id);
}

export function getBandSpec(bandId: BandId, privateBands: PrivateBandConfig[] = []): BandSpec {
  const preset = BANDS.find((b) => b.id === bandId);
  if (preset) return preset;

  const priv = privateBands.find((p) => p.bandId === bandId);
  if (priv) {
    return {
      id: priv.bandId,
      channelNumber: 99,
      name: priv.shortName,
      codename: 'Privada Oculta',
      frequency: 'AES-256 Clave',
      encrypted: true,
      cipherLabel: 'AES-256-GCM · Privada',
      isPrivate: true,
    };
  }

  return BANDS[0];
}

export const TACTICAL_COLORS = [
  'Rojo',
  'Ámbar',
  'Cobalto',
  'Esmeralda',
  'Grafito',
  'Ocre',
  'Carmesí',
  'Níquel',
  'Cian',
  'Titanio',
  'Bronce',
  'Obsidiana',
  'Oliva',
  'Índigo',
  'Coral',
  'Plata',
  'Turquesa',
  'Ceniza',
];

export const TACTICAL_OBJECTS = [
  'Brújula',
  'Halcón',
  'Yunque',
  'Farol',
  'Ancla',
  'Prisma',
  'Reloj',
  'Cuervo',
  'Lobo',
  'Escudo',
  'Nexo',
  'Vértice',
  'Radar',
  'Daga',
  'Búho',
  'Faro',
  'Espora',
  'Rotor',
];

export function generateColorObjectCallsign(takenLower: Set<string>, seedString: string): string {
  let hash = 0;
  for (let i = 0; i < seedString.length; i++) {
    hash = (hash * 31 + seedString.charCodeAt(i)) >>> 0;
  }

  for (let attempt = 0; attempt < TACTICAL_COLORS.length * TACTICAL_OBJECTS.length; attempt++) {
    const colorIdx = (hash + attempt) % TACTICAL_COLORS.length;
    const objIdx = ((hash >>> 4) + attempt * 7) % TACTICAL_OBJECTS.length;
    const candidate = `${TACTICAL_COLORS[colorIdx]}-${TACTICAL_OBJECTS[objIdx]}`;
    if (!takenLower.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  let suffix = 2;
  while (suffix < 9999) {
    const candidate = `${TACTICAL_COLORS[hash % TACTICAL_COLORS.length]}-${TACTICAL_OBJECTS[(hash >>> 4) % TACTICAL_OBJECTS.length]}-${suffix}`;
    if (!takenLower.has(candidate.toLowerCase())) {
      return candidate;
    }
    suffix++;
  }
  return `Nodo-${seedString.slice(-4).toUpperCase()}`;
}

export type PacketKind = 'voice' | 'photo' | 'amber';

export interface MeshNode {
  deviceId: string;
  callsign: string;
  bandId: BandId;
  joinedAt: number;
  hops: number;
  transport: 'mesh-ws' | 'ble-mesh' | 'local-bus';
  talking?: boolean;
  muted?: boolean;
}

export interface SharedWaypointPayload {
  name: string;
  lat: number;
  lon: number;
  alt?: number;
  icon: 'pin' | 'camp' | 'water' | 'peak' | 'alert';
  accuracy?: number;
}

export interface MeshPacket {
  id: string;
  kind: PacketKind;
  bandId: BandId;
  senderDeviceId: string;
  senderCallsign: string;
  createdAt: number;
  expiresAt: number;
  ttlSeconds: number;
  hops: number;
  relayPath: string[];
  encrypted: boolean;
  iv?: string;
  ciphertext?: string;
  plainPayload?: string;
  mimeType?: string;
  durationMs?: number;
}

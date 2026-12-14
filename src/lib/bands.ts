export type PresetBandId = 'public';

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
    codename: 'Zona Abierta',
    frequency: 'Red Local',
    encrypted: false,
    cipherLabel: 'Abierta · Todos cerca',
  },
];

export function isPrivateBandId(id: string): id is PrivateBandId {
  return /^priv-[a-f0-9]{16}$/.test(id);
}

export function isValidBandId(id: string): id is BandId {
  return id === 'public' || isPrivateBandId(id);
}

export function getBandSpec(bandId: BandId, privateBands: PrivateBandConfig[] = []): BandSpec {
  if (bandId === 'public') return BANDS[0];

  const priv = privateBands.find((p) => p.bandId === bandId);
  if (priv) {
    return {
      id: priv.bandId,
      channelNumber: 99,
      name: priv.shortName,
      codename: 'Privada · QR',
      frequency: 'AES-256',
      encrypted: true,
      cipherLabel: 'AES-256-GCM · Privada',
      isPrivate: true,
    };
  }

  return BANDS[0];
}

export const TACTICAL_COLORS = [
  'Neón',
  'Fucsia',
  'Cian',
  'Lima',
  'Violeta',
  'Coral',
  'Ámbar',
  'Índigo',
  'Turquesa',
  'Menta',
  'Solar',
  'Lila',
  'Flúor',
  'Magenta',
  'Zafiro',
  'Bruma',
];

export const TACTICAL_OBJECTS = [
  'Faro',
  'Prisma',
  'Eco',
  'Cometa',
  'Pulso',
  'Zorro',
  'Búho',
  'Lobo',
  'Destello',
  'Chispa',
  'Nexo',
  'Astro',
  'Onda',
  'Vórtice',
  'Brisa',
  'Estela',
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
  return `Eco-${seedString.slice(-4).toUpperCase()}`;
}

export type PacketKind =
  | 'voice'
  | 'photo'
  | 'amber'
  | 'route'
  | 'waypoint'
  | 'beacon'
  | 'chat'
  | 'presence'
  | 'radar_req'
  | 'radar_accept'
  | 'radar_reject'
  | 'radar_pos'
  | 'radar_stop'
  | 'spot'
  | 'spot_react';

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

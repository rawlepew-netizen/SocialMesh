export interface PeerColorSpec {
  id: string;
  name: string;
  /** Bright glowing neon hex used on dark instrument surfaces (radar dial) & color swatches */
  neon: string;
  /** WCAG AA accessible text color when printed on white/light surfaces */
  textOnLight: string;
  /** Soft translucent wash for light UI highlights */
  softBg: string;
  /** Crisp accent border for light surfaces */
  softBorder: string;
}

export const PEER_COLOR_PALETTE: PeerColorSpec[] = [
  {
    id: 'magenta',
    name: 'Rosa Neón',
    neon: '#FF2E97',
    textOnLight: '#B80E63',
    softBg: '#FFF0F7',
    softBorder: '#F9A8D4',
  },
  {
    id: 'cyan',
    name: 'Cian Eléctrico',
    neon: '#00E5FF',
    textOnLight: '#006B82',
    softBg: '#ECFEFF',
    softBorder: '#67E8F9',
  },
  {
    id: 'lime',
    name: 'Lima Ácido',
    neon: '#BFFF00',
    textOnLight: '#3F6212',
    softBg: '#F4FCE3',
    softBorder: '#BEF264',
  },
  {
    id: 'orange',
    name: 'Naranja Solar',
    neon: '#FF7A00',
    textOnLight: '#B44400',
    softBg: '#FFF5EB',
    softBorder: '#FDBA74',
  },
  {
    id: 'violet',
    name: 'Violeta UV',
    neon: '#B967FF',
    textOnLight: '#6D28D9',
    softBg: '#F5F0FF',
    softBorder: '#C4B5FD',
  },
  {
    id: 'mint',
    name: 'Menta Láser',
    neon: '#00F5B4',
    textOnLight: '#047857',
    softBg: '#ECFDF5',
    softBorder: '#6EE7B7',
  },
  {
    id: 'yellow',
    name: 'Amarillo Volt',
    neon: '#FFE600',
    textOnLight: '#854D0E',
    softBg: '#FEFCE8',
    softBorder: '#FDE047',
  },
  {
    id: 'coral',
    name: 'Coral Pop',
    neon: '#FF4757',
    textOnLight: '#BE123C',
    softBg: '#FFF1F2',
    softBorder: '#FDA4AF',
  },
  {
    id: 'blue',
    name: 'Azul Turbo',
    neon: '#3B9BFF',
    textOnLight: '#1D4ED8',
    softBg: '#EFF6FF',
    softBorder: '#93C5FD',
  },
  {
    id: 'fuchsia',
    name: 'Fucsia Vibe',
    neon: '#F04BFF',
    textOnLight: '#9D17A8',
    softBg: '#FDF2FF',
    softBorder: '#F0ABFC',
  },
];

function hashDeviceId(deviceId: string): number {
  let h = 2166136261;
  for (let i = 0; i < deviceId.length; i++) {
    h ^= deviceId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getPeerColor(deviceId: string): PeerColorSpec {
  const idx = hashDeviceId(deviceId || 'node') % PEER_COLOR_PALETTE.length;
  return PEER_COLOR_PALETTE[idx];
}

/**
 * Assigns distinct neon colors for a list of peer IDs so teammates linked on
 * the circular radar never share the same dot color (up to palette length).
 */
export function assignDistinctPeerColors(deviceIds: string[]): Record<string, PeerColorSpec> {
  const result: Record<string, PeerColorSpec> = {};
  const used = new Set<number>();
  const sorted = [...deviceIds].sort();

  for (const id of sorted) {
    const base = hashDeviceId(id) % PEER_COLOR_PALETTE.length;
    let chosen = base;
    for (let offset = 0; offset < PEER_COLOR_PALETTE.length; offset++) {
      const candidate = (base + offset) % PEER_COLOR_PALETTE.length;
      if (!used.has(candidate)) {
        chosen = candidate;
        used.add(candidate);
        break;
      }
    }
    result[id] = PEER_COLOR_PALETTE[chosen];
  }

  return result;
}

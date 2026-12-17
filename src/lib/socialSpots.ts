export type UserGender = 'mujer' | 'hombre' | 'otro' | 'omitido';

export interface GenderSpec {
  id: UserGender;
  label: string;
  shortLabel: string;
  accent: string;
  softBg: string;
  border: string;
}

export const GENDER_STORAGE_KEY = 'mesh_chat_gender_v1';

export const GENDER_OPTIONS: GenderSpec[] = [
  {
    id: 'mujer',
    label: 'Mujer',
    shortLabel: 'M',
    accent: '#FF2E97',
    softBg: 'rgba(255, 46, 151, 0.16)',
    border: 'rgba(255, 46, 151, 0.6)',
  },
  {
    id: 'hombre',
    label: 'Hombre',
    shortLabel: 'H',
    accent: '#00E5FF',
    softBg: 'rgba(0, 229, 255, 0.16)',
    border: 'rgba(0, 229, 255, 0.6)',
  },
  {
    id: 'otro',
    label: 'Otro',
    shortLabel: 'X',
    accent: '#BFFF00',
    softBg: 'rgba(191, 255, 0, 0.16)',
    border: 'rgba(191, 255, 0, 0.6)',
  },
];

export function isUserGender(val: unknown): val is UserGender {
  return val === 'mujer' || val === 'hombre' || val === 'otro' || val === 'omitido';
}

export function getGenderSpec(gender?: UserGender | null): GenderSpec | null {
  if (!gender || gender === 'omitido') return null;
  return GENDER_OPTIONS.find((g) => g.id === gender) ?? null;
}

export function loadSavedGender(): UserGender | null {
  try {
    const raw = localStorage.getItem(GENDER_STORAGE_KEY);
    return isUserGender(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveGender(gender: UserGender): void {
  try {
    localStorage.setItem(GENDER_STORAGE_KEY, gender);
  } catch {
    // Ignore storage error
  }
}

/** Shared photo spots expire automatically after 15 minutes in RAM. */
export const SPOT_TTL_SECONDS = 900;
export const SPOT_TTL_MS = SPOT_TTL_SECONDS * 1000;

/** Alert Flash waypoints expire automatically after 30 seconds in RAM. */
export const FLASH_ALERT_TTL_SECONDS = 30;
export const FLASH_ALERT_TTL_MS = FLASH_ALERT_TTL_SECONDS * 1000;

export interface FlashAlertPreset {
  id: string;
  emoji: string;
  text: string;
  color: string;
}

export const FLASH_ALERT_PRESETS: FlashAlertPreset[] = [
  {id: 'fiesta', emoji: '🎉', text: 'Aquí se armó la fiesta', color: '#FF2E97'},
  {id: 'chelas', emoji: '🍻', text: 'Aquí hay chelas / barra', color: '#FFE600'},
  {id: 'dulces', emoji: '🍬', text: 'Aquí hay dulces', color: '#FF66C4'},
  {id: 'agua', emoji: '💧', text: 'Aquí hay agua / sombra', color: '#00E5FF'},
  {id: 'pila', emoji: '🔋', text: '¿Quién trae pila o cable?', color: '#19F59E'},
  {id: 'cita', emoji: '💋', text: 'Busco plan o cita por aquí', color: '#F04BFF'},
  {id: 'pelea', emoji: '🥊', text: 'Pelea cerca de este punto', color: '#FF4757'},
  {id: 'polis', emoji: '🚓', text: 'Polis / seguridad cerca', color: '#3B82F6'},
  {id: 'accidente', emoji: '🚑', text: 'Accidente / ayuda médica', color: '#FF6B00'},
];

export interface FlashAlertWaypoint {
  id: string;
  bandId: string;
  presetId: string;
  emoji: string;
  color: string;
  lat: number;
  lng: number;
  accM: number;
  createdAt: number;
  expiresAt: number;
}

export type SocialSpotCategoryId =
  | 'fiesta'
  | 'prendido'
  | 'chicas'
  | 'chicos'
  | 'enfadosos'
  | 'tragos'
  | 'musica'
  | 'camp'
  | 'chill';

export interface SocialSpotCategory {
  id: SocialSpotCategoryId;
  emoji: string;
  label: string;
  hint: string;
  color: string;
  darkInk: boolean;
}

export const SOCIAL_SPOT_CATEGORIES: SocialSpotCategory[] = [
  {
    id: 'fiesta',
    emoji: '🎉',
    label: 'Fiesta',
    hint: 'Se armó en grande aquí',
    color: '#FF2E97',
    darkInk: false,
  },
  {
    id: 'prendido',
    emoji: '🔥',
    label: 'Prendido',
    hint: 'Buen ambiente y baile a tope',
    color: '#FF6B00',
    darkInk: false,
  },
  {
    id: 'chicas',
    emoji: '💃',
    label: 'Chicas',
    hint: 'Grupo animado en esta zona',
    color: '#F04BFF',
    darkInk: false,
  },
  {
    id: 'chicos',
    emoji: '🕺',
    label: 'Chicos',
    hint: 'Banda prendida en este punto',
    color: '#00E5FF',
    darkInk: true,
  },
  {
    id: 'enfadosos',
    emoji: '😒',
    label: 'Enfadosos',
    hint: 'Mejor rodear esta parte',
    color: '#FF4757',
    darkInk: false,
  },
  {
    id: 'tragos',
    emoji: '🍻',
    label: 'Tragos',
    hint: 'Chelas, barra o promos cerca',
    color: '#FFE600',
    darkInk: true,
  },
  {
    id: 'musica',
    emoji: '🎶',
    label: 'Música',
    hint: 'Buen DJ, banda o escenario',
    color: '#A855F7',
    darkInk: false,
  },
  {
    id: 'camp',
    emoji: '⛺',
    label: 'Camp',
    hint: 'Casas de campaña o punto base',
    color: '#BFFF00',
    darkInk: true,
  },
  {
    id: 'chill',
    emoji: '😎',
    label: 'Chill',
    hint: 'Espacio relax para platicar',
    color: '#00F5B4',
    darkInk: true,
  },
];

const LEGACY_CATEGORY_MAP: Record<string, SocialSpotCategoryId> = {
  ambiente: 'prendido',
  barra: 'tragos',
  seguridad: 'enfadosos',
};

export function isSocialSpotCategoryId(val: unknown): val is SocialSpotCategoryId {
  if (typeof val !== 'string') return false;
  return SOCIAL_SPOT_CATEGORIES.some((c) => c.id === val) || val in LEGACY_CATEGORY_MAP;
}

export function getSocialSpotCategory(id: SocialSpotCategoryId | string): SocialSpotCategory {
  const normalized = LEGACY_CATEGORY_MAP[id] ?? id;
  return SOCIAL_SPOT_CATEGORIES.find((c) => c.id === normalized) ?? SOCIAL_SPOT_CATEGORIES[0];
}

export interface SocialSpot {
  id: string;
  bandId: string;
  category: SocialSpotCategoryId;
  note: string;
  lat: number;
  lng: number;
  accM: number;
  photoBase64: string;
  mimeType: string;
  senderDeviceId: string;
  senderCallsign: string;
  createdAt: number;
  expiresAt: number;
}

export type SpotReactionId = 'like';

export interface SpotReactionSpec {
  id: SpotReactionId;
  emoji: string;
  label: string;
}

export const SPOT_REACTIONS: SpotReactionSpec[] = [
  {id: 'like', emoji: '❤️', label: 'Like'},
];

export function isSpotReactionId(val: unknown): val is SpotReactionId {
  return val === 'like';
}

export interface PrivateTentPin {
  lat: number;
  lng: number;
  accM: number;
  savedAt: number;
}

const TENT_PIN_STORAGE_KEY = 'mesh_chat_tent_pin_v1';

export function loadPrivateTentPin(): PrivateTentPin | null {
  try {
    const raw = localStorage.getItem(TENT_PIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PrivateTentPin>;
    if (
      parsed &&
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lng)
    ) {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        accM: typeof parsed.accM === 'number' ? parsed.accM : 25,
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function savePrivateTentPin(pin: PrivateTentPin | null): void {
  try {
    if (!pin) {
      localStorage.removeItem(TENT_PIN_STORAGE_KEY);
    } else {
      localStorage.setItem(TENT_PIN_STORAGE_KEY, JSON.stringify(pin));
    }
  } catch {
    // Ignore storage error
  }
}

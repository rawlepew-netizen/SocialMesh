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

/** Shared photo spots expire automatically after 20 minutes in RAM. */
export const SPOT_TTL_SECONDS = 1200;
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

export const SPOT_NOTE_MAX_LEN = 12;

export function sanitizeSpotNote(raw: string): string {
  return raw
    .replace(/#/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SPOT_NOTE_MAX_LEN);
}

export function sanitizeSpotNoteInput(raw: string): string {
  return raw
    .replace(/#/g, '')
    .replace(/^\s+/, '')
    .slice(0, SPOT_NOTE_MAX_LEN);
}

export function formatSpotHashtag(raw: string): string {
  const clean = sanitizeSpotNote(raw);
  return clean ? `#${clean}` : '';
}

export type SocialSpotCategoryId =
  | 'fuego'
  | 'fiesta'
  | 'cerveza'
  | 'musica'
  | 'camp'
  | 'agua'
  | 'comida'
  | 'vibra';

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
    id: 'fuego',
    emoji: '🔥',
    label: 'Fuego',
    hint: 'Buen ambiente a tope',
    color: '#FF6B00',
    darkInk: false,
  },
  {
    id: 'fiesta',
    emoji: '🎉',
    label: 'Fiesta',
    hint: 'Se armó en grande aquí',
    color: '#FF1E7A',
    darkInk: false,
  },
  {
    id: 'cerveza',
    emoji: '🍻',
    label: 'Cerveza',
    hint: 'Chelas, barra o promos',
    color: '#FFB800',
    darkInk: true,
  },
  {
    id: 'musica',
    emoji: '🎶',
    label: 'Música',
    hint: 'Buen DJ, banda o escenario',
    color: '#5B4BFF',
    darkInk: false,
  },
  {
    id: 'camp',
    emoji: '⛺',
    label: 'Camp',
    hint: 'Tiendas o punto base',
    color: '#19F59E',
    darkInk: true,
  },
  {
    id: 'agua',
    emoji: '💧',
    label: 'Agua',
    hint: 'Agua, hielo o sombra',
    color: '#00E5FF',
    darkInk: true,
  },
  {
    id: 'comida',
    emoji: '🍔',
    label: 'Comida',
    hint: 'Tacos, snacks o foodtruck',
    color: '#FF8A00',
    darkInk: false,
  },
  {
    id: 'vibra',
    emoji: '⚡',
    label: 'Vibra',
    hint: 'Punto clave o energía top',
    color: '#1D4ED8',
    darkInk: false,
  },
];

const LEGACY_CATEGORY_MAP: Record<string, SocialSpotCategoryId> = {
  prendido: 'fuego',
  ambiente: 'fuego',
  tragos: 'cerveza',
  barra: 'cerveza',
  chicas: 'fiesta',
  chicos: 'fiesta',
  enfadosos: 'vibra',
  seguridad: 'vibra',
  chill: 'camp',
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

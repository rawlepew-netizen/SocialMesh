export const CHAR_TO_MORSE: Record<string, string> = {
  A: '.-',
  B: '-...',
  C: '-.-.',
  D: '-..',
  E: '.',
  F: '..-.',
  G: '--.',
  H: '....',
  I: '..',
  J: '.---',
  K: '-.-',
  L: '.-..',
  M: '--',
  N: '-.',
  O: '---',
  P: '.--.',
  Q: '--.-',
  R: '.-.',
  S: '...',
  T: '-',
  U: '..-',
  V: '...-',
  W: '.--',
  X: '-..-',
  Y: '-.--',
  Z: '--..',
  '0': '-----',
  '1': '.----',
  '2': '..---',
  '3': '...--',
  '4': '....-',
  '5': '.....',
  '6': '-....',
  '7': '--...',
  '8': '---..',
  '9': '----.',
  '.': '.-.-.-',
  ',': '--..--',
  '?': '..--..',
  '!': '-.-.--',
  '/': '-..-.',
  '-': '-....-',
  '+': '.-.-.',
};

const MORSE_TO_CHAR: Record<string, string> = Object.fromEntries(
  Object.entries(CHAR_TO_MORSE).map(([ch, code]) => [code, ch])
);

export type MorseSpeedId = 'slow' | 'medium' | 'fast';

export interface MorseSpeedSpec {
  id: MorseSpeedId;
  label: string;
  unitMs: number;
  hint: string;
}

export const MORSE_SPEEDS: MorseSpeedSpec[] = [
  {id: 'slow', label: 'Noche', unitMs: 380, hint: '2.6 Hz · largo alcance'},
  {id: 'medium', label: 'Sync', unitMs: 260, hint: '3.8 Hz · recomendado'},
  {id: 'fast', label: 'Turbo', unitMs: 180, hint: '5.5 Hz · cerca'},
];

export type QuickCodeGroupId = 'ubicacion' | 'camp' | 'fiesta' | 'social';

export interface FestivalQuickCode {
  code: string;
  emoji: string;
  meaning: string;
  chatPhrase: string;
  group: QuickCodeGroupId;
}

export const QUICK_CODE_GROUPS: Array<{id: QuickCodeGroupId; label: string}> = [
  {id: 'ubicacion', label: 'Ubicación'},
  {id: 'camp', label: 'Camp'},
  {id: 'fiesta', label: 'Fiesta'},
  {id: 'social', label: 'Social'},
];

export const FESTIVAL_QUICK_CODES: FestivalQuickCode[] = [
  // Ubicación y encuentro
  {
    code: 'AQUI',
    emoji: '📍',
    meaning: 'Aquí estoy',
    chatPhrase: '📍 Aquí estoy, ¿dónde andan?',
    group: 'ubicacion',
  },
  {
    code: 'VEN',
    emoji: '🏃',
    meaning: 'Ven hacia mi luz',
    chatPhrase: '🏃 Ven para acá',
    group: 'ubicacion',
  },
  {
    code: 'VOY',
    emoji: '👌',
    meaning: 'Ya voy en camino',
    chatPhrase: '👌 Ya voy para allá',
    group: 'ubicacion',
  },
  {
    code: 'STAGE',
    emoji: '🎶',
    meaning: 'Escenario principal',
    chatPhrase: '🎶 Estoy frente al escenario',
    group: 'ubicacion',
  },
  {
    code: 'PUERTA',
    emoji: '🚪',
    meaning: 'En la entrada',
    chatPhrase: '🚪 Estoy en la entrada / salida',
    group: 'ubicacion',
  },
  // Logística de campamento y festival
  {
    code: 'CAMP',
    emoji: '⛺',
    meaning: 'En las tiendas',
    chatPhrase: '⛺ Ya regresé al campamento',
    group: 'camp',
  },
  {
    code: 'AGUA',
    emoji: '💧',
    meaning: 'Aquí hay agua',
    chatPhrase: '💧 Aquí hay agua / hidratación',
    group: 'camp',
  },
  {
    code: 'PILA',
    emoji: '🔋',
    meaning: 'Traigo o busco pila',
    chatPhrase: '🔋 ¿Alguien con pila o cable?',
    group: 'camp',
  },
  {
    code: 'BANOS',
    emoji: '🚻',
    meaning: 'Baños cerca',
    chatPhrase: '🚻 Baños por este lado',
    group: 'camp',
  },
  {
    code: 'FRIO',
    emoji: '🧥',
    meaning: 'Trae abrigo',
    chatPhrase: '🧥 Bajó la temperatura, trae chamarra',
    group: 'camp',
  },
  // Fiesta, tragos y ambiente
  {
    code: 'FIESTA',
    emoji: '🎉',
    meaning: 'Aquí está la fiesta',
    chatPhrase: '🎉 Aquí se armó la fiesta',
    group: 'fiesta',
  },
  {
    code: 'CHELAS',
    emoji: '🍻',
    meaning: 'Aquí hay bebidas',
    chatPhrase: '🍻 Aquí hay chelas / barra rápida',
    group: 'fiesta',
  },
  {
    code: 'AFTER',
    emoji: '🔥',
    meaning: 'Hay after aquí',
    chatPhrase: '🔥 Se armó el after en esta zona',
    group: 'fiesta',
  },
  {
    code: 'FUEGO',
    emoji: '🪵',
    meaning: 'En la fogata',
    chatPhrase: '🪵 Estamos en la fogata',
    group: 'fiesta',
  },
  // Social y match
  {
    code: 'MATCH',
    emoji: '💋',
    meaning: 'Busco cita / plan',
    chatPhrase: '💋 Busco plan o cita por aquí, ¿quién anda?',
    group: 'social',
  },
  {
    code: 'SOLO',
    emoji: '👋',
    meaning: 'Ando solo/a',
    chatPhrase: '👋 Ando solo/a, ¿quién jala a cotorrear?',
    group: 'social',
  },
  {
    code: 'CHILL',
    emoji: '😎',
    meaning: 'Buen cotorreo',
    chatPhrase: '😎 Aquí hay cotorreo chill para platicar',
    group: 'social',
  },
  {
    code: 'OK',
    emoji: '✅',
    meaning: 'Enterado / todo bien',
    chatPhrase: '✅ Enterado, todo bien',
    group: 'social',
  },
];

export interface MorseCamPreset {
  code: string;
  emoji: string;
  label: string;
  group: 'clave' | 'suministros' | 'festival';
}

/**
 * Ultra-short 2-to-3 character ITU Morse presets for fast, reliable optical looping.
 * Both TX and RX translate these short codes directly to/from full phrases.
 */
export const MORSE_CAM_PRESETS: MorseCamPreset[] = [
  // Frases clave
  {code: 'NC', emoji: '🙋', label: 'Necesito', group: 'clave'},
  {code: 'TG', emoji: '🎒', label: 'Tengo', group: 'clave'},
  {code: 'AQ', emoji: '📍', label: 'Aquí estoy', group: 'clave'},
  {code: 'VN', emoji: '🏃', label: 'Ven acá', group: 'clave'},
  {code: 'VY', emoji: '👌', label: 'Ya voy', group: 'clave'},
  {code: 'OK', emoji: '✅', label: 'Todo bien', group: 'clave'},
  {code: 'SOS', emoji: '🆘', label: 'Ayuda SOS', group: 'clave'},
  // Suministros
  {code: 'DL', emoji: '🍬', label: 'Dulces', group: 'suministros'},
  {code: 'AG', emoji: '💧', label: 'Agua', group: 'suministros'},
  {code: 'CM', emoji: '🍔', label: 'Comida', group: 'suministros'},
  {code: 'CH', emoji: '🍻', label: 'Chelas', group: 'suministros'},
  {code: 'PL', emoji: '🔋', label: 'Pila', group: 'suministros'},
  // Festival
  {code: 'FS', emoji: '🎉', label: 'Fiesta', group: 'festival'},
  {code: 'CP', emoji: '⛺', label: 'En el camp', group: 'festival'},
  {code: 'SG', emoji: '🎶', label: 'Escenario', group: 'festival'},
  {code: 'CT', emoji: '💋', label: 'Cita / Plan', group: 'festival'},
];

const MORSE_CAM_PRESET_MAP = new Map<string, MorseCamPreset>(
  MORSE_CAM_PRESETS.map((p) => [p.code.toUpperCase(), p])
);

export function resolveMorseCamPreset(rawDecoded: string): MorseCamPreset | null {
  const cleaned = rawDecoded.trim().toUpperCase();
  if (!cleaned) return null;
  const direct = MORSE_CAM_PRESET_MAP.get(cleaned);
  if (direct) return direct;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const match = MORSE_CAM_PRESET_MAP.get(parts[i]);
    if (match) return match;
  }
  return null;
}

export const MORSE_REFERENCE_ITEMS: Array<{char: string; code: string}> = Object.entries(
  CHAR_TO_MORSE
)
  .filter(([ch]) => /^[A-Z0-9]$/.test(ch))
  .map(([char, code]) => ({char, code}));

export function normalizeMorseInput(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9.,?!/+\-\s]/g, '')
    .replace(/\s+/g, ' ');
}

export function formatMorseVisual(code: string): string {
  return code.replace(/\./g, '·').replace(/-/g, '—');
}

export interface MorseStep {
  on: boolean;
  durationMs: number;
  tokenIndex: number;
  char: string;
}

export interface MorseToken {
  char: string;
  code: string;
  isSpace: boolean;
}

export function tokenizeMorse(rawText: string): MorseToken[] {
  const clean = normalizeMorseInput(rawText).trim();
  if (!clean) return [];
  const tokens: MorseToken[] = [];
  for (const ch of clean) {
    if (ch === ' ') {
      tokens.push({char: ' ', code: '/', isSpace: true});
    } else {
      const code = CHAR_TO_MORSE[ch];
      if (code) {
        tokens.push({char: ch, code, isSpace: false});
      }
    }
  }
  return tokens;
}

export function textToMorseDisplay(rawText: string): string {
  const tokens = tokenizeMorse(rawText);
  return tokens.map((t) => (t.isSpace ? '/' : formatMorseVisual(t.code))).join(' ');
}

/**
 * Generates an alternating sequence of ON/OFF steps (starting with ON) following
 * standard ITU International Morse timing:
 * dot = 1u, dash = 3u, intra-char gap = 1u, inter-char gap = 3u, word gap = 7u.
 */
export function buildMorseSteps(rawText: string, unitMs: number): MorseStep[] {
  const tokens = tokenizeMorse(rawText);
  const steps: MorseStep[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.isSpace) {
      if (steps.length > 0 && !steps[steps.length - 1].on) {
        steps[steps.length - 1].durationMs = unitMs * 7;
      }
      continue;
    }

    for (let s = 0; s < token.code.length; s++) {
      const isDash = token.code[s] === '-';
      steps.push({
        on: true,
        durationMs: unitMs * (isDash ? 3 : 1),
        tokenIndex: i,
        char: token.char,
      });

      const isLastSymbol = s === token.code.length - 1;
      const hasNextToken = i < tokens.length - 1;
      const gapUnits = !isLastSymbol ? 1 : hasNextToken ? 3 : 7;
      steps.push({
        on: false,
        durationMs: unitMs * gapUnits,
        tokenIndex: i,
        char: token.char,
      });
    }
  }

  return steps;
}

/**
 * Compact alternating [onMs, offMs, onMs, offMs, ...] array for native Android CameraManager torch loop.
 */
export function buildNativeTorchTimingsMs(rawText: string, unitMs: number): number[] {
  return buildMorseSteps(rawText, unitMs).map((s) => Math.max(40, Math.round(s.durationMs)));
}

export function decodeMorsePattern(pattern: string): string {
  if (!pattern) return '';
  return MORSE_TO_CHAR[pattern] ?? '?';
}

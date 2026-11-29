import {
  getBandSpec,
  isPrivateBandId,
  type BandId,
  type MeshPacket,
  type PrivateBandConfig,
  type PrivateBandId,
} from './bands';

const keyCache = new Map<string, Promise<CryptoKey>>();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function computePrivateBandId(
  shortName: string,
  password: string
): Promise<PrivateBandId> {
  const normalizedName = shortName.trim().toLowerCase();
  const input = new TextEncoder().encode(`bygrind::private-band-id::${normalizedName}::${password}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  const hex = Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `priv-${hex}`;
}

export function encodePrivateInviteHash(shortName: string, password: string): string {
  const json = JSON.stringify({n: shortName.trim(), p: password});
  const bytes = new TextEncoder().encode(json);
  const b64 = bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `#priv=${b64}`;
}

export function decodePrivateInviteHash(
  hash: string
): {shortName: string; password: string} | null {
  if (!hash.startsWith('#priv=')) return null;
  try {
    const raw = hash.slice(6).replace(/-/g, '+').replace(/_/g, '/');
    const pad = raw.length % 4 === 0 ? '' : '='.repeat(4 - (raw.length % 4));
    const bytes = base64ToBytes(raw + pad);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {n?: string; p?: string};
    if (typeof parsed.n === 'string' && typeof parsed.p === 'string' && parsed.n.trim() && parsed.p) {
      return {shortName: parsed.n.trim().slice(0, 16), password: parsed.p};
    }
    return null;
  } catch {
    return null;
  }
}

export function decodePrivateInviteFromQr(
  qrText: string
): {shortName: string; password: string} | null {
  const trimmed = qrText.trim();
  const idx = trimmed.indexOf('#priv=');
  if (idx !== -1) {
    return decodePrivateInviteHash(trimmed.slice(idx));
  }
  if (trimmed.startsWith('priv=')) {
    return decodePrivateInviteHash(`#${trimmed}`);
  }
  return null;
}

async function getBandKey(
  bandId: BandId,
  privateBands: PrivateBandConfig[] = []
): Promise<CryptoKey | null> {
  const priv = isPrivateBandId(bandId)
    ? privateBands.find((p) => p.bandId === bandId)
    : undefined;

  if (isPrivateBandId(bandId) && !priv) {
    return null;
  }

  const cacheKey = priv ? `${bandId}::${priv.password}` : bandId;
  const existing = keyCache.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    let seedText: string;
    if (priv) {
      seedText = `bygrind::mesh-chat::priv-cipher::${priv.bandId}::${priv.shortName.toLowerCase()}::${priv.password}`;
    } else {
      const spec = getBandSpec(bandId);
      seedText = `bygrind::mesh-chat::band-cipher::${spec.id}::ch-${spec.channelNumber}::${spec.frequency}`;
    }
    const seed = new TextEncoder().encode(seedText);
    const digest = await crypto.subtle.digest('SHA-256', seed);
    return crypto.subtle.importKey('raw', digest, {name: 'AES-GCM'}, false, ['encrypt', 'decrypt']);
  })();

  keyCache.set(cacheKey, promise);
  return promise;
}

export function getBandCipherCode(
  bandId: BandId,
  privateBands: PrivateBandConfig[] = []
): string {
  const spec = getBandSpec(bandId, privateBands);
  if (!spec.encrypted) return 'ABIERTO-00';
  if (isPrivateBandId(bandId)) {
    return `PRIV-${bandId.slice(5, 9).toUpperCase()}`;
  }
  const hex = ((spec.channelNumber * 7919 + 4099) % 65535)
    .toString(16)
    .toUpperCase()
    .padStart(4, '0');
  return `BG-${spec.channelNumber.toString().padStart(2, '0')}-${hex}`;
}

export async function encryptPayloadForBand(
  bandId: BandId,
  plaintext: string,
  privateBands: PrivateBandConfig[] = []
): Promise<{encrypted: boolean; iv?: string; ciphertext?: string; plainPayload?: string}> {
  const spec = getBandSpec(bandId, privateBands);
  if (!spec.encrypted) {
    return {
      encrypted: false,
      plainPayload: plaintext,
    };
  }

  const key = await getBandKey(bandId, privateBands);
  if (!key) {
    throw new Error('Banda privada sin contraseña registrada.');
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const encryptedBuf = await crypto.subtle.encrypt(
    {name: 'AES-GCM', iv},
    key,
    encoded
  );

  return {
    encrypted: true,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
  };
}

export async function decryptPacketForBand(
  bandId: BandId,
  packet: MeshPacket,
  privateBands: PrivateBandConfig[] = []
): Promise<string | null> {
  if (packet.bandId !== bandId) return null;

  if (!packet.encrypted) {
    return packet.plainPayload ?? null;
  }

  if (!packet.iv || !packet.ciphertext) return null;

  try {
    const key = await getBandKey(bandId, privateBands);
    if (!key) return null;
    const iv = base64ToBytes(packet.iv);
    const cipherBytes = base64ToBytes(packet.ciphertext);
    const decryptedBuf = await crypto.subtle.decrypt(
      {name: 'AES-GCM', iv: iv as BufferSource},
      key,
      cipherBytes as BufferSource
    );
    return new TextDecoder().decode(decryptedBuf);
  } catch {
    return null;
  }
}

export function getOrCreateDeviceId(): string {
  const STORAGE_KEY = 'mesh_chat_device_uid_v1';
  try {
    const existing = localStorage.getItem(STORAGE_KEY);
    if (existing && /^MC-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join('');
    const id = `MC-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
    localStorage.setItem(STORAGE_KEY, id);
    return id;
  } catch {
    const fallback = Math.floor(10000000 + Math.random() * 89999999)
      .toString(16)
      .toUpperCase()
      .padStart(8, '0');
    return `MC-${fallback.slice(0, 4)}-${fallback.slice(4, 8)}`;
  }
}

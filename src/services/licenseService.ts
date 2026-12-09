/**
 * رابط منتج Gumroad للشراء الفوري بالبطاقة (Visa / Mastercard / Apple Pay).
 */
export const GUMROAD_PRODUCT_URL = 'https://8801639558802.gumroad.com/l/tjdeh';

const DEVICE_ID_KEY = 'korg_device_id';
const LICENSE_KEY = 'korg_pro_license';

// Safe alphanumeric alphabet avoiding visually ambiguous characters (0/O, 1/I)
export const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SECRET_PEPPER = 'WC#KORG-PA3X-9482-PRO!@ORIENTAL';
const SEAL_PEPPER = 'MAQAM-STAGE-PRO::HMAC-SHIELD::2026#TN';

interface SealedLicensePayload {
  d: string; // normalized deviceId
  c: string; // activation code or Gumroad key hash-bound
  m: 'local' | 'gumroad';
  fp: string; // device hardware/platform fingerprint
  t: string; // ISO activation timestamp
}

interface EncryptedLicenseEnvelope {
  v: 2;
  p: string; // base64 XOR-stream-encrypted payload
  s: string; // HMAC-SHA-256 hex signature
}

// Standard SHA-256 constants (FIPS 180-4)
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8ToBytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const utf8 = unescape(encodeURIComponent(str));
  const out = new Uint8Array(utf8.length);
  for (let i = 0; i < utf8.length; i++) out[i] = utf8.charCodeAt(i);
  return out;
}

function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return decodeURIComponent(escape(bin));
}

function sha256Bytes(data: Uint8Array): Uint8Array {
  const len = data.length;
  const totalLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(data);
  padded[len] = 0x80;

  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const dv = new DataView(padded.buffer);
  dv.setUint32(totalLen - 8, bitLenHi, false);
  dv.setUint32(totalLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, h0, false);
  outDv.setUint32(4, h1, false);
  outDv.setUint32(8, h2, false);
  outDv.setUint32(12, h3, false);
  outDv.setUint32(16, h4, false);
  outDv.setUint32(20, h5, false);
  outDv.setUint32(24, h6, false);
  outDv.setUint32(28, h7, false);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function hmacSha256Hex(keyStr: string, msgStr: string): string {
  let keyBytes = utf8ToBytes(keyStr);
  if (keyBytes.length > 64) {
    keyBytes = sha256Bytes(keyBytes);
  }
  const blockKey = new Uint8Array(64);
  blockKey.set(keyBytes);

  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    ipad[i] = blockKey[i] ^ 0x36;
    opad[i] = blockKey[i] ^ 0x5c;
  }

  const msgBytes = utf8ToBytes(msgStr);
  const inner = new Uint8Array(64 + msgBytes.length);
  inner.set(ipad);
  inner.set(msgBytes, 64);
  const innerHash = sha256Bytes(inner);

  const outer = new Uint8Array(64 + innerHash.length);
  outer.set(opad);
  outer.set(innerHash, 64);
  return bytesToHex(sha256Bytes(outer));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function getStableDeviceFingerprint(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'ssr-fp';
  }
  const ua = navigator.userAgent || '';
  const uaFamily = /android/i.test(ua)
    ? 'android'
    : /iphone|ipad|ipod/i.test(ua)
      ? 'ios'
      : /macintosh|mac os/i.test(ua)
        ? 'mac'
        : /windows/i.test(ua)
          ? 'win'
          : /linux/i.test(ua)
            ? 'linux'
            : 'other';
  const rawFp = [
    navigator.platform || 'unknown',
    String(navigator.hardwareConcurrency || 0),
    uaFamily,
    navigator.vendor || '',
  ].join('|');
  return bytesToHex(sha256Bytes(utf8ToBytes(`${SEAL_PEPPER}::FP::${rawFp}`))).slice(0, 24);
}

function xorCipherBytes(input: Uint8Array, deviceId: string, fingerprint: string): Uint8Array {
  const output = new Uint8Array(input.length);
  let blockIndex = 0;
  let keyStream = sha256Bytes(utf8ToBytes(`${SEAL_PEPPER}::${deviceId}::${fingerprint}::${blockIndex}`));
  let ksOffset = 0;

  for (let i = 0; i < input.length; i++) {
    if (ksOffset >= keyStream.length) {
      blockIndex += 1;
      keyStream = sha256Bytes(utf8ToBytes(`${SEAL_PEPPER}::${deviceId}::${fingerprint}::${blockIndex}`));
      ksOffset = 0;
    }
    output[i] = input[i] ^ keyStream[ksOffset++];
  }
  return output;
}

function encodeSealedLicense(
  deviceId: string,
  code: string,
  mode: 'local' | 'gumroad'
): EncryptedLicenseEnvelope {
  const fp = getStableDeviceFingerprint();
  const payload: SealedLicensePayload = {
    d: deviceId,
    c: code,
    m: mode,
    fp,
    t: new Date().toISOString(),
  };
  const payloadJson = JSON.stringify(payload);
  const cipherBytes = xorCipherBytes(utf8ToBytes(payloadJson), deviceId, fp);
  const signature = hmacSha256Hex(`${SEAL_PEPPER}::${deviceId}::${fp}`, payloadJson);

  return {
    v: 2,
    p: bytesToBase64(cipherBytes),
    s: signature,
  };
}

export function getGumroadCheckoutUrl(deviceId: string, baseUrl: string = GUMROAD_PRODUCT_URL): string {
  const cleanId = normalizeDeviceId(deviceId);
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}device_id=${encodeURIComponent(cleanId)}`;
}

export function normalizeDeviceId(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function normalizeActivationCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'WC0000';
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && /^[A-Z0-9]{6}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(6);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 6; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    let id = '';
    for (let i = 0; i < 6; i++) {
      id += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
    }
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return 'PA3X01';
  }
}

/**
 * Deterministic offline cryptographic-style key derivation from Device ID.
 * Produces an 8-character formatted activation code: XXXX-XXXX.
 */
export function generateActivationCode(rawDeviceId: string): string {
  const cleanId = normalizeDeviceId(rawDeviceId);
  if (cleanId.length !== 6) return '';

  const seed = `${cleanId}::${SECRET_PEPPER}::${cleanId.split('').reverse().join('')}`;

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;

  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < seed.length; i++) {
      const c = seed.charCodeAt(i) ^ ((round + 1) * 31);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h1 = (h1 << 13) | (h1 >>> 19);

      h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
      h2 ^= h1 >>> 11;
      h2 = (h2 << 7) | (h2 >>> 25);
    }
  }

  h1 = (h1 ^ (h2 >>> 16)) >>> 0;
  h2 = (h2 ^ (h1 >>> 15)) >>> 0;

  let rawCode = '';
  let v1 = h1;
  let v2 = h2;

  for (let i = 0; i < 4; i++) {
    rawCode += ID_ALPHABET[v1 % ID_ALPHABET.length];
    v1 = Math.floor(v1 / ID_ALPHABET.length) ^ ((v2 >>> (i * 3)) & 0xff);
  }
  for (let i = 0; i < 4; i++) {
    rawCode += ID_ALPHABET[v2 % ID_ALPHABET.length];
    v2 = Math.floor(v2 / ID_ALPHABET.length) ^ ((h1 >>> (i * 5)) & 0xff);
  }

  return `${rawCode.slice(0, 4)}-${rawCode.slice(4, 8)}`;
}

export function verifyActivationCode(rawDeviceId: string, rawCode: string): boolean {
  const expected = normalizeActivationCode(generateActivationCode(rawDeviceId));
  const candidate = normalizeActivationCode(rawCode);
  return constantTimeEqual(expected, candidate);
}

export function isProActivated(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(LICENSE_KEY);
    if (!raw) return false;
    const currentDeviceId = getDeviceId();
    const currentFp = getStableDeviceFingerprint();

    const parsed = JSON.parse(raw) as Partial<EncryptedLicenseEnvelope> & {
      deviceId?: string;
      code?: string;
    };

    // Primary path: Encrypted & HMAC-sealed v2 license bound to Device ID + Fingerprint
    if (parsed.v === 2 && typeof parsed.p === 'string' && typeof parsed.s === 'string') {
      const plainBytes = xorCipherBytes(base64ToBytes(parsed.p), currentDeviceId, currentFp);
      const payloadJson = bytesToUtf8(plainBytes);
      const expectedSig = hmacSha256Hex(`${SEAL_PEPPER}::${currentDeviceId}::${currentFp}`, payloadJson);
      if (!constantTimeEqual(parsed.s, expectedSig)) {
        return false;
      }

      const payload = JSON.parse(payloadJson) as Partial<SealedLicensePayload>;
      if (
        !payload.d ||
        !payload.c ||
        normalizeDeviceId(payload.d) !== currentDeviceId ||
        payload.fp !== currentFp
      ) {
        return false;
      }

      if (payload.m === 'local') {
        return verifyActivationCode(currentDeviceId, payload.c);
      }
      if (payload.m === 'gumroad') {
        return payload.c.length >= 6;
      }
      return false;
    }

    // Legacy v1 silent upgrade ONLY if cryptographically valid for this exact Device ID
    if (typeof parsed.deviceId === 'string' && typeof parsed.code === 'string') {
      if (
        normalizeDeviceId(parsed.deviceId) === currentDeviceId &&
        verifyActivationCode(currentDeviceId, parsed.code)
      ) {
        const sealed = encodeSealedLicense(currentDeviceId, generateActivationCode(currentDeviceId), 'local');
        localStorage.setItem(LICENSE_KEY, JSON.stringify(sealed));
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

export const GUMROAD_PRODUCT_ID = 'OiNmYCERXTVbCBO3tHcGmQ==';

export async function verifyGumroadLicense(licenseKey: string): Promise<{ success: boolean; uses?: number; error?: string }> {
  const cleanKey = normalizeActivationCode(licenseKey);
  if (!cleanKey) return { success: false, error: 'EMPTY_KEY' };

  try {
    const response = await fetch('https://api.gumroad.com/v2/licenses/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json',
      },
      body: new URLSearchParams({
        product_id: GUMROAD_PRODUCT_ID,
        license_key: cleanKey,
      }),
    });

    if (!response.ok) {
      return { success: false, error: `HTTP_${response.status}` };
    }

    const data = await response.json();
    if (data && data.success === true) {
      const uses = typeof data.uses === 'number' ? data.uses : (data.purchase?.uses ?? 1);
      if (uses <= 1) {
        return { success: true, uses };
      } else {
        return { success: false, error: 'MAX_USES_EXCEEDED' };
      }
    }
    return { success: false, error: data?.message || 'INVALID_GUMROAD_LICENSE' };
  } catch {
    return { success: false, error: 'NETWORK_ERROR' };
  }
}

export function activateProWithCode(rawCode: string): { ok: boolean; error?: string } {
  const deviceId = getDeviceId();
  if (!verifyActivationCode(deviceId, rawCode)) {
    return { ok: false, error: 'INVALID_CODE' };
  }

  const formattedCode = generateActivationCode(deviceId);
  try {
    const sealed = encodeSealedLicense(deviceId, formattedCode, 'local');
    localStorage.setItem(LICENSE_KEY, JSON.stringify(sealed));
    return { ok: true };
  } catch {
    return { ok: false, error: 'STORAGE_ERROR' };
  }
}

export async function activateProWithCodeOrGumroad(rawCode: string): Promise<{ ok: boolean; error?: string }> {
  const cleanCode = rawCode.trim();
  if (!cleanCode) return { ok: false, error: 'EMPTY_CODE' };

  // 1. Try offline / local device key verification first
  const localResult = activateProWithCode(cleanCode);
  if (localResult.ok) {
    return { ok: true };
  }

  // 2. If local check fails, verify online with Gumroad API
  const gumroadRes = await verifyGumroadLicense(cleanCode);
  if (gumroadRes.success) {
    const deviceId = getDeviceId();
    try {
      const sealed = encodeSealedLicense(deviceId, normalizeActivationCode(cleanCode), 'gumroad');
      localStorage.setItem(LICENSE_KEY, JSON.stringify(sealed));
      return { ok: true };
    } catch {
      return { ok: false, error: 'STORAGE_ERROR' };
    }
  }

  return { ok: false, error: gumroadRes.error || 'INVALID_CODE' };
}

export function verifyDeveloperPin(pin: string): boolean {
  return constantTimeEqual(pin.trim(), '26557');
}

export const FREE_TIER_LIMITS = {
  maxSoundButtons: 3, // First 3 sound buttons open (indices 0..2); 4th+ locked
  maxMaqamPresets: 2, // First 2 maqams open (indices 0..1); 3rd+ locked
} as const;

export type ProFeatureKey =
  | 'edit_sound'
  | 'add_sound'
  | 'channel_16'
  | 'preset_slots'
  | 'preset_save'
  | 'backup_export'
  | 'backup_import'
  | 'manual_tashreeq'
  | 'sound_pages';

export function isSoundIndexUnlocked(index: number, proActive: boolean): boolean {
  return proActive || (index >= 0 && index < FREE_TIER_LIMITS.maxSoundButtons);
}

export function isMaqamIndexUnlocked(index: number, proActive: boolean): boolean {
  return proActive || (index >= 0 && index < FREE_TIER_LIMITS.maxMaqamPresets);
}

export function canUseProFeature(_feature: ProFeatureKey, proActive: boolean): boolean {
  return proActive;
}

/**
 * Web Crypto utilities for Cloudflare Workers:
 * - Werkzeug-compatible PBKDF2-SHA256 password & OTP hashing (100k iterations)
 * - Constant-time byte comparison
 * - HMAC-SHA256 signed HTTP-only session & flash cookies
 * - CSPRNG 6-digit OTP generation
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PBKDF2_SALT_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const DEFAULT_PBKDF2_ITERATIONS = 100000;

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function fromHex(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function generateSalt(length = 16): string {
  const random = new Uint8Array(length);
  crypto.getRandomValues(random);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += PBKDF2_SALT_CHARS[random[i] % PBKDF2_SALT_CHARS.length];
  }
  return out;
}

export function generateOtp6(): string {
  // Rejection sampling avoids modulo bias across 000000..999999
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) {
      return String(buf[0] % 1_000_000).padStart(6, '0');
    }
  }
}

async function derivePbkdf2Sha256(password: string, salt: string, iterations: number): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

/**
 * Hash a password or OTP using Werkzeug's `pbkdf2:sha256:100000$salt$hex` format.
 */
export async function hashPassword(
  password: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS,
): Promise<string> {
  const salt = generateSalt(16);
  const derived = await derivePbkdf2Sha256(password, salt, iterations);
  return `pbkdf2:sha256:${iterations}$${salt}$${toHex(derived)}`;
}

/**
 * Verify a Werkzeug `pbkdf2:sha256[:iterations]$salt$hex` password or OTP hash.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash || !password) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;

  const [methodPart, salt, expectedHex] = parts;
  const methodSegments = methodPart.split(':');
  if (methodSegments[0] !== 'pbkdf2' || methodSegments[1] !== 'sha256') {
    return false;
  }

  const iterations = methodSegments[2] ? Number.parseInt(methodSegments[2], 10) : 260000;
  if (!Number.isFinite(iterations) || iterations < 1 || iterations > 2_000_000) {
    return false;
  }

  const expectedBytes = fromHex(expectedHex);
  if (!expectedBytes) return false;

  const actualBytes = await derivePbkdf2Sha256(password, salt, iterations);
  return constantTimeEqual(actualBytes, expectedBytes);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signPayload<T>(payload: T, secret: string): Promise<string> {
  const jsonBytes = encoder.encode(JSON.stringify(payload));
  const dataB64 = toBase64Url(jsonBytes);
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(dataB64));
  return `${dataB64}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifyPayload<T>(token: string | undefined, secret: string): Promise<T | null> {
  if (!token) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const dataB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  const sigBytes = fromBase64Url(sigB64);
  if (!sigBytes) return null;

  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    encoder.encode(dataB64),
  );
  if (!valid) return null;

  const dataBytes = fromBase64Url(dataB64);
  if (!dataBytes) return null;
  try {
    return JSON.parse(decoder.decode(dataBytes)) as T;
  } catch {
    return null;
  }
}

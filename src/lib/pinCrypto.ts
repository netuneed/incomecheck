const PIN_PREFIX = 'incomecheck_pin_v1_';
const PIN_ATTEMPTS_PREFIX = 'incomecheck_pin_tries_v1_';
const PIN_UNLOCKED_AT_PREFIX = 'incomecheck_pin_unlocked_v1_';
const PBKDF2_ITERATIONS = 120_000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 30_000;
export const PIN_AUTO_LOCK_MS = 10 * 60 * 1000;

interface StoredPinRecord {
  salt: string;
  hash: string;
  iterations: number;
  updatedAt: string;
}

interface PinAttemptsState {
  failed: number;
  lockedUntil: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = window.atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function constantTimeEquals(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function isPinCryptoSupported(): boolean {
  return typeof window !== 'undefined' && Boolean(window.crypto?.subtle);
}

async function derivePinHash(
  userId: string,
  pin: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(`${userId}:${pin}`),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const saltCopy = new Uint8Array(salt.length);
  saltCopy.set(salt);

  const derivedBits = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltCopy,
      iterations
    },
    keyMaterial,
    256
  );

  return new Uint8Array(derivedBits);
}

export function hasPinForUser(userId: string): boolean {
  try {
    const raw = window.localStorage.getItem(`${PIN_PREFIX}${userId}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<StoredPinRecord>;
    return Boolean(parsed.salt && parsed.hash && parsed.iterations);
  } catch {
    return false;
  }
}

export async function setPinForUser(userId: string, pin: string): Promise<void> {
  const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
  if (!/^\d{4}$/.test(pin)) {
    throw new Error(isEn ? 'PIN must be exactly 4 digits' : 'PIN должен состоять из 4 цифр');
  }
  if (!isPinCryptoSupported()) {
    throw new Error(
      isEn
        ? 'Local PIN requires a secure context (HTTPS or localhost)'
        : 'Локальный PIN требует защищенное соединение (HTTPS или localhost)'
    );
  }

  const salt = new Uint8Array(16);
  window.crypto.getRandomValues(salt);
  const hash = await derivePinHash(userId, pin, salt, PBKDF2_ITERATIONS);

  const record: StoredPinRecord = {
    salt: bytesToBase64(salt),
    hash: bytesToBase64(hash),
    iterations: PBKDF2_ITERATIONS,
    updatedAt: new Date().toISOString()
  };

  window.localStorage.setItem(`${PIN_PREFIX}${userId}`, JSON.stringify(record));
  window.localStorage.removeItem(`${PIN_ATTEMPTS_PREFIX}${userId}`);
  markPinUnlocked(userId);
}

export function markPinUnlocked(userId: string): void {
  try {
    window.localStorage.setItem(`${PIN_UNLOCKED_AT_PREFIX}${userId}`, String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

export function clearPinUnlockState(userId: string): void {
  try {
    window.localStorage.removeItem(`${PIN_UNLOCKED_AT_PREFIX}${userId}`);
  } catch {
    // ignore storage errors
  }
}

export function shouldRequirePinUnlock(
  userId: string,
  timeoutMs: number = PIN_AUTO_LOCK_MS
): boolean {
  if (!hasPinForUser(userId)) return false;
  try {
    const raw = window.localStorage.getItem(`${PIN_UNLOCKED_AT_PREFIX}${userId}`);
    if (!raw) return true;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || ts <= 0) return true;
    const elapsed = Date.now() - ts;
    // If clock jumped backwards significantly or inactivity exceeded threshold, require PIN
    if (elapsed < -60_000 || elapsed > timeoutMs) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function getPinLockoutRemainingMs(userId: string): number {
  try {
    const raw = window.localStorage.getItem(`${PIN_ATTEMPTS_PREFIX}${userId}`);
    if (!raw) return 0;
    const state = JSON.parse(raw) as Partial<PinAttemptsState>;
    const remaining = (state.lockedUntil ?? 0) - Date.now();
    return remaining > 0 ? remaining : 0;
  } catch {
    return 0;
  }
}

export async function verifyPinForUser(
  userId: string,
  pin: string
): Promise<{ ok: boolean; lockedMs: number }> {
  const lockedMs = getPinLockoutRemainingMs(userId);
  if (lockedMs > 0) {
    return { ok: false, lockedMs };
  }

  if (!/^\d{4}$/.test(pin) || !isPinCryptoSupported()) {
    return { ok: false, lockedMs: 0 };
  }

  let record: StoredPinRecord | null = null;
  try {
    const raw = window.localStorage.getItem(`${PIN_PREFIX}${userId}`);
    if (raw) record = JSON.parse(raw) as StoredPinRecord;
  } catch {
    record = null;
  }

  if (!record?.salt || !record?.hash) {
    return { ok: false, lockedMs: 0 };
  }

  const salt = base64ToBytes(record.salt);
  const expected = base64ToBytes(record.hash);
  const derived = await derivePinHash(userId, pin, salt, record.iterations || PBKDF2_ITERATIONS);

  if (constantTimeEquals(derived, expected)) {
    window.localStorage.removeItem(`${PIN_ATTEMPTS_PREFIX}${userId}`);
    markPinUnlocked(userId);
    return { ok: true, lockedMs: 0 };
  }

  let prevFailed = 0;
  try {
    const raw = window.localStorage.getItem(`${PIN_ATTEMPTS_PREFIX}${userId}`);
    if (raw) prevFailed = (JSON.parse(raw) as PinAttemptsState).failed || 0;
  } catch {
    prevFailed = 0;
  }

  const nextFailed = prevFailed + 1;
  const shouldLock = nextFailed >= MAX_FAILED_ATTEMPTS;
  const nextState: PinAttemptsState = {
    failed: shouldLock ? 0 : nextFailed,
    lockedUntil: shouldLock ? Date.now() + LOCKOUT_DURATION_MS : 0
  };
  try {
    window.localStorage.setItem(`${PIN_ATTEMPTS_PREFIX}${userId}`, JSON.stringify(nextState));
  } catch {
    // ignore storage errors
  }

  return {
    ok: false,
    lockedMs: shouldLock ? LOCKOUT_DURATION_MS : 0
  };
}

export function clearPinForUser(userId: string): void {
  try {
    window.localStorage.removeItem(`${PIN_PREFIX}${userId}`);
    window.localStorage.removeItem(`${PIN_ATTEMPTS_PREFIX}${userId}`);
    window.localStorage.removeItem(`${PIN_UNLOCKED_AT_PREFIX}${userId}`);
  } catch {
    // ignore storage errors
  }
}

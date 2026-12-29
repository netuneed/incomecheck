import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { normalizeOrigin, type ServerConfig } from './config.js';
import type { UserRow } from './db.js';
import {
  hasProAccess,
  normalizeEntitlementsSource,
  normalizePlan,
  type EntitlementsSource,
  type UserPlan
} from './entitlements.js';

export const SESSION_COOKIE_NAME = 'ic_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
export const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 32 * 1024 * 1024;

export interface AuthenticatedUser {
  id: string;
  username: string;
  displayName: string;
  role: 'owner' | 'user';
  plan: UserPlan;
  planExpiresAt: string | null;
  entitlementsSource: EntitlementsSource;
  hasPro: boolean;
}

export interface AuthContext {
  user: AuthenticatedUser;
  authKind: 'cookie' | 'bearer_session' | 'token';
  sessionId?: string;
}

export function isInteractiveSession(auth: AuthContext): boolean {
  return auth.authKind === 'cookie' || auth.authKind === 'bearer_session';
}

export function wantsBearerSession(c: Context): boolean {
  return c.req.header('x-auth-transport')?.trim().toLowerCase() === 'bearer';
}

export function extractBearerToken(c: Context): string | null {
  const authHeader = c.req.header('authorization')?.trim();
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) return null;
  const rawBearer = authHeader.slice(7).trim();
  return rawBearer.length >= 16 ? rawBearer : null;
}

export function normalizeUser(
  row: UserRow,
  config: Pick<ServerConfig, 'selfHostedFullAccess' | 'betaProUnlocked'> = {
    selfHostedFullAccess: false,
    betaProUnlocked: false
  }
): AuthenticatedUser {
  const plan = normalizePlan(row.plan, row.role);
  const entitlementsSource = normalizeEntitlementsSource(row.entitlements_source, row.role);
  const planExpiresAt = plan === 'pro' ? (row.plan_expires_at ?? null) : null;
  const pro = hasProAccess(
    {
      role: row.role,
      plan,
      planExpiresAt,
      entitlementsSource
    },
    config
  );

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    plan,
    planExpiresAt,
    entitlementsSource,
    hasPro: pro
  };
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateRandomToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateInviteCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    chars += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeInviteCode(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(
          `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derivedKey.toString('base64')}`
        );
      }
    );
  });
}

export function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve) => {
    const parts = storedHash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') {
      resolve(false);
      return;
    }

    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');

    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || salt.length < 8 || expected.length < 16) {
      resolve(false);
      return;
    }

    crypto.scrypt(
      password,
      salt,
      expected.length,
      { N, r, p, maxmem: SCRYPT_MAXMEM },
      (err, derivedKey) => {
        if (err || derivedKey.length !== expected.length) {
          resolve(false);
          return;
        }
        resolve(crypto.timingSafeEqual(derivedKey, expected));
      }
    );
  });
}

export function createSession(
  db: DatabaseSync,
  userId: string,
  userAgent: string | null,
  previousTokens?: string | string[],
  maxDevices?: number
): { sessionId: string; rawToken: string; expiresAt: string } {
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();
  const sessionId = crypto.randomUUID();
  const rawToken = generateRandomToken(32);
  const tokenHash = sha256Hex(rawToken);
  const safeUa = userAgent ? userAgent.slice(0, 200) : null;
  const tokensToRevoke = Array.isArray(previousTokens)
    ? previousTokens.filter(Boolean)
    : previousTokens
      ? [previousTokens]
      : [];

  db.exec('BEGIN');
  try {
    for (const prev of tokensToRevoke) {
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(
        nowIso,
        sha256Hex(prev)
      );
    }

    db.prepare(
      `
      INSERT INTO sessions (id, token_hash, user_id, expires_at, created_at, user_agent, revoked_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
      `
    ).run(sessionId, tokenHash, userId, expiresAt, nowIso, safeUa);

    // Enforce active device quota by revoking oldest sessions beyond maxDevices
    if (maxDevices && maxDevices > 0) {
      const activeSessions = db
        .prepare(
          `
          SELECT id FROM sessions
          WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
          ORDER BY created_at DESC, rowid DESC
          `
        )
        .all(userId, nowIso) as unknown as Array<{ id: string }>;

      if (activeSessions.length > maxDevices) {
        for (const stale of activeSessions.slice(maxDevices)) {
          db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(
            nowIso,
            stale.id
          );
        }
      }
    }

    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso, userId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { sessionId, rawToken, expiresAt };
}

export function revokeSessionByToken(db: DatabaseSync, rawToken: string): void {
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(
    new Date().toISOString(),
    sha256Hex(rawToken)
  );
}

export function isRequestSecure(c: Context, config: ServerConfig): boolean {
  if (config.cookieSecure === 'true') return true;
  if (config.cookieSecure === 'false') return false;

  if (config.publicOrigin?.startsWith('https://')) return true;
  if (config.trustProxy) {
    const xfProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    if (xfProto === 'https') return true;
  }

  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function setSessionCookie(c: Context, rawToken: string, config: ServerConfig): void {
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    secure: isRequestSecure(c, config)
  });
}

export function clearSessionCookie(c: Context, config: ServerConfig): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isRequestSecure(c, config)
  });
}

export function resolveAuthFromRequest(
  db: DatabaseSync,
  c: Context,
  config: Pick<ServerConfig, 'selfHostedFullAccess' | 'betaProUnlocked'> = {
    selfHostedFullAccess: false,
    betaProUnlocked: false
  }
): AuthContext | null {
  const authHeader = c.req.header('authorization')?.trim();
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const rawBearer = authHeader.slice(7).trim();
    if (!rawBearer || rawBearer.length < 16) return null;
    const tokenHash = sha256Hex(rawBearer);

    // 1. Personal CLI / AI API token (limited to business routes)
    const apiTokenRow = db
      .prepare(
        `
        SELECT u.*, t.id as token_id
        FROM api_tokens t
        JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = ? AND t.revoked_at IS NULL
        `
      )
      .get(tokenHash) as unknown as (UserRow & { token_id: string }) | undefined;

    if (apiTokenRow) {
      db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        apiTokenRow.token_id
      );

      return {
        user: normalizeUser(apiTokenRow, config),
        authKind: 'token'
      };
    }

    // 2. Native mobile Bearer session (same SQLite sessions table, 30d TTL, revoked on logout)
    const nowIso = new Date().toISOString();
    const sessionRow = db
      .prepare(
        `
        SELECT u.*, s.id as session_id
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
        `
      )
      .get(tokenHash, nowIso) as unknown as (UserRow & { session_id: string }) | undefined;

    if (!sessionRow) return null;

    return {
      user: normalizeUser(sessionRow, config),
      authKind: 'bearer_session',
      sessionId: sessionRow.session_id
    };
  }

  const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawCookie || rawCookie.length < 16) return null;

  const tokenHash = sha256Hex(rawCookie);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `
      SELECT u.*, s.id as session_id
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
      `
    )
    .get(tokenHash, nowIso) as unknown as (UserRow & { session_id: string }) | undefined;

  if (!row) return null;

  return {
    user: normalizeUser(row, config),
    authKind: 'cookie',
    sessionId: row.session_id
  };
}

const LOCAL_DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export function getEffectiveRequestOrigin(c: Context, config: ServerConfig): string | null {
  try {
    const url = new URL(c.req.url);
    const proto =
      config.trustProxy && c.req.header('x-forwarded-proto')
        ? c.req.header('x-forwarded-proto')!.split(',')[0].trim()
        : url.protocol.replace(/:$/, '');
    const host =
      (config.trustProxy && c.req.header('x-forwarded-host')?.split(',')[0]?.trim()) ||
      c.req.header('host')?.trim() ||
      url.host;
    if (!host) return null;
    return `${proto}://${host}`;
  } catch {
    return null;
  }
}

export function isOriginAllowed(origin: string, c: Context, config: ServerConfig): boolean {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  if (config.publicOrigin && normalized === config.publicOrigin) return true;
  if (config.allowedOrigins.includes(normalized)) return true;

  const selfOrigin = getEffectiveRequestOrigin(c, config);
  if (selfOrigin && normalized === selfOrigin) return true;

  if (!config.isProduction || !config.publicOrigin) {
    if (LOCAL_DEV_ORIGIN_RE.test(normalized)) return true;
  }

  return false;
}

export function checkCsrfOrigin(c: Context, config: ServerConfig): boolean {
  const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'same-site' && secFetchSite !== 'none') {
    return false;
  }

  const origin = c.req.header('origin')?.trim();
  if (origin) {
    return isOriginAllowed(origin, c, config);
  }

  const referer = c.req.header('referer')?.trim();
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      return isOriginAllowed(refOrigin, c, config);
    } catch {
      return false;
    }
  }

  return true;
}

export function resolveWebAuthnTarget(
  c: Context,
  config: ServerConfig
): { rpID: string; expectedOrigins: string[]; rpName: string } {
  const origins = new Set<string>();
  if (config.publicOrigin) {
    origins.add(config.publicOrigin);
  }

  const reqOrigin = c.req.header('origin')?.trim();
  if (reqOrigin && isOriginAllowed(reqOrigin, c, config)) {
    origins.add(reqOrigin);
  }

  const selfOrigin = getEffectiveRequestOrigin(c, config);
  if (selfOrigin) {
    origins.add(selfOrigin);
  }

  if (origins.size === 0) {
    origins.add('http://localhost:5173');
  }

  const expectedOrigins = Array.from(origins);
  let rpID = config.rpId;
  if (!rpID) {
    const primaryOrigin = config.publicOrigin ?? (reqOrigin && origins.has(reqOrigin) ? reqOrigin : expectedOrigins[0]);
    try {
      rpID = new URL(primaryOrigin).hostname;
    } catch {
      rpID = 'localhost';
    }
  }

  return {
    rpID,
    expectedOrigins,
    rpName: config.rpName
  };
}

export function getClientIp(c: Context, config: ServerConfig): string {
  if (config.trustProxy) {
    const xff = c.req.header('x-forwarded-for');
    if (xff) {
      const first = xff.split(',')[0]?.trim();
      if (first) return first;
    }
    const realIp = c.req.header('x-real-ip')?.trim();
    if (realIp) return realIp;
  }
  return c.req.header('x-test-client-ip')?.trim() || 'local';
}

interface RateBucket {
  timestamps: number[];
  expiresAt: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();
  private readonly maxKeys: number;

  constructor(maxKeys = 10_000) {
    this.maxKeys = Math.max(10, Math.floor(maxKeys));
  }

  get size(): number {
    return this.buckets.size;
  }

  private evictIfNeeded(now: number): void {
    if (this.buckets.size < this.maxKeys) return;

    // Step 1: purge expired buckets
    for (const [bucketKey, bucket] of this.buckets.entries()) {
      if (bucket.expiresAt <= now) {
        this.buckets.delete(bucketKey);
      }
    }

    // Step 2: if still at/above ceiling, evict oldest entries (FIFO/LRU via Map insertion order)
    if (this.buckets.size >= this.maxKeys) {
      const toRemove = this.buckets.size - this.maxKeys + 1;
      let removed = 0;
      for (const oldestKey of this.buckets.keys()) {
        this.buckets.delete(oldestKey);
        removed += 1;
        if (removed >= toRemove) break;
      }
    }
  }

  check(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = this.buckets.get(key);
    const active = prev ? prev.timestamps.filter((ts) => ts > cutoff) : [];

    // Refresh key position for LRU-like eviction ordering
    if (prev) {
      this.buckets.delete(key);
    } else {
      this.evictIfNeeded(now);
    }

    if (active.length >= maxRequests) {
      const oldest = active[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, { timestamps: active, expiresAt: oldest + windowMs });
      return { allowed: false, retryAfterSeconds };
    }

    active.push(now);
    this.buckets.set(key, { timestamps: active, expiresAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}

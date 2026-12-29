import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { TelegramIdentityRow } from './db.js';

export const TELEGRAM_MAX_AGE_SECONDS = 300;
export const TELEGRAM_MAX_FUTURE_SECONDS = 60;
const TELEGRAM_NONCE_TTL_BUFFER_SECONDS = 60;

export interface TelegramWidgetPayload {
  id: string;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

export interface TelegramLinkDto {
  telegramId: string;
  username: string | null;
  firstName: string | null;
  linkedAt: string;
  notificationsEnabled: boolean;
}

export type TelegramVerifyResult =
  | { ok: true; hashHex: string }
  | { ok: false; reason: 'invalid_signature' | 'expired' | 'future_date' | 'replayed'; message: string };

export type TelegramSignatureCheckResult =
  | { ok: true; hashHex: string }
  | { ok: false; reason: 'invalid_signature' | 'expired' | 'future_date'; message: string };

const SIGNED_FIELDS = ['auth_date', 'first_name', 'id', 'last_name', 'photo_url', 'username'] as const;

export function buildTelegramDataCheckString(payload: Omit<TelegramWidgetPayload, 'hash'>): string {
  const lines: string[] = [];
  for (const key of SIGNED_FIELDS) {
    const rawVal = payload[key];
    if (rawVal === undefined || rawVal === null) continue;
    const strVal = String(rawVal);
    if (strVal.length === 0) continue;
    lines.push(`${key}=${strVal}`);
  }
  return lines.join('\n');
}

export function computeTelegramAuthHash(
  payload: Omit<TelegramWidgetPayload, 'hash'>,
  botToken: string
): string {
  const secretKey = crypto.createHash('sha256').update(botToken, 'utf8').digest();
  const dataCheckString = buildTelegramDataCheckString(payload);
  return crypto.createHmac('sha256', secretKey).update(dataCheckString, 'utf8').digest('hex');
}

/**
 * Verifies official Telegram Login Widget HMAC-SHA256 signature and auth_date freshness
 * without consuming the replay nonce (used before issuing a short-lived PKCE handoff code).
 */
export function verifyTelegramSignatureOnly(
  payload: TelegramWidgetPayload,
  botToken: string,
  nowMs = Date.now()
): TelegramSignatureCheckResult {
  if (!/^[a-fA-F0-9]{64}$/.test(payload.hash)) {
    return { ok: false, reason: 'invalid_signature', message: 'Неверная подпись Telegram' };
  }

  const secretKey = crypto.createHash('sha256').update(botToken, 'utf8').digest();
  const dataCheckString = buildTelegramDataCheckString(payload);
  const expectedBuf = crypto.createHmac('sha256', secretKey).update(dataCheckString, 'utf8').digest();
  const receivedBuf = Buffer.from(payload.hash, 'hex');

  if (receivedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(receivedBuf, expectedBuf)) {
    return { ok: false, reason: 'invalid_signature', message: 'Неверная подпись Telegram' };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (nowSec - payload.auth_date > TELEGRAM_MAX_AGE_SECONDS) {
    return { ok: false, reason: 'expired', message: 'Срок подтверждения Telegram истек. Попробуйте еще раз.' };
  }
  if (payload.auth_date - nowSec > TELEGRAM_MAX_FUTURE_SECONDS) {
    return { ok: false, reason: 'future_date', message: 'Некорректное время подтверждения Telegram' };
  }

  return { ok: true, hashHex: payload.hash.toLowerCase() };
}

/**
 * Verifies official Telegram Login Widget HMAC-SHA256 signature, checks auth_date window,
 * and atomically consumes the hash nonce in SQLite to prevent replay attacks.
 */
export function verifyAndConsumeTelegramAuth(
  db: DatabaseSync,
  payload: TelegramWidgetPayload,
  botToken: string,
  nowMs = Date.now()
): TelegramVerifyResult {
  const sigCheck = verifyTelegramSignatureOnly(payload, botToken, nowMs);
  if (!sigCheck.ok) {
    return sigCheck;
  }

  const hashHex = sigCheck.hashHex;
  const nowIso = new Date(nowMs).toISOString();
  const expiresMs = Math.max(
    nowMs + (TELEGRAM_MAX_AGE_SECONDS + TELEGRAM_NONCE_TTL_BUFFER_SECONDS) * 1000,
    (payload.auth_date + TELEGRAM_MAX_AGE_SECONDS + TELEGRAM_NONCE_TTL_BUFFER_SECONDS) * 1000
  );
  const expiresIso = new Date(expiresMs).toISOString();

  db.prepare('DELETE FROM telegram_auth_nonces WHERE expires_at <= ?').run(nowIso);
  const insertRes = db
    .prepare('INSERT OR IGNORE INTO telegram_auth_nonces (hash, expires_at) VALUES (?, ?)')
    .run(hashHex, expiresIso);

  if (Number(insertRes.changes ?? 0) !== 1) {
    return { ok: false, reason: 'replayed', message: 'Этот вход через Telegram уже был использован' };
  }

  return { ok: true, hashHex };
}

export function normalizeTelegramLink(row: TelegramIdentityRow): TelegramLinkDto {
  return {
    telegramId: row.telegram_id,
    username: row.telegram_username,
    firstName: row.first_name,
    linkedAt: row.linked_at,
    notificationsEnabled: row.notifications_enabled === 1
  };
}

export function getTelegramLinkForUser(db: DatabaseSync, userId: string): TelegramLinkDto | null {
  const row = db
    .prepare('SELECT * FROM telegram_identities WHERE user_id = ?')
    .get(userId) as unknown as TelegramIdentityRow | undefined;
  return row ? normalizeTelegramLink(row) : null;
}

export function allocateTelegramUsername(
  db: DatabaseSync,
  telegramId: string,
  telegramUsername?: string
): string {
  const cleaned = (telegramUsername ?? '')
    .trim()
    .replace(/^@/, '')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 26);

  const base = cleaned.length >= 3 ? cleaned : `tg_${telegramId.slice(0, 22)}`;

  const exists = (candidate: string): boolean => {
    const row = db
      .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
      .get(candidate) as { id: string } | undefined;
    return Boolean(row);
  };

  if (!exists(base)) return base;

  const fallback = `tg_${telegramId.slice(0, 22)}`;
  if (!exists(fallback)) return fallback;

  for (let i = 2; i < 1000; i += 1) {
    const suffixed = `${base.slice(0, 26)}_${i}`;
    if (!exists(suffixed)) return suffixed;
  }

  return `tg_${crypto.randomBytes(6).toString('hex')}`;
}

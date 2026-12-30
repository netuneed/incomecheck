import { APP_VERSION } from './version.js';

export type RegistrationMode = 'invite' | 'open' | 'closed';
export type CookieSecureMode = 'auto' | 'true' | 'false';
export type TelegramBotMode = 'webhook' | 'poll';

export interface ServerConfig {
  host: string;
  port: number;
  dbPath?: string;
  publicOrigin: string | null;
  allowedOrigins: string[];
  rpId: string | null;
  rpName: string;
  registrationMode: RegistrationMode;
  cookieSecure: CookieSecureMode;
  trustProxy: boolean;
  isProduction: boolean;
  // Open-core access flags
  selfHostedFullAccess: boolean;
  betaProUnlocked: boolean;
  // Direct APK update check metadata
  latestAppVersion: string;
  latestAppDownloadUrl: string | null;
  latestAppNotes: string | null;
  // Rate limiting
  rateLimitMaxKeys: number;
  rateLimitMaxPerIp: number;
  rateLimitMaxPerPair: number;
  rateLimitWindowMs: number;
  registerRateLimitMaxPerIp: number;
  registerRateLimitWindowMs: number;
  apiRateLimitMaxPerIp: number;
  apiRateLimitMaxPerUser: number;
  apiRateLimitWindowMs: number;
  heavyRateLimitMaxPerUser: number;
  heavyRateLimitWindowMs: number;
  healthRateLimitMaxPerIp: number;
  healthRateLimitWindowMs: number;
  telemetryRateLimitMaxPerIp: number;
  telemetryRateLimitWindowMs: number;
  telegramBotStartRateLimitMaxPerIp: number;
  telegramBotStartRateLimitWindowMs: number;
  // Telegram
  telegramBotToken: string | null;
  telegramBotUsername: string | null;
  telegramWebhookSecret: string | null;
  telegramApiBaseUrl: string;
  telegramRelaySecret: string | null;
  telegramBotMode: TelegramBotMode;
  telegramPollIntervalMs: number;
}

function parseBoolEnv(value: string | undefined, fallback = false): boolean {
  if (!value) return fallback;
  const v = value.trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'no') return false;
  return fallback;
}

function parsePositiveIntEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function normalizeOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('*')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function normalizeHttpsUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeTelegramApiBaseUrl(raw: string | undefined): string {
  const fallback = 'https://api.telegram.org';
  if (!raw) return fallback;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return fallback;
    if (parsed.search || parsed.hash) return fallback;
    if (parsed.protocol === 'https:') {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const result = new Set<string>();
  for (const part of raw.split(',')) {
    const normalized = normalizeOrigin(part);
    if (normalized) {
      result.add(normalized);
    }
  }
  return Array.from(result);
}

export function loadServerConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const rawMode = (process.env.REGISTRATION_MODE ?? 'invite').trim().toLowerCase();
  const registrationMode: RegistrationMode =
    rawMode === 'open' || rawMode === 'closed' ? rawMode : 'invite';

  const rawCookie = (process.env.COOKIE_SECURE ?? 'auto').trim().toLowerCase();
  const cookieSecure: CookieSecureMode =
    rawCookie === 'true' || rawCookie === 'false' ? rawCookie : 'auto';

  const portNum = Number(process.env.PORT ?? '3001');
  const publicOrigin = normalizeOrigin(process.env.PUBLIC_ORIGIN);
  const envAllowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
  const rpIdRaw = process.env.RP_ID?.trim() || null;
  const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
  const telegramBotUsernameRaw = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '') || null;
  const telegramWebhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || null;
  const telegramApiBaseUrl = normalizeTelegramApiBaseUrl(process.env.TELEGRAM_API_BASE_URL);
  const telegramRelaySecret = process.env.TELEGRAM_RELAY_SECRET?.trim() || null;
  const rawTgMode = (process.env.TELEGRAM_BOT_MODE ?? 'webhook').trim().toLowerCase();
  const telegramBotMode: TelegramBotMode = rawTgMode === 'poll' ? 'poll' : 'webhook';
  const telegramPollIntervalMs = parsePositiveIntEnv(process.env.TELEGRAM_POLL_INTERVAL_MS, 2500);

  const latestAppVersion = process.env.LATEST_APP_VERSION?.trim() || APP_VERSION;
  const latestAppDownloadUrl = normalizeHttpsUrl(process.env.LATEST_APP_DOWNLOAD_URL);
  const latestAppNotes = process.env.LATEST_APP_NOTES?.trim().slice(0, 240) || null;

  const overrideAllowed = overrides.allowedOrigins
    ? overrides.allowedOrigins
        .map((item) => normalizeOrigin(item))
        .filter((item): item is string => Boolean(item))
    : undefined;

  return {
    host: process.env.HOST?.trim() || '127.0.0.1',
    port: Number.isFinite(portNum) && portNum > 0 ? portNum : 3001,
    dbPath: process.env.INCOMECHECK_DB_PATH?.trim() || undefined,
    publicOrigin,
    allowedOrigins: envAllowedOrigins,
    rpId: rpIdRaw,
    rpName: process.env.RP_NAME?.trim() || 'IncomeCheck',
    registrationMode,
    cookieSecure,
    trustProxy: parseBoolEnv(process.env.TRUST_PROXY, false),
    isProduction: process.env.NODE_ENV === 'production',
    selfHostedFullAccess: parseBoolEnv(process.env.SELF_HOSTED_FULL_ACCESS, false),
    betaProUnlocked: parseBoolEnv(process.env.BETA_PRO_UNLOCKED, false),
    latestAppVersion,
    latestAppDownloadUrl,
    latestAppNotes,
    rateLimitMaxKeys: parsePositiveIntEnv(process.env.RATE_LIMIT_MAX_KEYS, 10_000),
    rateLimitMaxPerIp: 30,
    rateLimitMaxPerPair: 8,
    rateLimitWindowMs: 10 * 60 * 1000,
    registerRateLimitMaxPerIp: parsePositiveIntEnv(process.env.REGISTER_RATE_LIMIT_PER_HOUR, 3),
    registerRateLimitWindowMs: 60 * 60 * 1000,
    apiRateLimitMaxPerIp: parsePositiveIntEnv(process.env.API_RATE_LIMIT_PER_MIN_IP, 120),
    apiRateLimitMaxPerUser: parsePositiveIntEnv(process.env.API_RATE_LIMIT_PER_MIN_USER, 180),
    apiRateLimitWindowMs: 60 * 1000,
    heavyRateLimitMaxPerUser: parsePositiveIntEnv(process.env.HEAVY_RATE_LIMIT_PER_MIN_USER, 20),
    heavyRateLimitWindowMs: 60 * 1000,
    healthRateLimitMaxPerIp: parsePositiveIntEnv(process.env.HEALTH_RATE_LIMIT_PER_MIN_IP, 60),
    healthRateLimitWindowMs: 60 * 1000,
    telemetryRateLimitMaxPerIp: parsePositiveIntEnv(process.env.TELEMETRY_RATE_LIMIT_PER_MIN_IP, 30),
    telemetryRateLimitWindowMs: 60 * 1000,
    telegramBotStartRateLimitMaxPerIp: parsePositiveIntEnv(
      process.env.TELEGRAM_BOT_START_RATE_LIMIT_PER_10M,
      15
    ),
    telegramBotStartRateLimitWindowMs: 10 * 60 * 1000,
    telegramBotToken,
    telegramBotUsername: telegramBotUsernameRaw,
    telegramWebhookSecret,
    telegramApiBaseUrl,
    telegramRelaySecret,
    telegramBotMode,
    telegramPollIntervalMs,
    ...overrides,
    ...(overrides.telegramApiBaseUrl !== undefined
      ? { telegramApiBaseUrl: normalizeTelegramApiBaseUrl(overrides.telegramApiBaseUrl) }
      : {}),
    ...(overrideAllowed !== undefined ? { allowedOrigins: Array.from(new Set(overrideAllowed)) } : {})
  };
}

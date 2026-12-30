import { DATE_REGEX } from './validation.js';

export function normalizeSearchText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/ё/g, 'е');
}

export function normalizeClientKey(name: string | null | undefined): string {
  return normalizeSearchText(name);
}

/**
 * Normalizes Telegram usernames or phone deep links:
 * - `t.me/user`, `https://t.me/user/?start=123`, `https://telegram.me/user`, `@user` -> `user`
 * - `https://t.me/+79991112233`, `t.me/+79991112233`, `+79991112233` -> `+79991112233`
 */
export function normalizeTelegramContact(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value) return null;

  value = value
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/^(?:t\.me|telegram\.me|telegram\.dog)\//i, '');

  value = value.split(/[?#]/, 1)[0] ?? '';
  value = value.split('/', 1)[0] ?? '';
  value = value.trim();

  if (!value) return null;

  if (value.startsWith('+')) {
    const digits = value.slice(1).replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15) {
      return `+${digits}`;
    }
    return null;
  }

  const handle = value
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .slice(0, 64);

  return handle.length > 0 ? handle : null;
}

export function sanitizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!cleaned) return null;
  // Keep readable format, but strip placeholder-only punctuation with fewer than 3 digits
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length < 3) return null;
  return cleaned;
}

export function buildTelHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  const hasLeadingPlus = trimmed.startsWith('+');
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length < 3) return null;
  return `tel:${hasLeadingPlus ? '+' : ''}${digitsOnly}`;
}

export function normalizeClientTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item
      .trim()
      .replace(/^#+/, '')
      .replace(/\s+/g, ' ')
      .slice(0, 24)
      .trim();
    if (!cleaned) continue;
    const key = normalizeSearchText(cleaned);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= 10) break;
  }
  return result;
}

export function parseTagsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    return normalizeClientTags(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function clampBillingDay(billingDay: number, monthYm: string): number {
  const safeDay = Math.min(31, Math.max(1, Math.floor(billingDay || 1)));
  const match = /^(\d{4})-(\d{2})$/.exec(monthYm);
  if (!match) return safeDay;
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(monthNum) || monthNum < 1 || monthNum > 12) {
    return safeDay;
  }
  const maxDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  return Math.min(safeDay, maxDay);
}

/**
 * Validates an optional client-supplied local `today` (YYYY-MM-DD) within ±1 calendar day
 * of server time so MSK/Siberia/UTC-offset clients get accurate midnight/New-Year cutoffs
 * without allowing arbitrary date spoofing.
 */
export function resolveEffectiveTodayYmd(
  clientTodayRaw: string | undefined,
  serverTodayYmd: string
): string {
  if (!clientTodayRaw || !DATE_REGEX.test(clientTodayRaw)) {
    return serverTodayYmd;
  }
  const parseUtc = (ymd: string): number => {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    // Verify calendar validity (reject 2026-02-31)
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return Number.NaN;
    }
    return dt.getTime();
  };
  const clientMs = parseUtc(clientTodayRaw);
  const serverMs = parseUtc(serverTodayYmd);
  if (!Number.isFinite(clientMs) || !Number.isFinite(serverMs)) {
    return serverTodayYmd;
  }
  const diffDays = Math.abs(clientMs - serverMs) / 86_400_000;
  return diffDays <= 1.01 ? clientTodayRaw : serverTodayYmd;
}

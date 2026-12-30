import type { ClientItem } from '../types/finance.js';

const LEGACY_GENERIC_SOURCES = new Set([
  'зарплата',
  'подработка',
  'долг',
  'личный долг',
  'другое',
  'оплата',
  'поступление',
  'salary',
  'side gig',
  'debt',
  'other',
  'payment'
]);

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

export function findMatchingClientByName(
  clients: readonly ClientItem[],
  name: string
): ClientItem | null {
  const targetKey = normalizeClientKey(name);
  if (!targetKey) return null;
  return clients.find((c) => normalizeClientKey(c.name) === targetKey) ?? null;
}

/**
 * Normalizes Telegram contact inputs:
 * - `@user`, `t.me/user`, `https://t.me/user/?start=123`, `https://telegram.me/user` -> `user`
 * - `https://t.me/+79991112233`, `t.me/+79991112233`, `+79991112233` -> `+79991112233`
 */
export function normalizeTelegramContact(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value) return null;

  // Strip scheme and known Telegram domains (with or without scheme)
  value = value
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/^(?:t\.me|telegram\.me|telegram\.dog)\//i, '');

  // Drop query strings, hash fragments, and trailing path segments
  value = value.split(/[?#]/, 1)[0] ?? '';
  value = value.split('/', 1)[0] ?? '';
  value = value.trim();

  if (!value) return null;

  // Phone-number Telegram deep link (+79991112233)
  if (value.startsWith('+')) {
    const digits = value.slice(1).replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15) {
      return `+${digits}`;
    }
    return null;
  }

  // Standard @username handle
  const handle = value
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .slice(0, 64);

  return handle.length > 0 ? handle : null;
}

export function buildTelegramHref(raw: string | null | undefined): string | null {
  const contact = normalizeTelegramContact(raw);
  if (!contact) return null;
  if (contact.startsWith('+')) {
    return `https://t.me/${contact}`;
  }
  return `https://t.me/${encodeURIComponent(contact)}`;
}

export function formatTelegramDisplay(raw: string | null | undefined): string | null {
  const contact = normalizeTelegramContact(raw);
  if (!contact) return null;
  return contact.startsWith('+') ? contact : `@${contact}`;
}

/**
 * Builds a valid `tel:` URI only when the input has at least 3 real digits.
 * Prevents broken `tel:` or `tel:+` links from punctuation-only strings (`---`, `+`).
 */
export function buildTelHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  const hasLeadingPlus = trimmed.startsWith('+');
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length < 3) return null;
  return `tel:${hasLeadingPlus ? '+' : ''}${digitsOnly}`;
}

export function normalizeClientTags(raw: readonly string[] | null | undefined): string[] {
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

export function getEntryDisplayTitle(
  entry: { sender?: string | null; source?: string | null; note?: string | null },
  fallback: string
): string {
  const sender = entry.sender?.trim();
  if (sender) return sender;
  const source = entry.source?.trim();
  if (source && !LEGACY_GENERIC_SOURCES.has(source.toLowerCase())) {
    return source;
  }
  const note = entry.note?.trim();
  if (note) return note;
  return source || fallback;
}

import crypto from 'node:crypto';
import type { ServerConfig } from './config.js';

export type UserPlan = 'free' | 'pro' | 'owner_lifetime';

export type EntitlementsSource =
  | 'free'
  | 'owner'
  | 'manual_gift'
  | 'promo'
  | 'rustore'
  | 'google_play'
  | 'web_payment';

export interface EntitlementSubject {
  role: 'owner' | 'user';
  plan?: UserPlan | string | null;
  planExpiresAt?: string | null;
  plan_expires_at?: string | null;
  entitlementsSource?: EntitlementsSource | string | null;
  entitlements_source?: EntitlementsSource | string | null;
}

export interface AccountQuotas {
  entries: number;
  expenses: number;
  senderRules: number;
  clients: number;
  maxDevices: number;
  apiTokens: number;
}

const LICENSE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizePlan(raw: unknown, role: 'owner' | 'user'): UserPlan {
  if (role === 'owner') return 'owner_lifetime';
  if (raw === 'owner_lifetime' || raw === 'pro' || raw === 'free') return raw;
  return 'free';
}

export function normalizeEntitlementsSource(raw: unknown, role: 'owner' | 'user'): EntitlementsSource {
  if (role === 'owner') return 'owner';
  if (
    raw === 'owner' ||
    raw === 'manual_gift' ||
    raw === 'promo' ||
    raw === 'rustore' ||
    raw === 'google_play' ||
    raw === 'web_payment' ||
    raw === 'free'
  ) {
    return raw;
  }
  return 'free';
}

export function hasProAccess(
  user: EntitlementSubject,
  config: Pick<ServerConfig, 'selfHostedFullAccess' | 'betaProUnlocked'>,
  now: Date = new Date()
): boolean {
  if (user.role === 'owner') return true;
  if (config.selfHostedFullAccess) return true;
  if (config.betaProUnlocked) return true;

  const plan = normalizePlan(user.plan, user.role);
  if (plan === 'owner_lifetime') return true;
  if (plan !== 'pro') return false;

  const expiresRaw = user.planExpiresAt ?? user.plan_expires_at ?? null;
  if (!expiresRaw) return true;

  const expiresMs = Date.parse(expiresRaw);
  if (!Number.isFinite(expiresMs)) return false;
  return expiresMs > now.getTime();
}

export function getAccountQuotas(
  user: EntitlementSubject,
  config: Pick<ServerConfig, 'selfHostedFullAccess' | 'betaProUnlocked'>,
  now: Date = new Date()
): AccountQuotas {
  const plan = normalizePlan(user.plan, user.role);
  if (user.role === 'owner' || plan === 'owner_lifetime' || config.selfHostedFullAccess) {
    return {
      entries: 100_000,
      expenses: 2_000,
      senderRules: 2_000,
      clients: 5_000,
      maxDevices: 50,
      apiTokens: 50
    };
  }

  if (hasProAccess(user, config, now)) {
    return {
      entries: 15_000,
      expenses: 200,
      senderRules: 500,
      clients: 2_000,
      maxDevices: 10,
      apiTokens: 5
    };
  }

  return {
    entries: 1_000,
    expenses: 50,
    senderRules: 100,
    clients: 200,
    maxDevices: 1,
    apiTokens: 0
  };
}

export function generateLicenseKeyCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    chars += LICENSE_ALPHABET[bytes[i] % LICENSE_ALPHABET.length];
  }
  return `ICPRO-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeLicenseKeyCode(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

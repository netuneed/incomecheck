import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON
} from '@simplewebauthn/browser';
import type {
  AdminMetricsPayload,
  ApiTokenItem,
  AuthStatusPayload,
  AuthUser,
  ClientItem,
  CreateClientInput,
  CreateEntryInput,
  CreateExpenseInput,
  DashboardPayload,
  EntryItem,
  ExpenseItem,
  InviteItem,
  LicenseKeyItem,
  NotificationPrefs,
  OfflineOp,
  PasskeyItem,
  SyncBatchResponse,
  TelegramLinkInfo,
  TelegramWidgetUser,
  UpdateClientInput,
  UpdateEntryInput,
  UpdateExpenseInput
} from '../types/finance';
import { getTodayYmd } from './format';
import {
  clearNativeSessionToken,
  getNativeSessionToken,
  isNativePlatform,
  resolveApiUrl,
  setNativeSessionToken
} from './nativeBridge';

function localizedNetworkMessage(kind: 'timeout' | 'offline'): string {
  const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
  if (kind === 'timeout') {
    return isEn ? 'Server did not respond in time' : 'Сервер не отвечает';
  }
  return isEn ? 'No connection to the server' : 'Нет соединения с сервером';
}

export class ApiError extends Error {
  readonly status: number;
  readonly isNetworkError: boolean;

  constructor(message: string, status: number, isNetworkError = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

export function isNetworkFailure(err: unknown): boolean {
  if (err instanceof ApiError) return err.isNetworkError;
  if (err instanceof TypeError) return true;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  return false;
}

async function requestJson<T>(
  path: string,
  init?: RequestInit & { requestBearerSession?: boolean; timeoutMs?: number }
): Promise<T> {
  const { requestBearerSession, timeoutMs = 10_000, ...fetchInit } = init ?? {};
  const native = isNativePlatform();
  const url = resolveApiUrl(path);
  const extraHeaders: Record<string, string> = {};

  if (native) {
    const token = getNativeSessionToken();
    if (token) {
      extraHeaders.Authorization = `Bearer ${token}`;
    }
    if (requestBearerSession) {
      extraHeaders['X-Auth-Transport'] = 'bearer';
    }
  }

  const externalSignal = fetchInit.signal;
  const timeoutController = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => timeoutController.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timerId =
    timeoutMs > 0
      ? window.setTimeout(() => {
          timedOut = true;
          timeoutController.abort();
        }, timeoutMs)
      : null;

  let response: Response;
  try {
    response = await fetch(url, {
      credentials: native ? 'omit' : 'include',
      ...fetchInit,
      signal: timeoutController.signal,
      headers: {
        'Content-Type': 'application/json',
        ...extraHeaders,
        ...(fetchInit.headers ?? {})
      }
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(localizedNetworkMessage('timeout'), 0, true);
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(localizedNetworkMessage('offline'), 0, true);
  } finally {
    if (timerId !== null) window.clearTimeout(timerId);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // ignore json parse error
    }
    throw new ApiError(message, response.status, false);
  }

  return (await response.json()) as T;
}

// ==================== Auth & Passkeys ====================

export function fetchAuthStatus(signal?: AbortSignal): Promise<AuthStatusPayload> {
  return requestJson<AuthStatusPayload>('/api/auth/status', { signal, timeoutMs: 4000 });
}

export async function registerAccount(input: {
  username: string;
  displayName?: string;
  password: string;
  inviteCode?: string;
  website?: string;
}): Promise<{ user: AuthUser; migratedRecords: number }> {
  const res = await requestJson<{
    user: AuthUser;
    migratedRecords: number;
    sessionToken?: string;
  }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
    requestBearerSession: true
  });
  if (isNativePlatform() && res.sessionToken) {
    setNativeSessionToken(res.sessionToken);
  }
  return { user: res.user, migratedRecords: res.migratedRecords };
}

export async function loginAccount(input: {
  username: string;
  password: string;
}): Promise<{ user: AuthUser; passkeyCount: number }> {
  const res = await requestJson<{
    user: AuthUser;
    passkeyCount: number;
    sessionToken?: string;
  }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
    requestBearerSession: true
  });
  if (isNativePlatform() && res.sessionToken) {
    setNativeSessionToken(res.sessionToken);
  }
  return { user: res.user, passkeyCount: res.passkeyCount };
}

export async function logoutAccount(): Promise<{ ok: boolean }> {
  try {
    return await requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      body: '{}'
    });
  } finally {
    clearNativeSessionToken();
  }
}

export function fetchPasskeyRegisterOptions(deviceLabel?: string): Promise<{
  challengeId: string;
  options: PublicKeyCredentialCreationOptionsJSON;
}> {
  return requestJson('/api/auth/passkey/register/options', {
    method: 'POST',
    body: JSON.stringify(deviceLabel ? { deviceLabel } : {})
  });
}

export function verifyPasskeyRegister(payload: {
  challengeId: string;
  deviceLabel?: string;
  response: RegistrationResponseJSON;
}): Promise<{ verified: boolean; passkey: PasskeyItem }> {
  return requestJson('/api/auth/passkey/register/verify', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function fetchPasskeyLoginOptions(): Promise<{
  challengeId: string;
  options: PublicKeyCredentialRequestOptionsJSON;
}> {
  return requestJson('/api/auth/passkey/login/options', {
    method: 'POST',
    body: '{}',
    requestBearerSession: true
  });
}

export async function verifyPasskeyLogin(payload: {
  challengeId: string;
  response: AuthenticationResponseJSON;
}): Promise<{ verified: boolean; user: AuthUser; passkeyCount: number }> {
  const res = await requestJson<{
    verified: boolean;
    user: AuthUser;
    passkeyCount: number;
    sessionToken?: string;
  }>('/api/auth/passkey/login/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
    requestBearerSession: true
  });
  if (isNativePlatform() && res.sessionToken) {
    setNativeSessionToken(res.sessionToken);
  }
  return { verified: res.verified, user: res.user, passkeyCount: res.passkeyCount };
}

export function fetchPasskeys(): Promise<{ passkeys: PasskeyItem[] }> {
  return requestJson('/api/auth/passkeys');
}

export function deletePasskey(id: string): Promise<{ deleted: boolean; id: string }> {
  return requestJson(`/api/auth/passkeys/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

// ==================== Telegram Auth & Linking ====================

export async function loginWithTelegram(
  payload: TelegramWidgetUser & { inviteCode?: string }
): Promise<{
  user: AuthUser;
  passkeyCount: number;
  telegramLink: TelegramLinkInfo | null;
  created: boolean;
  migratedRecords: number;
}> {
  const res = await requestJson<{
    user: AuthUser;
    passkeyCount: number;
    telegramLink: TelegramLinkInfo | null;
    created: boolean;
    migratedRecords: number;
    sessionToken?: string;
  }>('/api/auth/telegram/login', {
    method: 'POST',
    body: JSON.stringify(payload),
    requestBearerSession: true
  });
  if (isNativePlatform() && res.sessionToken) {
    setNativeSessionToken(res.sessionToken);
  }
  return {
    user: res.user,
    passkeyCount: res.passkeyCount,
    telegramLink: res.telegramLink,
    created: res.created,
    migratedRecords: res.migratedRecords
  };
}

export function linkTelegramAccount(
  payload: TelegramWidgetUser
): Promise<{ telegramLink: TelegramLinkInfo }> {
  return requestJson('/api/auth/telegram/link', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function startTelegramBotAuth(input: {
  pkceChallenge: string;
  mode: 'login' | 'link';
  deviceLabel?: string;
  inviteCode?: string;
}): Promise<{
  stateToken: string;
  deepLink: string;
  botUsername: string;
  expiresAt: string;
}> {
  return requestJson('/api/auth/telegram/bot/start', {
    method: 'POST',
    body: JSON.stringify(input),
    requestBearerSession: true
  });
}

export function pollTelegramBotAuth(
  stateToken: string,
  signal?: AbortSignal
): Promise<{
  status: 'pending' | 'confirmed' | 'cancelled' | 'expired';
  expiresAt?: string;
}> {
  return requestJson(`/api/auth/telegram/bot/poll?state=${encodeURIComponent(stateToken)}`, {
    signal,
    timeoutMs: 6000
  });
}

export async function exchangeTelegramBotLogin(input: {
  stateToken: string;
  pkceVerifier: string;
  inviteCode?: string;
}): Promise<{
  user: AuthUser;
  passkeyCount: number;
  telegramLink: TelegramLinkInfo | null;
  created: boolean;
  migratedRecords: number;
}> {
  const res = await requestJson<{
    user: AuthUser;
    passkeyCount: number;
    telegramLink: TelegramLinkInfo | null;
    created: boolean;
    migratedRecords: number;
    sessionToken?: string;
  }>('/api/auth/telegram/bot/exchange', {
    method: 'POST',
    body: JSON.stringify(input),
    requestBearerSession: true
  });
  if (isNativePlatform() && res.sessionToken) {
    setNativeSessionToken(res.sessionToken);
  }
  return {
    user: res.user,
    passkeyCount: res.passkeyCount,
    telegramLink: res.telegramLink,
    created: res.created,
    migratedRecords: res.migratedRecords
  };
}

export function exchangeTelegramBotLink(input: {
  stateToken: string;
  pkceVerifier: string;
}): Promise<{ telegramLink: TelegramLinkInfo }> {
  return requestJson('/api/auth/telegram/bot/exchange', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function unlinkTelegramAccount(): Promise<{ unlinked: boolean }> {
  return requestJson('/api/auth/telegram/link', {
    method: 'DELETE'
  });
}

export function updateTelegramNotifications(
  enabled: boolean
): Promise<{ telegramLink: TelegramLinkInfo }> {
  return requestJson('/api/auth/telegram/notifications', {
    method: 'PATCH',
    body: JSON.stringify({ enabled })
  });
}

// ==================== Notification Preferences (Graceful v0.6.0 fallback) ====================

export async function fetchNotificationPreferences(): Promise<NotificationPrefs | null> {
  try {
    const res = await requestJson<{ preferences: NotificationPrefs }>(
      '/api/notifications/preferences'
    );
    return res.preferences;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function updateNotificationPreferences(
  patch: Partial<NotificationPrefs>
): Promise<{ preferences: NotificationPrefs | null; unsupportedOnServer?: boolean }> {
  try {
    const res = await requestJson<{ preferences: NotificationPrefs }>(
      '/api/notifications/preferences',
      {
        method: 'PUT',
        body: JSON.stringify(patch)
      }
    );
    return { preferences: res.preferences };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return { preferences: null, unsupportedOnServer: true };
    }
    throw err;
  }
}

// ==================== Invites & API Tokens ====================

export function fetchInvites(): Promise<{ invites: InviteItem[] }> {
  return requestJson('/api/auth/invites');
}

export function createInvite(input: {
  label?: string;
  maxUses?: number;
  expiresInDays?: number;
}): Promise<{ invite: InviteItem; code: string; invitePath: string }> {
  return requestJson('/api/auth/invites', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function revokeInvite(id: string): Promise<{ revoked: boolean; id: string }> {
  return requestJson(`/api/auth/invites/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

export function fetchApiTokens(): Promise<{ tokens: ApiTokenItem[] }> {
  return requestJson('/api/auth/tokens');
}

export function createApiToken(label: string): Promise<{ tokenMeta: ApiTokenItem; token: string }> {
  return requestJson('/api/auth/tokens', {
    method: 'POST',
    body: JSON.stringify({ label })
  });
}

export function revokeApiToken(id: string): Promise<{ revoked: boolean; id: string }> {
  return requestJson(`/api/auth/tokens/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

// ==================== License Keys & Owner Metrics ====================

export function fetchLicenseKeys(): Promise<{ licenseKeys: LicenseKeyItem[] }> {
  return requestJson('/api/license-keys');
}

export function createLicenseKey(input: {
  label?: string;
  durationDays?: number | null;
  source?: 'manual_gift' | 'promo' | 'web_payment';
}): Promise<{ licenseKey: LicenseKeyItem; code: string }> {
  return requestJson('/api/license-keys', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function revokeLicenseKey(id: string): Promise<{ revoked: boolean; id: string }> {
  return requestJson(`/api/license-keys/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

export function redeemLicenseKey(code: string): Promise<{ redeemed: boolean; user: AuthUser }> {
  return requestJson('/api/license-keys/redeem', {
    method: 'POST',
    body: JSON.stringify({ code })
  });
}

export function fetchAdminMetrics(): Promise<AdminMetricsPayload> {
  return requestJson('/api/admin/metrics');
}

// ==================== Clients CRUD ====================

export function fetchClients(q?: string): Promise<{ clients: ClientItem[] }> {
  const qs = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  return requestJson(`/api/clients${qs}`);
}

export function createClient(input: CreateClientInput): Promise<{ client: ClientItem }> {
  return requestJson('/api/clients', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function updateClient(id: string, input: UpdateClientInput): Promise<{ client: ClientItem }> {
  return requestJson(`/api/clients/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input)
  });
}

export function deleteClient(id: string): Promise<{ deleted: boolean; id: string }> {
  return requestJson(`/api/clients/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

export function fetchClientEntries(id: string): Promise<{
  client: ClientItem;
  pendingEntries: EntryItem[];
  receivedEntries: EntryItem[];
}> {
  return requestJson(`/api/clients/${encodeURIComponent(id)}/entries`);
}

// ==================== Account Deletion & Manual Export ====================

export async function deleteAccount(input: {
  password?: string;
  confirmText?: string;
  confirmSession?: boolean;
}): Promise<{ deleted: boolean }> {
  const res = await requestJson<{ deleted: boolean }>('/api/account', {
    method: 'DELETE',
    body: JSON.stringify(input)
  });
  clearNativeSessionToken();
  return res;
}

export async function fetchUserExport(format: 'json' | 'csv'): Promise<{
  text: string;
  contentType: string;
  filename: string;
}> {
  const native = isNativePlatform();
  const url = resolveApiUrl(`/api/export?format=${encodeURIComponent(format)}`);
  const headers: Record<string, string> = {};
  if (native) {
    const token = getNativeSessionToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      credentials: native ? 'omit' : 'include',
      headers
    });
  } catch {
    throw new ApiError(localizedNetworkMessage('offline'), 0, true);
  }

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // ignore json parse error
    }
    throw new ApiError(message, response.status, false);
  }

  const text = await response.text();
  const contentType =
    response.headers.get('content-type') ??
    (format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8');
  const cd = response.headers.get('content-disposition') ?? '';
  const match = cd.match(/filename="([^"]+)"/i);
  const today = new Date().toISOString().slice(0, 10);
  const filename = match?.[1] ?? `incomecheck-export-${today}.${format}`;

  return { text, contentType, filename };
}

// ==================== Offline Batch Sync ====================

export function syncOfflineBatch(operations: OfflineOp[]): Promise<SyncBatchResponse> {
  return requestJson<SyncBatchResponse>('/api/sync/batch', {
    method: 'POST',
    body: JSON.stringify({
      operations: operations.map((op) => ({
        clientOpId: op.clientOpId,
        kind: op.kind,
        payload: op.payload
      }))
    })
  });
}

// ==================== Finance Endpoints ====================

export function fetchDashboard(month: string, signal?: AbortSignal): Promise<DashboardPayload> {
  const qs = new URLSearchParams({ month, today: getTodayYmd() });
  return requestJson<DashboardPayload>(`/api/dashboard?${qs.toString()}`, { signal });
}

export function createEntry(
  input: CreateEntryInput,
  options?: { idempotencyKey?: string }
): Promise<{ entry: EntryItem; actionId: string }> {
  return requestJson<{ entry: EntryItem; actionId: string }>('/api/entries', {
    method: 'POST',
    body: JSON.stringify(input),
    headers: options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : undefined
  });
}

export function updateEntry(
  id: string,
  input: UpdateEntryInput
): Promise<{ entry: EntryItem; actionId: string }> {
  return requestJson<{ entry: EntryItem; actionId: string }>(
    `/api/entries/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input)
    }
  );
}

export function deleteEntry(id: string): Promise<{ deleted: boolean; id: string; actionId: string }> {
  return requestJson<{ deleted: boolean; id: string; actionId: string }>(
    `/api/entries/${encodeURIComponent(id)}`,
    {
      method: 'DELETE'
    }
  );
}

export function markEntryReceived(
  id: string,
  options?: { paidAmount?: number; receivedAt?: string; idempotencyKey?: string }
): Promise<{ entry: EntryItem; actionId: string }> {
  const { idempotencyKey, ...payload } = options ?? {};
  return requestJson<{ entry: EntryItem; actionId: string }>(
    `/api/entries/${encodeURIComponent(id)}/receive`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined
    }
  );
}

export function reopenEntry(id: string): Promise<{ entry: EntryItem; actionId: string }> {
  return requestJson<{ entry: EntryItem; actionId: string }>(
    `/api/entries/${encodeURIComponent(id)}/reopen`,
    {
      method: 'POST',
      body: '{}'
    }
  );
}

export function createExpense(
  input: CreateExpenseInput,
  options?: { idempotencyKey?: string }
): Promise<{ expense: ExpenseItem; actionId: string }> {
  return requestJson<{ expense: ExpenseItem; actionId: string }>('/api/expenses', {
    method: 'POST',
    body: JSON.stringify(input),
    headers: options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : undefined
  });
}

export function updateExpense(
  id: string,
  input: UpdateExpenseInput
): Promise<{ expense: Omit<ExpenseItem, 'paid' | 'paidAt'>; actionId: string }> {
  return requestJson<{ expense: Omit<ExpenseItem, 'paid' | 'paidAt'>; actionId: string }>(
    `/api/expenses/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input)
    }
  );
}

export function deleteExpense(id: string): Promise<{ deleted: boolean; id: string; actionId: string }> {
  return requestJson<{ deleted: boolean; id: string; actionId: string }>(
    `/api/expenses/${encodeURIComponent(id)}`,
    {
      method: 'DELETE'
    }
  );
}

export function toggleExpensePaid(
  expenseId: string,
  month: string,
  targetPaid?: boolean
): Promise<{ paid: boolean }> {
  return requestJson<{ paid: boolean }>(`/api/expenses/${encodeURIComponent(expenseId)}/toggle-paid`, {
    method: 'POST',
    body: JSON.stringify({ month, ...(targetPaid !== undefined ? { targetPaid } : {}) })
  });
}

export function undoAction(actionId?: string): Promise<{ undone: boolean; summary: string }> {
  return requestJson<{ undone: boolean; summary: string }>('/api/undo', {
    method: 'POST',
    body: JSON.stringify(actionId ? { actionId } : {})
  });
}

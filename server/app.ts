import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { cors } from 'hono/cors';
import { getCookie } from 'hono/cookie';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON
} from '@simplewebauthn/server';
import {
  CHALLENGE_TTL_MS,
  SESSION_COOKIE_NAME,
  SlidingWindowRateLimiter,
  checkCsrfOrigin,
  clearSessionCookie,
  createSession,
  extractBearerToken,
  generateInviteCode,
  generateRandomToken,
  getClientIp,
  hashPassword,
  isInteractiveSession,
  isOriginAllowed,
  normalizeInviteCode,
  normalizeUser,
  resolveAuthFromRequest,
  resolveWebAuthnTarget,
  revokeSessionByToken,
  setSessionCookie,
  sha256Hex,
  verifyPassword,
  wantsBearerSession,
  type AuthContext
} from './auth.js';
import { loadServerConfig, type ServerConfig } from './config.js';
import {
  clampBillingDay,
  normalizeClientKey,
  normalizeClientTags,
  normalizeTelegramContact,
  parseTagsJson,
  resolveEffectiveTodayYmd,
  sanitizePhone
} from './contacts.js';
import {
  generateLicenseKeyCode,
  getAccountQuotas,
  normalizeLicenseKeyCode
} from './entitlements.js';
import { APP_VERSION } from './version.js';
import {
  DEFAULT_USER_ID,
  type ActionLogRow,
  type ApiTokenRow,
  type ClientRow,
  type EntryRow,
  type ExpenseKind,
  type ExpenseRow,
  type InviteCodeRow,
  type LicenseKeyRow,
  type NotificationChannel,
  type ReconcileProposalRow,
  type SenderRuleRow,
  type SyncReceiptRow,
  type TelegramBotAuthChallengeRow,
  type TelegramIdentityRow,
  type TelemetryDailyRow,
  type UserNotificationPrefsRow,
  type UserRow,
  type WebAuthnChallengeRow,
  type WebAuthnCredentialRow
} from './db.js';
import {
  allocateTelegramUsername,
  getTelegramLinkForUser,
  normalizeTelegramLink,
  verifyAndConsumeTelegramAuth,
  type TelegramWidgetPayload
} from './telegramAuth.js';
import {
  formatBotTimestamp,
  type TelegramBotApiClient,
  type TelegramBotUpdate,
  type TelegramInlineKeyboardMarkup
} from './telegramBot.js';
import {
  renderDeleteAccountPageHtml,
  renderPrivacyPageHtml
} from './publicPages.js';
import { buildReconcilePreview, type ReconcilePreviewItem } from './reconcile.js';
import {
  createApiTokenSchema,
  createClientSchema,
  createEntrySchema,
  createExpenseSchema,
  createInviteSchema,
  createLicenseKeySchema,
  createSenderRuleSchema,
  deleteAccountSchema,
  exportFormatSchema,
  loginSchema,
  monthQuerySchema,
  passkeyLoginOptionsSchema,
  passkeyLoginVerifySchema,
  passkeyRegisterOptionsSchema,
  passkeyRegisterVerifySchema,
  receiveEntrySchema,
  reconcileApplySchema,
  reconcilePreviewSchema,
  redeemLicenseKeySchema,
  registerSchema,
  syncBatchSchema,
  telegramAuthPayloadSchema,
  telegramBotExchangeSchema,
  telegramBotStartSchema,
  telegramLoginSchema,
  telegramNotificationsSchema,
  telemetryEventSchema,
  toggleExpensePaidSchema,
  undoSchema,
  updateClientSchema,
  updateEntrySchema,
  updateExpenseSchema,
  updateNotificationPrefsSchema
} from './validation.js';

type AppVariables = {
  auth: AuthContext;
};

export interface CreateAppOptions {
  config?: Partial<ServerConfig>;
  staticDir?: string | null;
  telegramBotApi?: TelegramBotApiClient;
}

const PUBLIC_API_ROUTES = new Set<string>([
  'GET /api/health',
  'GET /api/app/version',
  'GET /api/auth/status',
  'POST /api/auth/register',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'POST /api/auth/passkey/login/options',
  'POST /api/auth/passkey/login/verify',
  'POST /api/auth/telegram/login',
  'POST /api/auth/telegram/bot/start',
  'GET /api/auth/telegram/bot/poll',
  'POST /api/auth/telegram/bot/exchange',
  'POST /api/telegram/webhook'
]);

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._:-]{8,128}$/;

function normalizeExpense(exp: ExpenseRow, paidAt: string | null) {
  const kind: ExpenseKind = exp.kind === 'one_time' ? 'one_time' : 'recurring';
  return {
    id: exp.id,
    name: exp.name,
    amount: exp.amount,
    billingDay: exp.billing_day,
    kind,
    month: kind === 'one_time' ? (exp.month ?? null) : null,
    expenseDate: kind === 'one_time' ? (exp.expense_date ?? null) : null,
    paid: paidAt !== null,
    paidAt
  };
}

function resolveNewExpenseFields(
  input: {
    kind?: ExpenseKind;
    billingDay?: number;
    month?: string | null;
    expenseDate?: string | null;
  },
  todayYmd: string
): { kind: ExpenseKind; billingDay: number; month: string | null; expenseDate: string | null } {
  const kind: ExpenseKind = input.kind === 'one_time' ? 'one_time' : 'recurring';
  if (kind === 'one_time') {
    if (input.expenseDate) {
      const month = input.expenseDate.slice(0, 7);
      const billingDay = clampBillingDay(Number(input.expenseDate.slice(8, 10)) || 1, month);
      const safeDate = `${month}-${String(billingDay).padStart(2, '0')}`;
      return { kind: 'one_time', billingDay, month, expenseDate: safeDate };
    }
    const month = input.month ?? todayYmd.slice(0, 7);
    const fallbackDay = month === todayYmd.slice(0, 7) ? Number(todayYmd.slice(8, 10)) || 1 : 1;
    const billingDay = clampBillingDay(input.billingDay ?? fallbackDay, month);
    const expenseDate = `${month}-${String(billingDay).padStart(2, '0')}`;
    return { kind: 'one_time', billingDay, month, expenseDate };
  }
  const billingDay = Math.min(31, Math.max(1, Math.floor(input.billingDay ?? 1)));
  return { kind: 'recurring', billingDay, month: null, expenseDate: null };
}

function resolveUpdatedExpenseFields(
  existing: ExpenseRow,
  patch: {
    kind?: ExpenseKind;
    billingDay?: number;
    month?: string | null;
    expenseDate?: string | null;
  },
  todayYmd: string
): { kind: ExpenseKind; billingDay: number; month: string | null; expenseDate: string | null } {
  const currentKind: ExpenseKind = existing.kind === 'one_time' ? 'one_time' : 'recurring';
  const nextKind: ExpenseKind = patch.kind ?? currentKind;

  if (nextKind === 'one_time') {
    if (patch.expenseDate) {
      const month = patch.expenseDate.slice(0, 7);
      const billingDay = clampBillingDay(Number(patch.expenseDate.slice(8, 10)) || 1, month);
      const safeDate = `${month}-${String(billingDay).padStart(2, '0')}`;
      return { kind: 'one_time', billingDay, month, expenseDate: safeDate };
    }
    if (patch.month) {
      const month = patch.month;
      const billingDay = clampBillingDay(patch.billingDay ?? existing.billing_day ?? 1, month);
      const expenseDate = `${month}-${String(billingDay).padStart(2, '0')}`;
      return { kind: 'one_time', billingDay, month, expenseDate };
    }
    if (currentKind === 'one_time' && existing.month) {
      const month = existing.month;
      const billingDay = clampBillingDay(patch.billingDay ?? existing.billing_day, month);
      const expenseDate =
        patch.billingDay !== undefined || !existing.expense_date
          ? `${month}-${String(billingDay).padStart(2, '0')}`
          : existing.expense_date;
      return { kind: 'one_time', billingDay, month, expenseDate };
    }
    const month = todayYmd.slice(0, 7);
    const billingDay = clampBillingDay(
      patch.billingDay ?? (Number(todayYmd.slice(8, 10)) || 1),
      month
    );
    const expenseDate = `${month}-${String(billingDay).padStart(2, '0')}`;
    return { kind: 'one_time', billingDay, month, expenseDate };
  }

  const billingDay = Math.min(31, Math.max(1, Math.floor(patch.billingDay ?? existing.billing_day)));
  return { kind: 'recurring', billingDay, month: null, expenseDate: null };
}

function readIdempotencyKey(c: Context): string | null {
  const raw = c.req.header('idempotency-key')?.trim();
  if (!raw || !IDEMPOTENCY_KEY_RE.test(raw)) return null;
  return raw;
}

function findSyncReceipt(db: DatabaseSync, userId: string, clientOpId: string): unknown | null {
  const row = db
    .prepare('SELECT response_json FROM sync_receipts WHERE user_id = ? AND client_op_id = ?')
    .get(userId, clientOpId) as unknown as Pick<SyncReceiptRow, 'response_json'> | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.response_json);
  } catch {
    return null;
  }
}

function saveSyncReceipt(
  db: DatabaseSync,
  userId: string,
  clientOpId: string,
  payload: unknown
): void {
  db.prepare(
    `
    INSERT OR IGNORE INTO sync_receipts (client_op_id, user_id, response_json, created_at)
    VALUES (?, ?, ?, ?)
    `
  ).run(clientOpId, userId, JSON.stringify(payload), new Date().toISOString());
}

export async function processTelegramBotUpdate(
  db: DatabaseSync,
  config: ServerConfig,
  update: TelegramBotUpdate,
  botApi: TelegramBotApiClient | null = null
): Promise<Record<string, unknown>> {
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    return { ok: true };
  }

  const parseTelegramId = (raw: unknown): string | null => {
    if (typeof raw === 'number' && Number.isSafeInteger(raw)) return String(raw);
    if (typeof raw === 'string' && /^-?\d{1,20}$/.test(raw.trim())) return raw.trim();
    return null;
  };

  const openAppMarkup: TelegramInlineKeyboardMarkup | undefined =
    config.publicOrigin && config.publicOrigin.startsWith('https://')
      ? {
          inline_keyboard: [[{ text: 'Открыть IncomeCheck', url: config.publicOrigin }]]
        }
      : undefined;

  const respondSendMessage = async (
    chatId: string,
    text: string,
    replyMarkup?: TelegramInlineKeyboardMarkup
  ): Promise<Record<string, unknown>> => {
    if (botApi) {
      await botApi.sendMessage(chatId, text, { replyMarkup });
    }
    return {
      method: 'sendMessage',
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {})
    };
  };

  const respondEditOrAnswer = async (input: {
    cbId: string;
    toastText: string;
    chatId: string;
    messageId?: number;
    editedText?: string;
    replyMarkup?: TelegramInlineKeyboardMarkup;
  }): Promise<Record<string, unknown>> => {
    if (botApi) {
      await botApi.answerCallbackQuery(input.cbId, input.toastText);
      if (input.messageId !== undefined && input.editedText) {
        await botApi.editMessageText(input.chatId, input.messageId, input.editedText, {
          replyMarkup: input.replyMarkup
        });
      }
    }
    if (input.messageId !== undefined && input.editedText) {
      return {
        method: 'editMessageText',
        chat_id: input.chatId,
        message_id: input.messageId,
        text: input.editedText,
        disable_web_page_preview: true,
        reply_markup: input.replyMarkup ?? { inline_keyboard: [] }
      };
    }
    return {
      method: 'answerCallbackQuery',
      callback_query_id: input.cbId,
      text: input.toastText
    };
  };

  const nowIso = new Date().toISOString();

  if (update.message && typeof update.message === 'object' && !Array.isArray(update.message)) {
    const chatObj =
      update.message.chat && typeof update.message.chat === 'object' ? update.message.chat : null;
    const chatId = parseTelegramId(chatObj?.id);
    if (!chatId) {
      return { ok: true };
    }

    const chatType = typeof chatObj?.type === 'string' ? chatObj.type : undefined;
    if (chatType && chatType !== 'private') {
      return { ok: true };
    }

    const text = typeof update.message.text === 'string' ? update.message.text.trim() : '';

    const authMatch = text.match(/^\/start(?:@[a-zA-Z0-9_]+)?\s+auth_([a-fA-F0-9]{32})$/);
    if (authMatch) {
      const stateToken = authMatch[1].toLowerCase();
      const row = db
        .prepare('SELECT * FROM telegram_bot_auth_challenges WHERE challenge_hash = ?')
        .get(sha256Hex(stateToken)) as unknown as TelegramBotAuthChallengeRow | undefined;

      if (!row || row.status !== 'pending' || row.expires_at <= nowIso) {
        return respondSendMessage(
          chatId,
          'Ссылка входа устарела или уже использована. Запросите вход заново в IncomeCheck.',
          openAppMarkup
        );
      }

      const isLink = row.mode === 'link';
      const device = (row.device_label || 'Устройство').slice(0, 80);
      const timeStr = formatBotTimestamp();
      const promptText = isLink
        ? `Привязка Telegram к IncomeCheck\n\nУстройство: ${device}\nВремя: ${timeStr}\n\nПодтвердите привязку этого аккаунта:`
        : `Запрос входа в IncomeCheck\n\nУстройство: ${device}\nВремя: ${timeStr}\n\nПодтвердите, что это вы:`;

      return respondSendMessage(chatId, promptText, {
        inline_keyboard: [
          [
            {
              text: isLink ? 'Да, привязать к IncomeCheck' : 'Да, войти в IncomeCheck',
              callback_data: `approve:${row.state_token}`
            }
          ],
          [
            {
              text: 'Нет, это не я',
              callback_data: `deny:${row.state_token}`
            }
          ]
        ]
      });
    }

    if (/^\/(start|login|help)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(text)) {
      return respondSendMessage(
        chatId,
        'Привет! Это бот входа и напоминаний IncomeCheck.\n\nЧтобы войти или привязать аккаунт, нажмите "Войти через Telegram" в IncomeCheck и подтвердите запрос здесь.',
        openAppMarkup
      );
    }

    return { ok: true };
  }

  if (
    update.callback_query &&
    typeof update.callback_query === 'object' &&
    !Array.isArray(update.callback_query)
  ) {
    const cb = update.callback_query;
    const cbId = typeof cb.id === 'string' && cb.id.trim().length > 0 && cb.id.length <= 128 ? cb.id : null;
    const tgUserId = parseTelegramId(cb.from?.id);
    if (!cbId || !tgUserId) {
      return { ok: true };
    }

    const cbChatObj =
      cb.message && typeof cb.message === 'object' && cb.message.chat && typeof cb.message.chat === 'object'
        ? cb.message.chat
        : null;
    if (typeof cbChatObj?.type === 'string' && cbChatObj.type !== 'private') {
      return { ok: true };
    }

    const data = typeof cb.data === 'string' ? cb.data.trim() : '';
    const chatId = parseTelegramId(cbChatObj?.id) ?? tgUserId;
    const messageId =
      typeof cb.message?.message_id === 'number' && Number.isSafeInteger(cb.message.message_id)
        ? cb.message.message_id
        : undefined;

    const cbMatch = data.match(/^(approve|deny):([a-fA-F0-9]{32})$/);
    if (!cbMatch) {
      return respondEditOrAnswer({
        cbId,
        toastText: 'Неизвестная команда',
        chatId
      });
    }

    const action = cbMatch[1] as 'approve' | 'deny';
    const stateToken = cbMatch[2].toLowerCase();
    const row = db
      .prepare('SELECT * FROM telegram_bot_auth_challenges WHERE challenge_hash = ?')
      .get(sha256Hex(stateToken)) as unknown as TelegramBotAuthChallengeRow | undefined;

    if (!row || row.status !== 'pending' || row.expires_at <= nowIso) {
      return respondEditOrAnswer({
        cbId,
        toastText: 'Запрос устарел или уже обработан',
        chatId,
        messageId,
        editedText: 'Запрос входа устарел или уже обработан.'
      });
    }

    const tgUsername =
      typeof cb.from?.username === 'string'
        ? cb.from.username.trim().replace(/^@/, '').slice(0, 64) || null
        : null;
    const tgFirstName =
      typeof cb.from?.first_name === 'string' ? cb.from.first_name.trim().slice(0, 128) || null : null;
    const nextStatus = action === 'approve' ? 'confirmed' : 'cancelled';

    const upd = db
      .prepare(
        `
        UPDATE telegram_bot_auth_challenges
        SET status = ?, tg_user_id = ?, tg_username = ?, tg_first_name = ?, tg_chat_id = ?
        WHERE id = ? AND status = 'pending' AND expires_at > ?
        `
      )
      .run(nextStatus, tgUserId, tgUsername, tgFirstName, chatId, row.id, nowIso);

    if (Number(upd.changes ?? 0) !== 1) {
      return respondEditOrAnswer({
        cbId,
        toastText: 'Запрос уже обработан',
        chatId
      });
    }

    if (action === 'approve') {
      const confirmedText =
        row.mode === 'link'
          ? 'Привязка подтверждена. Вернитесь в IncomeCheck.'
          : 'Вход подтвержден. Вернитесь в IncomeCheck.';
      return respondEditOrAnswer({
        cbId,
        toastText: 'Подтверждено',
        chatId,
        messageId,
        editedText: confirmedText,
        replyMarkup: openAppMarkup
      });
    }

    return respondEditOrAnswer({
      cbId,
      toastText: 'Вход отменен',
      chatId,
      messageId,
      editedText: 'Вход отменен.'
    });
  }

  return { ok: true };
}

function isHeavyRoute(reqPath: string): boolean {
  return (
    reqPath.startsWith('/api/reconcile') ||
    reqPath === '/api/sync/batch' ||
    reqPath === '/api/export' ||
    reqPath === '/api/account' ||
    reqPath === '/api/account/delete'
  );
}

function formatCsvTextCell(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatCsvNumberCell(raw: number | null | undefined): string {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return '';
  return String(raw);
}

function isLargeBodyRoute(reqPath: string): boolean {
  return reqPath === '/api/sync/batch' || reqPath.startsWith('/api/reconcile');
}

function sanitizeTelegramHandle(raw: string | null | undefined): string | null {
  return normalizeTelegramContact(raw);
}

function normalizeClient(
  row: ClientRow,
  usage?: { usageCount: number; lastUsedAt: string | null }
) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    telegram: row.telegram,
    note: row.note,
    tags: parseTagsJson(row.tags_json),
    ...(usage ? { usageCount: usage.usageCount, lastUsedAt: usage.lastUsedAt } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function getClientUsageMap(
  db: DatabaseSync,
  userId: string
): Map<string, { usageCount: number; lastUsedAt: string | null }> {
  const rows = db
    .prepare(
      `
      SELECT client_id, COUNT(*) as cnt, MAX(COALESCE(received_at, created_at)) as last_used
      FROM entries
      WHERE user_id = ? AND client_id IS NOT NULL
      GROUP BY client_id
      `
    )
    .all(userId) as unknown as Array<{ client_id: string; cnt: number; last_used: string | null }>;

  const map = new Map<string, { usageCount: number; lastUsedAt: string | null }>();
  for (const r of rows) {
    map.set(r.client_id, { usageCount: Number(r.cnt ?? 0), lastUsedAt: r.last_used ?? null });
  }
  return map;
}

function countUserRows(db: DatabaseSync, table: 'entries' | 'clients' | 'sender_rules', userId: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) as count FROM ${table} WHERE user_id = ?`)
    .get(userId) as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function countActiveExpenses(db: DatabaseSync, userId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) as count FROM expenses WHERE user_id = ? AND active = 1')
    .get(userId) as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function countActiveApiTokens(db: DatabaseSync, userId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) as count FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL')
    .get(userId) as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function verifyOwnedClientId(
  db: DatabaseSync,
  userId: string,
  clientId: string | null | undefined
): { ok: true; client: ClientRow | null } | { ok: false } {
  if (!clientId) return { ok: true, client: null };
  const row = db
    .prepare('SELECT * FROM clients WHERE id = ? AND user_id = ?')
    .get(clientId, userId) as unknown as ClientRow | undefined;
  if (!row) return { ok: false };
  return { ok: true, client: row };
}

function upsertClientFromContacts(
  db: DatabaseSync,
  userId: string,
  input: { name?: string | null; phone?: string | null; telegram?: string | null; maxClients: number }
): string | null {
  const name = input.name?.trim();
  const phone = sanitizePhone(input.phone);
  const telegram = sanitizeTelegramHandle(input.telegram);
  if (!name || (!phone && !telegram)) return null;

  const existing = db
    .prepare('SELECT * FROM clients WHERE user_id = ? AND LOWER(name) = LOWER(?) LIMIT 1')
    .get(userId, name) as unknown as ClientRow | undefined;

  const nowIso = new Date().toISOString();
  if (existing) {
    db.prepare(
      `
      UPDATE clients
      SET phone = COALESCE(?, phone), telegram = COALESCE(?, telegram), updated_at = ?
      WHERE id = ? AND user_id = ?
      `
    ).run(phone, telegram, nowIso, existing.id, userId);
    return existing.id;
  }

  if (countUserRows(db, 'clients', userId) >= input.maxClients) {
    return null;
  }

  const id = crypto.randomUUID();
  db.prepare(
    `
    INSERT INTO clients (id, user_id, name, phone, telegram, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
    `
  ).run(id, userId, name.slice(0, 80), phone, telegram, nowIso, nowIso);
  return id;
}

function getTodayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentMonthYm(): string {
  return getTodayYmd().slice(0, 7);
}

function normalizeEntry(row: EntryRow, today: string) {
  const remaining = Math.max(0, Math.round((row.amount - row.paid_amount) * 100) / 100);
  const isDue = row.status === 'pending' && Boolean(row.expected_at && row.expected_at <= today);
  return {
    id: row.id,
    clientId: row.client_id ?? null,
    amount: row.amount,
    paidAmount: row.paid_amount,
    remainingAmount: remaining,
    status: row.status,
    source: row.source,
    sender: row.sender,
    hours: row.hours,
    hourlyRate: row.hourly_rate,
    note: row.note,
    createdAt: row.created_at,
    receivedAt: row.received_at,
    expectedAt: row.expected_at,
    isDue
  };
}

function normalizeSenderRule(row: SenderRuleRow) {
  return {
    id: row.id,
    senderName: row.sender_name,
    role: row.role,
    defaultSource: row.default_source
  };
}

type UndoStep =
  | { kind: 'delete_entry'; entryId: string }
  | { kind: 'restore_entry'; row: EntryRow }
  | { kind: 'delete_expense'; expenseId: string }
  | { kind: 'restore_expense'; row: ExpenseRow }
  | { kind: 'delete_expense_payment'; expenseId: string; month: string }
  | { kind: 'restore_expense_payment'; id: string; expenseId: string; month: string; paidAt: string };

function recordActionLog(
  db: DatabaseSync,
  userId: string,
  actionType: string,
  summary: string,
  steps: UndoStep[]
): string {
  const id = crypto.randomUUID();
  db.prepare(
    `
    INSERT INTO action_log (id, user_id, action_type, summary, payload_json, created_at, undone_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL)
    `
  ).run(id, userId, actionType, summary, JSON.stringify({ steps }), new Date().toISOString());
  return id;
}

function applyUndoSteps(db: DatabaseSync, userId: string, steps: UndoStep[]): void {
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step.kind === 'delete_entry') {
      db.prepare('DELETE FROM entries WHERE id = ? AND user_id = ?').run(step.entryId, userId);
    } else if (step.kind === 'restore_entry') {
      const r = step.row;
      if (r.user_id !== userId) continue;
      db.prepare(
        `
        INSERT INTO entries (
          id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
          created_at, received_at, expected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          client_id = excluded.client_id,
          amount = excluded.amount,
          paid_amount = excluded.paid_amount,
          status = excluded.status,
          source = excluded.source,
          sender = excluded.sender,
          hours = excluded.hours,
          hourly_rate = excluded.hourly_rate,
          note = excluded.note,
          created_at = excluded.created_at,
          received_at = excluded.received_at,
          expected_at = excluded.expected_at
        WHERE entries.user_id = excluded.user_id
        `
      ).run(
        r.id,
        userId,
        r.client_id ?? null,
        r.amount,
        r.paid_amount,
        r.status,
        r.source,
        r.sender,
        r.hours,
        r.hourly_rate,
        r.note,
        r.created_at,
        r.received_at,
        r.expected_at
      );
    } else if (step.kind === 'delete_expense') {
      db.prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?').run(step.expenseId, userId);
    } else if (step.kind === 'restore_expense') {
      const e = step.row;
      if (e.user_id !== userId) continue;
      const kind: ExpenseKind = e.kind === 'one_time' ? 'one_time' : 'recurring';
      db.prepare(
        `
        INSERT INTO expenses (id, user_id, name, amount, billing_day, kind, month, expense_date, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          amount = excluded.amount,
          billing_day = excluded.billing_day,
          kind = excluded.kind,
          month = excluded.month,
          expense_date = excluded.expense_date,
          active = excluded.active
        WHERE expenses.user_id = excluded.user_id
        `
      ).run(
        e.id,
        userId,
        e.name,
        e.amount,
        e.billing_day,
        kind,
        e.month ?? null,
        e.expense_date ?? null,
        e.active
      );
    } else if (step.kind === 'delete_expense_payment') {
      db.prepare(
        `
        DELETE FROM expense_payments
        WHERE expense_id = ? AND month = ?
          AND EXISTS (SELECT 1 FROM expenses WHERE id = ? AND user_id = ?)
        `
      ).run(step.expenseId, step.month, step.expenseId, userId);
    } else if (step.kind === 'restore_expense_payment') {
      const owned = db
        .prepare('SELECT id FROM expenses WHERE id = ? AND user_id = ?')
        .get(step.expenseId, userId) as { id: string } | undefined;
      if (!owned) continue;
      db.prepare(
        `
        INSERT OR REPLACE INTO expense_payments (id, expense_id, month, paid_at)
        VALUES (?, ?, ?, ?)
        `
      ).run(step.id, step.expenseId, step.month, step.paidAt);
    }
  }
}

function getUserPasskeyCount(db: DatabaseSync, userId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) as count FROM webauthn_credentials WHERE user_id = ?')
    .get(userId) as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function defaultDeviceLabel(userAgent: string | undefined): string {
  if (!userAgent) return 'Текущее устройство';
  if (/samsung/i.test(userAgent)) return 'Samsung Pass / Android';
  if (/android/i.test(userAgent)) return 'Android устройство';
  if (/iphone|ipad/i.test(userAgent)) return 'iPhone / iPad';
  if (/macintosh|mac os/i.test(userAgent)) return 'Mac / Touch ID';
  if (/windows/i.test(userAgent)) return 'Windows Hello';
  return 'Браузер / Passkey';
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

export function createApp(db: DatabaseSync, options: CreateAppOptions = {}): Hono<{ Variables: AppVariables }> {
  const config = loadServerConfig(options.config);
  const rateLimiter = new SlidingWindowRateLimiter(config.rateLimitMaxKeys);
  const app = new Hono<{ Variables: AppVariables }>();

  const TELEGRAM_BOT_CHALLENGE_TTL_MS = 5 * 60 * 1000;
  // Optional injected API client for tests; in production webhook uses Telegram's native
  // inline HTTP webhook response ({ method, ... }) so it works reliably with zero outbound latency.
  const injectedTelegramBotApi: TelegramBotApiClient | null = options.telegramBotApi ?? null;

  const defaultBodyLimit = bodyLimit({
    maxSize: 256 * 1024,
    onError: (c) => c.json({ error: 'Payload too large' }, 413)
  });

  const largeBodyLimit = bodyLimit({
    maxSize: 1024 * 1024,
    onError: (c) => c.json({ error: 'Payload too large' }, 413)
  });

  app.use('/api/*', compress());

  app.use('/api/*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
    c.header('Vary', 'Origin, Cookie, Authorization');
  });

  app.use(
    '/api/*',
    cors({
      origin: (origin, c) => (origin && isOriginAllowed(origin, c, config) ? origin : ''),
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Auth-Transport', 'Idempotency-Key'],
      credentials: true,
      maxAge: 600
    })
  );

  // Guard against oversized payloads via Hono bodyLimit (256KB default, 1MB for sync/batch & reconcile)
  app.use('/api/*', async (c, next) => {
    if (isLargeBodyRoute(c.req.path)) {
      return largeBodyLimit(c, next);
    }
    return defaultBodyLimit(c, next);
  });

  // CSRF check for mutating cookie/browser requests + Deny-by-default auth guard + Global/Heavy rate limits
  app.use('/api/*', async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'OPTIONS') {
      await next();
      return;
    }

    const clientIp = getClientIp(c, config);
    const reqPath = c.req.path;

    if (reqPath === '/api/health' || reqPath === '/api/app/version') {
      const healthLimit = rateLimiter.check(
        `health:ip:${clientIp}`,
        config.healthRateLimitMaxPerIp,
        config.healthRateLimitWindowMs
      );
      if (!healthLimit.allowed) {
        c.header('Retry-After', String(healthLimit.retryAfterSeconds));
        return c.json({ error: 'Too many requests' }, 429);
      }
      await next();
      return;
    }

    const globalIpLimit = rateLimiter.check(
      `api:ip:${clientIp}`,
      config.apiRateLimitMaxPerIp,
      config.apiRateLimitWindowMs
    );
    if (!globalIpLimit.allowed) {
      c.header('Retry-After', String(globalIpLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много запросов. Повторите позже.' }, 429);
    }

    const authHeader = c.req.header('authorization')?.trim();
    const isBearer = Boolean(authHeader && authHeader.toLowerCase().startsWith('bearer '));
    const hasSessionCookie = Boolean(getCookie(c, SESSION_COOKIE_NAME));

    if (MUTATING_METHODS.has(method) && reqPath !== '/api/telegram/webhook') {
      const isNativePreAuthStart =
        !hasSessionCookie &&
        reqPath === '/api/auth/telegram/bot/start' &&
        Boolean(c.req.header('origin')?.trim());

      if (isBearer || (wantsBearerSession(c) && !hasSessionCookie) || isNativePreAuthStart) {
        const reqOrigin = c.req.header('origin')?.trim();
        if (reqOrigin && !isOriginAllowed(reqOrigin, c, config)) {
          return c.json({ error: 'Origin not allowed' }, 403);
        }
      } else if (!checkCsrfOrigin(c, config)) {
        return c.json({ error: 'CSRF origin check failed' }, 403);
      }
    }

    const routeKey = `${method} ${reqPath}`;
    if (PUBLIC_API_ROUTES.has(routeKey)) {
      await next();
      return;
    }

    const auth = resolveAuthFromRequest(db, c, config);
    if (!auth) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    const userLimit = rateLimiter.check(
      `api:user:${auth.user.id}`,
      config.apiRateLimitMaxPerUser,
      config.apiRateLimitWindowMs
    );
    if (!userLimit.allowed) {
      c.header('Retry-After', String(userLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много запросов. Повторите позже.' }, 429);
    }

    if (isHeavyRoute(reqPath)) {
      const heavyLimit = rateLimiter.check(
        `heavy:user:${auth.user.id}`,
        config.heavyRateLimitMaxPerUser,
        config.heavyRateLimitWindowMs
      );
      if (!heavyLimit.allowed) {
        c.header('Retry-After', String(heavyLimit.retryAfterSeconds));
        return c.json({ error: 'Слишком много тяжелых операций. Повторите через минуту.' }, 429);
      }
    }

    c.set('auth', auth);
    await next();
  });

  // ==================== Public & Auth Routes ====================

  app.get('/api/health', (c) => {
    return c.json({ ok: true, today: getTodayYmd(), version: APP_VERSION });
  });

  app.get('/api/app/version', (c) => {
    return c.json({
      latestVersion: config.latestAppVersion,
      currentServerVersion: APP_VERSION,
      downloadUrl: config.latestAppDownloadUrl,
      releaseNotes: config.latestAppNotes
    });
  });

  app.get('/api/auth/status', (c) => {
    const countRow = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
    const needsOwnerSetup = Number(countRow?.count ?? 0) === 0;
    const auth = resolveAuthFromRequest(db, c, config);
    const passkeyCount = auth ? getUserPasskeyCount(db, auth.user.id) : 0;
    const telegramEnabled = Boolean(config.telegramBotToken && config.telegramBotUsername);

    return c.json({
      needsOwnerSetup,
      registrationMode: config.registrationMode,
      authenticated: Boolean(auth),
      user: auth?.user ?? null,
      passkeyCount,
      entitlements: {
        betaProUnlocked: config.betaProUnlocked,
        selfHostedFullAccess: config.selfHostedFullAccess
      },
      telegram: {
        enabled: telegramEnabled,
        botUsername: telegramEnabled ? config.telegramBotUsername : null
      },
      telegramLink: auth ? getTelegramLinkForUser(db, auth.user.id) : null
    });
  });

  app.get('/api/auth/me', (c) => {
    const auth = c.get('auth');
    return c.json({
      user: auth.user,
      authKind: auth.authKind,
      passkeyCount: getUserPasskeyCount(db, auth.user.id),
      quotas: getAccountQuotas(auth.user, config),
      entitlements: {
        betaProUnlocked: config.betaProUnlocked,
        selfHostedFullAccess: config.selfHostedFullAccess
      },
      telegramLink: getTelegramLinkForUser(db, auth.user.id)
    });
  });

  app.post('/api/auth/register', async (c) => {
    const clientIp = getClientIp(c, config);
    const ipLimit = rateLimiter.check(
      `register:ip:${clientIp}`,
      config.registerRateLimitMaxPerIp,
      config.registerRateLimitWindowMs
    );
    if (!ipLimit.allowed) {
      c.header('Retry-After', String(ipLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много попыток регистрации. Повторите позже.' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Проверьте логин и пароль (от 8 символов)', details: parsed.error.flatten().fieldErrors }, 400);
    }

    // Reject automated bots that fill the invisible honeypot field
    if (parsed.data.website && parsed.data.website.trim().length > 0) {
      return c.json({ error: 'Регистрация отклонена' }, 400);
    }

    const username = parsed.data.username.trim();
    const displayName = (parsed.data.displayName?.trim() || username).slice(0, 60);
    const passwordHash = await hashPassword(parsed.data.password);
    const nowIso = new Date().toISOString();
    const newUserId = crypto.randomUUID();

    let createdRole: 'owner' | 'user' = 'user';
    let migratedRecords = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      const userCountRow = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
      const isBootstrap = Number(userCountRow?.count ?? 0) === 0;

      if (isBootstrap) {
        createdRole = 'owner';
      } else {
        if (config.registrationMode === 'closed') {
          db.exec('ROLLBACK');
          return c.json({ error: 'Регистрация новых аккаунтов закрыта' }, 403);
        }

        const rawInvite = parsed.data.inviteCode?.trim() ?? '';
        if (config.registrationMode === 'invite' && !rawInvite) {
          db.exec('ROLLBACK');
          return c.json({ error: 'Нужен код приглашения' }, 400);
        }

        if (rawInvite) {
          const normalizedCode = normalizeInviteCode(rawInvite);
          const codeHash = sha256Hex(normalizedCode);
          const invite = db
            .prepare('SELECT * FROM invite_codes WHERE code_hash = ?')
            .get(codeHash) as unknown as InviteCodeRow | undefined;

          if (!invite || invite.revoked_at !== null || invite.expires_at <= nowIso || invite.uses_count >= invite.max_uses) {
            db.exec('ROLLBACK');
            return c.json({ error: 'Код приглашения недействителен или исчерпан' }, 403);
          }

          const upd = db
            .prepare(
              `
              UPDATE invite_codes
              SET uses_count = uses_count + 1
              WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND uses_count < max_uses
              `
            )
            .run(invite.id, nowIso);

          if (Number(upd.changes ?? 0) !== 1) {
            db.exec('ROLLBACK');
            return c.json({ error: 'Код приглашения уже использован' }, 403);
          }
        }
      }

      const existingUsername = db
        .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
        .get(username) as { id: string } | undefined;

      if (existingUsername) {
        db.exec('ROLLBACK');
        return c.json({ error: 'Этот логин уже занят' }, 409);
      }

      const initialPlan = createdRole === 'owner' ? 'owner_lifetime' : 'free';
      const initialSource = createdRole === 'owner' ? 'owner' : 'free';

      db.prepare(
        `
        INSERT INTO users (
          id, username, display_name, password_hash, role, plan, plan_expires_at, entitlements_source,
          created_at, last_login_at
        )
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
        `
      ).run(newUserId, username, displayName, passwordHash, createdRole, initialPlan, initialSource, nowIso, nowIso);

      if (isBootstrap) {
        const tables = ['clients', 'entries', 'expenses', 'sender_rules', 'action_log', 'reconcile_proposals'] as const;
        for (const table of tables) {
          const res = db
            .prepare(`UPDATE ${table} SET user_id = ? WHERE user_id = ?`)
            .run(newUserId, DEFAULT_USER_ID);
          migratedRecords += Number(res.changes ?? 0);
        }
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    const createdRow = db.prepare('SELECT * FROM users WHERE id = ?').get(newUserId) as unknown as UserRow;
    const normalizedCreated = normalizeUser(createdRow, config);
    const quotas = getAccountQuotas(normalizedCreated, config);

    const prevTokens = [getCookie(c, SESSION_COOKIE_NAME), extractBearerToken(c)].filter(
      (token): token is string => Boolean(token)
    );
    const session = createSession(
      db,
      newUserId,
      c.req.header('user-agent') ?? null,
      prevTokens,
      quotas.maxDevices
    );
    setSessionCookie(c, session.rawToken, config);

    return c.json(
      {
        user: normalizedCreated,
        migratedRecords,
        ...(wantsBearerSession(c) ? { sessionToken: session.rawToken } : {})
      },
      201
    );
  });

  app.post('/api/auth/login', async (c) => {
    const clientIp = getClientIp(c, config);
    const ipLimit = rateLimiter.check(`login:ip:${clientIp}`, config.rateLimitMaxPerIp, config.rateLimitWindowMs);
    if (!ipLimit.allowed) {
      c.header('Retry-After', String(ipLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много попыток входа. Повторите позже.' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Введите логин и пароль' }, 400);
    }

    const usernameNorm = parsed.data.username.trim().toLowerCase();
    const pairKey = `login:pair:${clientIp}:${usernameNorm}`;
    const pairLimit = rateLimiter.check(pairKey, config.rateLimitMaxPerPair, config.rateLimitWindowMs);
    if (!pairLimit.allowed) {
      c.header('Retry-After', String(pairLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много неверных попыток. Повторите позже.' }, 429);
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
      .get(parsed.data.username.trim()) as unknown as UserRow | undefined;

    if (!userRow) {
      // Constant-ish work on missing user to reduce timing side-channel
      await hashPassword(parsed.data.password);
      return c.json({ error: 'Неверный логин или пароль' }, 401);
    }

    const valid = await verifyPassword(parsed.data.password, userRow.password_hash);
    if (!valid) {
      return c.json({ error: 'Неверный логин или пароль' }, 401);
    }

    rateLimiter.reset(pairKey);
    const normalizedLoginUser = normalizeUser(userRow, config);
    const quotas = getAccountQuotas(normalizedLoginUser, config);
    const prevTokens = [getCookie(c, SESSION_COOKIE_NAME), extractBearerToken(c)].filter(
      (token): token is string => Boolean(token)
    );
    const session = createSession(
      db,
      userRow.id,
      c.req.header('user-agent') ?? null,
      prevTokens,
      quotas.maxDevices
    );
    setSessionCookie(c, session.rawToken, config);

    return c.json({
      user: normalizedLoginUser,
      passkeyCount: getUserPasskeyCount(db, userRow.id),
      ...(wantsBearerSession(c) ? { sessionToken: session.rawToken } : {})
    });
  });

  app.post('/api/auth/logout', (c) => {
    const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
    if (rawCookie) {
      revokeSessionByToken(db, rawCookie);
    }
    const rawBearer = extractBearerToken(c);
    if (rawBearer) {
      revokeSessionByToken(db, rawBearer);
    }
    clearSessionCookie(c, config);
    return c.json({ ok: true });
  });

  // ==================== Account Deletion & Manual Export (Store Compliance) ====================

  app.delete('/api/account', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive session required to delete account' }, 403);
    }

    let body: unknown = {};
    const rawText = await c.req.text();
    if (rawText.trim().length > 0) {
      try {
        body = JSON.parse(rawText);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const parsed = deleteAccountSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Некорректные данные подтверждения' }, 400);
    }

    const userId = auth.user.id;
    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as unknown as UserRow | undefined;

    if (!userRow) {
      clearSessionCookie(c, config);
      return c.json({ error: 'Аккаунт не найден' }, 404);
    }

    const providedPassword = parsed.data.password;
    if (providedPassword !== undefined && providedPassword.length > 0) {
      const valid = await verifyPassword(providedPassword, userRow.password_hash);
      if (!valid) {
        return c.json({ error: 'Неверный пароль для подтверждения удаления' }, 403);
      }
    } else {
      const phrase = (parsed.data.confirmText ?? '').trim().toUpperCase();
      const phraseOk = phrase === 'УДАЛИТЬ' || phrase === 'DELETE';
      if (!phraseOk && parsed.data.confirmSession !== true) {
        return c.json(
          { error: 'Подтвердите удаление паролем или текущей сессией' },
          400
        );
      }
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'DELETE FROM expense_payments WHERE expense_id IN (SELECT id FROM expenses WHERE user_id = ?)'
      ).run(userId);
      db.prepare('DELETE FROM expenses WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM entries WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM clients WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM sender_rules WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM action_log WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM reconcile_proposals WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM user_notification_preferences WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM telegram_bot_auth_challenges WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM telegram_identities WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM sync_receipts WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM webauthn_challenges WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM webauthn_credentials WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM invite_codes WHERE created_by = ?').run(userId);
      db.prepare('DELETE FROM license_keys WHERE created_by = ?').run(userId);
      db.prepare('UPDATE license_keys SET redeemed_by = NULL WHERE redeemed_by = ?').run(userId);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    clearSessionCookie(c, config);
    return c.json({ deleted: true });
  });

  app.get('/api/export', (c) => {
    const auth = c.get('auth');
    const userId = auth.user.id;
    const rawFormat = (c.req.query('format') ?? 'json').trim().toLowerCase();
    const parsedFormat = exportFormatSchema.safeParse(rawFormat);
    if (!parsedFormat.success) {
      return c.json({ error: 'Invalid export format. Expected json or csv.' }, 400);
    }

    const format = parsedFormat.data;
    const today = getTodayYmd();

    const userRow = db
      .prepare('SELECT id, username, display_name, role, plan, plan_expires_at, created_at FROM users WHERE id = ?')
      .get(userId) as unknown as
      | Pick<UserRow, 'id' | 'username' | 'display_name' | 'role' | 'plan' | 'plan_expires_at' | 'created_at'>
      | undefined;

    if (!userRow) {
      return c.json({ error: 'Account not found' }, 404);
    }

    const clientRows = db
      .prepare('SELECT * FROM clients WHERE user_id = ? ORDER BY name COLLATE NOCASE ASC')
      .all(userId) as unknown as ClientRow[];

    const entryRows = db
      .prepare(
        'SELECT * FROM entries WHERE user_id = ? ORDER BY COALESCE(received_at, created_at) DESC, rowid DESC'
      )
      .all(userId) as unknown as EntryRow[];

    const expenseRows = db
      .prepare('SELECT * FROM expenses WHERE user_id = ? AND active = 1 ORDER BY billing_day ASC, amount DESC')
      .all(userId) as unknown as ExpenseRow[];

    const expensePaymentRows = db
      .prepare(
        `
        SELECT ep.id, ep.expense_id, ep.month, ep.paid_at
        FROM expense_payments ep
        JOIN expenses e ON e.id = ep.expense_id
        WHERE e.user_id = ?
        ORDER BY ep.month DESC, ep.paid_at DESC
        `
      )
      .all(userId) as unknown as Array<{ id: string; expense_id: string; month: string; paid_at: string }>;

    const ruleRows = db
      .prepare('SELECT * FROM sender_rules WHERE user_id = ? ORDER BY role ASC, sender_name ASC')
      .all(userId) as unknown as SenderRuleRow[];

    const notifRow = db
      .prepare('SELECT * FROM user_notification_preferences WHERE user_id = ?')
      .get(userId) as unknown as UserNotificationPrefsRow | undefined;

    if (format === 'json') {
      const payload = {
        schemaVersion: 1,
        appVersion: APP_VERSION,
        exportedAt: new Date().toISOString(),
        account: {
          username: userRow.username,
          displayName: userRow.display_name,
          role: userRow.role,
          plan: userRow.plan,
          planExpiresAt: userRow.plan_expires_at,
          createdAt: userRow.created_at
        },
        notificationPreferences: notifRow
          ? {
              channel: notifRow.channel,
              reminderTime: notifRow.reminder_time,
              debtorsEnabled: notifRow.debtors_enabled !== 0,
              expensesEnabled: notifRow.expenses_enabled !== 0
            }
          : {
              channel: 'app',
              reminderTime: '09:00',
              debtorsEnabled: true,
              expensesEnabled: true
            },
        clients: clientRows.map((row) => normalizeClient(row)),
        entries: entryRows.map((row) => normalizeEntry(row, today)),
        expenses: expenseRows.map((exp) => ({
          id: exp.id,
          name: exp.name,
          amount: exp.amount,
          billingDay: exp.billing_day,
          kind: exp.kind === 'one_time' ? 'one_time' : 'recurring',
          month: exp.kind === 'one_time' ? (exp.month ?? null) : null,
          expenseDate: exp.kind === 'one_time' ? (exp.expense_date ?? null) : null
        })),
        expensePayments: expensePaymentRows.map((p) => ({
          id: p.id,
          expenseId: p.expense_id,
          month: p.month,
          paidAt: p.paid_at
        })),
        senderRules: ruleRows.map(normalizeSenderRule)
      };

      const filename = `incomecheck-export-${today}.json`;
      return c.body(JSON.stringify(payload, null, 2), 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`
      });
    }

    // CSV format with UTF-8 BOM + formula injection neutralization
    const headers = [
      'record_type',
      'id',
      'date',
      'expected_at',
      'received_at',
      'status',
      'amount',
      'paid_amount',
      'remaining_amount',
      'source_or_name',
      'sender_or_contact',
      'phone',
      'telegram',
      'billing_day',
      'hours',
      'hourly_rate',
      'note'
    ];

    const lines: string[] = [headers.join(',')];

    for (const row of entryRows) {
      const norm = normalizeEntry(row, today);
      lines.push(
        [
          'entry',
          formatCsvTextCell(norm.id),
          formatCsvTextCell(norm.createdAt),
          formatCsvTextCell(norm.expectedAt),
          formatCsvTextCell(norm.receivedAt),
          formatCsvTextCell(norm.status),
          formatCsvNumberCell(norm.amount),
          formatCsvNumberCell(norm.paidAmount),
          formatCsvNumberCell(norm.remainingAmount),
          formatCsvTextCell(norm.source),
          formatCsvTextCell(norm.sender),
          '',
          '',
          '',
          formatCsvNumberCell(norm.hours),
          formatCsvNumberCell(norm.hourlyRate),
          formatCsvTextCell(norm.note)
        ].join(',')
      );
    }

    for (const exp of expenseRows) {
      const expKind = exp.kind === 'one_time' ? 'one_time' : 'recurring';
      lines.push(
        [
          'expense',
          formatCsvTextCell(exp.id),
          formatCsvTextCell(expKind === 'one_time' ? (exp.expense_date ?? null) : null),
          '',
          '',
          formatCsvTextCell(expKind),
          formatCsvNumberCell(exp.amount),
          '',
          '',
          formatCsvTextCell(exp.name),
          '',
          '',
          '',
          formatCsvNumberCell(exp.billing_day),
          '',
          '',
          formatCsvTextCell(expKind === 'one_time' && exp.month ? `month: ${exp.month}` : null)
        ].join(',')
      );
    }

    for (const cl of clientRows) {
      const clTags = parseTagsJson(cl.tags_json);
      const clNoteWithTags = [cl.note, clTags.length > 0 ? `tags: ${clTags.join(', ')}` : null]
        .filter(Boolean)
        .join(' | ');
      lines.push(
        [
          'client',
          formatCsvTextCell(cl.id),
          formatCsvTextCell(cl.created_at.slice(0, 10)),
          '',
          '',
          'active',
          '',
          '',
          '',
          formatCsvTextCell(cl.name),
          formatCsvTextCell(cl.name),
          formatCsvTextCell(cl.phone),
          formatCsvTextCell(
            cl.telegram ? (cl.telegram.startsWith('+') ? cl.telegram : `@${cl.telegram}`) : null
          ),
          '',
          '',
          '',
          formatCsvTextCell(clNoteWithTags || null)
        ].join(',')
      );
    }

    const csvBody = `\uFEFF${lines.join('\r\n')}\r\n`;
    const filename = `incomecheck-export-${today}.csv`;
    return c.body(csvBody, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`
    });
  });

  // ==================== WebAuthn / Passkeys ====================

  app.post('/api/auth/passkey/register/options', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    const rawText = await c.req.text();
    if (rawText.trim()) {
      try {
        const parsed = passkeyRegisterOptionsSchema.safeParse(JSON.parse(rawText));
        if (!parsed.success) return c.json({ error: 'Validation failed' }, 400);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const target = resolveWebAuthnTarget(c, config);
    const existingCreds = db
      .prepare('SELECT id, transports_json FROM webauthn_credentials WHERE user_id = ?')
      .all(auth.user.id) as unknown as Array<{ id: string; transports_json: string }>;

    const excludeCredentials = existingCreds.map((cred) => {
      let transports: string[] = [];
      try {
        const parsed = JSON.parse(cred.transports_json) as unknown;
        if (Array.isArray(parsed)) transports = parsed.filter((x): x is string => typeof x === 'string');
      } catch {
        transports = [];
      }
      return { id: cred.id, transports };
    });

    const userID = new Uint8Array(Buffer.from(auth.user.id, 'utf8')).slice();
    const options = await generateRegistrationOptions({
      rpName: target.rpName,
      rpID: target.rpID,
      userID,
      userName: auth.user.username,
      userDisplayName: auth.user.displayName,
      attestationType: 'none',
      excludeCredentials,
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'preferred'
      }
    });

    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
    db.prepare(
      `
      INSERT INTO webauthn_challenges (id, user_id, challenge, kind, expires_at, used_at)
      VALUES (?, ?, ?, 'register', ?, NULL)
      `
    ).run(challengeId, auth.user.id, options.challenge, expiresAt);

    return c.json({ challengeId, options });
  });

  app.post('/api/auth/passkey/register/verify', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = passkeyRegisterVerifySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed' }, 400);
    }

    const nowIso = new Date().toISOString();
    const challengeRow = db
      .prepare(
        `
        SELECT * FROM webauthn_challenges
        WHERE id = ? AND user_id = ? AND kind = 'register' AND used_at IS NULL AND expires_at > ?
        `
      )
      .get(parsed.data.challengeId, auth.user.id, nowIso) as unknown as WebAuthnChallengeRow | undefined;

    if (!challengeRow) {
      return c.json({ error: 'Challenge expired or invalid' }, 400);
    }

    const claim = db
      .prepare('UPDATE webauthn_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(nowIso, challengeRow.id);
    if (Number(claim.changes ?? 0) !== 1) {
      return c.json({ error: 'Challenge already used' }, 400);
    }

    const target = resolveWebAuthnTarget(c, config);
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: parsed.data.response as unknown as RegistrationResponseJSON,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: target.expectedOrigins,
        expectedRPID: target.rpID,
        requireUserVerification: false
      });
    } catch {
      return c.json({ error: 'Passkey verification failed' }, 400);
    }

    if (!verification.verified || !verification.registrationInfo) {
      return c.json({ error: 'Passkey verification failed' }, 400);
    }

    const cred = verification.registrationInfo.credential;
    const pubKeyBase64 = Buffer.from(cred.publicKey).toString('base64');
    const respObj = parsed.data.response as unknown as RegistrationResponseJSON;
    const transports = Array.isArray(respObj.response?.transports) ? respObj.response.transports : [];
    const deviceLabel =
      parsed.data.deviceLabel?.trim() || defaultDeviceLabel(c.req.header('user-agent'));

    db.prepare(
      `
      INSERT INTO webauthn_credentials (
        id, user_id, public_key, counter, transports_json, device_label, created_at, last_used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
      `
    ).run(
      cred.id,
      auth.user.id,
      pubKeyBase64,
      cred.counter,
      JSON.stringify(transports),
      deviceLabel,
      nowIso
    );

    return c.json(
      {
        verified: true,
        passkey: {
          id: cred.id,
          deviceLabel,
          transports,
          createdAt: nowIso,
          lastUsedAt: null
        }
      },
      201
    );
  });

  app.post('/api/auth/passkey/login/options', async (c) => {
    const clientIp = getClientIp(c, config);
    const ipLimit = rateLimiter.check(`passkey:ip:${clientIp}`, config.rateLimitMaxPerIp, config.rateLimitWindowMs);
    if (!ipLimit.allowed) {
      c.header('Retry-After', String(ipLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много попыток. Повторите позже.' }, 429);
    }

    const rawText = await c.req.text();
    if (rawText.trim()) {
      try {
        const parsed = passkeyLoginOptionsSchema.safeParse(JSON.parse(rawText));
        if (!parsed.success) return c.json({ error: 'Validation failed' }, 400);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const target = resolveWebAuthnTarget(c, config);
    // Discoverable credentials (allowCredentials omitted) enable 1-tap login and avoid user enumeration
    const options = await generateAuthenticationOptions({
      rpID: target.rpID,
      userVerification: 'preferred'
    });

    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
    db.prepare(
      `
      INSERT INTO webauthn_challenges (id, user_id, challenge, kind, expires_at, used_at)
      VALUES (?, NULL, ?, 'login', ?, NULL)
      `
    ).run(challengeId, options.challenge, expiresAt);

    return c.json({ challengeId, options });
  });

  app.post('/api/auth/passkey/login/verify', async (c) => {
    const clientIp = getClientIp(c, config);
    const ipLimit = rateLimiter.check(`passkey:ip:${clientIp}`, config.rateLimitMaxPerIp, config.rateLimitWindowMs);
    if (!ipLimit.allowed) {
      c.header('Retry-After', String(ipLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много попыток. Повторите позже.' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = passkeyLoginVerifySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed' }, 400);
    }

    const nowIso = new Date().toISOString();
    const challengeRow = db
      .prepare(
        `
        SELECT * FROM webauthn_challenges
        WHERE id = ? AND kind = 'login' AND used_at IS NULL AND expires_at > ?
        `
      )
      .get(parsed.data.challengeId, nowIso) as unknown as WebAuthnChallengeRow | undefined;

    if (!challengeRow) {
      return c.json({ error: 'Challenge expired or invalid' }, 400);
    }

    const claim = db
      .prepare('UPDATE webauthn_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(nowIso, challengeRow.id);
    if (Number(claim.changes ?? 0) !== 1) {
      return c.json({ error: 'Challenge already used' }, 400);
    }

    const authResponse = parsed.data.response as unknown as AuthenticationResponseJSON;
    const credId = typeof authResponse?.id === 'string' ? authResponse.id : '';
    if (!credId) {
      return c.json({ error: 'Invalid credential payload' }, 400);
    }

    const credRow = db
      .prepare('SELECT * FROM webauthn_credentials WHERE id = ?')
      .get(credId) as unknown as WebAuthnCredentialRow | undefined;

    if (!credRow) {
      return c.json({ error: 'Ключ не найден' }, 401);
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(credRow.user_id) as unknown as UserRow | undefined;

    if (!userRow) {
      return c.json({ error: 'Аккаунт не найден' }, 401);
    }

    let transports: string[] = [];
    try {
      const parsedT = JSON.parse(credRow.transports_json) as unknown;
      if (Array.isArray(parsedT)) transports = parsedT.filter((x): x is string => typeof x === 'string');
    } catch {
      transports = [];
    }

    const target = resolveWebAuthnTarget(c, config);
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: authResponse,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: target.expectedOrigins,
        expectedRPID: target.rpID,
        requireUserVerification: false,
        credential: {
          id: credRow.id,
          publicKey: new Uint8Array(Buffer.from(credRow.public_key, 'base64')).slice(),
          counter: credRow.counter,
          transports
        }
      });
    } catch {
      return c.json({ error: 'Passkey verification failed' }, 401);
    }

    if (!verification.verified) {
      return c.json({ error: 'Passkey verification failed' }, 401);
    }

    db.prepare('UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?').run(
      verification.authenticationInfo.newCounter,
      nowIso,
      credRow.id
    );

    const normalizedPkUser = normalizeUser(userRow, config);
    const pkQuotas = getAccountQuotas(normalizedPkUser, config);
    const prevTokens = [getCookie(c, SESSION_COOKIE_NAME), extractBearerToken(c)].filter(
      (token): token is string => Boolean(token)
    );
    const session = createSession(
      db,
      userRow.id,
      c.req.header('user-agent') ?? null,
      prevTokens,
      pkQuotas.maxDevices
    );
    setSessionCookie(c, session.rawToken, config);

    return c.json({
      verified: true,
      user: normalizedPkUser,
      passkeyCount: getUserPasskeyCount(db, userRow.id),
      ...(wantsBearerSession(c) ? { sessionToken: session.rawToken } : {})
    });
  });

  app.get('/api/auth/passkeys', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    const rows = db
      .prepare(
        `
        SELECT id, device_label, transports_json, created_at, last_used_at
        FROM webauthn_credentials
        WHERE user_id = ?
        ORDER BY created_at DESC
        `
      )
      .all(auth.user.id) as unknown as Array<
      Pick<WebAuthnCredentialRow, 'id' | 'device_label' | 'transports_json' | 'created_at' | 'last_used_at'>
    >;

    return c.json({
      passkeys: rows.map((row) => ({
        id: row.id,
        deviceLabel: row.device_label,
        transports: (() => {
          try {
            const p = JSON.parse(row.transports_json) as unknown;
            return Array.isArray(p) ? p : [];
          } catch {
            return [];
          }
        })(),
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at
      }))
    });
  });

  app.delete('/api/auth/passkeys/:id', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    const id = c.req.param('id');
    const res = db
      .prepare('DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?')
      .run(id, auth.user.id);

    if (Number(res.changes ?? 0) === 0) {
      return c.json({ error: 'Passkey not found' }, 404);
    }
    return c.json({ deleted: true, id });
  });

  // ==================== Telegram Login & Account Linking ====================

  type AppContext = Context<{ Variables: AppVariables }>;

  const completeTelegramLogin = async (
    c: AppContext,
    widgetPayload: TelegramWidgetPayload,
    inviteCode?: string
  ) => {
    if (!config.telegramBotToken || !config.telegramBotUsername) {
      return c.json({ error: 'Вход через Telegram еще не настроен на сервере' }, 503);
    }

    const verification = verifyAndConsumeTelegramAuth(db, widgetPayload, config.telegramBotToken);
    if (!verification.ok) {
      return c.json({ error: verification.message }, 401);
    }

    const telegramId = widgetPayload.id;
    const cleanTgUsername = widgetPayload.username?.trim().replace(/^@/, '') || null;
    const cleanFirstName = widgetPayload.first_name.trim() || null;
    const fullDisplayName = [widgetPayload.first_name.trim(), widgetPayload.last_name?.trim()]
      .filter(Boolean)
      .join(' ')
      .slice(0, 60);

    // Pre-check outside transaction so we never await scrypt inside SQLite BEGIN IMMEDIATE
    const existingPrecheck = db
      .prepare('SELECT user_id FROM telegram_identities WHERE telegram_id = ?')
      .get(telegramId) as { user_id: string } | undefined;

    const generatedPasswordHash = existingPrecheck
      ? null
      : await hashPassword(generateRandomToken(32));

    const nowIso = new Date().toISOString();

    let resolvedUserId = '';
    let created = false;
    let migratedRecords = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      const existingIdentity = db
        .prepare('SELECT * FROM telegram_identities WHERE telegram_id = ?')
        .get(telegramId) as unknown as TelegramIdentityRow | undefined;

      if (existingIdentity) {
        const linkedUser = db
          .prepare('SELECT id FROM users WHERE id = ?')
          .get(existingIdentity.user_id) as { id: string } | undefined;

        if (!linkedUser) {
          db.exec('ROLLBACK');
          return c.json({ error: 'Связанный аккаунт не найден' }, 401);
        }

        db.prepare(
          `
          UPDATE telegram_identities
          SET telegram_username = ?, first_name = ?
          WHERE telegram_id = ?
          `
        ).run(cleanTgUsername, cleanFirstName, telegramId);

        resolvedUserId = linkedUser.id;
      } else {
        const userCountRow = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
        const isBootstrap = Number(userCountRow?.count ?? 0) === 0;
        let createdRole: 'owner' | 'user' = 'user';

        if (isBootstrap) {
          createdRole = 'owner';
        } else {
          if (config.registrationMode === 'closed') {
            db.exec('ROLLBACK');
            return c.json({ error: 'Регистрация новых аккаунтов закрыта' }, 403);
          }

          const rawInvite = inviteCode?.trim() ?? '';
          if (config.registrationMode === 'invite' && !rawInvite) {
            db.exec('ROLLBACK');
            return c.json({ error: 'Для регистрации нового аккаунта нужен код приглашения' }, 403);
          }

          if (rawInvite) {
            const normalizedCode = normalizeInviteCode(rawInvite);
            const codeHash = sha256Hex(normalizedCode);
            const invite = db
              .prepare('SELECT * FROM invite_codes WHERE code_hash = ?')
              .get(codeHash) as unknown as InviteCodeRow | undefined;

            if (
              !invite ||
              invite.revoked_at !== null ||
              invite.expires_at <= nowIso ||
              invite.uses_count >= invite.max_uses
            ) {
              db.exec('ROLLBACK');
              return c.json({ error: 'Код приглашения недействителен или исчерпан' }, 403);
            }

            const upd = db
              .prepare(
                `
                UPDATE invite_codes
                SET uses_count = uses_count + 1
                WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND uses_count < max_uses
                `
              )
              .run(invite.id, nowIso);

            if (Number(upd.changes ?? 0) !== 1) {
              db.exec('ROLLBACK');
              return c.json({ error: 'Код приглашения уже использован' }, 403);
            }
          }
        }

        const newUserId = crypto.randomUUID();
        const allocatedUsername = allocateTelegramUsername(db, telegramId, cleanTgUsername ?? undefined);
        const displayName = fullDisplayName || allocatedUsername;
        const passwordHashToUse = generatedPasswordHash ?? 'scrypt$disabled';
        const initialPlan = createdRole === 'owner' ? 'owner_lifetime' : 'free';
        const initialSource = createdRole === 'owner' ? 'owner' : 'free';

        db.prepare(
          `
          INSERT INTO users (
            id, username, display_name, password_hash, role, plan, plan_expires_at, entitlements_source,
            created_at, last_login_at
          )
          VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
          `
        ).run(
          newUserId,
          allocatedUsername,
          displayName,
          passwordHashToUse,
          createdRole,
          initialPlan,
          initialSource,
          nowIso,
          nowIso
        );

        if (isBootstrap) {
          const tables = ['clients', 'entries', 'expenses', 'sender_rules', 'action_log', 'reconcile_proposals'] as const;
          for (const table of tables) {
            const res = db
              .prepare(`UPDATE ${table} SET user_id = ? WHERE user_id = ?`)
              .run(newUserId, DEFAULT_USER_ID);
            migratedRecords += Number(res.changes ?? 0);
          }
        }

        db.prepare(
          `
          INSERT INTO telegram_identities (
            telegram_id, user_id, telegram_username, first_name, linked_at, notifications_enabled
          ) VALUES (?, ?, ?, ?, ?, 1)
          `
        ).run(telegramId, newUserId, cleanTgUsername, cleanFirstName, nowIso);

        resolvedUserId = newUserId;
        created = true;
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(resolvedUserId) as unknown as UserRow;
    const normalizedTgUser = normalizeUser(userRow, config);
    const tgQuotas = getAccountQuotas(normalizedTgUser, config);
    const prevTokens = [getCookie(c, SESSION_COOKIE_NAME), extractBearerToken(c)].filter(
      (token): token is string => Boolean(token)
    );
    const session = createSession(
      db,
      resolvedUserId,
      c.req.header('user-agent') ?? null,
      prevTokens,
      tgQuotas.maxDevices
    );
    setSessionCookie(c, session.rawToken, config);

    return c.json(
      {
        user: normalizedTgUser,
        passkeyCount: getUserPasskeyCount(db, resolvedUserId),
        telegramLink: getTelegramLinkForUser(db, resolvedUserId),
        created,
        migratedRecords,
        ...(wantsBearerSession(c) ? { sessionToken: session.rawToken } : {})
      },
      created ? 201 : 200
    );
  };

  const completeTelegramLink = (
    c: AppContext,
    auth: AuthContext,
    widgetPayload: TelegramWidgetPayload
  ) => {
    if (!config.telegramBotToken || !config.telegramBotUsername) {
      return c.json({ error: 'Telegram еще не настроен на сервере' }, 503);
    }

    const verification = verifyAndConsumeTelegramAuth(db, widgetPayload, config.telegramBotToken);
    if (!verification.ok) {
      return c.json({ error: verification.message }, 401);
    }

    const telegramId = widgetPayload.id;
    const cleanTgUsername = widgetPayload.username?.trim().replace(/^@/, '') || null;
    const cleanFirstName = widgetPayload.first_name.trim() || null;
    const nowIso = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      const byTelegramId = db
        .prepare('SELECT * FROM telegram_identities WHERE telegram_id = ?')
        .get(telegramId) as unknown as TelegramIdentityRow | undefined;

      if (byTelegramId && byTelegramId.user_id !== auth.user.id) {
        db.exec('ROLLBACK');
        return c.json({ error: 'Этот Telegram уже привязан к другому аккаунту' }, 409);
      }

      const byUserId = db
        .prepare('SELECT * FROM telegram_identities WHERE user_id = ?')
        .get(auth.user.id) as unknown as TelegramIdentityRow | undefined;

      if (byUserId && byUserId.telegram_id !== telegramId) {
        db.exec('ROLLBACK');
        return c.json({ error: 'К этому аккаунту уже привязан другой Telegram' }, 409);
      }

      if (byUserId && byUserId.telegram_id === telegramId) {
        db.prepare(
          `
          UPDATE telegram_identities
          SET telegram_username = ?, first_name = ?
          WHERE telegram_id = ? AND user_id = ?
          `
        ).run(cleanTgUsername, cleanFirstName, telegramId, auth.user.id);
      } else {
        db.prepare(
          `
          INSERT INTO telegram_identities (
            telegram_id, user_id, telegram_username, first_name, linked_at, notifications_enabled
          ) VALUES (?, ?, ?, ?, ?, 1)
          `
        ).run(telegramId, auth.user.id, cleanTgUsername, cleanFirstName, nowIso);
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    const updated = db
      .prepare('SELECT * FROM telegram_identities WHERE user_id = ?')
      .get(auth.user.id) as unknown as TelegramIdentityRow;

    return c.json({ telegramLink: normalizeTelegramLink(updated) }, 201);
  };

  app.post('/api/auth/telegram/login', async (c) => {
    if (!config.telegramBotToken || !config.telegramBotUsername) {
      return c.json({ error: 'Вход через Telegram еще не настроен на сервере' }, 503);
    }

    const clientIp = getClientIp(c, config);
    const ipLimit = rateLimiter.check(
      `telegram:login:ip:${clientIp}`,
      config.rateLimitMaxPerIp,
      config.rateLimitWindowMs
    );
    if (!ipLimit.allowed) {
      c.header('Retry-After', String(ipLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много попыток входа. Повторите позже.' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = telegramLoginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Некорректные данные Telegram' }, 400);
    }

    const { inviteCode, ...widgetPayload } = parsed.data;
    return completeTelegramLogin(c, widgetPayload, inviteCode);
  });

  app.post('/api/auth/telegram/link', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }
    if (!config.telegramBotToken || !config.telegramBotUsername) {
      return c.json({ error: 'Telegram еще не настроен на сервере' }, 503);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = telegramAuthPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Некорректные данные Telegram' }, 400);
    }

    return completeTelegramLink(c, auth, parsed.data);
  });

  // ==================== Telegram Bot Deep-Link + PKCE Auth (v0.9.2 Variant 1A) ====================

  app.post('/api/auth/telegram/bot/start', async (c) => {
    if (!config.telegramBotToken || !config.telegramBotUsername) {
      return c.json({ error: 'Вход через Telegram еще не настроен на сервере' }, 503);
    }

    const clientIp = getClientIp(c, config);
    const startLimit = rateLimiter.check(
      `telegram:bot:start:ip:${clientIp}`,
      config.telegramBotStartRateLimitMaxPerIp,
      config.telegramBotStartRateLimitWindowMs
    );
    if (!startLimit.allowed) {
      c.header('Retry-After', String(startLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много запросов на вход через бота. Повторите позже.' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = telegramBotStartSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Некорректные параметры запроса входа через Telegram' }, 400);
    }

    let boundUserId: string | null = null;
    if (parsed.data.mode === 'link') {
      const auth = resolveAuthFromRequest(db, c, config);
      if (!auth) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      if (!isInteractiveSession(auth)) {
        return c.json({ error: 'Interactive browser session required' }, 403);
      }
      boundUserId = auth.user.id;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + TELEGRAM_BOT_CHALLENGE_TTL_MS).toISOString();
    const id = crypto.randomUUID();
    const stateToken = crypto.randomBytes(16).toString('hex');
    const challengeHash = sha256Hex(stateToken);
    const deviceLabel =
      parsed.data.deviceLabel?.trim().slice(0, 80) ||
      defaultDeviceLabel(c.req.header('user-agent'));
    const inviteCode =
      parsed.data.mode === 'login' && parsed.data.inviteCode?.trim()
        ? parsed.data.inviteCode.trim()
        : null;

    db.prepare('DELETE FROM telegram_bot_auth_challenges WHERE expires_at <= ?').run(nowIso);
    db.prepare(
      `
      INSERT INTO telegram_bot_auth_challenges (
        id, challenge_hash, state_token, mode, user_id, invite_code, device_label, pkce_challenge,
        status, tg_user_id, tg_username, tg_first_name, tg_chat_id, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, NULL, ?, ?)
      `
    ).run(
      id,
      challengeHash,
      stateToken,
      parsed.data.mode,
      boundUserId,
      inviteCode,
      deviceLabel,
      parsed.data.pkceChallenge,
      expiresAt,
      nowIso
    );

    const deepLink = `https://t.me/${config.telegramBotUsername}?start=auth_${stateToken}`;
    return c.json(
      {
        stateToken,
        deepLink,
        botUsername: config.telegramBotUsername,
        expiresAt
      },
      201
    );
  });

  app.get('/api/auth/telegram/bot/poll', (c) => {
    const state = (c.req.query('state') ?? '').trim().toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(state)) {
      return c.json({ status: 'expired' as const });
    }

    const row = db
      .prepare('SELECT status, expires_at FROM telegram_bot_auth_challenges WHERE challenge_hash = ?')
      .get(sha256Hex(state)) as
      | Pick<TelegramBotAuthChallengeRow, 'status' | 'expires_at'>
      | undefined;

    const nowIso = new Date().toISOString();
    if (!row || row.status === 'consumed' || row.expires_at <= nowIso) {
      return c.json({ status: 'expired' as const });
    }

    return c.json({
      status: row.status,
      expiresAt: row.expires_at
    });
  });

  app.post('/api/auth/telegram/bot/exchange', async (c) => {
    if (!config.telegramBotToken || !config.telegramBotUsername) {
      return c.json({ error: 'Вход через Telegram еще не настроен на сервере' }, 503);
    }

    const clientIp = getClientIp(c, config);
    const ipLimit = rateLimiter.check(
      `telegram:bot:exchange:ip:${clientIp}`,
      config.rateLimitMaxPerIp,
      config.rateLimitWindowMs
    );
    if (!ipLimit.allowed) {
      c.header('Retry-After', String(ipLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много попыток входа. Повторите позже.' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = telegramBotExchangeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Некорректные данные подтверждения Telegram' }, 400);
    }

    const nowIso = new Date().toISOString();
    const challengeRow = db
      .prepare('SELECT * FROM telegram_bot_auth_challenges WHERE challenge_hash = ?')
      .get(sha256Hex(parsed.data.stateToken)) as unknown as TelegramBotAuthChallengeRow | undefined;

    if (
      !challengeRow ||
      challengeRow.expires_at <= nowIso ||
      challengeRow.status !== 'confirmed' ||
      !challengeRow.tg_user_id
    ) {
      return c.json({ error: 'Запрос входа не подтвержден, истек или уже использован' }, 400);
    }

    const expectedPkceBuf = Buffer.from(challengeRow.pkce_challenge, 'hex');
    const actualPkceBuf = Buffer.from(sha256Hex(parsed.data.pkceVerifier), 'hex');
    if (
      expectedPkceBuf.length !== actualPkceBuf.length ||
      !crypto.timingSafeEqual(expectedPkceBuf, actualPkceBuf)
    ) {
      return c.json({ error: 'Не удалось проверить PKCE-подпись входа' }, 400);
    }

    const telegramId = challengeRow.tg_user_id;
    const cleanTgUsername = challengeRow.tg_username?.trim().replace(/^@/, '') || null;
    const cleanFirstName = challengeRow.tg_first_name?.trim() || null;
    const tgChatId = challengeRow.tg_chat_id?.trim() || telegramId;

    if (challengeRow.mode === 'link') {
      const auth = resolveAuthFromRequest(db, c, config);
      if (!auth) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      if (!isInteractiveSession(auth) || !challengeRow.user_id || auth.user.id !== challengeRow.user_id) {
        return c.json({ error: 'Forbidden' }, 403);
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        const claim = db
          .prepare(
            `
            UPDATE telegram_bot_auth_challenges
            SET status = 'consumed'
            WHERE id = ? AND status = 'confirmed' AND expires_at > ?
            `
          )
          .run(challengeRow.id, nowIso);
        if (Number(claim.changes ?? 0) !== 1) {
          db.exec('ROLLBACK');
          return c.json({ error: 'Запрос привязки уже использован или истек' }, 400);
        }

        const byTelegramId = db
          .prepare('SELECT * FROM telegram_identities WHERE telegram_id = ?')
          .get(telegramId) as unknown as TelegramIdentityRow | undefined;
        if (byTelegramId && byTelegramId.user_id !== auth.user.id) {
          db.exec('ROLLBACK');
          return c.json({ error: 'Этот Telegram уже привязан к другому аккаунту' }, 409);
        }

        const byUserId = db
          .prepare('SELECT * FROM telegram_identities WHERE user_id = ?')
          .get(auth.user.id) as unknown as TelegramIdentityRow | undefined;
        if (byUserId && byUserId.telegram_id !== telegramId) {
          db.exec('ROLLBACK');
          return c.json({ error: 'К этому аккаунту уже привязан другой Telegram' }, 409);
        }

        if (byUserId && byUserId.telegram_id === telegramId) {
          db.prepare(
            `
            UPDATE telegram_identities
            SET telegram_username = ?, first_name = ?, tg_chat_id = ?
            WHERE telegram_id = ? AND user_id = ?
            `
          ).run(cleanTgUsername, cleanFirstName, tgChatId, telegramId, auth.user.id);
        } else {
          db.prepare(
            `
            INSERT INTO telegram_identities (
              telegram_id, user_id, telegram_username, first_name, tg_chat_id, linked_at, notifications_enabled
            ) VALUES (?, ?, ?, ?, ?, ?, 1)
            `
          ).run(telegramId, auth.user.id, cleanTgUsername, cleanFirstName, tgChatId, nowIso);
        }

        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }

      const updated = db
        .prepare('SELECT * FROM telegram_identities WHERE user_id = ?')
        .get(auth.user.id) as unknown as TelegramIdentityRow;

      return c.json({ telegramLink: normalizeTelegramLink(updated) }, 201);
    }

    // mode === 'login'
    const existingPrecheck = db
      .prepare('SELECT user_id FROM telegram_identities WHERE telegram_id = ?')
      .get(telegramId) as { user_id: string } | undefined;

    const generatedPasswordHash = existingPrecheck
      ? null
      : await hashPassword(generateRandomToken(32));

    let resolvedUserId = '';
    let created = false;
    let migratedRecords = 0;
    const effectiveInvite = parsed.data.inviteCode?.trim() || challengeRow.invite_code?.trim() || '';

    db.exec('BEGIN IMMEDIATE');
    try {
      const claim = db
        .prepare(
          `
          UPDATE telegram_bot_auth_challenges
          SET status = 'consumed'
          WHERE id = ? AND status = 'confirmed' AND expires_at > ?
          `
        )
        .run(challengeRow.id, nowIso);
      if (Number(claim.changes ?? 0) !== 1) {
        db.exec('ROLLBACK');
        return c.json({ error: 'Запрос входа уже использован или истек' }, 400);
      }

      const existingIdentity = db
        .prepare('SELECT * FROM telegram_identities WHERE telegram_id = ?')
        .get(telegramId) as unknown as TelegramIdentityRow | undefined;

      if (existingIdentity) {
        const linkedUser = db
          .prepare('SELECT id FROM users WHERE id = ?')
          .get(existingIdentity.user_id) as { id: string } | undefined;
        if (!linkedUser) {
          db.exec('ROLLBACK');
          return c.json({ error: 'Связанный аккаунт не найден' }, 401);
        }

        db.prepare(
          `
          UPDATE telegram_identities
          SET telegram_username = ?, first_name = ?, tg_chat_id = ?
          WHERE telegram_id = ?
          `
        ).run(cleanTgUsername, cleanFirstName, tgChatId, telegramId);

        resolvedUserId = linkedUser.id;
      } else {
        const userCountRow = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
        const isBootstrap = Number(userCountRow?.count ?? 0) === 0;
        let createdRole: 'owner' | 'user' = 'user';

        if (isBootstrap) {
          createdRole = 'owner';
        } else {
          if (config.registrationMode === 'closed') {
            db.exec('ROLLBACK');
            return c.json({ error: 'Регистрация новых аккаунтов закрыта' }, 403);
          }
          if (config.registrationMode === 'invite' && !effectiveInvite) {
            db.exec('ROLLBACK');
            return c.json({ error: 'Для регистрации нового аккаунта нужен код приглашения' }, 403);
          }
          if (effectiveInvite) {
            const normalizedCode = normalizeInviteCode(effectiveInvite);
            const codeHash = sha256Hex(normalizedCode);
            const invite = db
              .prepare('SELECT * FROM invite_codes WHERE code_hash = ?')
              .get(codeHash) as unknown as InviteCodeRow | undefined;

            if (
              !invite ||
              invite.revoked_at !== null ||
              invite.expires_at <= nowIso ||
              invite.uses_count >= invite.max_uses
            ) {
              db.exec('ROLLBACK');
              return c.json({ error: 'Код приглашения недействителен или исчерпан' }, 403);
            }

            const upd = db
              .prepare(
                `
                UPDATE invite_codes
                SET uses_count = uses_count + 1
                WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND uses_count < max_uses
                `
              )
              .run(invite.id, nowIso);
            if (Number(upd.changes ?? 0) !== 1) {
              db.exec('ROLLBACK');
              return c.json({ error: 'Код приглашения уже использован' }, 403);
            }
          }
        }

        const newUserId = crypto.randomUUID();
        const allocatedUsername = allocateTelegramUsername(db, telegramId, cleanTgUsername ?? undefined);
        const displayName = (cleanFirstName || allocatedUsername).slice(0, 60);
        const passwordHashToUse = generatedPasswordHash ?? 'scrypt$disabled';
        const initialPlan = createdRole === 'owner' ? 'owner_lifetime' : 'free';
        const initialSource = createdRole === 'owner' ? 'owner' : 'free';

        db.prepare(
          `
          INSERT INTO users (
            id, username, display_name, password_hash, role, plan, plan_expires_at, entitlements_source,
            created_at, last_login_at
          )
          VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
          `
        ).run(
          newUserId,
          allocatedUsername,
          displayName,
          passwordHashToUse,
          createdRole,
          initialPlan,
          initialSource,
          nowIso,
          nowIso
        );

        if (isBootstrap) {
          const tables = ['clients', 'entries', 'expenses', 'sender_rules', 'action_log', 'reconcile_proposals'] as const;
          for (const table of tables) {
            const res = db
              .prepare(`UPDATE ${table} SET user_id = ? WHERE user_id = ?`)
              .run(newUserId, DEFAULT_USER_ID);
            migratedRecords += Number(res.changes ?? 0);
          }
        }

        db.prepare(
          `
          INSERT INTO telegram_identities (
            telegram_id, user_id, telegram_username, first_name, tg_chat_id, linked_at, notifications_enabled
          ) VALUES (?, ?, ?, ?, ?, ?, 1)
          `
        ).run(telegramId, newUserId, cleanTgUsername, cleanFirstName, tgChatId, nowIso);

        resolvedUserId = newUserId;
        created = true;
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(resolvedUserId) as unknown as UserRow;
    const normalizedTgUser = normalizeUser(userRow, config);
    const tgQuotas = getAccountQuotas(normalizedTgUser, config);
    const prevTokens = [getCookie(c, SESSION_COOKIE_NAME), extractBearerToken(c)].filter(
      (token): token is string => Boolean(token)
    );
    const session = createSession(
      db,
      resolvedUserId,
      c.req.header('user-agent') ?? null,
      prevTokens,
      tgQuotas.maxDevices
    );
    setSessionCookie(c, session.rawToken, config);

    return c.json(
      {
        user: normalizedTgUser,
        passkeyCount: getUserPasskeyCount(db, resolvedUserId),
        telegramLink: getTelegramLinkForUser(db, resolvedUserId),
        created,
        migratedRecords,
        ...(wantsBearerSession(c) ? { sessionToken: session.rawToken } : {})
      },
      created ? 201 : 200
    );
  });

  app.post('/api/telegram/webhook', async (c) => {
    const expectedSecret = config.telegramWebhookSecret;
    const providedSecret = c.req.header('x-telegram-bot-api-secret-token') ?? '';
    if (!expectedSecret || !providedSecret) {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const expHash = crypto.createHash('sha256').update(expectedSecret, 'utf8').digest();
    const provHash = crypto.createHash('sha256').update(providedSecret, 'utf8').digest();
    if (!crypto.timingSafeEqual(expHash, provHash)) {
      return c.json({ error: 'Forbidden' }, 403);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return c.json({ error: 'Invalid Telegram update payload' }, 400);
    }

    const reply = await processTelegramBotUpdate(
      db,
      config,
      rawBody as TelegramBotUpdate,
      injectedTelegramBotApi
    );
    return c.json(reply);
  });

  app.delete('/api/auth/telegram/link', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    const res = db
      .prepare('DELETE FROM telegram_identities WHERE user_id = ?')
      .run(auth.user.id);

    if (Number(res.changes ?? 0) === 0) {
      return c.json({ error: 'Telegram не привязан' }, 404);
    }

    return c.json({ unlinked: true });
  });

  app.patch('/api/auth/telegram/notifications', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = telegramNotificationsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed' }, 400);
    }

    const res = db
      .prepare('UPDATE telegram_identities SET notifications_enabled = ? WHERE user_id = ?')
      .run(parsed.data.enabled ? 1 : 0, auth.user.id);

    if (Number(res.changes ?? 0) === 0) {
      return c.json({ error: 'Сначала привяжите Telegram' }, 404);
    }

    const updated = db
      .prepare('SELECT * FROM telegram_identities WHERE user_id = ?')
      .get(auth.user.id) as unknown as TelegramIdentityRow;

    return c.json({ telegramLink: normalizeTelegramLink(updated) });
  });

  // ==================== Notification Preferences ====================

  const normalizeNotificationPrefs = (row: UserNotificationPrefsRow | undefined) => {
    if (!row) {
      return {
        channel: 'app' as NotificationChannel,
        reminderTime: '09:00',
        debtorsEnabled: true,
        expensesEnabled: true,
        updatedAt: null as string | null
      };
    }
    return {
      channel: row.channel,
      reminderTime: row.reminder_time,
      debtorsEnabled: row.debtors_enabled !== 0,
      expensesEnabled: row.expenses_enabled !== 0,
      updatedAt: row.updated_at
    };
  };

  app.get('/api/notifications/preferences', (c) => {
    const auth = c.get('auth');
    const row = db
      .prepare('SELECT * FROM user_notification_preferences WHERE user_id = ?')
      .get(auth.user.id) as unknown as UserNotificationPrefsRow | undefined;

    return c.json({ preferences: normalizeNotificationPrefs(row) });
  });

  app.put('/api/notifications/preferences', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = updateNotificationPrefsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Некорректные настройки уведомлений', details: parsed.error.flatten().fieldErrors },
        400
      );
    }

    const existing = db
      .prepare('SELECT * FROM user_notification_preferences WHERE user_id = ?')
      .get(auth.user.id) as unknown as UserNotificationPrefsRow | undefined;

    const current = normalizeNotificationPrefs(existing);
    const nextChannel: NotificationChannel = parsed.data.channel ?? current.channel;
    const nextTime = parsed.data.reminderTime ?? current.reminderTime;
    const nextDebtors = parsed.data.debtorsEnabled ?? current.debtorsEnabled;
    const nextExpenses = parsed.data.expensesEnabled ?? current.expensesEnabled;
    const nowIso = new Date().toISOString();

    db.prepare(
      `
      INSERT INTO user_notification_preferences (
        user_id, channel, reminder_time, debtors_enabled, expenses_enabled, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        channel = excluded.channel,
        reminder_time = excluded.reminder_time,
        debtors_enabled = excluded.debtors_enabled,
        expenses_enabled = excluded.expenses_enabled,
        updated_at = excluded.updated_at
      `
    ).run(
      auth.user.id,
      nextChannel,
      nextTime,
      nextDebtors ? 1 : 0,
      nextExpenses ? 1 : 0,
      nowIso
    );

    // Keep linked Telegram flag aligned when channel includes/excludes Telegram
    const tgEnabled = nextChannel === 'telegram' || nextChannel === 'both' ? 1 : 0;
    db.prepare('UPDATE telegram_identities SET notifications_enabled = ? WHERE user_id = ?').run(
      tgEnabled,
      auth.user.id
    );

    const saved = db
      .prepare('SELECT * FROM user_notification_preferences WHERE user_id = ?')
      .get(auth.user.id) as unknown as UserNotificationPrefsRow;

    return c.json({ preferences: normalizeNotificationPrefs(saved) });
  });

  // ==================== Owner Invites ====================

  app.get('/api/auth/invites', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth) || auth.user.role !== 'owner') {
      return c.json({ error: 'Forbidden: owner only' }, 403);
    }

    const nowIso = new Date().toISOString();
    const rows = db
      .prepare(
        `
        SELECT id, label, max_uses, uses_count, expires_at, revoked_at, created_at
        FROM invite_codes
        WHERE created_by = ?
        ORDER BY created_at DESC
        `
      )
      .all(auth.user.id) as unknown as Array<
      Pick<
        InviteCodeRow,
        'id' | 'label' | 'max_uses' | 'uses_count' | 'expires_at' | 'revoked_at' | 'created_at'
      >
    >;

    return c.json({
      invites: rows.map((r) => ({
        id: r.id,
        label: r.label,
        maxUses: r.max_uses,
        usesCount: r.uses_count,
        expiresAt: r.expires_at,
        revokedAt: r.revoked_at,
        createdAt: r.created_at,
        active: r.revoked_at === null && r.expires_at > nowIso && r.uses_count < r.max_uses
      }))
    });
  });

  app.post('/api/auth/invites', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth) || auth.user.role !== 'owner') {
      return c.json({ error: 'Forbidden: owner only' }, 403);
    }

    let body: unknown = {};
    const rawText = await c.req.text();
    if (rawText.trim()) {
      try {
        body = JSON.parse(rawText);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const parsed = createInviteSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const label = parsed.data.label ?? 'Приглашение';
    const maxUses = parsed.data.maxUses ?? 1;
    const expiresInDays = parsed.data.expiresInDays ?? 7;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    const id = crypto.randomUUID();
    const rawCode = generateInviteCode();
    const codeHash = sha256Hex(normalizeInviteCode(rawCode));

    db.prepare(
      `
      INSERT INTO invite_codes (id, code_hash, label, created_by, max_uses, uses_count, expires_at, revoked_at, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?)
      `
    ).run(id, codeHash, label, auth.user.id, maxUses, expiresAt, now.toISOString());

    return c.json(
      {
        invite: {
          id,
          label,
          maxUses,
          usesCount: 0,
          expiresAt,
          revokedAt: null,
          createdAt: now.toISOString(),
          active: true
        },
        code: rawCode,
        invitePath: `/?invite=${encodeURIComponent(rawCode)}`
      },
      201
    );
  });

  app.delete('/api/auth/invites/:id', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth) || auth.user.role !== 'owner') {
      return c.json({ error: 'Forbidden: owner only' }, 403);
    }

    const id = c.req.param('id');
    const res = db
      .prepare('UPDATE invite_codes SET revoked_at = ? WHERE id = ? AND created_by = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), id, auth.user.id);

    if (Number(res.changes ?? 0) === 0) {
      return c.json({ error: 'Invite not found' }, 404);
    }

    return c.json({ revoked: true, id });
  });

  // ==================== Personal API Tokens ====================

  app.get('/api/auth/tokens', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    const rows = db
      .prepare(
        `
        SELECT id, label, created_at, last_used_at, revoked_at
        FROM api_tokens
        WHERE user_id = ? AND revoked_at IS NULL
        ORDER BY created_at DESC
        `
      )
      .all(auth.user.id) as unknown as Array<
      Pick<ApiTokenRow, 'id' | 'label' | 'created_at' | 'last_used_at' | 'revoked_at'>
    >;

    return c.json({
      tokens: rows.map((r) => ({
        id: r.id,
        label: r.label,
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at
      }))
    });
  });

  app.post('/api/auth/tokens', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    const quotas = getAccountQuotas(auth.user, config);
    if (quotas.apiTokens <= 0) {
      return c.json({ error: 'API-ключи доступны в Pro или self-hosted режиме' }, 403);
    }
    if (countActiveApiTokens(db, auth.user.id) >= quotas.apiTokens) {
      return c.json({ error: `Достигнут лимит API-ключей (${quotas.apiTokens})` }, 403);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = createApiTokenSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed' }, 400);
    }

    const id = crypto.randomUUID();
    const rawToken = `ic_${generateRandomToken(32)}`;
    const tokenHash = sha256Hex(rawToken);
    const createdAt = new Date().toISOString();

    db.prepare(
      `
      INSERT INTO api_tokens (id, user_id, token_hash, label, created_at, last_used_at, revoked_at)
      VALUES (?, ?, ?, ?, ?, NULL, NULL)
      `
    ).run(id, auth.user.id, tokenHash, parsed.data.label, createdAt);

    return c.json(
      {
        tokenMeta: {
          id,
          label: parsed.data.label,
          createdAt,
          lastUsedAt: null
        },
        token: rawToken
      },
      201
    );
  });

  app.delete('/api/auth/tokens/:id', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    const id = c.req.param('id');
    const res = db
      .prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), id, auth.user.id);

    if (Number(res.changes ?? 0) === 0) {
      return c.json({ error: 'Token not found' }, 404);
    }

    return c.json({ revoked: true, id });
  });

  // ==================== Open-Core License Keys ====================

  app.get('/api/license-keys', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth) || auth.user.role !== 'owner') {
      return c.json({ error: 'Forbidden: owner only' }, 403);
    }

    const nowIso = new Date().toISOString();
    const rows = db
      .prepare(
        `
        SELECT id, label, plan, duration_days, source, redeemed_by, redeemed_at, expires_at, revoked_at, created_at
        FROM license_keys
        WHERE created_by = ?
        ORDER BY created_at DESC
        `
      )
      .all(auth.user.id) as unknown as Array<
      Pick<
        LicenseKeyRow,
        | 'id'
        | 'label'
        | 'plan'
        | 'duration_days'
        | 'source'
        | 'redeemed_by'
        | 'redeemed_at'
        | 'expires_at'
        | 'revoked_at'
        | 'created_at'
      >
    >;

    return c.json({
      licenseKeys: rows.map((r) => ({
        id: r.id,
        label: r.label,
        plan: r.plan,
        durationDays: r.duration_days,
        source: r.source,
        redeemed: r.redeemed_by !== null,
        redeemedAt: r.redeemed_at,
        expiresAt: r.expires_at,
        revokedAt: r.revoked_at,
        createdAt: r.created_at,
        active:
          r.revoked_at === null &&
          r.redeemed_by === null &&
          (r.expires_at === null || r.expires_at > nowIso)
      }))
    });
  });

  app.post('/api/license-keys', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth) || auth.user.role !== 'owner') {
      return c.json({ error: 'Forbidden: owner only' }, 403);
    }

    let body: unknown = {};
    const rawText = await c.req.text();
    if (rawText.trim()) {
      try {
        body = JSON.parse(rawText);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const parsed = createLicenseKeySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const plan = parsed.data.plan ?? 'pro';
    const durationDays =
      plan === 'owner_lifetime'
        ? null
        : parsed.data.durationDays === undefined
          ? 30
          : parsed.data.durationDays;
    const label = parsed.data.label ?? (durationDays === null ? 'Pro навсегда' : `Pro ${durationDays} дн.`);
    const source = parsed.data.source ?? 'manual_gift';
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt =
      parsed.data.expiresInDays === null
        ? null
        : new Date(now.getTime() + (parsed.data.expiresInDays ?? 90) * 24 * 60 * 60 * 1000).toISOString();

    const id = crypto.randomUUID();
    const rawCode = generateLicenseKeyCode();
    const codeHash = sha256Hex(normalizeLicenseKeyCode(rawCode));

    db.prepare(
      `
      INSERT INTO license_keys (
        id, code_hash, label, plan, duration_days, source, created_by, redeemed_by, redeemed_at,
        expires_at, revoked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?)
      `
    ).run(id, codeHash, label, plan, durationDays, source, auth.user.id, expiresAt, nowIso);

    return c.json(
      {
        licenseKey: {
          id,
          label,
          plan,
          durationDays,
          source,
          redeemed: false,
          redeemedAt: null,
          expiresAt,
          revokedAt: null,
          createdAt: nowIso,
          active: true
        },
        code: rawCode
      },
      201
    );
  });

  app.delete('/api/license-keys/:id', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth) || auth.user.role !== 'owner') {
      return c.json({ error: 'Forbidden: owner only' }, 403);
    }

    const id = c.req.param('id');
    const res = db
      .prepare(
        'UPDATE license_keys SET revoked_at = ? WHERE id = ? AND created_by = ? AND revoked_at IS NULL AND redeemed_by IS NULL'
      )
      .run(new Date().toISOString(), id, auth.user.id);

    if (Number(res.changes ?? 0) === 0) {
      return c.json({ error: 'License key not found or already redeemed' }, 404);
    }

    return c.json({ revoked: true, id });
  });

  app.post('/api/license-keys/redeem', async (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth)) {
      return c.json({ error: 'Interactive browser session required' }, 403);
    }

    const clientIp = getClientIp(c, config);
    const redeemLimit = rateLimiter.check(
      `license:redeem:${auth.user.id}:${clientIp}`,
      10,
      10 * 60 * 1000
    );
    if (!redeemLimit.allowed) {
      c.header('Retry-After', String(redeemLimit.retryAfterSeconds));
      return c.json({ error: 'Слишком много попыток активации. Повторите позже.' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = redeemLicenseKeySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Введите корректный ключ активации' }, 400);
    }

    if (auth.user.role === 'owner' || auth.user.plan === 'owner_lifetime') {
      return c.json({ error: 'У вас уже активен бессрочный доступ' }, 409);
    }

    const codeHash = sha256Hex(normalizeLicenseKeyCode(parsed.data.code));
    const now = new Date();
    const nowIso = now.toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      const keyRow = db
        .prepare('SELECT * FROM license_keys WHERE code_hash = ?')
        .get(codeHash) as unknown as LicenseKeyRow | undefined;

      if (
        !keyRow ||
        keyRow.revoked_at !== null ||
        keyRow.redeemed_by !== null ||
        (keyRow.expires_at !== null && keyRow.expires_at <= nowIso)
      ) {
        db.exec('ROLLBACK');
        return c.json({ error: 'Ключ недействителен, истек или уже использован' }, 403);
      }

      const claim = db
        .prepare(
          `
          UPDATE license_keys
          SET redeemed_by = ?, redeemed_at = ?
          WHERE id = ? AND redeemed_by IS NULL AND revoked_at IS NULL
          `
        )
        .run(auth.user.id, nowIso, keyRow.id);

      if (Number(claim.changes ?? 0) !== 1) {
        db.exec('ROLLBACK');
        return c.json({ error: 'Ключ уже использован' }, 403);
      }

      const currentUser = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(auth.user.id) as unknown as UserRow;

      let nextPlan: 'pro' | 'owner_lifetime' = keyRow.plan;
      let nextExpiresAt: string | null = null;

      if (keyRow.plan === 'pro' && keyRow.duration_days !== null) {
        const currentExpMs =
          currentUser.plan === 'pro' && currentUser.plan_expires_at
            ? Date.parse(currentUser.plan_expires_at)
            : NaN;
        const baseMs = Number.isFinite(currentExpMs) && currentExpMs > now.getTime() ? currentExpMs : now.getTime();
        nextExpiresAt = new Date(baseMs + keyRow.duration_days * 24 * 60 * 60 * 1000).toISOString();
      } else if (keyRow.duration_days === null) {
        nextPlan = keyRow.plan === 'owner_lifetime' ? 'owner_lifetime' : 'pro';
        nextExpiresAt = null;
      }

      db.prepare(
        `
        UPDATE users
        SET plan = ?, plan_expires_at = ?, entitlements_source = ?
        WHERE id = ?
        `
      ).run(nextPlan, nextExpiresAt, keyRow.source, auth.user.id);

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }

    const updatedUserRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(auth.user.id) as unknown as UserRow;

    return c.json({
      redeemed: true,
      user: normalizeUser(updatedUserRow, config)
    });
  });

  // ==================== Anonymous Privacy-First Telemetry & Owner Metrics ====================

  app.post('/api/telemetry', async (c) => {
    const clientIp = getClientIp(c, config);
    const telLimit = rateLimiter.check(
      `telemetry:ip:${clientIp}`,
      config.telemetryRateLimitMaxPerIp,
      config.telemetryRateLimitWindowMs
    );
    if (!telLimit.allowed) {
      c.header('Retry-After', String(telLimit.retryAfterSeconds));
      return c.json({ error: 'Too many telemetry events' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = telemetryEventSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid telemetry event' }, 400);
    }

    const day = getTodayYmd();
    const appVersion = parsed.data.appVersion ?? APP_VERSION;
    const platform = parsed.data.platform ?? 'web';

    // Strictly anonymous aggregate counter: ZERO IP, ZERO user_id, ZERO amounts, ZERO names
    db.prepare(
      `
      INSERT INTO telemetry_daily (day, event, app_version, platform, count)
      VALUES (?, ?, ?, ?, 1)
      ON CONFLICT(day, event, app_version, platform) DO UPDATE SET count = count + 1
      `
    ).run(day, parsed.data.event, appVersion, platform);

    return c.json({ ok: true }, 202);
  });

  app.get('/api/admin/metrics', (c) => {
    const auth = c.get('auth');
    if (!isInteractiveSession(auth) || auth.user.role !== 'owner') {
      return c.json({ error: 'Forbidden: owner only' }, 403);
    }

    const today = getTodayYmd();
    const nowIso = new Date().toISOString();
    const cutoff14 = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const cutoff7 = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const rows = db
      .prepare(
        `
        SELECT day, event, app_version, platform, count
        FROM telemetry_daily
        WHERE day >= ?
        ORDER BY day DESC, count DESC
        `
      )
      .all(cutoff14) as unknown as TelemetryDailyRow[];

    const totalUsers = Number(
      (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number } | undefined)?.c ?? 0
    );
    const proUsers = Number(
      (
        db
          .prepare(
            `
            SELECT COUNT(*) as c FROM users
            WHERE role = 'owner' OR plan = 'owner_lifetime'
               OR (plan = 'pro' AND (plan_expires_at IS NULL OR plan_expires_at > ?))
            `
          )
          .get(nowIso) as { c: number } | undefined
      )?.c ?? 0
    );
    const activeSessions = Number(
      (
        db
          .prepare('SELECT COUNT(*) as c FROM sessions WHERE revoked_at IS NULL AND expires_at > ?')
          .get(nowIso) as { c: number } | undefined
      )?.c ?? 0
    );

    const byEvent: Record<string, number> = {};
    const byPlatform: Record<string, number> = {};
    let eventsToday = 0;
    let eventsLast7Days = 0;

    for (const r of rows) {
      if (r.day === today) eventsToday += r.count;
      if (r.day >= cutoff7) {
        eventsLast7Days += r.count;
        byEvent[r.event] = (byEvent[r.event] ?? 0) + r.count;
        byPlatform[r.platform] = (byPlatform[r.platform] ?? 0) + r.count;
      }
    }

    return c.json({
      today,
      totalUsers,
      proUsers,
      activeSessions,
      eventsToday,
      eventsLast7Days,
      byEvent,
      byPlatform,
      daily: rows.map((r) => ({
        day: r.day,
        event: r.event,
        appVersion: r.app_version,
        platform: r.platform,
        count: r.count
      }))
    });
  });

  // ==================== Offline Sync Batch (Idempotent) ====================

  app.post('/api/sync/batch', async (c) => {
    const auth = c.get('auth');
    const userId = auth.user.id;
    const quotas = getAccountQuotas(auth.user, config);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = syncBatchSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const today = getTodayYmd();
    const results: Array<{
      clientOpId: string;
      status: 'ok' | 'replayed' | 'skipped';
      result?: unknown;
      error?: string;
    }> = [];
    let syncedCount = 0;
    let replayedCount = 0;

    for (const op of parsed.data.operations) {
      const existingReceipt = db
        .prepare('SELECT response_json FROM sync_receipts WHERE user_id = ? AND client_op_id = ?')
        .get(userId, op.clientOpId) as unknown as Pick<SyncReceiptRow, 'response_json'> | undefined;

      if (existingReceipt) {
        replayedCount += 1;
        let parsedResp: unknown = null;
        try {
          parsedResp = JSON.parse(existingReceipt.response_json);
        } catch {
          parsedResp = null;
        }
        results.push({
          clientOpId: op.clientOpId,
          status: 'replayed',
          result: parsedResp
        });
        continue;
      }

      const nowIso = new Date().toISOString();
      let opStatus: 'ok' | 'skipped' = 'ok';
      let opResult: Record<string, unknown> = {};
      let opError: string | undefined;

      db.exec('BEGIN IMMEDIATE');
      try {
        if (op.kind === 'add_entry') {
          const data = op.payload;
          const id = data.id ?? crypto.randomUUID();
          const existingById = db
            .prepare('SELECT user_id FROM entries WHERE id = ?')
            .get(id) as { user_id: string } | undefined;

          if (existingById) {
            opStatus = 'skipped';
            opError = existingById.user_id === userId ? 'Entry already exists' : 'Entry ID conflict';
          } else if (countUserRows(db, 'entries', userId) >= quotas.entries) {
            opStatus = 'skipped';
            opError = `Достигнут лимит записей (${quotas.entries})`;
          } else {
            const clientCheck = verifyOwnedClientId(db, userId, data.clientId);
            const safeClientId = clientCheck.ok && clientCheck.client ? clientCheck.client.id : null;
            const resolvedSender = data.sender ?? (clientCheck.ok ? (clientCheck.client?.name ?? null) : null);
            const resolvedSource = (data.source?.trim() || resolvedSender || 'Оплата').slice(0, 60);
            const createdAt = data.createdAt ?? today;
            const isReceived = data.status === 'received';
            const paidAmount = isReceived ? data.amount : 0;
            const receivedAt = isReceived ? createdAt : null;
            const expectedAt = isReceived ? null : (data.expectedAt ?? null);

            db.prepare(
              `
              INSERT INTO entries (
                id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
                created_at, received_at, expected_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `
            ).run(
              id,
              userId,
              safeClientId,
              Math.round(data.amount * 100) / 100,
              Math.round(paidAmount * 100) / 100,
              data.status,
              resolvedSource,
              resolvedSender,
              data.hours ?? null,
              data.hourlyRate ?? null,
              data.note ?? null,
              createdAt,
              receivedAt,
              expectedAt
            );

            const actionId = recordActionLog(
              db,
              userId,
              'add_entry',
              `Добавлена запись ${resolvedSource} (${data.amount} ₽, ${data.status})`,
              [{ kind: 'delete_entry', entryId: id }]
            );
            const row = db
              .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
              .get(id, userId) as unknown as EntryRow;
            opResult = { entry: normalizeEntry(row, today), actionId };
          }
        } else if (op.kind === 'mark_received') {
          const existing = db
            .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
            .get(op.payload.entryId, userId) as unknown as EntryRow | undefined;

          if (!existing || existing.status === 'received') {
            opStatus = 'skipped';
            opError = !existing ? 'Entry not found' : 'Already received';
          } else {
            const receivedAt = op.payload.receivedAt ?? today;
            const remaining = Math.max(0, Math.round((existing.amount - existing.paid_amount) * 100) / 100);
            const payNow = op.payload.paidAmount ?? remaining;

            if (payNow <= 0 || payNow > remaining + 0.001) {
              opStatus = 'skipped';
              opError = 'Invalid paid amount';
            } else {
              const nextPaid = Math.min(existing.amount, Math.round((existing.paid_amount + payNow) * 100) / 100);
              const fullyPaid = nextPaid >= existing.amount - 0.001;
              const undoSteps: UndoStep[] = [{ kind: 'restore_entry', row: existing }];

              if (fullyPaid) {
                const finalAmount = existing.paid_amount > 0 ? remaining : existing.amount;
                db.prepare(
                  `
                  UPDATE entries
                  SET amount = ?, paid_amount = ?, status = 'received', received_at = ?
                  WHERE id = ? AND user_id = ?
                  `
                ).run(finalAmount, finalAmount, receivedAt, existing.id, userId);
              } else {
                const chunkId = crypto.randomUUID();
                db.prepare('UPDATE entries SET paid_amount = ? WHERE id = ? AND user_id = ?').run(
                  nextPaid,
                  existing.id,
                  userId
                );
                db.prepare(
                  `
                  INSERT INTO entries (
                    id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
                    created_at, received_at, expected_at
                  ) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, NULL, NULL, ?, ?, ?, NULL)
                  `
                ).run(
                  chunkId,
                  userId,
                  existing.client_id ?? null,
                  Math.round(payNow * 100) / 100,
                  Math.round(payNow * 100) / 100,
                  existing.source,
                  existing.sender,
                  existing.note ? `Частичный платеж: ${existing.note}` : 'Частичный платеж',
                  receivedAt,
                  receivedAt
                );
                undoSteps.push({ kind: 'delete_entry', entryId: chunkId });
              }

              const actionId = recordActionLog(
                db,
                userId,
                fullyPaid ? 'mark_received' : 'partial_pay',
                `${fullyPaid ? 'Получено' : 'Частично получено'} ${existing.sender ?? existing.source}: ${payNow} ₽`,
                undoSteps
              );

              const updated = db
                .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
                .get(existing.id, userId) as unknown as EntryRow;
              opResult = { entry: normalizeEntry(updated, today), actionId };
            }
          }
        } else if (op.kind === 'update_entry') {
          const { entryId, ...data } = op.payload;
          const existing = db
            .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
            .get(entryId, userId) as unknown as EntryRow | undefined;

          if (!existing) {
            opStatus = 'skipped';
            opError = 'Entry not found';
          } else {
            const nextAmount =
              data.amount !== undefined ? Math.round(data.amount * 100) / 100 : existing.amount;
            if (
              existing.status === 'pending' &&
              existing.paid_amount > 0 &&
              nextAmount <= existing.paid_amount + 0.001
            ) {
              opStatus = 'skipped';
              opError = 'Amount must exceed already paid part';
            } else {
              let nextClientId = existing.client_id ?? null;
              if (data.clientId !== undefined) {
                const check = verifyOwnedClientId(db, userId, data.clientId);
                nextClientId = check.ok && check.client ? check.client.id : null;
              }
              const nextPaid =
                existing.status === 'received' ? nextAmount : Math.min(existing.paid_amount, nextAmount);
              const nextReceivedAt =
                existing.status === 'received'
                  ? (data.receivedAt ?? existing.received_at)
                  : null;
              const nextExpectedAt =
                existing.status === 'pending'
                  ? (data.expectedAt !== undefined ? data.expectedAt : existing.expected_at)
                  : null;

              db.prepare(
                `
                UPDATE entries
                SET client_id = ?, amount = ?, paid_amount = ?, source = ?, sender = ?, hours = ?, hourly_rate = ?,
                    note = ?, created_at = ?, received_at = ?, expected_at = ?
                WHERE id = ? AND user_id = ?
                `
              ).run(
                nextClientId,
                nextAmount,
                nextPaid,
                data.source ?? existing.source,
                data.sender !== undefined ? data.sender : existing.sender,
                data.hours !== undefined ? data.hours : existing.hours,
                data.hourlyRate !== undefined ? data.hourlyRate : existing.hourly_rate,
                data.note !== undefined ? data.note : existing.note,
                data.createdAt ?? existing.created_at,
                nextReceivedAt,
                nextExpectedAt,
                existing.id,
                userId
              );

              const actionId = recordActionLog(
                db,
                userId,
                'update_entry',
                `Обновлена запись ${data.source ?? existing.source}`,
                [{ kind: 'restore_entry', row: existing }]
              );
              const updated = db
                .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
                .get(existing.id, userId) as unknown as EntryRow;
              opResult = { entry: normalizeEntry(updated, today), actionId };
            }
          }
        } else if (op.kind === 'delete_entry') {
          const existing = db
            .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
            .get(op.payload.entryId, userId) as unknown as EntryRow | undefined;
          if (!existing) {
            opStatus = 'skipped';
            opError = 'Entry not found';
          } else {
            db.prepare('DELETE FROM entries WHERE id = ? AND user_id = ?').run(existing.id, userId);
            const actionId = recordActionLog(
              db,
              userId,
              'delete_entry',
              `Удалена запись ${existing.source} (${existing.amount} ₽)`,
              [{ kind: 'restore_entry', row: existing }]
            );
            opResult = { deleted: true, id: existing.id, actionId };
          }
        } else if (op.kind === 'reopen_entry') {
          const existing = db
            .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
            .get(op.payload.entryId, userId) as unknown as EntryRow | undefined;
          if (!existing || existing.status === 'pending') {
            opStatus = 'skipped';
            opError = !existing ? 'Entry not found' : 'Entry is already pending';
          } else {
            db.prepare(
              `
              UPDATE entries
              SET status = 'pending', paid_amount = 0, received_at = NULL
              WHERE id = ? AND user_id = ?
              `
            ).run(existing.id, userId);
            const actionId = recordActionLog(
              db,
              userId,
              'reopen_entry',
              `Возвращено в ожидание ${existing.sender ?? existing.source} (${existing.amount} ₽)`,
              [{ kind: 'restore_entry', row: existing }]
            );
            const updated = db
              .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
              .get(existing.id, userId) as unknown as EntryRow;
            opResult = { entry: normalizeEntry(updated, today), actionId };
          }
        } else if (op.kind === 'toggle_expense_paid') {
          const expense = db
            .prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ? AND active = 1')
            .get(op.payload.expenseId, userId) as unknown as ExpenseRow | undefined;

          if (!expense) {
            opStatus = 'skipped';
            opError = 'Expense not found';
          } else {
            const existingPay = db
              .prepare('SELECT id, paid_at FROM expense_payments WHERE expense_id = ? AND month = ?')
              .get(expense.id, op.payload.month) as { id: string; paid_at: string } | undefined;

            const shouldBePaid =
              op.payload.targetPaid !== undefined ? op.payload.targetPaid : !existingPay;

            if (shouldBePaid && !existingPay) {
              db.prepare('INSERT INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)').run(
                crypto.randomUUID(),
                expense.id,
                op.payload.month,
                today
              );
              recordActionLog(db, userId, 'mark_expense_paid', `Оплачен расходник ${expense.name} (${op.payload.month})`, [
                { kind: 'delete_expense_payment', expenseId: expense.id, month: op.payload.month }
              ]);
            } else if (!shouldBePaid && existingPay) {
              db.prepare('DELETE FROM expense_payments WHERE id = ?').run(existingPay.id);
              recordActionLog(
                db,
                userId,
                'unmark_expense_paid',
                `Снята отметка оплаты ${expense.name} (${op.payload.month})`,
                [
                  {
                    kind: 'restore_expense_payment',
                    id: existingPay.id,
                    expenseId: expense.id,
                    month: op.payload.month,
                    paidAt: existingPay.paid_at
                  }
                ]
              );
            }
            opResult = { expenseId: expense.id, month: op.payload.month, paid: shouldBePaid };
          }
        } else if (op.kind === 'create_expense') {
          const id = op.payload.id ?? crypto.randomUUID();
          const existingExp = db
            .prepare('SELECT user_id FROM expenses WHERE id = ?')
            .get(id) as { user_id: string } | undefined;

          if (existingExp) {
            opStatus = 'skipped';
            opError = 'Expense ID conflict';
          } else if (countActiveExpenses(db, userId) >= quotas.expenses) {
            opStatus = 'skipped';
            opError = `Достигнут лимит расходников (${quotas.expenses})`;
          } else {
            const roundedAmount = Math.round(op.payload.amount * 100) / 100;
            const resolved = resolveNewExpenseFields(op.payload, getTodayYmd());
            db.prepare(
              `
              INSERT INTO expenses (id, user_id, name, amount, billing_day, kind, month, expense_date, active)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
              `
            ).run(
              id,
              userId,
              op.payload.name,
              roundedAmount,
              resolved.billingDay,
              resolved.kind,
              resolved.month,
              resolved.expenseDate
            );
            let paid = false;
            let paidAt: string | null = null;
            if (resolved.kind === 'one_time' && resolved.month) {
              paid = true;
              paidAt = resolved.expenseDate ?? getTodayYmd();
              db.prepare(
                'INSERT OR IGNORE INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)'
              ).run(crypto.randomUUID(), id, resolved.month, paidAt);
            }
            const actionId = recordActionLog(
              db,
              userId,
              'add_expense',
              `Добавлен расходник ${op.payload.name} (${roundedAmount} ₽)`,
              [{ kind: 'delete_expense', expenseId: id }]
            );
            opResult = {
              expense: {
                id,
                name: op.payload.name,
                amount: roundedAmount,
                billingDay: resolved.billingDay,
                kind: resolved.kind,
                month: resolved.month,
                expenseDate: resolved.expenseDate,
                paid,
                paidAt
              },
              actionId
            };
          }
        } else if (op.kind === 'update_expense') {
          const { expenseId, name, amount, kind, billingDay, month, expenseDate } = op.payload;
          const existing = db
            .prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ? AND active = 1')
            .get(expenseId, userId) as unknown as ExpenseRow | undefined;
          if (!existing) {
            opStatus = 'skipped';
            opError = 'Expense not found';
          } else {
            const nextName = name ?? existing.name;
            const nextAmount =
              amount !== undefined ? Math.round(amount * 100) / 100 : existing.amount;
            const todayNow = getTodayYmd();
            const resolved = resolveUpdatedExpenseFields(
              existing,
              { kind, billingDay, month, expenseDate },
              todayNow
            );
            db.prepare(
              `
              UPDATE expenses
              SET name = ?, amount = ?, billing_day = ?, kind = ?, month = ?, expense_date = ?
              WHERE id = ? AND user_id = ?
              `
            ).run(
              nextName,
              nextAmount,
              resolved.billingDay,
              resolved.kind,
              resolved.month,
              resolved.expenseDate,
              existing.id,
              userId
            );
            const undoSteps: UndoStep[] = [{ kind: 'restore_expense', row: existing }];
            if (resolved.kind === 'one_time' && resolved.month) {
              const oldMonth = existing.kind === 'one_time' ? existing.month : null;
              if (oldMonth && oldMonth !== resolved.month) {
                const oldPay = db
                  .prepare('SELECT id, paid_at FROM expense_payments WHERE expense_id = ? AND month = ?')
                  .get(existing.id, oldMonth) as { id: string; paid_at: string } | undefined;
                if (oldPay) {
                  db.prepare('DELETE FROM expense_payments WHERE id = ?').run(oldPay.id);
                  undoSteps.push({
                    kind: 'restore_expense_payment',
                    id: oldPay.id,
                    expenseId: existing.id,
                    month: oldMonth,
                    paidAt: oldPay.paid_at
                  });
                  const existingNewPay = db
                    .prepare('SELECT id FROM expense_payments WHERE expense_id = ? AND month = ?')
                    .get(existing.id, resolved.month) as { id: string } | undefined;
                  if (!existingNewPay) {
                    db.prepare(
                      'INSERT INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)'
                    ).run(crypto.randomUUID(), existing.id, resolved.month, resolved.expenseDate ?? todayNow);
                    undoSteps.push({
                      kind: 'delete_expense_payment',
                      expenseId: existing.id,
                      month: resolved.month
                    });
                  }
                }
              } else if (existing.kind !== 'one_time') {
                const existingPay = db
                  .prepare('SELECT id FROM expense_payments WHERE expense_id = ? AND month = ?')
                  .get(existing.id, resolved.month) as { id: string } | undefined;
                if (!existingPay) {
                  db.prepare(
                    'INSERT INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)'
                  ).run(crypto.randomUUID(), existing.id, resolved.month, resolved.expenseDate ?? todayNow);
                  undoSteps.push({
                    kind: 'delete_expense_payment',
                    expenseId: existing.id,
                    month: resolved.month
                  });
                }
              }
            }
            const actionId = recordActionLog(
              db,
              userId,
              'update_expense',
              `Обновлен расходник ${nextName}`,
              undoSteps
            );
            opResult = {
              expense: {
                id: existing.id,
                name: nextName,
                amount: nextAmount,
                billingDay: resolved.billingDay,
                kind: resolved.kind,
                month: resolved.month,
                expenseDate: resolved.expenseDate
              },
              actionId
            };
          }
        } else if (op.kind === 'delete_expense') {
          const existing = db
            .prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ? AND active = 1')
            .get(op.payload.expenseId, userId) as unknown as ExpenseRow | undefined;
          if (!existing) {
            opStatus = 'skipped';
            opError = 'Expense not found';
          } else {
            db.prepare('UPDATE expenses SET active = 0 WHERE id = ? AND user_id = ?').run(existing.id, userId);
            const actionId = recordActionLog(
              db,
              userId,
              'delete_expense',
              `Удален расходник ${existing.name} (${existing.amount} ₽)`,
              [{ kind: 'restore_expense', row: existing }]
            );
            opResult = { deleted: true, id: existing.id, actionId };
          }
        }

        const storedPayload = opStatus === 'ok' ? opResult : { skipped: true, error: opError };
        db.prepare(
          'INSERT INTO sync_receipts (client_op_id, user_id, response_json, created_at) VALUES (?, ?, ?, ?)'
        ).run(op.clientOpId, userId, JSON.stringify(storedPayload), nowIso);

        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }

      if (opStatus === 'ok') syncedCount += 1;
      results.push({
        clientOpId: op.clientOpId,
        status: opStatus,
        result: opStatus === 'ok' ? opResult : undefined,
        error: opError
      });
    }

    return c.json({
      results,
      syncedCount,
      replayedCount
    });
  });

  // ==================== Business Routes (Strictly Isolated by userId) ====================

  app.get('/api/dashboard', (c) => {
    const userId = c.get('auth').user.id;
    const today = resolveEffectiveTodayYmd(c.req.query('today'), getTodayYmd());
    const currentMonth = today.slice(0, 7);
    const rawMonth = c.req.query('month') ?? currentMonth;
    const parsedMonth = monthQuerySchema.safeParse(rawMonth);
    if (!parsedMonth.success) {
      return c.json({ error: 'Invalid month parameter. Expected YYYY-MM.' }, 400);
    }
    const month = parsedMonth.data;

    const receivedRows = db
      .prepare(
        `
        SELECT * FROM entries
        WHERE user_id = ? AND status = 'received' AND substr(COALESCE(received_at, created_at), 1, 7) = ?
        ORDER BY COALESCE(received_at, created_at) DESC, rowid DESC
        `
      )
      .all(userId, month) as unknown as EntryRow[];

    const pendingRows = db
      .prepare(
        `
        SELECT * FROM entries
        WHERE user_id = ? AND status = 'pending'
        ORDER BY
          CASE WHEN expected_at IS NOT NULL AND expected_at <= ? THEN 0 ELSE 1 END ASC,
          CASE WHEN expected_at IS NULL THEN 1 ELSE 0 END ASC,
          expected_at ASC,
          created_at ASC
        `
      )
      .all(userId, today) as unknown as EntryRow[];

    const expenseRows = db
      .prepare(
        `
        SELECT * FROM expenses
        WHERE user_id = ? AND active = 1
          AND (kind = 'recurring' OR (kind = 'one_time' AND month = ?))
        ORDER BY billing_day ASC, amount DESC
        `
      )
      .all(userId, month) as unknown as ExpenseRow[];

    const paidRows = db
      .prepare(
        `
        SELECT ep.expense_id, ep.paid_at
        FROM expense_payments ep
        JOIN expenses e ON e.id = ep.expense_id
        WHERE e.user_id = ? AND ep.month = ?
        `
      )
      .all(userId, month) as unknown as Array<{ expense_id: string; paid_at: string }>;

    const paidMap = new Map<string, string>();
    for (const p of paidRows) {
      paidMap.set(p.expense_id, p.paid_at);
    }

    const receivedEntries = receivedRows.map((row) => normalizeEntry(row, today));
    const pendingEntries = pendingRows.map((row) => normalizeEntry(row, today));

    const receivedTotal = receivedEntries.reduce((acc, item) => acc + item.amount, 0);
    const pendingTotal = pendingEntries.reduce((acc, item) => acc + item.remainingAmount, 0);

    const expenses = expenseRows.map((exp) => normalizeExpense(exp, paidMap.get(exp.id) ?? null));

    const expensesTotal = expenses.reduce((acc, item) => acc + item.amount, 0);
    const expensesPaidTotal = expenses.reduce((acc, item) => acc + (item.paid ? item.amount : 0), 0);

    const isCurrentMonth = month === currentMonth;
    const referenceDay = isCurrentMonth ? Number(today.slice(8, 10)) : 1;
    const unpaidRecurring = expenses.filter((e) => !e.paid && e.kind === 'recurring');
    const unpaidExpenses = expenses.filter((e) => !e.paid);
    const nextExpense =
      unpaidRecurring.find((e) => clampBillingDay(e.billingDay, month) >= referenceDay) ??
      unpaidRecurring[0] ??
      unpaidExpenses.find((e) => clampBillingDay(e.billingDay, month) >= referenceDay) ??
      unpaidExpenses[0] ??
      expenses[0] ??
      null;

    const rateRows = db
      .prepare(
        `
        SELECT source, hourly_rate FROM entries
        WHERE user_id = ? AND hourly_rate IS NOT NULL
        ORDER BY created_at DESC, rowid DESC
        `
      )
      .all(userId) as unknown as Array<{ source: string; hourly_rate: number }>;

    const lastHourlyRates: Record<string, number> = {};
    for (const r of rateRows) {
      if (!(r.source in lastHourlyRates)) {
        lastHourlyRates[r.source] = r.hourly_rate;
      }
    }

    const receivedMonthRows = db
      .prepare(
        `
        SELECT DISTINCT substr(COALESCE(received_at, created_at), 1, 7) AS ym
        FROM entries
        WHERE user_id = ? AND status = 'received'
        ORDER BY ym DESC
        `
      )
      .all(userId) as unknown as Array<{ ym: string }>;

    const allMonthRows = db
      .prepare(
        `
        SELECT DISTINCT substr(COALESCE(received_at, created_at), 1, 7) AS ym
        FROM entries
        WHERE user_id = ?
        ORDER BY ym DESC
        `
      )
      .all(userId) as unknown as Array<{ ym: string }>;

    const monthsWithEntriesSet = new Set<string>();
    const monthSet = new Set<string>([currentMonth, month]);
    for (const r of allMonthRows) {
      if (r.ym) monthSet.add(r.ym);
    }
    for (const r of receivedMonthRows) {
      if (r.ym) {
        monthSet.add(r.ym);
        monthsWithEntriesSet.add(r.ym);
      }
    }

    const clientRows = db
      .prepare('SELECT * FROM clients WHERE user_id = ? ORDER BY name COLLATE NOCASE ASC')
      .all(userId) as unknown as ClientRow[];
    const usageMap = getClientUsageMap(db, userId);

    return c.json({
      month,
      today,
      receivedTotal,
      pendingTotal,
      pendingCount: pendingEntries.length,
      expensesTotal,
      expensesPaidTotal,
      afterExpenses: receivedTotal - expensesTotal,
      nextExpense,
      pendingEntries,
      receivedEntries,
      expenses,
      clients: clientRows.map((row) =>
        normalizeClient(row, usageMap.get(row.id) ?? { usageCount: 0, lastUsedAt: null })
      ),
      lastHourlyRates,
      availableMonths: Array.from(monthSet).sort().reverse(),
      monthsWithEntries: Array.from(monthsWithEntriesSet).sort().reverse()
    });
  });

  // ==================== Clients CRUD ====================

  app.get('/api/clients', (c) => {
    const userId = c.get('auth').user.id;
    const q = c.req.query('q')?.trim();
    const tagFilter = c.req.query('tag')?.trim();
    const usageMap = getClientUsageMap(db, userId);

    const rows = db
      .prepare('SELECT * FROM clients WHERE user_id = ? ORDER BY name COLLATE NOCASE ASC')
      .all(userId) as unknown as ClientRow[];

    const qNorm = q ? normalizeClientKey(q) : '';
    const tagNorm = tagFilter ? normalizeClientKey(tagFilter) : '';

    const normalized = rows
      .map((row) =>
        normalizeClient(row, usageMap.get(row.id) ?? { usageCount: 0, lastUsedAt: null })
      )
      .filter((client) => {
        if (tagNorm && !client.tags.some((t) => normalizeClientKey(t) === tagNorm)) {
          return false;
        }
        if (!qNorm) return true;
        return (
          normalizeClientKey(client.name).includes(qNorm) ||
          normalizeClientKey(client.phone).includes(qNorm) ||
          normalizeClientKey(client.telegram).includes(qNorm) ||
          normalizeClientKey(client.note).includes(qNorm) ||
          client.tags.some((t) => normalizeClientKey(t).includes(qNorm))
        );
      });

    return c.json({ clients: normalized });
  });

  app.post('/api/clients', async (c) => {
    const auth = c.get('auth');
    const userId = auth.user.id;
    const quotas = getAccountQuotas(auth.user, config);
    if (countUserRows(db, 'clients', userId) >= quotas.clients) {
      return c.json({ error: `Достигнут лимит клиентов (${quotas.clients})` }, 403);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = createClientSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Проверьте данные клиента', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const id = parsed.data.id ?? crypto.randomUUID();
    const collision = db.prepare('SELECT id FROM clients WHERE id = ?').get(id) as { id: string } | undefined;
    if (collision) {
      return c.json({ error: 'Client ID already exists' }, 409);
    }

    const nowIso = new Date().toISOString();
    const name = parsed.data.name.trim();
    const phone = sanitizePhone(parsed.data.phone);
    const telegram = sanitizeTelegramHandle(parsed.data.telegram);
    const note = parsed.data.note?.trim() || null;
    const tags = normalizeClientTags(parsed.data.tags);
    const tagsJson = JSON.stringify(tags);

    db.prepare(
      `
      INSERT INTO clients (id, user_id, name, phone, telegram, note, tags_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    ).run(id, userId, name, phone, telegram, note, tagsJson, nowIso, nowIso);

    const created = db
      .prepare('SELECT * FROM clients WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as ClientRow;

    return c.json({ client: normalizeClient(created, { usageCount: 0, lastUsedAt: null }) }, 201);
  });

  app.patch('/api/clients/:id', async (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT * FROM clients WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as ClientRow | undefined;

    if (!existing) {
      return c.json({ error: 'Client not found' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = updateClientSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const nextName = parsed.data.name !== undefined ? parsed.data.name.trim() : existing.name;
    const nextPhone = parsed.data.phone !== undefined ? sanitizePhone(parsed.data.phone) : existing.phone;
    const nextTelegram =
      parsed.data.telegram !== undefined ? sanitizeTelegramHandle(parsed.data.telegram) : existing.telegram;
    const nextNote = parsed.data.note !== undefined ? parsed.data.note?.trim() || null : existing.note;
    const nextTagsJson =
      parsed.data.tags !== undefined
        ? JSON.stringify(normalizeClientTags(parsed.data.tags))
        : (existing.tags_json ?? '[]');
    const nowIso = new Date().toISOString();

    db.prepare(
      `
      UPDATE clients
      SET name = ?, phone = ?, telegram = ?, note = ?, tags_json = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
      `
    ).run(nextName, nextPhone, nextTelegram, nextNote, nextTagsJson, nowIso, id, userId);

    const updated = db
      .prepare('SELECT * FROM clients WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as ClientRow;
    const usage = getClientUsageMap(db, userId).get(id) ?? { usageCount: 0, lastUsedAt: null };

    return c.json({ client: normalizeClient(updated, usage) });
  });

  app.delete('/api/clients/:id', (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT id FROM clients WHERE id = ? AND user_id = ?')
      .get(id, userId) as { id: string } | undefined;

    if (!existing) {
      return c.json({ error: 'Client not found' }, 404);
    }

    db.exec('BEGIN');
    try {
      db.prepare('UPDATE entries SET client_id = NULL WHERE user_id = ? AND client_id = ?').run(userId, id);
      db.prepare('DELETE FROM clients WHERE id = ? AND user_id = ?').run(id, userId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return c.json({ deleted: true, id });
  });

  app.get('/api/clients/:id/entries', (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const client = db
      .prepare('SELECT * FROM clients WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as ClientRow | undefined;

    if (!client) {
      return c.json({ error: 'Client not found' }, 404);
    }

    const today = getTodayYmd();
    const rows = db
      .prepare(
        `
        SELECT * FROM entries
        WHERE user_id = ?
          AND (
            client_id = ?
            OR (client_id IS NULL AND LOWER(COALESCE(sender, '')) = LOWER(?))
          )
        ORDER BY
          CASE WHEN status = 'pending' THEN 0 ELSE 1 END ASC,
          COALESCE(received_at, created_at) DESC,
          rowid DESC
        `
      )
      .all(userId, client.id, client.name.trim()) as unknown as EntryRow[];

    const normalized = rows.map((row) => normalizeEntry(row, today));
    return c.json({
      client: normalizeClient(client),
      pendingEntries: normalized.filter((e) => e.status === 'pending'),
      receivedEntries: normalized.filter((e) => e.status === 'received')
    });
  });

  // Entries list & CRUD
  app.get('/api/entries', (c) => {
    const userId = c.get('auth').user.id;
    const status = c.req.query('status');
    const month = c.req.query('month');
    const source = c.req.query('source');
    const sender = c.req.query('sender');

    if (status && status !== 'pending' && status !== 'received') {
      return c.json({ error: 'Invalid status parameter' }, 400);
    }
    if (month) {
      const parsed = monthQuerySchema.safeParse(month);
      if (!parsed.success) {
        return c.json({ error: 'Invalid month parameter. Expected YYYY-MM.' }, 400);
      }
    }

    const clauses: string[] = ['user_id = ?'];
    const params: Array<string> = [userId];

    if (status) {
      clauses.push('status = ?');
      params.push(status);
    }
    if (month) {
      clauses.push('substr(COALESCE(received_at, created_at), 1, 7) = ?');
      params.push(month);
    }
    if (source) {
      clauses.push('LOWER(source) = LOWER(?)');
      params.push(source.trim());
    }
    if (sender) {
      clauses.push("LOWER(COALESCE(sender, '')) LIKE LOWER(?)");
      params.push(`%${sender.trim()}%`);
    }

    const rows = db
      .prepare(
        `
        SELECT * FROM entries
        WHERE ${clauses.join(' AND ')}
        ORDER BY COALESCE(received_at, created_at) DESC, rowid DESC
        `
      )
      .all(...params) as unknown as EntryRow[];

    const today = getTodayYmd();
    return c.json({ entries: rows.map((r) => normalizeEntry(r, today)) });
  });

  app.post('/api/entries', async (c) => {
    const auth = c.get('auth');
    const userId = auth.user.id;
    const idemKey = readIdempotencyKey(c);
    if (idemKey) {
      const replayed = findSyncReceipt(db, userId, idemKey);
      if (replayed) {
        c.header('X-Idempotent-Replay', '1');
        return c.json(replayed as Record<string, unknown>, 200);
      }
    }

    const quotas = getAccountQuotas(auth.user, config);
    if (countUserRows(db, 'entries', userId) >= quotas.entries) {
      return c.json({ error: `Достигнут лимит записей (${quotas.entries})` }, 403);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = createEntrySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const data = parsed.data;
    const clientCheck = verifyOwnedClientId(db, userId, data.clientId);
    if (!clientCheck.ok) {
      return c.json({ error: 'Client not found' }, 404);
    }

    const today = getTodayYmd();
    const id = data.id ?? crypto.randomUUID();
    const createdAt = data.createdAt ?? today;
    const isReceived = data.status === 'received';
    const paidAmount = isReceived ? data.amount : 0;
    const receivedAt = isReceived ? createdAt : null;
    const expectedAt = isReceived ? null : (data.expectedAt ?? null);
    const resolvedSender = data.sender ?? clientCheck.client?.name ?? null;
    const resolvedSource = (data.source?.trim() || resolvedSender || 'Оплата').slice(0, 60);

    let responsePayload: Record<string, unknown> | null = null;
    let replayedResponse: unknown | null = null;
    let idConflict = false;

    db.exec('BEGIN IMMEDIATE');
    try {
      if (idemKey) {
        const existingReceipt = findSyncReceipt(db, userId, idemKey);
        if (existingReceipt) {
          replayedResponse = existingReceipt;
          db.exec('ROLLBACK');
        }
      }

      if (!replayedResponse) {
        const collision = db.prepare('SELECT id FROM entries WHERE id = ?').get(id) as
          | { id: string }
          | undefined;
        if (collision) {
          idConflict = true;
          db.exec('ROLLBACK');
        } else {
          db.prepare(
            `
            INSERT INTO entries (
              id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
              created_at, received_at, expected_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `
          ).run(
            id,
            userId,
            clientCheck.client?.id ?? null,
            Math.round(data.amount * 100) / 100,
            Math.round(paidAmount * 100) / 100,
            data.status,
            resolvedSource,
            resolvedSender,
            data.hours ?? null,
            data.hourlyRate ?? null,
            data.note ?? null,
            createdAt,
            receivedAt,
            expectedAt
          );

          const actionId = recordActionLog(
            db,
            userId,
            'add_entry',
            `Добавлена запись ${resolvedSource} (${data.amount} ₽, ${data.status})`,
            [{ kind: 'delete_entry', entryId: id }]
          );
          const created = db
            .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
            .get(id, userId) as unknown as EntryRow;
          responsePayload = { entry: normalizeEntry(created, today), actionId };
          if (idemKey) {
            saveSyncReceipt(db, userId, idemKey, responsePayload);
          }
          db.exec('COMMIT');
        }
      }
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    if (replayedResponse) {
      c.header('X-Idempotent-Replay', '1');
      return c.json(replayedResponse as Record<string, unknown>, 200);
    }
    if (idConflict) {
      return c.json({ error: 'Entry ID already exists' }, 409);
    }

    return c.json(responsePayload!, 201);
  });

  app.patch('/api/entries/:id', async (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as EntryRow | undefined;

    if (!existing) {
      return c.json({ error: 'Entry not found' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = updateEntrySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const data = parsed.data;
    let nextClientId = existing.client_id ?? null;
    if (data.clientId !== undefined) {
      const clientCheck = verifyOwnedClientId(db, userId, data.clientId);
      if (!clientCheck.ok) {
        return c.json({ error: 'Client not found' }, 404);
      }
      nextClientId = clientCheck.client?.id ?? null;
    }

    const nextAmount = data.amount !== undefined ? Math.round(data.amount * 100) / 100 : existing.amount;
    if (
      existing.status === 'pending' &&
      existing.paid_amount > 0 &&
      nextAmount <= existing.paid_amount + 0.001
    ) {
      return c.json(
        { error: `Сумма должна быть больше уже внесенной части (${existing.paid_amount} ₽)` },
        400
      );
    }

    const nextPaid = existing.status === 'received' ? nextAmount : Math.min(existing.paid_amount, nextAmount);
    const nextReceivedAt =
      existing.status === 'received' ? (data.receivedAt ?? existing.received_at) : null;
    const nextExpectedAt =
      existing.status === 'pending'
        ? (data.expectedAt !== undefined ? data.expectedAt : existing.expected_at)
        : null;

    let actionId = '';
    db.exec('BEGIN');
    try {
      db.prepare(
        `
        UPDATE entries
        SET client_id = ?, amount = ?, paid_amount = ?, source = ?, sender = ?, hours = ?, hourly_rate = ?,
            note = ?, created_at = ?, received_at = ?, expected_at = ?
        WHERE id = ? AND user_id = ?
        `
      ).run(
        nextClientId,
        nextAmount,
        nextPaid,
        data.source ?? existing.source,
        data.sender !== undefined ? data.sender : existing.sender,
        data.hours !== undefined ? data.hours : existing.hours,
        data.hourlyRate !== undefined ? data.hourlyRate : existing.hourly_rate,
        data.note !== undefined ? data.note : existing.note,
        data.createdAt ?? existing.created_at,
        nextReceivedAt,
        nextExpectedAt,
        id,
        userId
      );

      actionId = recordActionLog(db, userId, 'update_entry', `Обновлена запись ${data.source ?? existing.source}`, [
        { kind: 'restore_entry', row: existing }
      ]);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = db
      .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as EntryRow;

    return c.json({ entry: normalizeEntry(updated, getTodayYmd()), actionId });
  });

  app.delete('/api/entries/:id', (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as EntryRow | undefined;

    if (!existing) {
      return c.json({ error: 'Entry not found' }, 404);
    }

    let actionId = '';
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM entries WHERE id = ? AND user_id = ?').run(id, userId);
      actionId = recordActionLog(db, userId, 'delete_entry', `Удалена запись ${existing.source} (${existing.amount} ₽)`, [
        { kind: 'restore_entry', row: existing }
      ]);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return c.json({ deleted: true, id, actionId });
  });

  app.post('/api/entries/:id/receive', async (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const idemKey = readIdempotencyKey(c);
    if (idemKey) {
      const replayed = findSyncReceipt(db, userId, idemKey);
      if (replayed) {
        c.header('X-Idempotent-Replay', '1');
        return c.json(replayed as Record<string, unknown>, 200);
      }
    }

    let body: unknown = {};
    const rawText = await c.req.text();
    if (rawText.trim().length > 0) {
      try {
        body = JSON.parse(rawText);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const parsed = receiveEntrySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const today = getTodayYmd();
    const receivedAt = parsed.data.receivedAt ?? today;

    let responsePayload: Record<string, unknown> | null = null;
    let replayedResponse: unknown | null = null;
    let errorResp: { status: 400 | 404 | 409; message: string } | null = null;

    db.exec('BEGIN IMMEDIATE');
    try {
      if (idemKey) {
        const existingReceipt = findSyncReceipt(db, userId, idemKey);
        if (existingReceipt) {
          replayedResponse = existingReceipt;
          db.exec('ROLLBACK');
        }
      }

      if (!replayedResponse) {
        const existing = db
          .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
          .get(id, userId) as unknown as EntryRow | undefined;

        if (!existing) {
          errorResp = { status: 404, message: 'Entry not found' };
          db.exec('ROLLBACK');
        } else if (existing.status === 'received') {
          errorResp = { status: 409, message: 'Entry already marked as received' };
          db.exec('ROLLBACK');
        } else {
          const remaining = Math.max(0, Math.round((existing.amount - existing.paid_amount) * 100) / 100);
          const payNow = parsed.data.paidAmount ?? remaining;

          if (payNow <= 0 || payNow > remaining + 0.001) {
            errorResp = {
              status: 400,
              message: 'Paid amount must be between 1 and remaining balance'
            };
            db.exec('ROLLBACK');
          } else {
            const nextPaid = Math.min(
              existing.amount,
              Math.round((existing.paid_amount + payNow) * 100) / 100
            );
            const fullyPaid = nextPaid >= existing.amount - 0.001;
            const undoSteps: UndoStep[] = [{ kind: 'restore_entry', row: existing }];

            if (fullyPaid) {
              const finalAmount = existing.paid_amount > 0 ? remaining : existing.amount;
              db.prepare(
                `
                UPDATE entries
                SET amount = ?, paid_amount = ?, status = 'received', received_at = ?
                WHERE id = ? AND user_id = ?
                `
              ).run(finalAmount, finalAmount, receivedAt, id, userId);
            } else {
              const chunkId = crypto.randomUUID();
              db.prepare(
                `
                UPDATE entries
                SET paid_amount = ?
                WHERE id = ? AND user_id = ?
                `
              ).run(nextPaid, id, userId);

              db.prepare(
                `
                INSERT INTO entries (
                  id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
                  created_at, received_at, expected_at
                ) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, NULL, NULL, ?, ?, ?, NULL)
                `
              ).run(
                chunkId,
                userId,
                existing.client_id ?? null,
                Math.round(payNow * 100) / 100,
                Math.round(payNow * 100) / 100,
                existing.source,
                existing.sender,
                existing.note ? `Частичный платеж: ${existing.note}` : 'Частичный платеж',
                receivedAt,
                receivedAt
              );
              undoSteps.push({ kind: 'delete_entry', entryId: chunkId });
            }

            const actionId = recordActionLog(
              db,
              userId,
              fullyPaid ? 'mark_received' : 'partial_pay',
              `${fullyPaid ? 'Получено' : 'Частично получено'} ${existing.sender ?? existing.source}: ${payNow} ₽`,
              undoSteps
            );

            const updated = db
              .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
              .get(id, userId) as unknown as EntryRow;

            responsePayload = {
              entry: normalizeEntry(updated, today),
              actionId,
              previousState: {
                status: existing.status,
                paidAmount: existing.paid_amount,
                receivedAt: existing.received_at
              }
            };
            if (idemKey) {
              saveSyncReceipt(db, userId, idemKey, responsePayload);
            }
            db.exec('COMMIT');
          }
        }
      }
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    if (replayedResponse) {
      c.header('X-Idempotent-Replay', '1');
      return c.json(replayedResponse as Record<string, unknown>, 200);
    }
    if (errorResp) {
      return c.json({ error: errorResp.message }, errorResp.status);
    }
    return c.json(responsePayload!);
  });

  app.post('/api/entries/:id/reopen', (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as EntryRow | undefined;

    if (!existing) {
      return c.json({ error: 'Entry not found' }, 404);
    }
    if (existing.status === 'pending') {
      return c.json({ error: 'Entry is already pending' }, 409);
    }

    let actionId = '';
    db.exec('BEGIN');
    try {
      db.prepare(
        `
        UPDATE entries
        SET status = 'pending', paid_amount = 0, received_at = NULL
        WHERE id = ? AND user_id = ?
        `
      ).run(id, userId);
      actionId = recordActionLog(
        db,
        userId,
        'reopen_entry',
        `Возвращено в ожидание ${existing.sender ?? existing.source} (${existing.amount} ₽)`,
        [{ kind: 'restore_entry', row: existing }]
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = db
      .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as EntryRow;

    return c.json({ entry: normalizeEntry(updated, getTodayYmd()), actionId });
  });

  // Expenses CRUD
  app.get('/api/expenses', (c) => {
    const userId = c.get('auth').user.id;
    const rawMonth = c.req.query('month') ?? getCurrentMonthYm();
    const parsedMonth = monthQuerySchema.safeParse(rawMonth);
    if (!parsedMonth.success) {
      return c.json({ error: 'Invalid month parameter. Expected YYYY-MM.' }, 400);
    }
    const month = parsedMonth.data;

    const rows = db
      .prepare(
        `
        SELECT * FROM expenses
        WHERE user_id = ? AND active = 1
          AND (kind = 'recurring' OR (kind = 'one_time' AND month = ?))
        ORDER BY billing_day ASC, amount DESC
        `
      )
      .all(userId, month) as unknown as ExpenseRow[];

    const paidRows = db
      .prepare(
        `
        SELECT ep.expense_id, ep.paid_at
        FROM expense_payments ep
        JOIN expenses e ON e.id = ep.expense_id
        WHERE e.user_id = ? AND ep.month = ?
        `
      )
      .all(userId, month) as unknown as Array<{ expense_id: string; paid_at: string }>;
    const paidMap = new Map(paidRows.map((p) => [p.expense_id, p.paid_at]));

    return c.json({
      month,
      expenses: rows.map((exp) => normalizeExpense(exp, paidMap.get(exp.id) ?? null))
    });
  });

  app.post('/api/expenses', async (c) => {
    const auth = c.get('auth');
    const userId = auth.user.id;
    const idemKey = readIdempotencyKey(c);
    if (idemKey) {
      const replayed = findSyncReceipt(db, userId, idemKey);
      if (replayed) {
        c.header('X-Idempotent-Replay', '1');
        return c.json(replayed as Record<string, unknown>, 200);
      }
    }

    const quotas = getAccountQuotas(auth.user, config);
    if (countActiveExpenses(db, userId) >= quotas.expenses) {
      return c.json({ error: `Достигнут лимит расходников (${quotas.expenses})` }, 403);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = createExpenseSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const { name, amount } = parsed.data;
    const id = parsed.data.id ?? crypto.randomUUID();
    const roundedAmount = Math.round(amount * 100) / 100;
    const todayNow = getTodayYmd();
    const resolved = resolveNewExpenseFields(parsed.data, todayNow);

    let responsePayload: Record<string, unknown> | null = null;
    let replayedResponse: unknown | null = null;
    let idConflict = false;

    db.exec('BEGIN IMMEDIATE');
    try {
      if (idemKey) {
        const existingReceipt = findSyncReceipt(db, userId, idemKey);
        if (existingReceipt) {
          replayedResponse = existingReceipt;
          db.exec('ROLLBACK');
        }
      }

      if (!replayedResponse) {
        const collision = db.prepare('SELECT id FROM expenses WHERE id = ?').get(id) as
          | { id: string }
          | undefined;
        if (collision) {
          idConflict = true;
          db.exec('ROLLBACK');
        } else {
          db.prepare(
            `
            INSERT INTO expenses (id, user_id, name, amount, billing_day, kind, month, expense_date, active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
            `
          ).run(
            id,
            userId,
            name,
            roundedAmount,
            resolved.billingDay,
            resolved.kind,
            resolved.month,
            resolved.expenseDate
          );

          let paid = false;
          let paidAt: string | null = null;
          if (resolved.kind === 'one_time' && resolved.month) {
            paid = true;
            paidAt = resolved.expenseDate ?? todayNow;
            db.prepare(
              'INSERT OR IGNORE INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)'
            ).run(crypto.randomUUID(), id, resolved.month, paidAt);
          }

          const actionId = recordActionLog(
            db,
            userId,
            'add_expense',
            `Добавлен расходник ${name} (${roundedAmount} ₽)`,
            [{ kind: 'delete_expense', expenseId: id }]
          );
          responsePayload = {
            expense: {
              id,
              name,
              amount: roundedAmount,
              billingDay: resolved.billingDay,
              kind: resolved.kind,
              month: resolved.month,
              expenseDate: resolved.expenseDate,
              paid,
              paidAt
            },
            actionId
          };
          if (idemKey) {
            saveSyncReceipt(db, userId, idemKey, responsePayload);
          }
          db.exec('COMMIT');
        }
      }
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    if (replayedResponse) {
      c.header('X-Idempotent-Replay', '1');
      return c.json(replayedResponse as Record<string, unknown>, 200);
    }
    if (idConflict) {
      return c.json({ error: 'Expense ID already exists' }, 409);
    }

    return c.json(responsePayload!, 201);
  });

  app.patch('/api/expenses/:id', async (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ? AND active = 1')
      .get(id, userId) as unknown as ExpenseRow | undefined;

    if (!existing) {
      return c.json({ error: 'Expense not found' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = updateExpenseSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const nextName = parsed.data.name ?? existing.name;
    const nextAmount =
      parsed.data.amount !== undefined ? Math.round(parsed.data.amount * 100) / 100 : existing.amount;
    const todayNow = getTodayYmd();
    const resolved = resolveUpdatedExpenseFields(existing, parsed.data, todayNow);

    let actionId = '';
    db.exec('BEGIN');
    try {
      db.prepare(
        `
        UPDATE expenses
        SET name = ?, amount = ?, billing_day = ?, kind = ?, month = ?, expense_date = ?
        WHERE id = ? AND user_id = ?
        `
      ).run(
        nextName,
        nextAmount,
        resolved.billingDay,
        resolved.kind,
        resolved.month,
        resolved.expenseDate,
        id,
        userId
      );

      const undoSteps: UndoStep[] = [{ kind: 'restore_expense', row: existing }];
      if (resolved.kind === 'one_time' && resolved.month) {
        const oldMonth = existing.kind === 'one_time' ? existing.month : null;
        if (oldMonth && oldMonth !== resolved.month) {
          const oldPay = db
            .prepare('SELECT id, paid_at FROM expense_payments WHERE expense_id = ? AND month = ?')
            .get(id, oldMonth) as { id: string; paid_at: string } | undefined;
          if (oldPay) {
            db.prepare('DELETE FROM expense_payments WHERE id = ?').run(oldPay.id);
            undoSteps.push({
              kind: 'restore_expense_payment',
              id: oldPay.id,
              expenseId: id,
              month: oldMonth,
              paidAt: oldPay.paid_at
            });
            const existingNewPay = db
              .prepare('SELECT id FROM expense_payments WHERE expense_id = ? AND month = ?')
              .get(id, resolved.month) as { id: string } | undefined;
            if (!existingNewPay) {
              db.prepare(
                'INSERT INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)'
              ).run(crypto.randomUUID(), id, resolved.month, resolved.expenseDate ?? todayNow);
              undoSteps.push({
                kind: 'delete_expense_payment',
                expenseId: id,
                month: resolved.month
              });
            }
          }
        } else if (existing.kind !== 'one_time') {
          const existingPay = db
            .prepare('SELECT id FROM expense_payments WHERE expense_id = ? AND month = ?')
            .get(id, resolved.month) as { id: string } | undefined;
          if (!existingPay) {
            db.prepare(
              'INSERT INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)'
            ).run(crypto.randomUUID(), id, resolved.month, resolved.expenseDate ?? todayNow);
            undoSteps.push({
              kind: 'delete_expense_payment',
              expenseId: id,
              month: resolved.month
            });
          }
        }
      }

      actionId = recordActionLog(db, userId, 'update_expense', `Обновлен расходник ${nextName}`, undoSteps);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return c.json({
      expense: {
        id,
        name: nextName,
        amount: nextAmount,
        billingDay: resolved.billingDay,
        kind: resolved.kind,
        month: resolved.month,
        expenseDate: resolved.expenseDate
      },
      actionId
    });
  });

  app.delete('/api/expenses/:id', (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ? AND active = 1')
      .get(id, userId) as unknown as ExpenseRow | undefined;

    if (!existing) {
      return c.json({ error: 'Expense not found' }, 404);
    }

    let actionId = '';
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE expenses SET active = 0 WHERE id = ? AND user_id = ?').run(id, userId);
      actionId = recordActionLog(
        db,
        userId,
        'delete_expense',
        `Удален расходник ${existing.name} (${existing.amount} ₽)`,
        [{ kind: 'restore_expense', row: existing }]
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return c.json({ deleted: true, id, actionId });
  });

  app.post('/api/expenses/:id/toggle-paid', async (c) => {
    const userId = c.get('auth').user.id;
    const expenseId = c.req.param('id');
    const expense = db
      .prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ? AND active = 1')
      .get(expenseId, userId) as unknown as ExpenseRow | undefined;

    if (!expense) {
      return c.json({ error: 'Expense not found' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = toggleExpensePaidSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid month' }, 400);
    }

    const month = parsed.data.month;
    const existingPayment = db
      .prepare('SELECT id, paid_at FROM expense_payments WHERE expense_id = ? AND month = ?')
      .get(expenseId, month) as { id: string; paid_at: string } | undefined;

    const shouldBePaid =
      parsed.data.targetPaid !== undefined ? parsed.data.targetPaid : !existingPayment;

    if (!shouldBePaid) {
      if (existingPayment) {
        db.exec('BEGIN');
        try {
          db.prepare('DELETE FROM expense_payments WHERE id = ?').run(existingPayment.id);
          recordActionLog(db, userId, 'unmark_expense_paid', `Снята отметка оплаты ${expense.name} (${month})`, [
            {
              kind: 'restore_expense_payment',
              id: existingPayment.id,
              expenseId,
              month,
              paidAt: existingPayment.paid_at
            }
          ]);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      }
      return c.json({ expenseId, month, paid: false });
    }

    if (!existingPayment) {
      const paymentId = crypto.randomUUID();
      const today = getTodayYmd();
      db.exec('BEGIN');
      try {
        db.prepare('INSERT INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)').run(
          paymentId,
          expenseId,
          month,
          today
        );
        recordActionLog(db, userId, 'mark_expense_paid', `Оплачен расходник ${expense.name} (${month})`, [
          { kind: 'delete_expense_payment', expenseId, month }
        ]);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
    return c.json({ expenseId, month, paid: true });
  });

  // Sender rules CRUD
  app.get('/api/sender-rules', (c) => {
    const userId = c.get('auth').user.id;
    const rows = db
      .prepare('SELECT * FROM sender_rules WHERE user_id = ? ORDER BY role ASC, sender_name ASC')
      .all(userId) as unknown as SenderRuleRow[];
    return c.json({ rules: rows.map(normalizeSenderRule) });
  });

  app.post('/api/sender-rules', async (c) => {
    const userId = c.get('auth').user.id;
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = createSenderRuleSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const { senderName, role, defaultSource } = parsed.data;
    const existing = db
      .prepare('SELECT * FROM sender_rules WHERE user_id = ? AND LOWER(sender_name) = LOWER(?)')
      .get(userId, senderName) as unknown as SenderRuleRow | undefined;

    if (existing) {
      db.prepare(
        'UPDATE sender_rules SET sender_name = ?, role = ?, default_source = ? WHERE id = ? AND user_id = ?'
      ).run(senderName, role, defaultSource ?? null, existing.id, userId);
      const updated = db
        .prepare('SELECT * FROM sender_rules WHERE id = ? AND user_id = ?')
        .get(existing.id, userId) as unknown as SenderRuleRow;
      return c.json({ rule: normalizeSenderRule(updated), updated: true });
    }

    const auth = c.get('auth');
    const quotas = getAccountQuotas(auth.user, config);
    if (countUserRows(db, 'sender_rules', userId) >= quotas.senderRules) {
      return c.json({ error: `Достигнут лимит правил (${quotas.senderRules})` }, 403);
    }

    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO sender_rules (id, user_id, sender_name, role, default_source) VALUES (?, ?, ?, ?, ?)'
    ).run(id, userId, senderName, role, defaultSource ?? null);

    const created = db
      .prepare('SELECT * FROM sender_rules WHERE id = ? AND user_id = ?')
      .get(id, userId) as unknown as SenderRuleRow;
    return c.json({ rule: normalizeSenderRule(created), updated: false }, 201);
  });

  app.delete('/api/sender-rules/:id', (c) => {
    const userId = c.get('auth').user.id;
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT id FROM sender_rules WHERE id = ? AND user_id = ?')
      .get(id, userId) as { id: string } | undefined;

    if (!existing) {
      return c.json({ error: 'Sender rule not found' }, 404);
    }

    db.prepare('DELETE FROM sender_rules WHERE id = ? AND user_id = ?').run(id, userId);
    return c.json({ deleted: true, id });
  });

  // Reconcile preview & apply
  app.post('/api/reconcile/preview', async (c) => {
    const userId = c.get('auth').user.id;
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = reconcilePreviewSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const month = parsed.data.month ?? getCurrentMonthYm();
    const pendingEntries = db
      .prepare("SELECT * FROM entries WHERE user_id = ? AND status = 'pending' ORDER BY created_at ASC")
      .all(userId) as unknown as EntryRow[];
    const expenses = db
      .prepare(
        `
        SELECT * FROM expenses
        WHERE user_id = ? AND active = 1
          AND (kind = 'recurring' OR (kind = 'one_time' AND month = ?))
        `
      )
      .all(userId, month) as unknown as ExpenseRow[];
    const senderRules = db
      .prepare('SELECT * FROM sender_rules WHERE user_id = ?')
      .all(userId) as unknown as SenderRuleRow[];
    const clients = db
      .prepare('SELECT * FROM clients WHERE user_id = ?')
      .all(userId) as unknown as ClientRow[];

    const { items, summary } = buildReconcilePreview({
      operations: parsed.data.operations,
      pendingEntries,
      expenses,
      senderRules,
      clients,
      defaultMonth: month
    });

    const proposalId = crypto.randomUUID();
    db.prepare(
      `
      INSERT INTO reconcile_proposals (id, user_id, month, items_json, status, created_at, applied_at)
      VALUES (?, ?, ?, ?, 'pending', ?, NULL)
      `
    ).run(proposalId, userId, month, JSON.stringify(items), new Date().toISOString());

    return c.json({
      proposalId,
      month,
      summary,
      items
    });
  });

  app.post('/api/reconcile/apply', async (c) => {
    const auth = c.get('auth');
    const userId = auth.user.id;
    const quotas = getAccountQuotas(auth.user, config);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = reconcileApplySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors }, 400);
    }

    const today = getTodayYmd();
    const undoSteps: UndoStep[] = [];
    const appliedResults: Array<{ type: string; summary: string; targetId: string }> = [];

    const executeAction = (action: {
      type: 'mark_received' | 'partial_pay' | 'add_received' | 'add_pending' | 'mark_expense_paid';
      entryId?: string;
      expenseId?: string;
      clientId?: string | null;
      phone?: string | null;
      telegram?: string | null;
      paidAmount?: number;
      amount?: number;
      source?: string;
      sender?: string | null;
      note?: string | null;
      receivedAt?: string;
      createdAt?: string;
      expectedAt?: string | null;
      month?: string;
      paidAt?: string;
    }) => {
      if (action.type === 'mark_received' && action.entryId) {
        const existing = db
          .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
          .get(action.entryId, userId) as unknown as EntryRow | undefined;
        if (!existing || existing.status === 'received') return;

        const remaining = Math.max(0, Math.round((existing.amount - existing.paid_amount) * 100) / 100);
        const finalAmount = existing.paid_amount > 0 ? remaining : existing.amount;
        undoSteps.push({ kind: 'restore_entry', row: existing });
        db.prepare(
          `
          UPDATE entries
          SET amount = ?, paid_amount = ?, status = 'received', received_at = ?
          WHERE id = ? AND user_id = ?
          `
        ).run(finalAmount, finalAmount, action.receivedAt ?? today, existing.id, userId);
        appliedResults.push({
          type: 'mark_received',
          targetId: existing.id,
          summary: `Закрыто ожидание ${existing.sender ?? existing.source} (${finalAmount} ₽)`
        });
      } else if (action.type === 'partial_pay' && action.entryId && action.paidAmount) {
        const existing = db
          .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?')
          .get(action.entryId, userId) as unknown as EntryRow | undefined;
        if (!existing || existing.status === 'received') return;

        const remaining = Math.max(0, Math.round((existing.amount - existing.paid_amount) * 100) / 100);
        const payNow = Math.min(remaining, Math.round(action.paidAmount * 100) / 100);
        if (payNow <= 0) return;

        undoSteps.push({ kind: 'restore_entry', row: existing });
        const nextPaid = Math.round((existing.paid_amount + payNow) * 100) / 100;
        const receivedAt = action.receivedAt ?? today;

        if (nextPaid >= existing.amount - 0.001) {
          const finalAmount = existing.paid_amount > 0 ? remaining : existing.amount;
          db.prepare(
            `
            UPDATE entries
            SET amount = ?, paid_amount = ?, status = 'received', received_at = ?
            WHERE id = ? AND user_id = ?
            `
          ).run(finalAmount, finalAmount, receivedAt, existing.id, userId);
        } else {
          const chunkId = crypto.randomUUID();
          db.prepare('UPDATE entries SET paid_amount = ? WHERE id = ? AND user_id = ?').run(
            nextPaid,
            existing.id,
            userId
          );
          db.prepare(
            `
            INSERT INTO entries (
              id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
              created_at, received_at, expected_at
            ) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, NULL, NULL, ?, ?, ?, NULL)
            `
          ).run(
            chunkId,
            userId,
            existing.client_id ?? null,
            payNow,
            payNow,
            existing.source,
            existing.sender,
            existing.note ? `Частичный платеж: ${existing.note}` : 'Частичный платеж (сверка)',
            receivedAt,
            receivedAt
          );
          undoSteps.push({ kind: 'delete_entry', entryId: chunkId });
        }

        appliedResults.push({
          type: 'partial_pay',
          targetId: existing.id,
          summary: `Частичная оплата ${existing.sender ?? existing.source}: +${payNow} ₽`
        });
      } else if (action.type === 'add_received' && action.amount && action.source) {
        if (countUserRows(db, 'entries', userId) >= quotas.entries) return;
        const id = crypto.randomUUID();
        const amt = Math.round(action.amount * 100) / 100;
        const receivedAt = action.receivedAt ?? today;
        const verified = verifyOwnedClientId(db, userId, action.clientId);
        const linkedClientId =
          (verified.ok && verified.client?.id) ||
          upsertClientFromContacts(db, userId, {
            name: action.sender,
            phone: action.phone,
            telegram: action.telegram,
            maxClients: quotas.clients
          });
        db.prepare(
          `
          INSERT INTO entries (
            id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
            created_at, received_at, expected_at
          ) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, NULL, NULL, ?, ?, ?, NULL)
          `
        ).run(
          id,
          userId,
          linkedClientId,
          amt,
          amt,
          action.source,
          action.sender ?? null,
          action.note ?? null,
          receivedAt,
          receivedAt
        );
        undoSteps.push({ kind: 'delete_entry', entryId: id });
        appliedResults.push({
          type: 'add_received',
          targetId: id,
          summary: `Добавлен доход ${action.source} (+${amt} ₽)`
        });
      } else if (action.type === 'add_pending' && action.amount && action.source) {
        if (countUserRows(db, 'entries', userId) >= quotas.entries) return;
        const id = crypto.randomUUID();
        const amt = Math.round(action.amount * 100) / 100;
        const verified = verifyOwnedClientId(db, userId, action.clientId);
        const linkedClientId =
          (verified.ok && verified.client?.id) ||
          upsertClientFromContacts(db, userId, {
            name: action.sender,
            phone: action.phone,
            telegram: action.telegram,
            maxClients: quotas.clients
          });
        db.prepare(
          `
          INSERT INTO entries (
            id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
            created_at, received_at, expected_at
          ) VALUES (?, ?, ?, ?, 0, 'pending', ?, ?, NULL, NULL, ?, ?, NULL, ?)
          `
        ).run(
          id,
          userId,
          linkedClientId,
          amt,
          action.source,
          action.sender ?? null,
          action.note ?? null,
          action.createdAt ?? today,
          action.expectedAt ?? null
        );
        undoSteps.push({ kind: 'delete_entry', entryId: id });
        appliedResults.push({
          type: 'add_pending',
          targetId: id,
          summary: `Добавлено ожидание ${action.source} (${amt} ₽)`
        });
      } else if (action.type === 'mark_expense_paid' && action.expenseId && action.month) {
        const exp = db
          .prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ? AND active = 1')
          .get(action.expenseId, userId) as unknown as ExpenseRow | undefined;
        if (!exp) return;

        const existingPay = db
          .prepare('SELECT id FROM expense_payments WHERE expense_id = ? AND month = ?')
          .get(exp.id, action.month) as { id: string } | undefined;
        if (existingPay) return;

        db.prepare(
          'INSERT INTO expense_payments (id, expense_id, month, paid_at) VALUES (?, ?, ?, ?)'
        ).run(crypto.randomUUID(), exp.id, action.month, action.paidAt ?? today);
        undoSteps.push({ kind: 'delete_expense_payment', expenseId: exp.id, month: action.month });
        appliedResults.push({
          type: 'mark_expense_paid',
          targetId: exp.id,
          summary: `Расходник "${exp.name}" отмечен оплаченным за ${action.month}`
        });
      }
    };

    let proposal: ReconcileProposalRow | undefined;
    if (parsed.data.proposalId) {
      proposal = db
        .prepare('SELECT * FROM reconcile_proposals WHERE id = ? AND user_id = ?')
        .get(parsed.data.proposalId, userId) as unknown as ReconcileProposalRow | undefined;
      if (!proposal) {
        return c.json({ error: 'Proposal not found' }, 404);
      }
      if (proposal.status === 'applied') {
        return c.json({ error: 'Proposal already applied' }, 409);
      }
    }

    let actionId: string | null = null;
    db.exec('BEGIN');
    try {
      if (proposal) {
        const items = JSON.parse(proposal.items_json) as ReconcilePreviewItem[];
        const allowSet = parsed.data.approvedItemIds ? new Set(parsed.data.approvedItemIds) : null;

        for (const item of items) {
          if (allowSet && !allowSet.has(item.itemId)) continue;
          if (item.proposedAction === 'mark_received' && item.matchedEntryId) {
            executeAction({
              type: 'mark_received',
              entryId: item.matchedEntryId,
              receivedAt: item.date
            });
          } else if (item.proposedAction === 'partial_pay' && item.matchedEntryId) {
            executeAction({
              type: 'partial_pay',
              entryId: item.matchedEntryId,
              paidAmount: item.netAmount,
              receivedAt: item.date
            });
          } else if (item.proposedAction === 'add_received' || (allowSet && item.proposedAction === 'review')) {
            if (item.netAmount > 0) {
              executeAction({
                type: 'add_received',
                amount: item.netAmount,
                source: item.source ?? 'Другое',
                sender: item.sender,
                clientId: item.matchedClientId ?? null,
                phone: item.phone ?? null,
                telegram: item.telegram ?? null,
                note: item.note,
                receivedAt: item.date
              });
            }
          } else if (item.proposedAction === 'mark_expense_paid' && item.matchedExpenseId) {
            executeAction({
              type: 'mark_expense_paid',
              expenseId: item.matchedExpenseId,
              month: item.month,
              paidAt: item.date
            });
          }
        }

        db.prepare(
          "UPDATE reconcile_proposals SET status = 'applied', applied_at = ? WHERE id = ? AND user_id = ?"
        ).run(new Date().toISOString(), proposal.id, userId);
      }

      if (parsed.data.actions) {
        for (const act of parsed.data.actions) {
          executeAction(act);
        }
      }

      if (undoSteps.length > 0) {
        actionId = recordActionLog(
          db,
          userId,
          'reconcile_batch',
          `Пакетная сверка: применено ${appliedResults.length} операций`,
          undoSteps
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return c.json({
      appliedCount: appliedResults.length,
      actionId,
      applied: appliedResults
    });
  });

  // Action history & Undo
  app.get('/api/actions', (c) => {
    const userId = c.get('auth').user.id;
    const limitRaw = Number(c.req.query('limit') ?? '20');
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.floor(limitRaw)), 100) : 20;

    const rows = db
      .prepare(
        `
        SELECT id, action_type, summary, created_at, undone_at
        FROM action_log
        WHERE user_id = ?
        ORDER BY created_at DESC, rowid DESC
        LIMIT ?
        `
      )
      .all(userId, limit) as unknown as Array<Omit<ActionLogRow, 'user_id' | 'payload_json'>>;

    return c.json({
      actions: rows.map((r) => ({
        id: r.id,
        actionType: r.action_type,
        summary: r.summary,
        createdAt: r.created_at,
        undoneAt: r.undone_at
      }))
    });
  });

  app.post('/api/undo', async (c) => {
    const userId = c.get('auth').user.id;
    let body: unknown = {};
    const rawText = await c.req.text();
    if (rawText.trim().length > 0) {
      try {
        body = JSON.parse(rawText);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const parsed = undoSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed' }, 400);
    }

    const row = parsed.data.actionId
      ? (db
          .prepare('SELECT * FROM action_log WHERE id = ? AND user_id = ?')
          .get(parsed.data.actionId, userId) as unknown as ActionLogRow | undefined)
      : (db
          .prepare(
            `
            SELECT * FROM action_log
            WHERE user_id = ? AND undone_at IS NULL
            ORDER BY created_at DESC, rowid DESC
            LIMIT 1
            `
          )
          .get(userId) as unknown as ActionLogRow | undefined);

    if (!row) {
      return c.json({ error: 'No undoable action found' }, 404);
    }
    if (row.undone_at) {
      return c.json({ error: 'Action already undone' }, 409);
    }

    const payload = JSON.parse(row.payload_json) as { steps: UndoStep[] };
    const undoneAt = new Date().toISOString();

    db.exec('BEGIN');
    try {
      applyUndoSteps(db, userId, payload.steps);
      db.prepare('UPDATE action_log SET undone_at = ? WHERE id = ? AND user_id = ?').run(undoneAt, row.id, userId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return c.json({
      undone: true,
      actionId: row.id,
      actionType: row.action_type,
      summary: row.summary,
      undoneAt
    });
  });

  // Public Store-Compliance Pages (/privacy and /delete-account - always 200 OK without auth)
  const PUBLIC_PAGE_HEADERS = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer'
  };

  app.get('/privacy', (c) => {
    return c.body(renderPrivacyPageHtml(), 200, PUBLIC_PAGE_HEADERS);
  });

  app.get('/privacy/', (c) => {
    return c.body(renderPrivacyPageHtml(), 200, PUBLIC_PAGE_HEADERS);
  });

  app.get('/delete-account', (c) => {
    return c.body(renderDeleteAccountPageHtml(), 200, PUBLIC_PAGE_HEADERS);
  });

  app.get('/delete-account/', (c) => {
    return c.body(renderDeleteAccountPageHtml(), 200, PUBLIC_PAGE_HEADERS);
  });

  // Legacy intermediate Telegram browser bridge removed in v0.9.2 (Variant 1A uses bot deep-link)
  app.get('/auth/telegram/app', (c) => c.redirect('/', 302));
  app.get('/auth/telegram/app/callback', (c) => c.redirect('/', 302));

  // Optional built SPA static hosting (ideal for single-process VPS deploy)
  const resolvedStaticDir =
    options.staticDir !== undefined
      ? options.staticDir
      : fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))
        ? path.resolve(process.cwd(), 'dist')
        : null;

  if (resolvedStaticDir) {
    const rootDir = path.resolve(resolvedStaticDir);
    const indexPath = path.join(rootDir, 'index.html');

    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'Not found' }, 404);
      }

      let reqPath = '/';
      try {
        reqPath = decodeURIComponent(c.req.path);
      } catch {
        return c.text('Bad Request', 400);
      }

      if (reqPath.includes('\0') || reqPath.split('/').some((seg) => seg.startsWith('.') && seg !== '.')) {
        return c.text('Not Found', 404);
      }

      const relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const candidate = path.resolve(rootDir, relPath);
      const insideRoot = candidate === rootDir || candidate.startsWith(`${rootDir}${path.sep}`);

      let filePath = indexPath;
      if (insideRoot && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        filePath = candidate;
      } else if (path.extname(relPath)) {
        return c.text('Not Found', 404);
      }

      if (!fs.existsSync(filePath)) {
        return c.text('Not Found', 404);
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const isImmutableAsset = filePath.startsWith(path.join(rootDir, 'assets') + path.sep);
      const cacheControl = isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache';

      const data = fs.readFileSync(filePath);
      return c.body(data, 200, {
        'Content-Type': contentType,
        'Cache-Control': cacheControl,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      });
    });
  }

  app.onError((_err, c) => {
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}

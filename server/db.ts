import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { EntitlementsSource, UserPlan } from './entitlements.js';

export const DEFAULT_USER_ID = 'default_user';

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role: 'owner' | 'user';
  plan: UserPlan;
  plan_expires_at: string | null;
  entitlements_source: EntitlementsSource;
  created_at: string;
  last_login_at: string | null;
}

export interface SessionRow {
  id: string;
  token_hash: string;
  user_id: string;
  expires_at: string;
  created_at: string;
  user_agent: string | null;
  revoked_at: string | null;
}

export interface WebAuthnCredentialRow {
  id: string;
  user_id: string;
  public_key: string;
  counter: number;
  transports_json: string;
  device_label: string;
  created_at: string;
  last_used_at: string | null;
}

export interface WebAuthnChallengeRow {
  id: string;
  user_id: string | null;
  challenge: string;
  kind: 'register' | 'login';
  expires_at: string;
  used_at: string | null;
}

export interface InviteCodeRow {
  id: string;
  code_hash: string;
  label: string;
  created_by: string;
  max_uses: number;
  uses_count: number;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

export interface LicenseKeyRow {
  id: string;
  code_hash: string;
  label: string;
  plan: 'pro' | 'owner_lifetime';
  duration_days: number | null;
  source: EntitlementsSource;
  created_by: string;
  redeemed_by: string | null;
  redeemed_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface TelemetryDailyRow {
  day: string;
  event: string;
  app_version: string;
  platform: string;
  count: number;
}

export interface ApiTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface SyncReceiptRow {
  client_op_id: string;
  user_id: string;
  response_json: string;
  created_at: string;
}

export interface TelegramIdentityRow {
  telegram_id: string;
  user_id: string;
  telegram_username: string | null;
  first_name: string | null;
  tg_chat_id: string | null;
  linked_at: string;
  notifications_enabled: number;
}

export type TelegramBotChallengeMode = 'login' | 'link';
export type TelegramBotChallengeStatus = 'pending' | 'confirmed' | 'cancelled' | 'consumed';

export interface TelegramBotAuthChallengeRow {
  id: string;
  challenge_hash: string;
  state_token: string;
  mode: TelegramBotChallengeMode;
  user_id: string | null;
  invite_code: string | null;
  device_label: string;
  pkce_challenge: string;
  status: TelegramBotChallengeStatus;
  tg_user_id: string | null;
  tg_username: string | null;
  tg_first_name: string | null;
  tg_chat_id: string | null;
  expires_at: string;
  created_at: string;
}

export interface TelegramAuthNonceRow {
  hash: string;
  expires_at: string;
}

export type NotificationChannel = 'app' | 'telegram' | 'both' | 'off';

export interface UserNotificationPrefsRow {
  user_id: string;
  channel: NotificationChannel;
  reminder_time: string;
  debtors_enabled: number;
  expenses_enabled: number;
  updated_at: string;
}

export interface ClientRow {
  id: string;
  user_id: string;
  name: string;
  phone: string | null;
  telegram: string | null;
  note: string | null;
  tags_json?: string | null;
  created_at: string;
  updated_at: string;
}

export interface EntryRow {
  id: string;
  user_id: string;
  client_id: string | null;
  amount: number;
  paid_amount: number;
  status: 'pending' | 'received';
  source: string;
  sender: string | null;
  hours: number | null;
  hourly_rate: number | null;
  note: string | null;
  created_at: string;
  received_at: string | null;
  expected_at: string | null;
}

export type ExpenseKind = 'recurring' | 'one_time';

export interface ExpenseRow {
  id: string;
  user_id: string;
  name: string;
  amount: number;
  billing_day: number;
  kind: ExpenseKind;
  month: string | null;
  expense_date: string | null;
  active: number;
}

export interface SenderRuleRow {
  id: string;
  user_id: string;
  sender_name: string;
  role: 'work' | 'personal' | 'colleague_split' | 'ignore';
  default_source: string | null;
}

export interface ActionLogRow {
  id: string;
  user_id: string;
  action_type: string;
  summary: string;
  payload_json: string;
  created_at: string;
  undone_at: string | null;
}

export interface ReconcileProposalRow {
  id: string;
  user_id: string;
  month: string;
  items_json: string;
  status: 'pending' | 'applied' | 'expired';
  created_at: string;
  applied_at: string | null;
}

export interface CreateDatabaseOptions {
  seedDemoData?: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDateYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatMonthYm(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function addDays(base: Date, delta: number): string {
  const next = new Date(base);
  next.setDate(next.getDate() + delta);
  return formatDateYmd(next);
}

function monthDayDate(year: number, monthIndexZero: number, day: number): string {
  const maxDay = new Date(year, monthIndexZero + 1, 0).getDate();
  const safeDay = Math.min(Math.max(1, day), maxDay);
  return `${year}-${pad2(monthIndexZero + 1)}-${pad2(safeDay)}`;
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
  return cols.some((col) => col.name === column);
}

function runAdditiveMigrations(db: DatabaseSync): void {
  // v0.8.0: clients table + nullable client_id on entries
  if (!hasColumn(db, 'entries', 'client_id')) {
    db.exec('ALTER TABLE entries ADD COLUMN client_id TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_entries_user_client ON entries (user_id, client_id);');

  // v0.8.0: Open-Core plan entitlements on users
  if (!hasColumn(db, 'users', 'plan')) {
    db.exec("ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';");
  }
  if (!hasColumn(db, 'users', 'plan_expires_at')) {
    db.exec('ALTER TABLE users ADD COLUMN plan_expires_at TEXT;');
  }
  if (!hasColumn(db, 'users', 'entitlements_source')) {
    db.exec("ALTER TABLE users ADD COLUMN entitlements_source TEXT NOT NULL DEFAULT 'free';");
  }

  // Ensure existing owner accounts always receive lifetime owner plan
  db.exec(`
    UPDATE users
    SET plan = 'owner_lifetime', plan_expires_at = NULL, entitlements_source = 'owner'
    WHERE role = 'owner' AND (plan != 'owner_lifetime' OR entitlements_source != 'owner');
  `);

  // v0.9.2: tg_chat_id on telegram_identities for future bot reminders
  if (!hasColumn(db, 'telegram_identities', 'tg_chat_id')) {
    db.exec('ALTER TABLE telegram_identities ADD COLUMN tg_chat_id TEXT;');
  }

  // v0.9.6: client tags_json for structured client tags (Variant A)
  if (!hasColumn(db, 'clients', 'tags_json')) {
    db.exec("ALTER TABLE clients ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';");
  }

  // v0.9.8: one-time expenses (kind, month, expense_date)
  if (!hasColumn(db, 'expenses', 'kind')) {
    db.exec(
      "ALTER TABLE expenses ADD COLUMN kind TEXT NOT NULL DEFAULT 'recurring' CHECK (kind IN ('recurring', 'one_time'));"
    );
  }
  if (!hasColumn(db, 'expenses', 'month')) {
    db.exec('ALTER TABLE expenses ADD COLUMN month TEXT;');
  }
  if (!hasColumn(db, 'expenses', 'expense_date')) {
    db.exec('ALTER TABLE expenses ADD COLUMN expense_date TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_expenses_user_kind_month ON expenses (user_id, kind, month);');
}

export function createDatabase(dbFilePath?: string, options: CreateDatabaseOptions = {}): DatabaseSync {
  const resolvedPath =
    dbFilePath ?? process.env.INCOMECHECK_DB_PATH ?? path.resolve(process.cwd(), 'data', 'incomecheck.db');

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA auto_vacuum = INCREMENTAL;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA wal_autocheckpoint = 200;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'user')),
      plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'owner_lifetime')),
      plan_expires_at TEXT,
      entitlements_source TEXT NOT NULL DEFAULT 'free',
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      user_agent TEXT,
      revoked_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

    CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      transports_json TEXT NOT NULL DEFAULT '[]',
      device_label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_webauthn_creds_user ON webauthn_credentials (user_id);

    CREATE TABLE IF NOT EXISTS webauthn_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      challenge TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('register', 'login')),
      expires_at TEXT NOT NULL,
      used_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires ON webauthn_challenges (expires_at);

    CREATE TABLE IF NOT EXISTS invite_codes (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
      uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_invite_codes_created_by ON invite_codes (created_by);

    CREATE TABLE IF NOT EXISTS license_keys (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'pro' CHECK (plan IN ('pro', 'owner_lifetime')),
      duration_days INTEGER,
      source TEXT NOT NULL DEFAULT 'manual_gift',
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      redeemed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      redeemed_at TEXT,
      expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_license_keys_created_by ON license_keys (created_by);

    CREATE TABLE IF NOT EXISTS telemetry_daily (
      day TEXT NOT NULL,
      event TEXT NOT NULL,
      app_version TEXT NOT NULL,
      platform TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, event, app_version, platform)
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_daily_day ON telemetry_daily (day DESC);

    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens (user_id);

    CREATE TABLE IF NOT EXISTS sync_receipts (
      client_op_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, client_op_id)
    );

    CREATE INDEX IF NOT EXISTS idx_sync_receipts_created ON sync_receipts (created_at);

    CREATE TABLE IF NOT EXISTS telegram_identities (
      telegram_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      telegram_username TEXT,
      first_name TEXT,
      tg_chat_id TEXT,
      linked_at TEXT NOT NULL,
      notifications_enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_telegram_identities_user ON telegram_identities (user_id);

    CREATE TABLE IF NOT EXISTS telegram_auth_nonces (
      hash TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_telegram_auth_nonces_expires ON telegram_auth_nonces (expires_at);

    CREATE TABLE IF NOT EXISTS telegram_bot_auth_challenges (
      id TEXT PRIMARY KEY,
      challenge_hash TEXT NOT NULL UNIQUE,
      state_token TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('login', 'link')),
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      invite_code TEXT,
      device_label TEXT NOT NULL,
      pkce_challenge TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled', 'consumed')),
      tg_user_id TEXT,
      tg_username TEXT,
      tg_first_name TEXT,
      tg_chat_id TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tg_bot_challenges_expires ON telegram_bot_auth_challenges (expires_at);
    CREATE INDEX IF NOT EXISTS idx_tg_bot_challenges_user ON telegram_bot_auth_challenges (user_id);

    CREATE TABLE IF NOT EXISTS user_notification_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL DEFAULT 'app' CHECK (channel IN ('app', 'telegram', 'both', 'off')),
      reminder_time TEXT NOT NULL DEFAULT '09:00',
      debtors_enabled INTEGER NOT NULL DEFAULT 1,
      expenses_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clients (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      telegram TEXT,
      note TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_clients_user_name ON clients (user_id, name COLLATE NOCASE);

    CREATE TABLE IF NOT EXISTS entries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      client_id TEXT,
      amount REAL NOT NULL CHECK (amount > 0),
      paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
      status TEXT NOT NULL CHECK (status IN ('pending', 'received')),
      source TEXT NOT NULL,
      sender TEXT,
      hours REAL,
      hourly_rate REAL,
      note TEXT,
      created_at TEXT NOT NULL,
      received_at TEXT,
      expected_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_entries_user_status ON entries (user_id, status);
    CREATE INDEX IF NOT EXISTS idx_entries_user_received ON entries (user_id, received_at);

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      billing_day INTEGER NOT NULL CHECK (billing_day >= 1 AND billing_day <= 31),
      kind TEXT NOT NULL DEFAULT 'recurring' CHECK (kind IN ('recurring', 'one_time')),
      month TEXT,
      expense_date TEXT,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_expenses_user_active ON expenses (user_id, active);

    CREATE TABLE IF NOT EXISTS expense_payments (
      id TEXT PRIMARY KEY,
      expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      paid_at TEXT NOT NULL,
      UNIQUE (expense_id, month)
    );

    CREATE TABLE IF NOT EXISTS sender_rules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('work', 'personal', 'colleague_split', 'ignore')),
      default_source TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sender_rules_user ON sender_rules (user_id, sender_name);

    CREATE TABLE IF NOT EXISTS action_log (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      undone_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_action_log_user_created ON action_log (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS reconcile_proposals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      month TEXT NOT NULL,
      items_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'expired')),
      created_at TEXT NOT NULL,
      applied_at TEXT
    );
  `);

  runAdditiveMigrations(db);

  const shouldSeed =
    options.seedDemoData === true ||
    process.env.INCOMECHECK_SEED_DEMO === '1' ||
    process.env.INCOMECHECK_SEED_DEMO === 'true';

  if (shouldSeed) {
    seedInitialData(db);
  }

  cleanupExpiredAuthData(db);
  return db;
}

export function cleanupExpiredAuthData(db: DatabaseSync): {
  sessionsRemoved: number;
  challengesRemoved: number;
  receiptsRemoved: number;
  telegramNoncesRemoved: number;
  proposalsRemoved: number;
  actionLogsRemoved: number;
} {
  const nowIso = new Date().toISOString();
  const revokedCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const receiptCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const proposalCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const actionLogCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

  const sRes = db
    .prepare('DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)')
    .run(nowIso, revokedCutoff);

  const cRes = db
    .prepare('DELETE FROM webauthn_challenges WHERE expires_at < ? OR used_at IS NOT NULL')
    .run(nowIso);

  const rRes = db.prepare('DELETE FROM sync_receipts WHERE created_at < ?').run(receiptCutoff);

  const tRes = db.prepare('DELETE FROM telegram_auth_nonces WHERE expires_at < ?').run(nowIso);

  db.prepare(
    "DELETE FROM telegram_bot_auth_challenges WHERE expires_at < ? OR (status IN ('consumed', 'cancelled') AND created_at < ?)"
  ).run(nowIso, revokedCutoff);

  const pRes = db
    .prepare('DELETE FROM reconcile_proposals WHERE created_at < ?')
    .run(proposalCutoff);

  const aRes = db
    .prepare('DELETE FROM action_log WHERE created_at < ?')
    .run(actionLogCutoff);

  try {
    db.exec('PRAGMA incremental_vacuum(100);');
  } catch {
    // ignore if db is not in incremental vacuum mode yet
  }

  return {
    sessionsRemoved: Number(sRes.changes ?? 0),
    challengesRemoved: Number(cRes.changes ?? 0),
    receiptsRemoved: Number(rRes.changes ?? 0),
    telegramNoncesRemoved: Number(tRes.changes ?? 0),
    proposalsRemoved: Number(pRes.changes ?? 0),
    actionLogsRemoved: Number(aRes.changes ?? 0)
  };
}

export function seedInitialData(db: DatabaseSync): void {
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get() as
    | { count: number }
    | undefined;
  if (userCount && userCount.count > 0) {
    return;
  }

  const countRow = db.prepare('SELECT COUNT(*) as count FROM entries WHERE user_id = ?').get(DEFAULT_USER_ID) as
    | { count: number }
    | undefined;

  if (countRow && countRow.count > 0) {
    return;
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const year = now.getFullYear();
  const monthIdx = now.getMonth();
  const prevDate = new Date(year, monthIdx - 1, 1);
  const prevYear = prevDate.getFullYear();
  const prevMonthIdx = prevDate.getMonth();
  const currentMonth = formatMonthYm(now);

  // Neutral demo clients linked to pending items
  const clientAId = crypto.randomUUID();
  const clientBId = crypto.randomUUID();
  const insertClient = db.prepare(`
    INSERT INTO clients (id, user_id, name, phone, telegram, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertClient.run(
    clientAId,
    DEFAULT_USER_ID,
    'Клиент А',
    '+7 999 000-01-01',
    'client_alpha',
    'Постоянный проект',
    nowIso,
    nowIso
  );
  insertClient.run(
    clientBId,
    DEFAULT_USER_ID,
    'Клиент Б',
    '+7 999 000-02-02',
    'client_beta',
    'Оплата по договоренности',
    nowIso,
    nowIso
  );

  const insertEntry = db.prepare(`
    INSERT INTO entries (
      id, user_id, client_id, amount, paid_amount, status, source, sender, hours, hourly_rate, note,
      created_at, received_at, expected_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedEntries: Array<Omit<EntryRow, 'id' | 'user_id'>> = [
    {
      client_id: clientAId,
      amount: 44500,
      paid_amount: 44500,
      status: 'received',
      source: 'Проект',
      sender: 'Клиент А',
      hours: null,
      hourly_rate: null,
      note: 'Этап начала месяца',
      created_at: monthDayDate(year, monthIdx, 4),
      received_at: monthDayDate(year, monthIdx, 5),
      expected_at: null
    },
    {
      client_id: null,
      amount: 7000,
      paid_amount: 7000,
      status: 'received',
      source: 'Подработка',
      sender: 'Студия Север',
      hours: 14,
      hourly_rate: 500,
      note: 'Две смены',
      created_at: monthDayDate(year, monthIdx, 9),
      received_at: monthDayDate(year, monthIdx, 10),
      expected_at: null
    },
    {
      client_id: clientAId,
      amount: 36424,
      paid_amount: 36424,
      status: 'received',
      source: 'Проект',
      sender: 'Клиент А',
      hours: null,
      hourly_rate: null,
      note: 'Основная выплата',
      created_at: monthDayDate(year, monthIdx, 15),
      received_at: monthDayDate(year, monthIdx, 16),
      expected_at: null
    },
    {
      client_id: null,
      amount: 9000,
      paid_amount: 9000,
      status: 'received',
      source: 'Подработка',
      sender: 'Студия Север',
      hours: 18,
      hourly_rate: 500,
      note: 'Вечерние смены',
      created_at: monthDayDate(year, monthIdx, 20),
      received_at: monthDayDate(year, monthIdx, 21),
      expected_at: null
    },
    {
      client_id: null,
      amount: 6000,
      paid_amount: 6000,
      status: 'received',
      source: 'Долг',
      sender: 'Клиент В',
      hours: null,
      hourly_rate: null,
      note: 'Возврат на карту',
      created_at: monthDayDate(year, monthIdx, 18),
      received_at: monthDayDate(year, monthIdx, 24),
      expected_at: null
    },
    {
      client_id: clientAId,
      amount: 52600,
      paid_amount: 52600,
      status: 'received',
      source: 'Проект',
      sender: 'Клиент А',
      hours: null,
      hourly_rate: null,
      note: 'Закрытие прошлого месяца',
      created_at: monthDayDate(prevYear, prevMonthIdx, 14),
      received_at: monthDayDate(prevYear, prevMonthIdx, 15),
      expected_at: null
    },
    {
      client_id: null,
      amount: 32000,
      paid_amount: 32000,
      status: 'received',
      source: 'Подработка',
      sender: 'Студия Север',
      hours: 64,
      hourly_rate: 500,
      note: 'Смены за месяц',
      created_at: monthDayDate(prevYear, prevMonthIdx, 26),
      received_at: monthDayDate(prevYear, prevMonthIdx, 27),
      expected_at: null
    },
    {
      client_id: clientAId,
      amount: 12000,
      paid_amount: 0,
      status: 'pending',
      source: 'Проект',
      sender: 'Клиент А',
      hours: null,
      hourly_rate: null,
      note: 'Задачи за неделю',
      created_at: addDays(now, -6),
      received_at: null,
      expected_at: addDays(now, 2)
    },
    {
      client_id: clientBId,
      amount: 5000,
      paid_amount: 0,
      status: 'pending',
      source: 'Долг',
      sender: 'Клиент Б',
      hours: null,
      hourly_rate: null,
      note: 'Вернет до пятницы',
      created_at: addDays(now, -4),
      received_at: null,
      expected_at: addDays(now, 4)
    }
  ];

  for (const row of seedEntries) {
    insertEntry.run(
      crypto.randomUUID(),
      DEFAULT_USER_ID,
      row.client_id,
      row.amount,
      row.paid_amount,
      row.status,
      row.source,
      row.sender,
      row.hours,
      row.hourly_rate,
      row.note,
      row.created_at,
      row.received_at,
      row.expected_at
    );
  }

  const insertExpense = db.prepare(`
    INSERT INTO expenses (id, user_id, name, amount, billing_day, active)
    VALUES (?, ?, ?, ?, ?, 1)
  `);
  const insertExpensePayment = db.prepare(`
    INSERT INTO expense_payments (id, expense_id, month, paid_at)
    VALUES (?, ?, ?, ?)
  `);

  const seedExpenses: Array<{ name: string; amount: number; billing_day: number; paid: boolean }> = [
    { name: 'Рабочие сервисы', amount: 10000, billing_day: 28, paid: false },
    { name: 'Хостинг', amount: 890, billing_day: 12, paid: true },
    { name: 'Связь', amount: 650, billing_day: 18, paid: true },
    { name: 'Облако', amount: 499, billing_day: 15, paid: true },
    { name: 'Мессенджер', amount: 299, billing_day: 20, paid: true },
    { name: 'Подписка Pro', amount: 250, billing_day: 22, paid: true },
    { name: 'Интернет', amount: 213, billing_day: 29, paid: false },
    { name: 'Доставка', amount: 199, billing_day: 25, paid: true }
  ];

  for (const item of seedExpenses) {
    const expenseId = crypto.randomUUID();
    insertExpense.run(expenseId, DEFAULT_USER_ID, item.name, item.amount, item.billing_day);
    if (item.paid) {
      insertExpensePayment.run(
        crypto.randomUUID(),
        expenseId,
        currentMonth,
        monthDayDate(year, monthIdx, item.billing_day)
      );
    }
  }

  const insertRule = db.prepare(`
    INSERT INTO sender_rules (id, user_id, sender_name, role, default_source)
    VALUES (?, ?, ?, ?, ?)
  `);

  const rules: Array<[string, 'work' | 'personal' | 'colleague_split' | 'ignore', string | null]> = [
    ['Клиент А', 'work', 'Проект'],
    ['Личный контакт', 'personal', null],
    ['Коллега Г.', 'colleague_split', 'Проект'],
    ['Себе в другой банк', 'ignore', null],
    ['Себе из другого банка', 'ignore', null],
    ['Между своими счетами', 'ignore', null]
  ];

  for (const [senderName, role, defaultSource] of rules) {
    insertRule.run(crypto.randomUUID(), DEFAULT_USER_ID, senderName, role, defaultSource);
  }
}

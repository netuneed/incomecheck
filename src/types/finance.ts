export type ThemeId = 'aura' | 'white' | 'swiss';
export type AuraPaletteId = 'multi' | 'classic' | 'mono';
export type MonoAccentId = 'rose' | 'green' | 'cobalt' | 'peach';
export type CornersMode = 'squircle' | 'round';
export type LangMode = 'auto' | 'ru' | 'en' | 'ru-en';
export type ResolvedLangMode = 'ru' | 'en' | 'ru-en';
export type CurrencyCode = 'RUB' | 'USD' | 'EUR' | 'KZT' | 'UAH' | 'GBP';
export type HapticMode = 'off' | 'soft' | 'strong';
export type HapticPattern =
  | 'tap'
  | 'tab'
  | 'confirm'
  | 'double'
  | 'month'
  | 'warning'
  | 'error'
  | 'delete';
export type NotificationChannel = 'app' | 'telegram' | 'both' | 'off';
export type ActiveTab = 'home' | 'history' | 'clients';
export type UserRole = 'owner' | 'user';
export type UserPlan = 'free' | 'pro' | 'owner_lifetime';
export type EntitlementsSource =
  | 'free'
  | 'owner'
  | 'manual_gift'
  | 'promo'
  | 'rustore'
  | 'google_play'
  | 'web_payment';
export type RegistrationMode = 'invite' | 'open' | 'closed';

export interface UserPrefs {
  theme: ThemeId;
  auraPalette: AuraPaletteId;
  monoAccent: MonoAccentId;
  corners: CornersMode;
  lang: LangMode;
  currency: CurrencyCode;
  haptics: HapticMode;
}

export interface NotificationPrefs {
  channel: NotificationChannel;
  reminderTime: string;
  debtorsEnabled: boolean;
  expensesEnabled: boolean;
  updatedAt?: string | null;
}

export interface EntitlementsFlags {
  betaProUnlocked: boolean;
  selfHostedFullAccess: boolean;
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  plan?: UserPlan;
  planExpiresAt?: string | null;
  entitlementsSource?: EntitlementsSource;
  hasPro?: boolean;
}

export interface TelegramConfig {
  enabled: boolean;
  botUsername: string | null;
}

export interface TelegramLinkInfo {
  telegramId: string;
  username: string | null;
  firstName: string | null;
  linkedAt: string;
  notificationsEnabled: boolean;
}

export interface TelegramWidgetUser {
  id: number | string;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

export interface AuthStatusPayload {
  needsOwnerSetup: boolean;
  registrationMode: RegistrationMode;
  authenticated: boolean;
  user: AuthUser | null;
  passkeyCount: number;
  entitlements?: EntitlementsFlags;
  telegram: TelegramConfig;
  telegramLink: TelegramLinkInfo | null;
}

export type ToastKind = 'success' | 'warn' | 'info';

export interface PasskeyItem {
  id: string;
  deviceLabel: string;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface InviteItem {
  id: string;
  label: string;
  maxUses: number;
  usesCount: number;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface LicenseKeyItem {
  id: string;
  label: string;
  plan: 'pro' | 'owner_lifetime';
  durationDays: number | null;
  source: EntitlementsSource;
  redeemed: boolean;
  redeemedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface AdminMetricsPayload {
  today: string;
  totalUsers: number;
  proUsers: number;
  activeSessions: number;
  eventsToday: number;
  eventsLast7Days: number;
  byEvent: Record<string, number>;
  byPlatform: Record<string, number>;
  daily: Array<{
    day: string;
    event: string;
    appVersion: string;
    platform: string;
    count: number;
  }>;
}

export interface ApiTokenItem {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ClientItem {
  id: string;
  name: string;
  phone: string | null;
  telegram: string | null;
  note: string | null;
  tags?: string[];
  usageCount?: number;
  lastUsedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateClientInput {
  id?: string;
  name: string;
  phone?: string | null;
  telegram?: string | null;
  note?: string | null;
  tags?: string[];
}

export interface UpdateClientInput {
  name?: string;
  phone?: string | null;
  telegram?: string | null;
  note?: string | null;
  tags?: string[];
}

export interface EntryItem {
  id: string;
  clientId?: string | null;
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  status: 'pending' | 'received';
  source: string;
  sender: string | null;
  hours: number | null;
  hourlyRate: number | null;
  note: string | null;
  createdAt: string;
  receivedAt: string | null;
  expectedAt: string | null;
  isDue: boolean;
}

export type ExpenseKind = 'recurring' | 'one_time';

export interface ExpenseItem {
  id: string;
  name: string;
  amount: number;
  billingDay: number;
  kind: ExpenseKind;
  month: string | null;
  expenseDate: string | null;
  paid: boolean;
  paidAt: string | null;
}

export interface DashboardPayload {
  month: string;
  today: string;
  receivedTotal: number;
  pendingTotal: number;
  pendingCount: number;
  expensesTotal: number;
  expensesPaidTotal: number;
  afterExpenses: number;
  nextExpense: ExpenseItem | null;
  pendingEntries: EntryItem[];
  receivedEntries: EntryItem[];
  expenses: ExpenseItem[];
  clients?: ClientItem[];
  lastHourlyRates: Record<string, number>;
  availableMonths: string[];
  monthsWithEntries?: string[];
}

export interface CreateEntryInput {
  id?: string;
  clientId?: string | null;
  amount: number;
  status: 'pending' | 'received';
  source?: string;
  sender?: string | null;
  hours?: number | null;
  hourlyRate?: number | null;
  note?: string | null;
  createdAt?: string;
  expectedAt?: string | null;
}

export interface UpdateEntryInput {
  clientId?: string | null;
  amount?: number;
  source?: string;
  sender?: string | null;
  hours?: number | null;
  hourlyRate?: number | null;
  note?: string | null;
  createdAt?: string;
  receivedAt?: string | null;
  expectedAt?: string | null;
}

export interface CreateExpenseInput {
  id?: string;
  name: string;
  amount: number;
  kind?: ExpenseKind;
  billingDay?: number;
  month?: string | null;
  expenseDate?: string | null;
}

export interface UpdateExpenseInput {
  name?: string;
  amount?: number;
  kind?: ExpenseKind;
  billingDay?: number;
  month?: string | null;
  expenseDate?: string | null;
}

export type OfflineOp =
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'add_entry';
      payload: CreateEntryInput & { id: string };
    }
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'mark_received';
      payload: {
        entryId: string;
        paidAmount?: number;
        receivedAt?: string;
      };
    }
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'update_entry';
      payload: UpdateEntryInput & { entryId: string };
    }
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'delete_entry';
      payload: {
        entryId: string;
      };
    }
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'reopen_entry';
      payload: {
        entryId: string;
      };
    }
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'toggle_expense_paid';
      payload: {
        expenseId: string;
        month: string;
        targetPaid: boolean;
      };
    }
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'create_expense';
      payload: CreateExpenseInput & { id: string };
    }
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'update_expense';
      payload: UpdateExpenseInput & { expenseId: string };
    }
  | {
      clientOpId: string;
      createdAt: string;
      kind: 'delete_expense';
      payload: {
        expenseId: string;
      };
    };

export interface SyncBatchResponse {
  results: Array<{
    clientOpId: string;
    status: 'ok' | 'replayed' | 'skipped';
    result?: unknown;
    error?: string;
  }>;
  syncedCount: number;
  replayedCount: number;
}

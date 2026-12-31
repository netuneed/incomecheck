import type { LocalNotificationSchema } from '@capacitor/local-notifications';
import type { CopyDictionary } from '../i18n/dictionary';
import type { CurrencyCode, DashboardPayload, NotificationPrefs } from '../types/finance';
import { getEntryDisplayTitle } from './contacts';
import { selectExpensesForReminders } from './expenseRules';
import { clampBillingDay, formatMoney } from './format';
import {
  NOTIFICATION_CHANNEL_ID,
  NOTIFICATION_ICON_COLOR,
  NOTIFICATION_SMALL_ICON,
  cancelPendingLocalNotifications,
  getLocalNotificationPermission,
  isNativePlatform,
  requestLocalNotificationPermission,
  scheduleLocalNotificationItems,
  type LocalNotificationPermissionState
} from './nativeBridge';

const REMINDERS_SIGNATURE_KEY = 'incomecheck_local_reminders_sig_v2';
const NOTIF_PREFS_STORAGE_PREFIX = 'incomecheck_notif_prefs_v1:';
const MAX_SCHEDULED_REMINDERS = 24;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  channel: 'app',
  reminderTime: '09:00',
  debtorsEnabled: true,
  expensesEnabled: true,
  updatedAt: null
};

export function normalizeNotificationPrefs(
  raw?: Partial<NotificationPrefs> | null
): NotificationPrefs {
  const channel =
    raw?.channel === 'app' ||
    raw?.channel === 'telegram' ||
    raw?.channel === 'both' ||
    raw?.channel === 'off'
      ? raw.channel
      : DEFAULT_NOTIFICATION_PREFS.channel;

  const timeRaw = typeof raw?.reminderTime === 'string' ? raw.reminderTime.trim() : '';
  const reminderTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(timeRaw)
    ? timeRaw
    : DEFAULT_NOTIFICATION_PREFS.reminderTime;

  return {
    channel,
    reminderTime,
    debtorsEnabled:
      typeof raw?.debtorsEnabled === 'boolean'
        ? raw.debtorsEnabled
        : DEFAULT_NOTIFICATION_PREFS.debtorsEnabled,
    expensesEnabled:
      typeof raw?.expensesEnabled === 'boolean'
        ? raw.expensesEnabled
        : DEFAULT_NOTIFICATION_PREFS.expensesEnabled,
    updatedAt: raw?.updatedAt ?? null
  };
}

export function loadLocalNotificationPrefs(userId: string): NotificationPrefs {
  if (typeof window === 'undefined') return DEFAULT_NOTIFICATION_PREFS;
  try {
    const raw = window.localStorage.getItem(`${NOTIF_PREFS_STORAGE_PREFIX}${userId}`);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    return normalizeNotificationPrefs(JSON.parse(raw) as Partial<NotificationPrefs>);
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function saveLocalNotificationPrefs(userId: string, prefs: NotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${NOTIF_PREFS_STORAGE_PREFIX}${userId}`,
      JSON.stringify(normalizeNotificationPrefs(prefs))
    );
  } catch {
    // ignore storage errors
  }
}

function stableNotificationId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 10_000 + (Math.abs(hash) % 900_000);
}

function parseReminderClock(hhmm: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) return { hour: 9, minute: 0 };
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function parseYmdAtClock(ymd: string, hour: number, minute: number): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const dt = new Date(year, monthIdx, day, hour, minute, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function nextExpenseDate(billingDay: number, now: Date, hour: number, minute: number): Date {
  const clampedCurrentMax = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const thisMonthDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    Math.min(Math.max(1, billingDay), clampedCurrentMax),
    hour,
    minute,
    0,
    0
  );
  if (thisMonthDate.getTime() > now.getTime() + 60_000) {
    return thisMonthDate;
  }
  const nextMonthMax = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
  return new Date(
    now.getFullYear(),
    now.getMonth() + 1,
    Math.min(Math.max(1, billingDay), nextMonthMax),
    hour,
    minute,
    0,
    0
  );
}

export async function getLocalRemindersPermission(): Promise<LocalNotificationPermissionState> {
  return getLocalNotificationPermission();
}

export async function requestLocalRemindersPermission(): Promise<boolean> {
  return (await requestLocalNotificationPermission()) === 'granted';
}

export async function clearLocalReminders(): Promise<void> {
  await cancelPendingLocalNotifications();
  try {
    window.localStorage.removeItem(REMINDERS_SIGNATURE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Synchronizes local-only Android reminders for upcoming pending payments (`expectedAt`)
 * and unpaid recurring `expenses` (`billingDay`) using the monochrome `ic_stat_plus` icon.
 * Respects user notification preferences (channel, reminderTime, debtorsEnabled, expensesEnabled)
 * and Android 13+ notification permission state.
 */
export async function syncLocalReminders(
  dashboard: DashboardPayload,
  rawPrefs?: NotificationPrefs,
  options: {
    requestPermission?: boolean;
    forceReschedule?: boolean;
    dict?: CopyDictionary;
    currency?: CurrencyCode;
  } = {}
): Promise<{ scheduled: number; permission: string }> {
  const prefs = normalizeNotificationPrefs(rawPrefs);
  const currency = options.currency ?? 'RUB';
  const localEnabled = prefs.channel === 'app' || prefs.channel === 'both';

  if (!isNativePlatform()) {
    return { scheduled: 0, permission: 'unsupported' };
  }

  if (!localEnabled || (!prefs.debtorsEnabled && !prefs.expensesEnabled)) {
    await clearLocalReminders();
    return { scheduled: 0, permission: 'disabled' };
  }

  try {
    let permission = await getLocalNotificationPermission();
    if (permission !== 'granted' && options.requestPermission) {
      permission = await requestLocalNotificationPermission();
    }
    if (permission !== 'granted') {
      return { scheduled: 0, permission };
    }

    const { hour, minute } = parseReminderClock(prefs.reminderTime);
    const now = new Date();
    const horizonMs = now.getTime() + 31 * 24 * 60 * 60 * 1000;
    const candidates: Array<{ atMs: number; schema: LocalNotificationSchema }> = [];

    if (prefs.debtorsEnabled) {
      for (const entry of dashboard.pendingEntries) {
        if (!entry.expectedAt) continue;
        const fireAt = parseYmdAtClock(entry.expectedAt, hour, minute);
        if (!fireAt || fireAt.getTime() <= now.getTime() + 60_000 || fireAt.getTime() > horizonMs) {
          continue;
        }
        const label = getEntryDisplayTitle(entry, options.dict?.entryFallbackTitle ?? 'Оплата');
        const notifTitle = options.dict?.notifEntryTitle ?? 'IncomeCheck - Выплата';
        const amountFmt = formatMoney(entry.remainingAmount, currency);
        const notifBody = options.dict
          ? options.dict.notifEntryBody(label, amountFmt)
          : `Сегодня проверить: ${label} - ${amountFmt}`;
        candidates.push({
          atMs: fireAt.getTime(),
          schema: {
            id: stableNotificationId(`entry:${entry.id}:${entry.expectedAt}:${prefs.reminderTime}`),
            title: notifTitle,
            body: notifBody,
            smallIcon: NOTIFICATION_SMALL_ICON,
            iconColor: NOTIFICATION_ICON_COLOR,
            channelId: NOTIFICATION_CHANNEL_ID,
            schedule: { at: fireAt, allowWhileIdle: true },
            extra: { source: 'incomecheck', kind: 'entry', id: entry.id }
          }
        });
      }
    }

    if (prefs.expensesEnabled) {
      for (const expense of selectExpensesForReminders(dashboard.expenses)) {
        const fireAt = nextExpenseDate(expense.billingDay, now, hour, minute);
        if (fireAt.getTime() > horizonMs) continue;
        const fireMonth = `${fireAt.getFullYear()}-${String(fireAt.getMonth() + 1).padStart(2, '0')}`;
        const displayDay = clampBillingDay(expense.billingDay, fireMonth);
        const notifTitle = options.dict?.notifExpenseTitle ?? 'IncomeCheck - Расходники';
        const amountFmt = formatMoney(expense.amount, currency);
        const notifBody = options.dict
          ? options.dict.notifExpenseBody(expense.name, amountFmt, displayDay)
          : `${expense.name} - ${amountFmt} (${displayDay}-е число)`;
        candidates.push({
          atMs: fireAt.getTime(),
          schema: {
            id: stableNotificationId(
              `expense:${expense.id}:${fireAt.toISOString().slice(0, 10)}:${prefs.reminderTime}`
            ),
            title: notifTitle,
            body: notifBody,
            smallIcon: NOTIFICATION_SMALL_ICON,
            iconColor: NOTIFICATION_ICON_COLOR,
            channelId: NOTIFICATION_CHANNEL_ID,
            schedule: { at: fireAt, allowWhileIdle: true },
            extra: { source: 'incomecheck', kind: 'expense', id: expense.id }
          }
        });
      }
    }

    candidates.sort((a, b) => a.atMs - b.atMs);
    const chosen = candidates.slice(0, MAX_SCHEDULED_REMINDERS).map((item) => item.schema);
    const signature = JSON.stringify({
      prefs: [prefs.channel, prefs.reminderTime, prefs.debtorsEnabled, prefs.expensesEnabled],
      items: chosen.map((item) => [item.id, item.body, item.schedule?.at?.toISOString() ?? ''])
    });

    if (!options.forceReschedule && window.localStorage.getItem(REMINDERS_SIGNATURE_KEY) === signature) {
      return { scheduled: chosen.length, permission };
    }

    const ok = await scheduleLocalNotificationItems(chosen);
    if (ok) {
      window.localStorage.setItem(REMINDERS_SIGNATURE_KEY, signature);
    }
    return { scheduled: ok ? chosen.length : 0, permission: ok ? permission : 'error' };
  } catch {
    return { scheduled: 0, permission: 'error' };
  }
}

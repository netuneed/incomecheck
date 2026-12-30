import type { AuthUser, DashboardPayload, EntryItem, ExpenseItem, OfflineOp } from '../types/finance';
import { clampBillingDay, getTodayYmd } from './format';
import { clearNativeSessionToken } from './nativeBridge';
import { clearPinForUser } from './pinCrypto';

const LAST_USER_KEY = 'incomecheck_v2_last_user';

function cacheKey(userId: string): string {
  return `incomecheck_v2_${userId}_cache`;
}

function outboxKey(userId: string): string {
  return `incomecheck_v2_${userId}_outbox`;
}

interface UserCacheBlob {
  months: Record<string, DashboardPayload>;
  updatedAt: string;
}

export function generateClientUuid(): string {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getLastUser(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(LAST_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthUser>;
    if (!parsed.id || !parsed.username || !parsed.displayName) return null;
    return {
      id: parsed.id,
      username: parsed.username,
      displayName: parsed.displayName,
      role: parsed.role === 'owner' ? 'owner' : 'user',
      plan: parsed.plan,
      planExpiresAt: parsed.planExpiresAt ?? null,
      entitlementsSource: parsed.entitlementsSource,
      hasPro: parsed.hasPro
    };
  } catch {
    return null;
  }
}

export function saveLastUser(user: AuthUser): void {
  try {
    window.localStorage.setItem(LAST_USER_KEY, JSON.stringify(user));
  } catch {
    // ignore storage errors
  }
}

export function clearLastUser(): void {
  try {
    window.localStorage.removeItem(LAST_USER_KEY);
  } catch {
    // ignore storage errors
  }
}

function readUserCache(userId: string): UserCacheBlob {
  try {
    const raw = window.localStorage.getItem(cacheKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserCacheBlob>;
      if (parsed.months && typeof parsed.months === 'object') {
        return {
          months: parsed.months,
          updatedAt: parsed.updatedAt ?? new Date().toISOString()
        };
      }
    }
  } catch {
    // ignore corrupted cache
  }
  return { months: {}, updatedAt: new Date().toISOString() };
}

export function getCachedDashboard(userId: string, month: string): DashboardPayload | null {
  const blob = readUserCache(userId);
  if (blob.months[month]) {
    return blob.months[month];
  }
  const availableKeys = Object.keys(blob.months);
  if (availableKeys.length === 0) return null;
  // Clone another cached month's cross-month pending entries & expenses for offline month browsing
  const fallback = blob.months[availableKeys[0]];
  return recomputeDashboardTotals({
    ...fallback,
    month,
    today: getTodayYmd(),
    receivedTotal: 0,
    receivedEntries: [],
    afterExpenses: -fallback.expensesTotal,
    expenses: fallback.expenses.map((e) => ({ ...e, paid: false, paidAt: null })),
    expensesPaidTotal: 0
  });
}

export function saveCachedDashboard(userId: string, payload: DashboardPayload): void {
  try {
    const blob = readUserCache(userId);
    const months = { ...blob.months, [payload.month]: payload };
    // Keep last 12 months in cache to stay tiny
    const keys = Object.keys(months).sort().reverse();
    if (keys.length > 12) {
      for (const staleKey of keys.slice(12)) {
        delete months[staleKey];
      }
    }
    const next: UserCacheBlob = { months, updatedAt: new Date().toISOString() };
    window.localStorage.setItem(cacheKey(userId), JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

export function getOutbox(userId: string): OfflineOp[] {
  try {
    const raw = window.localStorage.getItem(outboxKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflineOp[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineOp(userId: string, op: OfflineOp): OfflineOp[] {
  const current = getOutbox(userId);
  const next = [...current, op];
  try {
    window.localStorage.setItem(outboxKey(userId), JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function removeSyncedOps(userId: string, clientOpIds: string[]): OfflineOp[] {
  const removeSet = new Set(clientOpIds);
  const next = getOutbox(userId).filter((item) => !removeSet.has(item.clientOpId));
  try {
    if (next.length === 0) {
      window.localStorage.removeItem(outboxKey(userId));
    } else {
      window.localStorage.setItem(outboxKey(userId), JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function clearAllUserLocalData(userId: string): void {
  try {
    window.localStorage.removeItem(cacheKey(userId));
    window.localStorage.removeItem(outboxKey(userId));
  } catch {
    // ignore storage errors
  }
  clearPinForUser(userId);
  clearNativeSessionToken();
  const last = getLastUser();
  if (!last || last.id === userId) {
    clearLastUser();
  }
}

export function createEmptyDashboard(month: string, today: string): DashboardPayload {
  return {
    month,
    today,
    receivedTotal: 0,
    pendingTotal: 0,
    pendingCount: 0,
    expensesTotal: 0,
    expensesPaidTotal: 0,
    afterExpenses: 0,
    nextExpense: null,
    pendingEntries: [],
    receivedEntries: [],
    expenses: [],
    clients: [],
    lastHourlyRates: {},
    availableMonths: [month],
    monthsWithEntries: []
  };
}

function recomputeDashboardTotals(dash: DashboardPayload): DashboardPayload {
  const receivedTotal = dash.receivedEntries.reduce((acc, item) => acc + item.amount, 0);
  const pendingTotal = dash.pendingEntries.reduce((acc, item) => acc + item.remainingAmount, 0);
  const expensesTotal = dash.expenses.reduce((acc, item) => acc + item.amount, 0);
  const expensesPaidTotal = dash.expenses.reduce((acc, item) => acc + (item.paid ? item.amount : 0), 0);
  const isCurrentMonth = dash.month === dash.today.slice(0, 7);
  const referenceDay = isCurrentMonth ? Number(dash.today.slice(8, 10)) || 1 : 1;
  const unpaid = dash.expenses.filter((e) => !e.paid);
  const nextExpense =
    unpaid.find((e) => clampBillingDay(e.billingDay, dash.month) >= referenceDay) ??
    unpaid[0] ??
    dash.expenses[0] ??
    null;

  return {
    ...dash,
    receivedTotal,
    pendingTotal,
    pendingCount: dash.pendingEntries.length,
    expensesTotal,
    expensesPaidTotal,
    afterExpenses: receivedTotal - expensesTotal,
    nextExpense
  };
}

export function applyOfflineOpToDashboard(
  current: DashboardPayload,
  op: OfflineOp,
  selectedMonth: string
): DashboardPayload {
  const today = current.today;

  if (op.kind === 'add_entry') {
    const p = op.payload;
    const createdAt = p.createdAt ?? today;
    const isReceived = p.status === 'received';
    const resolvedSource = (p.source?.trim() || p.sender?.trim() || 'Оплата').slice(0, 60);
    const item: EntryItem = {
      id: p.id,
      clientId: p.clientId ?? null,
      amount: p.amount,
      paidAmount: isReceived ? p.amount : 0,
      remainingAmount: isReceived ? 0 : p.amount,
      status: p.status,
      source: resolvedSource,
      sender: p.sender ?? null,
      hours: p.hours ?? null,
      hourlyRate: p.hourlyRate ?? null,
      note: p.note ?? null,
      createdAt,
      receivedAt: isReceived ? createdAt : null,
      expectedAt: isReceived ? null : (p.expectedAt ?? null),
      isDue: !isReceived && Boolean(p.expectedAt && p.expectedAt <= today)
    };

    const nextPending = isReceived ? current.pendingEntries : [item, ...current.pendingEntries];
    const entryMonth = (item.receivedAt ?? item.createdAt).slice(0, 7);
    const nextReceived =
      isReceived && entryMonth === selectedMonth
        ? [item, ...current.receivedEntries]
        : current.receivedEntries;

    const nextRates =
      p.hourlyRate && resolvedSource
        ? { ...current.lastHourlyRates, [resolvedSource]: p.hourlyRate }
        : current.lastHourlyRates;

    const nextMonthsWithEntries = isReceived
      ? Array.from(new Set([...(current.monthsWithEntries ?? []), entryMonth]))
          .sort()
          .reverse()
      : (current.monthsWithEntries ?? []);

    return recomputeDashboardTotals({
      ...current,
      pendingEntries: nextPending,
      receivedEntries: nextReceived,
      lastHourlyRates: nextRates,
      monthsWithEntries: nextMonthsWithEntries
    });
  }

  if (op.kind === 'mark_received') {
    const target = current.pendingEntries.find((e) => e.id === op.payload.entryId);
    if (!target) return current;

    const receivedAt = op.payload.receivedAt ?? today;
    const payNow = op.payload.paidAmount ?? target.remainingAmount;
    const nextPaid = Math.min(target.amount, Math.round((target.paidAmount + payNow) * 100) / 100);
    const fullyPaid = nextPaid >= target.amount - 0.001;
    const targetMonth = receivedAt.slice(0, 7);

    let nextPending: EntryItem[];
    let addedReceived: EntryItem;

    if (fullyPaid) {
      const finalAmount = target.paidAmount > 0 ? target.remainingAmount : target.amount;
      nextPending = current.pendingEntries.filter((e) => e.id !== target.id);
      addedReceived = {
        ...target,
        amount: finalAmount,
        paidAmount: finalAmount,
        remainingAmount: 0,
        status: 'received',
        receivedAt,
        isDue: false
      };
    } else {
      const remainingAmount = Math.max(0, Math.round((target.amount - nextPaid) * 100) / 100);
      nextPending = current.pendingEntries.map((e) =>
        e.id === target.id ? { ...e, paidAmount: nextPaid, remainingAmount } : e
      );
      addedReceived = {
        ...target,
        id: `${target.id}-partial-${op.clientOpId.slice(0, 6)}`,
        amount: payNow,
        paidAmount: payNow,
        remainingAmount: 0,
        status: 'received',
        receivedAt,
        isDue: false
      };
    }

    const nextReceived =
      targetMonth === selectedMonth ? [addedReceived, ...current.receivedEntries] : current.receivedEntries;

    return recomputeDashboardTotals({
      ...current,
      pendingEntries: nextPending,
      receivedEntries: nextReceived
    });
  }

  if (op.kind === 'update_entry') {
    const { entryId, ...patch } = op.payload;
    const nextPending = current.pendingEntries.map((entry) => {
      if (entry.id !== entryId) return entry;
      const nextAmount = patch.amount ?? entry.amount;
      const nextExpectedAt = patch.expectedAt !== undefined ? patch.expectedAt : entry.expectedAt;
      const remainingAmount = Math.max(0, Math.round((nextAmount - entry.paidAmount) * 100) / 100);
      return {
        ...entry,
        clientId: patch.clientId !== undefined ? patch.clientId : entry.clientId,
        amount: nextAmount,
        remainingAmount,
        source: patch.source ?? entry.source,
        sender: patch.sender !== undefined ? patch.sender : entry.sender,
        hours: patch.hours !== undefined ? patch.hours : entry.hours,
        hourlyRate: patch.hourlyRate !== undefined ? patch.hourlyRate : entry.hourlyRate,
        note: patch.note !== undefined ? patch.note : entry.note,
        createdAt: patch.createdAt ?? entry.createdAt,
        expectedAt: nextExpectedAt,
        isDue: Boolean(nextExpectedAt && nextExpectedAt <= today)
      };
    });

    const nextReceived: EntryItem[] = [];
    for (const entry of current.receivedEntries) {
      if (entry.id !== entryId) {
        nextReceived.push(entry);
        continue;
      }
      const nextAmount = patch.amount ?? entry.amount;
      const nextReceivedAt = patch.receivedAt ?? entry.receivedAt ?? entry.createdAt;
      const updatedEntry: EntryItem = {
        ...entry,
        clientId: patch.clientId !== undefined ? patch.clientId : entry.clientId,
        amount: nextAmount,
        paidAmount: nextAmount,
        remainingAmount: 0,
        source: patch.source ?? entry.source,
        sender: patch.sender !== undefined ? patch.sender : entry.sender,
        hours: patch.hours !== undefined ? patch.hours : entry.hours,
        hourlyRate: patch.hourlyRate !== undefined ? patch.hourlyRate : entry.hourlyRate,
        note: patch.note !== undefined ? patch.note : entry.note,
        createdAt: patch.createdAt ?? entry.createdAt,
        receivedAt: nextReceivedAt
      };
      if ((nextReceivedAt ?? updatedEntry.createdAt).slice(0, 7) === selectedMonth) {
        nextReceived.push(updatedEntry);
      }
    }

    return recomputeDashboardTotals({
      ...current,
      pendingEntries: nextPending,
      receivedEntries: nextReceived
    });
  }

  if (op.kind === 'delete_entry') {
    const nextPending = current.pendingEntries.filter((e) => e.id !== op.payload.entryId);
    const nextReceived = current.receivedEntries.filter((e) => e.id !== op.payload.entryId);
    return recomputeDashboardTotals({
      ...current,
      pendingEntries: nextPending,
      receivedEntries: nextReceived
    });
  }

  if (op.kind === 'reopen_entry') {
    const target = current.receivedEntries.find((e) => e.id === op.payload.entryId);
    if (!target) return current;
    const reopened: EntryItem = {
      ...target,
      status: 'pending',
      paidAmount: 0,
      remainingAmount: target.amount,
      receivedAt: null,
      isDue: Boolean(target.expectedAt && target.expectedAt <= today)
    };
    return recomputeDashboardTotals({
      ...current,
      receivedEntries: current.receivedEntries.filter((e) => e.id !== target.id),
      pendingEntries: [reopened, ...current.pendingEntries]
    });
  }

  if (op.kind === 'toggle_expense_paid') {
    if (op.payload.month !== selectedMonth) return current;
    const nextExpenses = current.expenses.map((exp) =>
      exp.id === op.payload.expenseId
        ? { ...exp, paid: op.payload.targetPaid, paidAt: op.payload.targetPaid ? today : null }
        : exp
    );
    return recomputeDashboardTotals({ ...current, expenses: nextExpenses });
  }

  if (op.kind === 'create_expense') {
    const created: ExpenseItem = {
      id: op.payload.id,
      name: op.payload.name,
      amount: op.payload.amount,
      billingDay: op.payload.billingDay,
      paid: false,
      paidAt: null
    };
    const nextExpenses = [...current.expenses, created].sort(
      (a, b) => a.billingDay - b.billingDay || b.amount - a.amount
    );
    return recomputeDashboardTotals({ ...current, expenses: nextExpenses });
  }

  if (op.kind === 'update_expense') {
    const { expenseId, name, amount, billingDay } = op.payload;
    const nextExpenses = current.expenses
      .map((exp) =>
        exp.id === expenseId
          ? {
              ...exp,
              name: name ?? exp.name,
              amount: amount ?? exp.amount,
              billingDay: billingDay ?? exp.billingDay
            }
          : exp
      )
      .sort((a, b) => a.billingDay - b.billingDay || b.amount - a.amount);
    return recomputeDashboardTotals({ ...current, expenses: nextExpenses });
  }

  if (op.kind === 'delete_expense') {
    const nextExpenses = current.expenses.filter((e) => e.id !== op.payload.expenseId);
    return recomputeDashboardTotals({ ...current, expenses: nextExpenses });
  }

  return current;
}

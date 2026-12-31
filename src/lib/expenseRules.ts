import type { CreateExpenseInput, ExpenseItem, UpdateExpenseInput } from '../types/finance.js';
import { clampBillingDay } from './format.js';

export function selectExpensesForReminders(expenses: readonly ExpenseItem[]): ExpenseItem[] {
  return expenses.filter((expense) => !expense.paid && expense.kind !== 'one_time');
}

export function filterExpensesForMonth(
  expenses: readonly ExpenseItem[],
  month: string
): ExpenseItem[] {
  return expenses.filter((e) => e.kind !== 'one_time' || e.month === month);
}

export function applyExpenseCreateToMonthList(
  expenses: readonly ExpenseItem[],
  payload: CreateExpenseInput & { id: string },
  selectedMonth: string
): ExpenseItem[] {
  const isOneTime = payload.kind === 'one_time';
  const resolvedMonth = isOneTime
    ? (payload.expenseDate?.slice(0, 7) ?? payload.month ?? selectedMonth)
    : null;
  const resolvedDay = isOneTime
    ? clampBillingDay(
        payload.expenseDate
          ? Number(payload.expenseDate.slice(8, 10)) || 1
          : (payload.billingDay ?? 1),
        resolvedMonth!
      )
    : Math.min(31, Math.max(1, payload.billingDay ?? 1));
  const resolvedDate = isOneTime
    ? (payload.expenseDate ?? `${resolvedMonth}-${String(resolvedDay).padStart(2, '0')}`)
    : null;

  if (isOneTime && resolvedMonth !== selectedMonth) {
    return [...expenses];
  }

  const created: ExpenseItem = {
    id: payload.id,
    name: payload.name,
    amount: payload.amount,
    billingDay: resolvedDay,
    kind: isOneTime ? 'one_time' : 'recurring',
    month: resolvedMonth,
    expenseDate: resolvedDate,
    paid: isOneTime,
    paidAt: isOneTime ? resolvedDate : null
  };
  return [...expenses, created].sort((a, b) => a.billingDay - b.billingDay || b.amount - a.amount);
}

export function applyExpenseUpdateToMonthList(
  expenses: readonly ExpenseItem[],
  payload: UpdateExpenseInput & { expenseId: string },
  selectedMonth: string
): ExpenseItem[] {
  const { expenseId, name, amount, kind, billingDay, month, expenseDate } = payload;
  const nextExpenses: ExpenseItem[] = [];
  for (const exp of expenses) {
    if (exp.id !== expenseId) {
      nextExpenses.push(exp);
      continue;
    }
    const nextKind = kind ?? exp.kind ?? 'recurring';
    if (nextKind === 'one_time') {
      const nextMonth = expenseDate?.slice(0, 7) ?? month ?? exp.month ?? selectedMonth;
      const nextDay = clampBillingDay(
        expenseDate ? Number(expenseDate.slice(8, 10)) || 1 : (billingDay ?? exp.billingDay),
        nextMonth
      );
      const nextDate = expenseDate ?? `${nextMonth}-${String(nextDay).padStart(2, '0')}`;
      if (nextMonth !== selectedMonth) {
        continue;
      }
      nextExpenses.push({
        ...exp,
        name: name ?? exp.name,
        amount: amount ?? exp.amount,
        kind: 'one_time',
        billingDay: nextDay,
        month: nextMonth,
        expenseDate: nextDate,
        paid: exp.kind !== 'one_time' ? true : exp.paid,
        paidAt: exp.kind !== 'one_time' ? nextDate : exp.paidAt
      });
    } else {
      nextExpenses.push({
        ...exp,
        name: name ?? exp.name,
        amount: amount ?? exp.amount,
        kind: 'recurring',
        billingDay: billingDay ?? exp.billingDay,
        month: null,
        expenseDate: null
      });
    }
  }
  return nextExpenses.sort((a, b) => a.billingDay - b.billingDay || b.amount - a.amount);
}

import type { CopyDictionary } from '../i18n/dictionary.js';
import type { CurrencyCode, EntryItem } from '../types/finance.js';
import { getEntryDisplayTitle, normalizeSearchText } from './contacts.js';
import { formatMoney, formatShortDate } from './format.js';

export type WaitingFilterMode = 'all' | 'overdue' | 'by_date';

export function isWaitingEntryOverdue(entry: EntryItem, today: string): boolean {
  if (entry.isDue) return true;
  if (!entry.expectedAt) return false;
  return entry.expectedAt <= today;
}

export function filterAndSortWaitingEntries(
  entries: readonly EntryItem[],
  options: {
    filter: WaitingFilterMode;
    query: string;
    today: string;
    currency?: CurrencyCode;
    dict?: CopyDictionary;
  }
): EntryItem[] {
  const { filter, query, today, currency = 'RUB', dict } = options;
  const fallbackTitle = dict?.entryFallbackTitle ?? 'Оплата';
  const normalizedQuery = normalizeSearchText(query);
  const compactDigits = normalizedQuery.replace(/[\s₽$€₸₴£+,-]/g, '');
  const refYear = Number(today.slice(0, 4)) || undefined;

  let list = entries.filter((entry) => {
    if (filter === 'overdue' && !isWaitingEntryOverdue(entry, today)) {
      return false;
    }
    if (!normalizedQuery) return true;

    const title = normalizeSearchText(getEntryDisplayTitle(entry, fallbackTitle));
    const sender = normalizeSearchText(entry.sender);
    const source = normalizeSearchText(entry.source);
    const note = normalizeSearchText(entry.note);
    const remRaw = String(Math.round(entry.remainingAmount));
    const amtRaw = String(Math.round(entry.amount));
    const remFmt = normalizeSearchText(formatMoney(entry.remainingAmount, currency));
    const dateFmt = dict
      ? normalizeSearchText(formatShortDate(entry.expectedAt ?? entry.createdAt, dict, refYear))
      : '';

    return (
      title.includes(normalizedQuery) ||
      sender.includes(normalizedQuery) ||
      source.includes(normalizedQuery) ||
      note.includes(normalizedQuery) ||
      remFmt.includes(normalizedQuery) ||
      (dateFmt.length > 0 && dateFmt.includes(normalizedQuery)) ||
      (compactDigits.length > 0 &&
        /^\d+$/.test(compactDigits) &&
        (remRaw.includes(compactDigits) || amtRaw.includes(compactDigits)))
    );
  });

  if (filter === 'by_date' || filter === 'overdue') {
    list = [...list].sort((a, b) => {
      const aExp = a.expectedAt ?? '9999-12-31';
      const bExp = b.expectedAt ?? '9999-12-31';
      if (aExp !== bExp) return aExp.localeCompare(bExp);
      return a.createdAt.localeCompare(b.createdAt);
    });
  }

  return list;
}

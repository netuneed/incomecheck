import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { CopyDictionary } from '../i18n/dictionary';
import type { EntryItem } from '../types/finance';
import { formatRubles, formatShortDate } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { AuraRipple } from './AuraRipple';

interface HistoryViewProps {
  entries: EntryItem[];
  receivedTotal: number;
  dict: CopyDictionary;
  onSelectEntry: (entry: EntryItem) => void;
}

function DotSep() {
  return (
    <svg className="dot-sep-svg" width="4" height="4" viewBox="0 0 4 4" aria-hidden="true">
      <circle cx="2" cy="2" r="1.5" fill="currentColor" />
    </svg>
  );
}

export function HistoryView({ entries, receivedTotal, dict, onSelectEntry }: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();

  const filteredEntries = useMemo(() => {
    if (!normalizedQuery) return entries;
    const compactDigits = normalizedQuery.replace(/\s+/g, '');
    return entries.filter((entry) => {
      const source = entry.source.toLowerCase();
      const sender = (entry.sender ?? '').toLowerCase();
      const note = (entry.note ?? '').toLowerCase();
      const amountRaw = String(Math.round(entry.amount));
      const amountFormatted = formatRubles(entry.amount).toLowerCase();
      const dateStr = formatShortDate(entry.receivedAt ?? entry.createdAt, dict).toLowerCase();
      return (
        source.includes(normalizedQuery) ||
        sender.includes(normalizedQuery) ||
        note.includes(normalizedQuery) ||
        dateStr.includes(normalizedQuery) ||
        amountFormatted.includes(normalizedQuery) ||
        (compactDigits.length > 0 && amountRaw.includes(compactDigits))
      );
    });
  }, [dict, entries, normalizedQuery]);

  const visibleSum = useMemo(() => {
    if (!normalizedQuery) return receivedTotal;
    return filteredEntries.reduce((acc, item) => acc + item.amount, 0);
  }, [filteredEntries, normalizedQuery, receivedTotal]);

  const countText = normalizedQuery
    ? dict.historyFilteredCount(filteredEntries.length, entries.length)
    : dict.recordsCount(entries.length);

  return (
    <section className="history-section" aria-label={dict.historyTitle}>
      <div className="history-hero-header">
        <h1 className="history-hero-title">{dict.historyTitle}</h1>
        <p className="history-hero-subtitle tabular">
          <span>{countText}</span>
          <DotSep />
          <span className="history-hero-sum">
            {formatRubles(visibleSum, { signed: visibleSum > 0 })}
          </span>
        </p>
      </div>

      {entries.length > 0 ? (
        <div className="history-search-pill">
          <Search size={16} strokeWidth={1.9} className="history-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="history-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={dict.historySearchPlaceholder}
            aria-label={dict.historySearchPlaceholder}
            autoComplete="off"
            spellCheck={false}
          />
          {query.length > 0 ? (
            <button
              type="button"
              className="history-search-clear"
              onClick={() => {
                haptic('tap');
                setQuery('');
              }}
              aria-label={dict.historySearchClearAria}
            >
              <X size={15} strokeWidth={2.2} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {entries.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">{dict.historyEmpty}</p>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">{dict.historySearchEmpty}</p>
        </div>
      ) : (
        <div className="history-list" role="list">
          {filteredEntries.map((entry) => {
            const dateLabel = formatShortDate(entry.receivedAt ?? entry.createdAt, dict);
            const parts: string[] = [dateLabel];
            if (entry.sender) parts.push(entry.sender);
            if (entry.hours && entry.hourlyRate) {
              parts.push(
                dict.locale === 'en-US'
                  ? `${entry.hours}h at ${entry.hourlyRate} ₽`
                  : `${entry.hours} ч по ${entry.hourlyRate} ₽`
              );
            }
            if (entry.note) parts.push(entry.note);

            return (
              <div key={entry.id} role="listitem">
                <button
                  type="button"
                  className="history-row history-row-btn"
                  onClick={() => {
                    haptic('tap');
                    onSelectEntry(entry);
                  }}
                  aria-label={dict.historyEditHintAria(entry.source)}
                >
                  <AuraRipple tone="ghost" />
                  <span className="history-left">
                    <span className="history-source">{entry.source}</span>
                    <span className="history-meta">{parts.join(' / ')}</span>
                  </span>
                  <span className="history-amount tabular">
                    {formatRubles(entry.amount, { signed: true })}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

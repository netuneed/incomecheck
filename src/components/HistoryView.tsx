import { useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, Pencil, RotateCcw, Search, Trash2, User, X } from 'lucide-react';
import type { CopyDictionary } from '../i18n/dictionary';
import type { CurrencyCode, EntryItem, ThemeId } from '../types/finance';
import { getEntryDisplayTitle, normalizeSearchText } from '../lib/contacts';
import { formatMoney, formatShortDate, getCurrencySymbol } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { AuraRipple } from './AuraRipple';
import { DotMatrixAmount } from './DotMatrixText';

interface HistoryViewProps {
  entries: EntryItem[];
  receivedTotal: number;
  selectedMonth?: string;
  theme: ThemeId;
  currency: CurrencyCode;
  isDesktop: boolean;
  dict: CopyDictionary;
  onSelectEntry: (entry: EntryItem) => void;
  onReopenEntry?: (entry: EntryItem) => Promise<void>;
  onDeleteEntry?: (entry: EntryItem) => Promise<void>;
}

function DotSep() {
  return (
    <svg className="dot-sep-svg" width="4" height="4" viewBox="0 0 4 4" aria-hidden="true">
      <circle cx="2" cy="2" r="1.5" fill="currentColor" />
    </svg>
  );
}

export function HistoryView({
  entries,
  receivedTotal,
  selectedMonth,
  theme,
  currency,
  isDesktop,
  dict,
  onSelectEntry,
  onReopenEntry,
  onDeleteEntry
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const normalizedQuery = normalizeSearchText(query);

  // Reset stale filter when switching months so empty months never trap a prior search (PB-09)
  useEffect(() => {
    setQuery('');
    setConfirmDeleteId(null);
  }, [selectedMonth]);

  useEffect(() => {
    setConfirmDeleteId(null);
  }, [selectedId]);

  const currencySymbol = getCurrencySymbol(currency);
  const filteredEntries = useMemo(() => {
    if (!normalizedQuery) return entries;
    const compactDigits = normalizedQuery.replace(/[\s₽$€₸₴£+,-]/g, '');
    return entries.filter((entry) => {
      const displayTitle = normalizeSearchText(
        getEntryDisplayTitle(entry, dict.entryFallbackTitle)
      );
      const source = normalizeSearchText(entry.source);
      const sender = normalizeSearchText(entry.sender);
      const note = normalizeSearchText(entry.note);
      const amountRaw = String(Math.round(entry.amount));
      const amountFormatted = normalizeSearchText(formatMoney(entry.amount, currency));
      const dateStr = normalizeSearchText(formatShortDate(entry.receivedAt ?? entry.createdAt, dict));
      return (
        displayTitle.includes(normalizedQuery) ||
        source.includes(normalizedQuery) ||
        sender.includes(normalizedQuery) ||
        note.includes(normalizedQuery) ||
        dateStr.includes(normalizedQuery) ||
        amountFormatted.includes(normalizedQuery) ||
        (compactDigits.length > 0 && /^\d+$/.test(compactDigits) && amountRaw.includes(compactDigits))
      );
    });
  }, [currency, dict, entries, normalizedQuery]);

  // Auto-select first entry in desktop split-view
  useEffect(() => {
    if (!isDesktop) return;
    if (filteredEntries.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !filteredEntries.some((item) => item.id === selectedId)) {
      setSelectedId(filteredEntries[0].id);
    }
  }, [filteredEntries, isDesktop, selectedId]);

  const selectedEntry = useMemo(
    () => (selectedId ? filteredEntries.find((item) => item.id === selectedId) ?? null : null),
    [filteredEntries, selectedId]
  );

  const visibleSum = useMemo(() => {
    if (!normalizedQuery) return receivedTotal;
    return filteredEntries.reduce((acc, item) => acc + item.amount, 0);
  }, [filteredEntries, normalizedQuery, receivedTotal]);

  const countText = normalizedQuery
    ? dict.historyFilteredCount(filteredEntries.length, entries.length)
    : dict.recordsCount(entries.length);

  const listColumn = (
    <div className={isDesktop ? 'desktop-split-list-col' : 'history-mobile-col'}>
      <div className="history-hero-header">
        <h1 className="history-hero-title">{dict.historyTitle}</h1>
        <p className="history-hero-subtitle tabular">
          <span>{countText}</span>
          <DotSep />
          <span className="history-hero-sum">
            {formatMoney(visibleSum, currency, { signed: visibleSum > 0 })}
          </span>
        </p>
      </div>

      {entries.length > 0 || query.length > 0 ? (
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
            const title = getEntryDisplayTitle(entry, dict.entryFallbackTitle);
            const dateLabel = formatShortDate(entry.receivedAt ?? entry.createdAt, dict);
            const parts: string[] = [dateLabel];
            if (entry.sender && entry.sender.trim() !== title) parts.push(entry.sender);
            if (entry.hours && entry.hourlyRate) {
              const rateFmt = formatMoney(entry.hourlyRate, currency);
              parts.push(
                dict.locale === 'en-US'
                  ? `${entry.hours}h at ${rateFmt}`
                  : `${entry.hours} ч по ${rateFmt}`
              );
            }
            if (entry.note && entry.note.trim() !== title) parts.push(entry.note);
            const isSelected = isDesktop && selectedEntry?.id === entry.id;

            return (
              <div key={entry.id} role="listitem">
                <button
                  type="button"
                  className={
                    isSelected
                      ? 'history-row history-row-btn is-desktop-selected'
                      : 'history-row history-row-btn'
                  }
                  onClick={() => {
                    haptic('tap');
                    if (isDesktop) {
                      setSelectedId(entry.id);
                    } else {
                      onSelectEntry(entry);
                    }
                  }}
                  aria-label={dict.historyEditHintAria(title)}
                >
                  <AuraRipple tone="ghost" />
                  <span className="history-left">
                    <span className="history-source">{title}</span>
                    <span className="history-meta">{parts.join(' / ')}</span>
                  </span>
                  <span className="history-amount tabular">
                    {formatMoney(entry.amount, currency, { signed: true })}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  if (!isDesktop) {
    return (
      <section className="history-section" aria-label={dict.historyTitle}>
        {listColumn}
      </section>
    );
  }

  return (
    <section className="history-section is-desktop-split" aria-label={dict.historyTitle}>
      <div className="desktop-split-layout is-history-split">
        {listColumn}

        <aside className="desktop-detail-pane is-history-detail" aria-label={dict.desktopEntryDetailsTitle}>
          {selectedEntry ? (
            <div className="desktop-detail-inner">
              <div className="desktop-detail-head">
                <div className="desktop-detail-titles">
                  <span className="desktop-detail-eyebrow">{dict.desktopEntryDetailsTitle}</span>
                  <h2 className="desktop-detail-title">
                    {getEntryDisplayTitle(selectedEntry, dict.entryFallbackTitle)}
                  </h2>
                </div>
                <button
                  type="button"
                  className="sheet-close-btn"
                  aria-label={dict.entryTabEdit}
                  onClick={() => {
                    haptic('tap');
                    onSelectEntry(selectedEntry);
                  }}
                >
                  <Pencil size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              <div className="desktop-entry-amount-stage">
                {theme !== 'swiss' ? (
                  <DotMatrixAmount
                    value={selectedEntry.amount}
                    currencySymbol={currencySymbol}
                    className="desktop-entry-dot-amount"
                    shimmer
                  />
                ) : (
                  <span className="velvet-swiss-amount tabular">
                    {formatMoney(selectedEntry.amount, currency, { signed: true })}
                  </span>
                )}
              </div>

              <div className="desktop-entry-meta-list">
                <div className="desktop-entry-meta-row">
                  <span className="desktop-entry-meta-label">
                    <Calendar size={14} strokeWidth={1.9} aria-hidden="true" />
                    <span>{dict.receivedDateLabel}</span>
                  </span>
                  <span className="desktop-entry-meta-val tabular">
                    {formatShortDate(selectedEntry.receivedAt ?? selectedEntry.createdAt, dict)}
                  </span>
                </div>

                {selectedEntry.sender ? (
                  <div className="desktop-entry-meta-row">
                    <span className="desktop-entry-meta-label">
                      <User size={14} strokeWidth={1.9} aria-hidden="true" />
                      <span>{dict.senderLabel}</span>
                    </span>
                    <span className="desktop-entry-meta-val">{selectedEntry.sender}</span>
                  </div>
                ) : null}

                {selectedEntry.hours && selectedEntry.hourlyRate ? (
                  <div className="desktop-entry-meta-row">
                    <span className="desktop-entry-meta-label">
                      <Clock size={14} strokeWidth={1.9} aria-hidden="true" />
                      <span>{dict.modeHourly}</span>
                    </span>
                    <span className="desktop-entry-meta-val tabular">
                      {dict.locale === 'en-US'
                        ? `${selectedEntry.hours}h x ${formatMoney(selectedEntry.hourlyRate, currency)}`
                        : `${selectedEntry.hours} ч x ${formatMoney(selectedEntry.hourlyRate, currency)}`}
                    </span>
                  </div>
                ) : null}
              </div>

              {selectedEntry.note ? (
                <p className="desktop-entry-note">{selectedEntry.note}</p>
              ) : null}

              <div className="desktop-detail-actions">
                <button
                  type="button"
                  className="primary-submit-btn"
                  disabled={actionBusy}
                  onClick={() => {
                    haptic('tap');
                    onSelectEntry(selectedEntry);
                  }}
                >
                  <Pencil size={16} strokeWidth={2.1} aria-hidden="true" />
                  <span>{dict.entryTabEdit}</span>
                </button>

                <div className="two-col-grid">
                  {onReopenEntry ? (
                    <button
                      type="button"
                      className="secondary-action-btn"
                      disabled={actionBusy}
                      onClick={() => {
                        haptic('warning');
                        setActionBusy(true);
                        void onReopenEntry(selectedEntry).finally(() => setActionBusy(false));
                      }}
                    >
                      <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
                      <span>{dict.entryReopenBtn}</span>
                    </button>
                  ) : null}

                  {onDeleteEntry ? (
                    <button
                      type="button"
                      className="danger-action-btn"
                      disabled={actionBusy}
                      onClick={() => {
                        if (confirmDeleteId !== selectedEntry.id) {
                          haptic('warning');
                          setConfirmDeleteId(selectedEntry.id);
                          return;
                        }
                        haptic('delete');
                        setConfirmDeleteId(null);
                        setActionBusy(true);
                        void onDeleteEntry(selectedEntry).finally(() => setActionBusy(false));
                      }}
                    >
                      <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                      <span>
                        {confirmDeleteId === selectedEntry.id
                          ? dict.historyDeleteConfirmBtn
                          : dict.entryDeleteBtn}
                      </span>
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="desktop-detail-empty">
              <p className="empty-state-title">{dict.desktopSelectEntryHint}</p>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}

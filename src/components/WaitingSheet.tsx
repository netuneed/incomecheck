import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import { getEntryDisplayTitle } from '../lib/contacts';
import { formatMoney, formatShortDate } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { isPersistentDockOrPortalTarget } from '../lib/uiHelpers';
import { useIsDesktop } from '../lib/useIsDesktop';
import {
  filterAndSortWaitingEntries,
  isWaitingEntryOverdue,
  type WaitingFilterMode
} from '../lib/waitingFilter';
import type { CurrencyCode, EntryItem, ThemeId } from '../types/finance';
import { AuraRipple } from './AuraRipple';
import type { UnifiedPrimaryCta } from './BottomDock';
import { ClickSpark } from './ClickSpark';
import { DotMatrixText } from './DotMatrixText';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

interface WaitingSheetProps {
  open: boolean;
  theme: ThemeId;
  currency: CurrencyCode;
  today: string;
  entries: EntryItem[];
  pendingTotal: number;
  busyEntryIds: ReadonlySet<string>;
  keyboardOpen: boolean;
  dict: CopyDictionary;
  onMarkReceived: (entry: EntryItem) => void;
  onSelectEntry: (entry: EntryItem) => void;
  onAddDebt: () => void;
  onPrimaryCtaChange?: (cta: UnifiedPrimaryCta | null) => void;
  onClose: () => void;
}

function DotSep() {
  return (
    <svg className="dot-sep-svg" width="4" height="4" viewBox="0 0 4 4" aria-hidden="true">
      <circle cx="2" cy="2" r="1.5" fill="currentColor" />
    </svg>
  );
}

export function WaitingSheet({
  open,
  theme,
  currency,
  today,
  entries,
  pendingTotal,
  busyEntryIds,
  keyboardOpen,
  dict,
  onMarkReceived,
  onSelectEntry,
  onAddDebt,
  onPrimaryCtaChange,
  onClose
}: WaitingSheetProps) {
  const prefersReduced = useReducedMotion();
  const isDesktop = useIsDesktop();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<WaitingFilterMode>('all');
  const onAddDebtRef = useRef(onAddDebt);
  onAddDebtRef.current = onAddDebt;

  useEffect(() => {
    if (!open) {
      setQuery('');
      setFilter('all');
    }
  }, [open]);

  // Register unified mobile CTA while WaitingSheet is open
  useEffect(() => {
    if (!onPrimaryCtaChange) return;
    if (!open) {
      onPrimaryCtaChange(null);
      return;
    }
    onPrimaryCtaChange({
      visible: true,
      key: 'waiting-add-debt',
      label: dict.waitingSheetAddDebt,
      icon: 'plus',
      tone: 'waiting-add',
      onClick: () => onAddDebtRef.current()
    });
    return () => {
      onPrimaryCtaChange(null);
    };
  }, [dict.waitingSheetAddDebt, onPrimaryCtaChange, open]);

  const overdueCount = useMemo(
    () => entries.filter((entry) => isWaitingEntryOverdue(entry, today)).length,
    [entries, today]
  );

  const filteredEntries = useMemo(
    () =>
      filterAndSortWaitingEntries(entries, {
        filter,
        query,
        today,
        currency,
        dict
      }),
    [currency, dict, entries, filter, query, today]
  );

  const totalLabel = formatMoney(pendingTotal, currency);
  const refYear = Number(today.slice(0, 4)) || undefined;

  const filters: Array<{ id: WaitingFilterMode; label: string; count?: number }> = [
    { id: 'all', label: dict.waitingFilterAll },
    { id: 'overdue', label: dict.waitingFilterOverdue, count: overdueCount },
    { id: 'by_date', label: dict.waitingFilterByDate }
  ];

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      repositionInputs={false}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="vaul-overlay" />
        <Drawer.Content
          className={`vaul-content is-waiting-sheet${keyboardOpen ? ' is-keyboard-open' : ''}${
            !isDesktop ? ' has-unified-cta' : ''
          }`}
          onPointerDownOutside={(e) => {
            if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
          }}
        >
          <div className="expenses-sheet-hero waiting-sheet-hero">
            <div className="vaul-handle-bar is-on-aura" aria-hidden="true" />
            <button
              type="button"
              className="sheet-close-btn expenses-sheet-close"
              onClick={() => {
                haptic('tap');
                onClose();
              }}
              aria-label={dict.closeLabel}
            >
              <X size={18} strokeWidth={2.1} aria-hidden="true" />
            </button>

            <div className="expenses-hero-copy">
              <Drawer.Title className="expenses-hero-label">{dict.waitingTitle}</Drawer.Title>
              <Drawer.Description className="expenses-hero-paid tabular">
                {dict.recordsCount(entries.length)}
              </Drawer.Description>
              <div className="expenses-hero-total tabular">
                {theme !== 'swiss' ? (
                  <DotMatrixText
                    text={totalLabel}
                    className="sheet-dot-amount"
                    shimmer
                    paused={!open}
                  />
                ) : (
                  <span className="sheet-swiss-amount">{totalLabel}</span>
                )}
              </div>
            </div>
          </div>

          <div className="sheet-scroll-body waiting-sheet-body">
            {entries.length > 0 || query.length > 0 ? (
              <div className="waiting-sheet-controls">
                <div className="history-search-pill">
                  <Search
                    size={16}
                    strokeWidth={1.9}
                    className="history-search-icon"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    className="history-search-input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={dict.waitingSearchPlaceholder}
                    aria-label={dict.waitingSearchPlaceholder}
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

                <div
                  className="waiting-filter-pills"
                  role="group"
                  aria-label={dict.waitingTitle}
                >
                  {filters.map((item) => {
                    const active = filter === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={
                          active
                            ? 'choice-chip is-compact-tag-chip is-active'
                            : 'choice-chip is-compact-tag-chip'
                        }
                        aria-pressed={active}
                        onClick={() => {
                          haptic('tab');
                          setFilter(item.id);
                        }}
                      >
                        <span>{item.label}</span>
                        {item.count !== undefined && item.count > 0 ? (
                          <span className="waiting-filter-badge tabular">{item.count}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {entries.length === 0 ? (
              <div className="empty-state expenses-empty-state">
                <p className="empty-state-title">{dict.waitingEmpty}</p>
                <p className="empty-state-hint">{dict.waitingEmptyHint}</p>
              </div>
            ) : filteredEntries.length === 0 ? (
              <div className="empty-state expenses-empty-state">
                <p className="empty-state-title">
                  {filter === 'overdue' && !query.trim()
                    ? dict.waitingOverdueEmpty
                    : dict.waitingSearchEmpty}
                </p>
              </div>
            ) : (
              <div className="waiting-sheet-list" role="list">
                <AnimatePresence initial={false} mode="popLayout">
                  {filteredEntries.map((entry) => {
                    const title = getEntryDisplayTitle(entry, dict.entryFallbackTitle);
                    const dueText = entry.expectedAt
                      ? entry.expectedAt === today
                        ? dict.dueTodayLabel
                        : entry.expectedAt < today
                          ? dict.duePassedLabel
                          : `${dict.expectedByPrefix} ${formatShortDate(entry.expectedAt, dict, refYear)}`
                      : `${dict.sincePrefix} ${formatShortDate(entry.createdAt, dict, refYear)}`;
                    const isBusy = busyEntryIds.has(entry.id);
                    const overdue = isWaitingEntryOverdue(entry, today);

                    return (
                      <motion.div
                        key={entry.id}
                        layout={prefersReduced ? false : 'position'}
                        initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReduced ? { opacity: 0 } : { opacity: 0, x: 20, scale: 0.96 }}
                        transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                        role="listitem"
                        className="waiting-sheet-row"
                      >
                        <button
                          type="button"
                          className="waiting-sheet-row-info"
                          disabled={isBusy}
                          onClick={() => {
                            haptic('tap');
                            onClose();
                            onSelectEntry(entry);
                          }}
                          aria-label={`${dict.partialAction}: ${title}`}
                        >
                          <AuraRipple tone="ghost" />
                          <span className="waiting-sheet-row-top">
                            <span className="waiting-sheet-row-title">{title}</span>
                            <DotSep />
                            <span className="waiting-sheet-row-amount tabular">
                              {formatMoney(entry.remainingAmount, currency)}
                            </span>
                          </span>
                          <span className="waiting-sheet-row-meta">
                            <span className={overdue ? 'waiting-sheet-due-tag' : undefined}>
                              {dueText}
                            </span>
                            {entry.paidAmount > 0 ? (
                              <>
                                <DotSep />
                                <span className="tabular">
                                  {dict.entryRemainingOf(formatMoney(entry.amount, currency))}
                                </span>
                              </>
                            ) : null}
                            {entry.note ? (
                              <>
                                <DotSep />
                                <span className="waiting-sheet-note-snip">{entry.note}</span>
                              </>
                            ) : null}
                          </span>
                        </button>

                        <ClickSpark sparkCount={10} sparkRadius={44} sparkSize={12} duration={460}>
                          <motion.button
                            type="button"
                            className="receive-pill-btn"
                            disabled={isBusy}
                            onClick={() => {
                              haptic('tap');
                              onMarkReceived(entry);
                            }}
                            whileTap={prefersReduced ? undefined : { scale: 0.94 }}
                            transition={TACTILE_SPRING}
                          >
                            <AuraRipple tone="receive" />
                            <span>{dict.markReceived}</span>
                          </motion.button>
                        </ClickSpark>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </div>

          {isDesktop ? (
            <div className="sheet-footer-fixed">
              <motion.button
                type="button"
                className="sheet-cta-btn is-waiting-add"
                onClick={() => {
                  haptic('tap');
                  onAddDebt();
                }}
                whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                transition={TACTILE_SPRING}
              >
                <AuraRipple tone="ghost" />
                <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                <span>{dict.waitingSheetAddDebt}</span>
              </motion.button>
            </div>
          ) : null}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

import { useState, type PointerEvent } from 'react';
import { ChevronRight } from 'lucide-react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import type { CurrencyCode, EntryItem } from '../types/finance';
import { getEntryDisplayTitle } from '../lib/contacts';
import { formatMoney, formatShortDate, getCurrencySymbol } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';

interface WaitingListCardProps {
  entries: EntryItem[];
  pendingTotal: number;
  today: string;
  currency: CurrencyCode;
  busyEntryIds: ReadonlySet<string>;
  dict: CopyDictionary;
  onMarkReceived: (entry: EntryItem) => void;
  onOpenPartial: (entry: EntryItem) => void;
  onOpenWaitingSheet: () => void;
  onWavePulse?: (relX: number) => void;
}

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };
const ROW_LAYOUT_SPRING = { type: 'spring' as const, stiffness: 420, damping: 32 };

const NUMBER_SPIN_TIMING = { duration: 420, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
const NUMBER_TRANSFORM_TIMING = { duration: 360, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };

function DotSep() {
  return (
    <svg className="dot-sep-svg" width="4" height="4" viewBox="0 0 4 4" aria-hidden="true">
      <circle cx="2" cy="2" r="1.5" fill="currentColor" />
    </svg>
  );
}

export function WaitingListCard({
  entries,
  pendingTotal,
  today,
  currency,
  busyEntryIds,
  dict,
  onMarkReceived,
  onOpenPartial,
  onOpenWaitingSheet,
  onWavePulse
}: WaitingListCardProps) {
  const prefersReduced = useReducedMotion();
  const [pressing, setPressing] = useState(false);
  const currencySymbol = getCurrencySymbol(currency);

  const updateSpotlight = (e: PointerEvent<HTMLElement>) => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--spot-x', `${Math.round(e.clientX - rect.left)}px`);
    el.style.setProperty('--spot-y', `${Math.round(e.clientY - rect.top)}px`);
  };

  return (
    <motion.section
      className={
        pressing ? 'waiting-card aura-spotlight-card is-pressing' : 'waiting-card aura-spotlight-card'
      }
      aria-label={dict.waitingTitle}
      onPointerMove={updateSpotlight}
      onPointerDown={(e) => {
        updateSpotlight(e);
        setPressing(true);
      }}
      onPointerUp={() => setPressing(false)}
      onPointerCancel={() => setPressing(false)}
      onPointerLeave={() => setPressing(false)}
    >
      <button
        type="button"
        className="waiting-header waiting-header-btn"
        aria-label={dict.waitingOpenSheetAria}
        onClick={() => {
          haptic('tap');
          onOpenWaitingSheet();
        }}
      >
        <h2 className="card-title-label">{dict.waitingTitle}</h2>
        <div className="waiting-header-right">
          <div className="waiting-summary tabular">
            <span className="waiting-summary-sum">
              <NumberFlow
                value={Math.round(pendingTotal)}
                locales={dict.locale}
                format={{ useGrouping: true, maximumFractionDigits: 0 }}
                suffix={` ${currencySymbol}`}
                spinTiming={NUMBER_SPIN_TIMING}
                transformTiming={NUMBER_TRANSFORM_TIMING}
                respectMotionPreference
              />
            </span>
            <DotSep />
            <span className="waiting-summary-count">{entries.length}</span>
          </div>
          <span className="waiting-expand-pill" aria-hidden="true">
            <ChevronRight size={14} strokeWidth={2.2} />
          </span>
        </div>
      </button>

      {entries.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">{dict.waitingEmpty}</p>
          <p className="empty-state-hint">{dict.waitingEmptyHint}</p>
        </div>
      ) : (
        <div className="waiting-scroll" role="list">
          <AnimatePresence initial={false}>
            {entries.map((entry) => {
              const title = getEntryDisplayTitle(entry, dict.entryFallbackTitle);
              const refYear = Number(today.slice(0, 4)) || undefined;
              const dueText = entry.expectedAt
                ? entry.expectedAt === today
                  ? dict.dueTodayLabel
                  : entry.expectedAt < today
                    ? dict.duePassedLabel
                    : `${dict.expectedByPrefix} ${formatShortDate(entry.expectedAt, dict, refYear)}`
                : `${dict.sincePrefix} ${formatShortDate(entry.createdAt, dict, refYear)}`;

              const isBusy = busyEntryIds.has(entry.id);

              return (
                <motion.div
                  key={entry.id}
                  layout={prefersReduced ? false : 'position'}
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={
                    prefersReduced
                      ? { opacity: 0 }
                      : {
                          opacity: 0,
                          x: 18,
                          scale: 0.96,
                          height: 0,
                          paddingTop: 0,
                          paddingBottom: 0,
                          overflow: 'hidden'
                        }
                  }
                  transition={{
                    duration: 0.24,
                    ease: [0.23, 1, 0.32, 1],
                    layout: ROW_LAYOUT_SPRING
                  }}
                  role="listitem"
                  className={entry.isDue ? 'waiting-row is-due' : 'waiting-row'}
                >
                  <button
                    type="button"
                    className="waiting-row-info-btn"
                    onClick={() => {
                      haptic('tap');
                      onOpenPartial(entry);
                    }}
                    disabled={isBusy}
                    aria-label={`${dict.partialAction}: ${title}`}
                    title={dict.partialAction}
                  >
                    <AuraRipple tone="waiting" onPulse={onWavePulse} />
                    <span className="waiting-row-top">
                      <span className="waiting-row-title">{title}</span>
                      <DotSep />
                      <span className="waiting-row-amount tabular">
                        {formatMoney(entry.remainingAmount, currency)}
                      </span>
                    </span>

                    <span className="waiting-row-meta">
                      <span className={entry.isDue ? 'waiting-due-tag' : undefined}>{dueText}</span>
                      {entry.paidAmount > 0 ? (
                        <>
                          <DotSep />
                          <span className="tabular">
                            {dict.entryRemainingOf(formatMoney(entry.amount, currency))}
                          </span>
                        </>
                      ) : null}
                    </span>
                  </button>

                  <div className="waiting-row-actions">
                    <ClickSpark
                      sparkCount={10}
                      sparkRadius={44}
                      sparkSize={12}
                      duration={480}
                      onSpark={onWavePulse}
                    >
                      <motion.button
                        type="button"
                        className="receive-pill-btn"
                        onClick={() => {
                          haptic('tap');
                          onMarkReceived(entry);
                        }}
                        disabled={isBusy}
                        whileTap={prefersReduced ? undefined : { scale: 0.94 }}
                        transition={TACTILE_SPRING}
                      >
                        <AuraRipple tone="receive" />
                        <span>{dict.markReceived}</span>
                      </motion.button>
                    </ClickSpark>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </motion.section>
  );
}

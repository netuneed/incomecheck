import { useState, type PointerEvent } from 'react';
import NumberFlow from '@number-flow/react';
import { motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import type { ExpenseItem } from '../types/finance';
import { formatBillingDayShort } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { AuraRipple } from './AuraRipple';

interface ExpensesCardProps {
  month: string;
  expensesTotal: number;
  afterExpenses: number;
  nextExpense: ExpenseItem | null;
  dict: CopyDictionary;
  onOpenExpenses: () => void;
  onWavePulse?: (relX: number) => void;
}

const CARD_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

const NUMBER_SPIN_TIMING = { duration: 420, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
const NUMBER_TRANSFORM_TIMING = { duration: 360, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };

function DotSep() {
  return (
    <svg className="dot-sep-svg" width="4" height="4" viewBox="0 0 4 4" aria-hidden="true">
      <circle cx="2" cy="2" r="1.5" fill="currentColor" />
    </svg>
  );
}

export function ExpensesCard({
  month,
  expensesTotal,
  afterExpenses,
  nextExpense,
  dict,
  onOpenExpenses,
  onWavePulse
}: ExpensesCardProps) {
  const prefersReduced = useReducedMotion();
  const [pressing, setPressing] = useState(false);

  const nextDateText = nextExpense
    ? formatBillingDayShort(nextExpense.billingDay, month, dict)
    : null;

  const updateSpotlight = (e: PointerEvent<HTMLButtonElement>) => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--spot-x', `${Math.round(e.clientX - rect.left)}px`);
    el.style.setProperty('--spot-y', `${Math.round(e.clientY - rect.top)}px`);
  };

  return (
    <motion.button
      type="button"
      className={pressing ? 'expenses-card aura-spotlight-card is-pressing' : 'expenses-card aura-spotlight-card'}
      onClick={() => {
        haptic('tap');
        onOpenExpenses();
      }}
      onPointerMove={updateSpotlight}
      onPointerDown={(e) => {
        updateSpotlight(e);
        setPressing(true);
      }}
      onPointerUp={() => setPressing(false)}
      onPointerCancel={() => setPressing(false)}
      onPointerLeave={() => setPressing(false)}
      whileTap={prefersReduced ? undefined : { scale: 0.978, transition: CARD_SPRING }}
    >
      <AuraRipple tone="expenses" onPulse={onWavePulse} />

      <div className="expenses-top">
        <h2 className="card-title-label">{dict.expensesTitle}</h2>
      </div>

      <div className="expenses-bottom">
        <p className="expenses-total tabular">
          <NumberFlow
            value={Math.round(expensesTotal)}
            locales={dict.locale}
            format={{ useGrouping: true, maximumFractionDigits: 0 }}
            suffix=" ₽"
            spinTiming={NUMBER_SPIN_TIMING}
            transformTiming={NUMBER_TRANSFORM_TIMING}
            respectMotionPreference
          />
        </p>

        <span className="expenses-after-label">{dict.afterExpensesLabel}</span>

        <span className="expenses-next-subtitle">
          {nextExpense && nextDateText ? (
            <>
              <span className="expenses-next-name">{nextExpense.name}</span>
              <DotSep />
              <span className="expenses-next-date">{nextDateText}</span>
            </>
          ) : (
            <span className="expenses-next-name">
              {expensesTotal > 0 ? dict.expensesAllPaidSubtitle : dict.expensesEmptySubtitle}
            </span>
          )}
        </span>

        <span
          className={
            afterExpenses < 0
              ? 'expenses-after-value is-negative tabular'
              : 'expenses-after-value tabular'
          }
        >
          <NumberFlow
            value={Math.round(afterExpenses)}
            locales={dict.locale}
            format={{ useGrouping: true, maximumFractionDigits: 0 }}
            suffix=" ₽"
            spinTiming={NUMBER_SPIN_TIMING}
            transformTiming={NUMBER_TRANSFORM_TIMING}
            respectMotionPreference
          />
        </span>
      </div>
    </motion.button>
  );
}

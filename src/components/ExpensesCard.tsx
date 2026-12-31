import { useState, type PointerEvent } from 'react';
import NumberFlow from '@number-flow/react';
import { motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import { getCurrencySymbol } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import type { CurrencyCode } from '../types/finance';
import { AuraRipple } from './AuraRipple';

interface ExpensesCardProps {
  expensesTotal: number;
  afterExpenses: number;
  currency: CurrencyCode;
  dict: CopyDictionary;
  onOpenExpenses: () => void;
  onWavePulse?: (relX: number) => void;
}

const CARD_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };
const NUMBER_SPIN_TIMING = { duration: 420, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
const NUMBER_TRANSFORM_TIMING = { duration: 360, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };

export function ExpensesCard({
  expensesTotal,
  afterExpenses,
  currency,
  dict,
  onOpenExpenses,
  onWavePulse
}: ExpensesCardProps) {
  const prefersReduced = useReducedMotion();
  const [pressing, setPressing] = useState(false);
  const currencySymbol = getCurrencySymbol(currency);

  const updateSpotlight = (e: PointerEvent<HTMLButtonElement>) => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--spot-x', `${Math.round(e.clientX - rect.left)}px`);
    el.style.setProperty('--spot-y', `${Math.round(e.clientY - rect.top)}px`);
  };

  return (
    <motion.button
      type="button"
      className={
        pressing ? 'expenses-card aura-spotlight-card is-pressing' : 'expenses-card aura-spotlight-card'
      }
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

      <div className="expenses-compact-top">
        <h2 className="expenses-compact-title">{dict.expensesTitle}</h2>
      </div>

      <div className="expenses-compact-row">
        <span
          className={
            afterExpenses < 0
              ? 'expenses-net-line is-negative tabular'
              : 'expenses-net-line tabular'
          }
        >
          <span className="expenses-net-prefix">{dict.netAfterExpensesPrefix} </span>
          <NumberFlow
            value={Math.round(afterExpenses)}
            locales={dict.locale}
            format={{ useGrouping: true, maximumFractionDigits: 0 }}
            suffix={` ${currencySymbol}`}
            spinTiming={NUMBER_SPIN_TIMING}
            transformTiming={NUMBER_TRANSFORM_TIMING}
            respectMotionPreference
          />
        </span>

        <span className="expenses-sum-line tabular">
          <NumberFlow
            value={Math.round(expensesTotal)}
            locales={dict.locale}
            format={{ useGrouping: true, maximumFractionDigits: 0 }}
            suffix={` ${currencySymbol}`}
            spinTiming={NUMBER_SPIN_TIMING}
            transformTiming={NUMBER_TRANSFORM_TIMING}
            respectMotionPreference
          />
        </span>
      </div>
    </motion.button>
  );
}

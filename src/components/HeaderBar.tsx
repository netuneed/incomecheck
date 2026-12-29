import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import { formatMonthLabel } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { AuraRipple } from './AuraRipple';
import { BlurText } from './BlurText';

interface HeaderBarProps {
  month: string;
  currentYear: number;
  monthMenuOpen: boolean;
  dict: CopyDictionary;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onToggleMonthMenu: () => void;
}

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

export function HeaderBar({
  month,
  currentYear,
  monthMenuOpen,
  dict,
  onPrevMonth,
  onNextMonth,
  onToggleMonthMenu
}: HeaderBarProps) {
  const prefersReduced = useReducedMotion();
  const monthLabel = formatMonthLabel(month, dict, currentYear);

  return (
    <header className="header-bar">
      <div className="month-switcher">
        <motion.button
          type="button"
          className="bare-nav-btn"
          onClick={() => {
            haptic('month');
            onPrevMonth();
          }}
          aria-label={dict.prevMonthAria}
          whileTap={prefersReduced ? undefined : { scale: 0.88 }}
          transition={TACTILE_SPRING}
        >
          <AuraRipple tone="ghost" />
          <ChevronLeft size={19} strokeWidth={1.9} aria-hidden="true" />
        </motion.button>

        <motion.button
          type="button"
          className={monthMenuOpen ? 'month-label-btn is-open' : 'month-label-btn'}
          onClick={() => {
            haptic('tap');
            onToggleMonthMenu();
          }}
          aria-expanded={monthMenuOpen}
          aria-haspopup="menu"
          whileTap={prefersReduced ? undefined : { scale: 0.96 }}
          transition={TACTILE_SPRING}
        >
          <AuraRipple tone="ghost" />
          <BlurText text={monthLabel} className="month-label-text" />
          <ChevronDown
            size={15}
            strokeWidth={1.8}
            className={monthMenuOpen ? 'month-label-caret is-open' : 'month-label-caret'}
            aria-hidden="true"
          />
        </motion.button>

        <motion.button
          type="button"
          className="bare-nav-btn"
          onClick={() => {
            haptic('month');
            onNextMonth();
          }}
          aria-label={dict.nextMonthAria}
          whileTap={prefersReduced ? undefined : { scale: 0.88 }}
          transition={TACTILE_SPRING}
        >
          <AuraRipple tone="ghost" />
          <ChevronRight size={19} strokeWidth={1.9} aria-hidden="true" />
        </motion.button>
      </div>
    </header>
  );
}

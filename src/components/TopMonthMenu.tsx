import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import { haptic } from '../lib/nativeBridge';

interface MonthGridProps {
  selectedMonth: string;
  currentMonth: string;
  monthsWithEntries: string[];
  dict: CopyDictionary;
  onSelectMonth: (month: string) => void;
  onClose: () => void;
  showCloseButton?: boolean;
}

export function MonthGridContent({
  selectedMonth,
  currentMonth,
  monthsWithEntries,
  dict,
  onSelectMonth,
  onClose,
  showCloseButton = true
}: MonthGridProps) {
  const prefersReduced = useReducedMotion();
  const selectedYear = Number(selectedMonth.slice(0, 4)) || new Date().getFullYear();
  const currentYear = Number(currentMonth.slice(0, 4)) || new Date().getFullYear();
  const [viewYear, setViewYear] = useState<number>(selectedYear);

  useEffect(() => {
    setViewYear(selectedYear);
  }, [selectedYear]);

  const entriesMonthSet = useMemo(() => new Set(monthsWithEntries), [monthsWithEntries]);
  const yearChoices = [viewYear - 1, viewYear, viewYear + 1];

  return (
    <div className="month-grid-shell">
      <div className="month-year-bar">
        <div className="month-year-switcher" role="group" aria-label={dict.calendarTitle}>
          <button
            type="button"
            className="month-year-arrow"
            onClick={() => {
              haptic('month');
              setViewYear((y) => y - 1);
            }}
            aria-label={dict.prevYearAria}
          >
            <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
          </button>

          <div className="month-year-pills">
            {yearChoices.map((yr) => (
              <button
                key={yr}
                type="button"
                className={yr === viewYear ? 'month-year-btn is-active tabular' : 'month-year-btn tabular'}
                onClick={() => {
                  haptic('month');
                  setViewYear(yr);
                }}
                aria-pressed={yr === viewYear}
              >
                {yr}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="month-year-arrow"
            onClick={() => {
              haptic('month');
              setViewYear((y) => y + 1);
            }}
            aria-label={dict.nextYearAria}
          >
            <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        {showCloseButton ? (
          <button
            type="button"
            className="sheet-close-btn month-close-btn"
            onClick={onClose}
            aria-label={dict.closeLabel}
          >
            <X size={17} strokeWidth={2} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="month-grid-4x3" role="menu" aria-label={dict.calendarTitle}>
        {dict.monthsGrid.map((shortLabel, idx) => {
          const monthNum = String(idx + 1).padStart(2, '0');
          const ym = `${viewYear}-${monthNum}`;
          const isSelected = ym === selectedMonth;
          const isCurrent = ym === currentMonth;
          const hasEntries = entriesMonthSet.has(ym);

          return (
            <motion.button
              key={ym}
              type="button"
              role="menuitemradio"
              aria-checked={isSelected}
              aria-label={`${dict.months[idx]} ${viewYear}`}
              className={`month-grid-cell${isSelected ? ' is-selected' : ''}${
                isCurrent && !isSelected ? ' is-current' : ''
              }`}
              whileTap={prefersReduced ? undefined : { scale: 0.94 }}
              onClick={() => {
                haptic('month');
                onSelectMonth(ym);
                onClose();
              }}
            >
              <span className="month-grid-label">{shortLabel}</span>
              <span
                className={hasEntries ? 'month-entry-dot is-visible' : 'month-entry-dot'}
                aria-hidden="true"
              />
            </motion.button>
          );
        })}
      </div>

      {selectedMonth !== currentMonth || viewYear !== currentYear ? (
        <div className="month-today-row">
          <button
            type="button"
            className="month-today-btn"
            onClick={() => {
              haptic('month');
              setViewYear(currentYear);
              onSelectMonth(currentMonth);
              onClose();
            }}
          >
            {dict.backToCurrentMonth}
          </button>
        </div>
      ) : null}
    </div>
  );
}

interface TopMonthMenuProps {
  open: boolean;
  selectedMonth: string;
  currentMonth: string;
  monthsWithEntries: string[];
  dict: CopyDictionary;
  onSelectMonth: (month: string) => void;
  onClose: () => void;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

export function TopMonthMenu({
  open,
  selectedMonth,
  currentMonth,
  monthsWithEntries,
  dict,
  onSelectMonth,
  onClose
}: TopMonthMenuProps) {
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <div className="top-dropdown-layer" role="dialog" aria-modal="true" aria-label={dict.calendarTitle}>
          <motion.div
            className="top-dropdown-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReduced ? 0.05 : 0.2 }}
            onClick={onClose}
            aria-hidden="true"
          />

          <motion.div
            className="top-dropdown-panel"
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -22, scaleY: 0.96 }}
            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scaleY: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -22, scaleY: 0.96 }}
            transition={{ duration: prefersReduced ? 0.05 : 0.26, ease: EASE_OUT }}
          >
            <div className="top-dropdown-inner">
              <MonthGridContent
                selectedMonth={selectedMonth}
                currentMonth={currentMonth}
                monthsWithEntries={monthsWithEntries}
                dict={dict}
                onSelectMonth={onSelectMonth}
                onClose={onClose}
              />
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

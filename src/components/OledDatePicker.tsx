import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import { useAndroidBack } from '../lib/androidBackStack';
import { computeQuickExpectedDate, formatShortDate, getTodayYmd } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { useIsDesktop } from '../lib/useIsDesktop';

const SHEET_EASE = [0.23, 1, 0.32, 1] as const;

interface OledDatePickerProps {
  value: string;
  onChange: (nextYmd: string) => void;
  dict: CopyDictionary;
  label?: string;
  ariaLabel?: string;
  variant?: 'velvet' | 'flat';
  defaultOpen?: boolean;
  showQuickChips?: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseYmdParts(ymd: string): { year: number; monthIdx: number; day: number } {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const year = Number(m[1]);
    const monthIdx = Math.min(11, Math.max(0, Number(m[2]) - 1));
    const day = Math.min(31, Math.max(1, Number(m[3])));
    return { year, monthIdx, day };
  }
  const now = new Date();
  return { year: now.getFullYear(), monthIdx: now.getMonth(), day: now.getDate() };
}

function buildCalendarCells(year: number, monthIdx: number): Array<{ ymd: string; day: number } | null> {
  const firstDay = new Date(year, monthIdx, 1);
  // Monday-first grid: Mon=0 .. Sun=6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const cells: Array<{ ymd: string; day: number } | null> = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({
      ymd: `${year}-${pad2(monthIdx + 1)}-${pad2(d)}`,
      day: d
    });
  }
  return cells;
}

export function OledDatePicker({
  value,
  onChange,
  dict,
  label,
  ariaLabel,
  variant = 'velvet',
  defaultOpen = false,
  showQuickChips = true
}: OledDatePickerProps) {
  const prefersReduced = useReducedMotion();
  const isDesktop = useIsDesktop();
  const todayYmd = getTodayYmd();
  const effectiveValue = value || todayYmd;
  const initialParts = parseYmdParts(effectiveValue);

  const [open, setOpen] = useState<boolean>(defaultOpen);
  const [viewYear, setViewYear] = useState<number>(initialParts.year);
  const [viewMonthIdx, setViewMonthIdx] = useState<number>(initialParts.monthIdx);

  useEffect(() => {
    if (!open) return;
    const parts = parseYmdParts(effectiveValue);
    setViewYear(parts.year);
    setViewMonthIdx(parts.monthIdx);
  }, [open, effectiveValue]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  useAndroidBack(open, () => {
    haptic('tap');
    setOpen(false);
  });

  const tomorrowYmd = useMemo(() => computeQuickExpectedDate('tomorrow'), []);
  const fridayYmd = useMemo(() => computeQuickExpectedDate('friday'), []);
  const cells = useMemo(() => buildCalendarCells(viewYear, viewMonthIdx), [viewYear, viewMonthIdx]);

  const currentYear = Number(todayYmd.slice(0, 4));
  const selectedParts = parseYmdParts(effectiveValue);
  const formattedTriggerDate =
    selectedParts.year !== currentYear
      ? `${formatShortDate(effectiveValue, dict)} ${selectedParts.year}`
      : formatShortDate(effectiveValue, dict);

  const handleSelectDate = (ymd: string) => {
    haptic('tap');
    onChange(ymd);
    setOpen(false);
  };

  const shiftViewMonth = (delta: number) => {
    haptic('month');
    const next = new Date(viewYear, viewMonthIdx + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonthIdx(next.getMonth());
  };

  const triggerClass =
    variant === 'velvet'
      ? 'oled-date-trigger is-velvet-date-trigger tabular'
      : 'oled-date-trigger tabular';

  const dialogTitle = label ?? dict.datePickerTitle;

  const portalNode =
    typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
            {open ? (
              <div
                className="oled-date-portal-layer"
                role="dialog"
                aria-modal="true"
                aria-label={dialogTitle}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <motion.div
                  className="oled-date-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: prefersReduced ? 0.05 : 0.2 }}
                  onClick={() => {
                    haptic('tap');
                    setOpen(false);
                  }}
                  aria-hidden="true"
                />

                <motion.div
                  className="oled-date-sheet is-oled-date-sheet"
                  initial={
                    prefersReduced
                      ? { opacity: 0 }
                      : isDesktop
                        ? { opacity: 0, scale: 0.96, y: 12 }
                        : { opacity: 0, y: 42 }
                  }
                  animate={
                    prefersReduced
                      ? { opacity: 1 }
                      : isDesktop
                        ? { opacity: 1, scale: 1, y: 0 }
                        : { opacity: 1, y: 0 }
                  }
                  exit={
                    prefersReduced
                      ? { opacity: 0 }
                      : isDesktop
                        ? { opacity: 0, scale: 0.96, y: 10 }
                        : { opacity: 0, y: 42 }
                  }
                  transition={{ duration: prefersReduced ? 0.05 : 0.24, ease: SHEET_EASE }}
                >
                  <div className="vaul-handle-bar is-on-aura" aria-hidden="true" />
                  <div className="oled-date-sheet-body">
                    <div className="oled-date-sheet-head">
                      <h3 className="oled-date-sheet-title">{dialogTitle}</h3>
                      <button
                        type="button"
                        className="sheet-close-btn"
                        aria-label={dict.closeLabel}
                        onClick={() => {
                          haptic('tap');
                          setOpen(false);
                        }}
                      >
                        <X size={18} strokeWidth={2.1} aria-hidden="true" />
                      </button>
                    </div>

                    {showQuickChips ? (
                      <div className="oled-date-quick-row">
                        <motion.button
                          type="button"
                          className={
                            effectiveValue === todayYmd
                              ? 'oled-date-quick-chip is-active'
                              : 'oled-date-quick-chip'
                          }
                          whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                          onClick={() => handleSelectDate(todayYmd)}
                        >
                          {dict.chipToday}
                        </motion.button>
                        <motion.button
                          type="button"
                          className={
                            effectiveValue === tomorrowYmd
                              ? 'oled-date-quick-chip is-active'
                              : 'oled-date-quick-chip'
                          }
                          whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                          onClick={() => handleSelectDate(tomorrowYmd)}
                        >
                          {dict.chipTomorrow}
                        </motion.button>
                        <motion.button
                          type="button"
                          className={
                            effectiveValue === fridayYmd
                              ? 'oled-date-quick-chip is-active'
                              : 'oled-date-quick-chip'
                          }
                          whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                          onClick={() => handleSelectDate(fridayYmd)}
                        >
                          {dict.chipFriday}
                        </motion.button>
                      </div>
                    ) : null}

                    <div className="oled-date-month-bar">
                      <button
                        type="button"
                        className="month-year-arrow"
                        aria-label={dict.prevMonthAria}
                        onClick={() => shiftViewMonth(-1)}
                      >
                        <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
                      </button>
                      <span className="oled-date-month-label tabular">
                        {dict.months[viewMonthIdx]} {viewYear}
                      </span>
                      <button
                        type="button"
                        className="month-year-arrow"
                        aria-label={dict.nextMonthAria}
                        onClick={() => shiftViewMonth(1)}
                      >
                        <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="oled-date-weekdays" aria-hidden="true">
                      {dict.weekdaysShort.map((dayName) => (
                        <span key={dayName} className="oled-date-weekday">
                          {dayName}
                        </span>
                      ))}
                    </div>

                    <div className="oled-date-grid" role="grid" aria-label={dialogTitle}>
                      {cells.map((cell, idx) => {
                        if (!cell) {
                          return (
                            <span
                              key={`empty-${idx}`}
                              className="oled-date-empty"
                              aria-hidden="true"
                            />
                          );
                        }
                        const isSelected = cell.ymd === effectiveValue;
                        const isToday = cell.ymd === todayYmd;
                        return (
                          <motion.button
                            key={cell.ymd}
                            type="button"
                            className={`oled-date-day tabular${isSelected ? ' is-selected' : ''}${
                              isToday && !isSelected ? ' is-today' : ''
                            }`}
                            aria-pressed={isSelected}
                            aria-label={`${cell.day} ${dict.months[viewMonthIdx]} ${viewYear}`}
                            whileTap={prefersReduced ? undefined : { scale: 0.92 }}
                            onClick={() => handleSelectDate(cell.ymd)}
                          >
                            <span>{cell.day}</span>
                            {isToday && !isSelected ? (
                              <span className="oled-date-today-dot" aria-hidden="true" />
                            ) : null}
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                </motion.div>
              </div>
            ) : null}
          </AnimatePresence>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        className={triggerClass}
        aria-label={ariaLabel ?? dialogTitle}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          haptic('tap');
          setOpen(true);
        }}
      >
        <Calendar size={15} strokeWidth={2} className="oled-date-trigger-icon" aria-hidden="true" />
        <span className="oled-date-trigger-value">{formattedTriggerDate}</span>
      </button>
      {portalNode}
    </>
  );
}

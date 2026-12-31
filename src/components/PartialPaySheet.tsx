import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  Minus,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Send,
  Share2,
  Trash2,
  X
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import type {
  ClientItem,
  CurrencyCode,
  EntryItem,
  ThemeId,
  ToastKind,
  UpdateEntryInput
} from '../types/finance';
import { stepAmount } from '../lib/amountStepper';
import { getDotDisplayNumericEnd } from '../lib/caretMap';
import {
  buildTelegramHref,
  buildTelHref,
  findMatchingClientByName,
  getEntryDisplayTitle
} from '../lib/contacts';
import { formatMoney, getCurrencySymbol, getTodayYmd } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { isPersistentDockOrPortalTarget, shareOrCopyReminder } from '../lib/uiHelpers';
import { useIsDesktop } from '../lib/useIsDesktop';
import { AuraRipple } from './AuraRipple';
import type { UnifiedPrimaryCta } from './BottomDock';
import { ClickSpark } from './ClickSpark';
import {
  DotMatrixText,
  formatDotInputDisplay,
  mapDisplayIndexToRawIndex,
  mapRawCaretToDisplayIndex
} from './DotMatrixText';
import { OledDatePicker } from './OledDatePicker';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

interface PartialPaySheetProps {
  entry: EntryItem | null;
  theme: ThemeId;
  currency: CurrencyCode;
  keyboardOpen: boolean;
  clients: ClientItem[];
  dict: CopyDictionary;
  onConfirmPartial: (entry: EntryItem, paidAmount: number, receivedAt?: string) => Promise<void>;
  onUpdateEntry: (entry: EntryItem, patch: UpdateEntryInput) => Promise<void>;
  onDeleteEntry: (entry: EntryItem) => Promise<void>;
  onReopenEntry: (entry: EntryItem) => Promise<void>;
  onPrimaryCtaChange?: (cta: UnifiedPrimaryCta | null) => void;
  onToast: (message: string, kind?: ToastKind) => void;
  onClose: () => void;
}

export function PartialPaySheet({
  entry,
  theme,
  currency,
  keyboardOpen,
  clients,
  dict,
  onConfirmPartial,
  onUpdateEntry,
  onDeleteEntry,
  onReopenEntry,
  onPrimaryCtaChange,
  onToast,
  onClose
}: PartialPaySheetProps) {
  const prefersReduced = useReducedMotion();
  const isDesktop = useIsDesktop();
  const mainAmountInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const partialInputRef = useRef<HTMLInputElement | null>(null);
  const marqueeViewportRef = useRef<HTMLSpanElement | null>(null);
  const marqueeTrackRef = useRef<HTMLSpanElement | null>(null);
  const submitLockRef = useRef(false);
  const closePulseTimerRef = useRef<number | null>(null);
  const currencySymbol = getCurrencySymbol(currency);

  const [marqueeState, setMarqueeState] = useState<{
    overflowing: boolean;
    shiftPx: number;
    durationSec: number;
  }>({ overflowing: false, shiftPx: 0, durationSec: 8.5 });

  // Editable core state (single minimal screen, zero Оплата | Изменить tabs)
  const [clientName, setClientName] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [dateStr, setDateStr] = useState(() => getTodayYmd());
  const [mainAmountStr, setMainAmountStr] = useState('');
  const [amountFocused, setAmountFocused] = useState(false);
  const [caretRawPos, setCaretRawPos] = useState<number | null>(null);
  const [note, setNote] = useState('');

  // Collapsible partial payment panel
  const [partialOpen, setPartialOpen] = useState(false);
  const [partialValueStr, setPartialValueStr] = useState('');

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmPulsing, setConfirmPulsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!entry) {
      setConfirmPulsing(false);
      setAmountFocused(false);
      setEditingName(false);
      setConfirmDelete(false);
      return;
    }
    const isPending = entry.status === 'pending';
    const initialTitle = getEntryDisplayTitle(entry, dict.entryFallbackTitle);
    setClientName(initialTitle);
    setEditingName(false);
    setDateStr(isPending ? getTodayYmd() : (entry.receivedAt ?? entry.createdAt));
    const displayDebt = isPending ? entry.remainingAmount : entry.amount;
    const amtStr = String(Math.round(displayDebt));
    setMainAmountStr(amtStr);
    setCaretRawPos(amtStr.length);
    setNote(entry.note ?? '');
    setPartialOpen(false);
    const defaultPartial =
      displayDebt > 2000 ? Math.min(2000, Math.round(displayDebt / 2)) : Math.round(displayDebt / 2);
    setPartialValueStr(defaultPartial > 0 ? String(defaultPartial) : '');
    setConfirmDelete(false);
    setConfirmPulsing(false);
    setError(null);
  }, [entry, dict.entryFallbackTitle]);

  useEffect(() => {
    return () => {
      if (closePulseTimerRef.current !== null) {
        window.clearTimeout(closePulseTimerRef.current);
      }
    };
  }, []);

  const isPending = entry?.status === 'pending';
  const isReceivedEntry = entry?.status === 'received';

  const parsedMainAmount = Number(mainAmountStr.replace(/\s+/g, '').replace(',', '.')) || 0;
  const parsedPartialRaw = Number(partialValueStr.replace(/\s+/g, '').replace(',', '.')) || 0;
  const clampedPartial = Math.max(0, Math.min(parsedMainAmount, parsedPartialRaw));
  const partialRemaining = Math.max(0, Math.round((parsedMainAmount - clampedPartial) * 100) / 100);

  const payAmountNow = isPending
    ? partialOpen
      ? clampedPartial
      : parsedMainAmount
    : parsedMainAmount;

  const initialTitle = entry ? getEntryDisplayTitle(entry, dict.entryFallbackTitle) : '';
  const initialBaseAmount = entry
    ? isPending
      ? entry.remainingAmount
      : entry.amount
    : 0;
  const hasMetadataOrAmountEdits = Boolean(
    entry &&
      (clientName.trim() !== initialTitle ||
        note.trim() !== (entry.note ?? '').trim() ||
        Math.abs(parsedMainAmount - initialBaseAmount) > 0.01)
  );

  const canSubmitMain = Boolean(
    entry &&
      (isPending
        ? parsedMainAmount > 0 && payAmountNow > 0 && payAmountNow <= parsedMainAmount + 0.001
        : parsedMainAmount > 0)
  );

  const ctaLabel = isPending
    ? payAmountNow > 0
      ? `${dict.partialConfirm} ${formatMoney(payAmountNow, currency)}`
      : dict.partialConfirm
    : dict.entrySaveChanges;

  // Register unified mobile primary CTA while PartialPaySheet is open (BUG-04)
  useEffect(() => {
    if (!onPrimaryCtaChange) return;
    if (!entry) {
      onPrimaryCtaChange(null);
      return;
    }
    onPrimaryCtaChange({
      visible: true,
      key: isReceivedEntry ? 'entry-edit-save' : 'entry-pay-confirm',
      label: ctaLabel,
      icon: 'none',
      tone: isReceivedEntry ? 'velvet-received' : 'velvet-pending',
      disabled: !canSubmitMain || submitting,
      formId: 'entry-main-form'
    });
    return () => {
      onPrimaryCtaChange(null);
    };
  }, [canSubmitMain, ctaLabel, entry, isReceivedEntry, onPrimaryCtaChange, submitting]);

  const linkedClient = useMemo(() => {
    if (!entry) return null;
    if (entry.clientId) {
      const byId = clients.find((c) => c.id === entry.clientId);
      if (byId) return byId;
    }
    const candidate = clientName.trim() || entry.sender?.trim() || '';
    return candidate ? findMatchingClientByName(clients, candidate) : null;
  }, [clients, clientName, entry]);

  const cleanPhoneHref = buildTelHref(linkedClient?.phone);
  const telegramHref = buildTelegramHref(linkedClient?.telegram);

  const triggerCloseWithPulse = () => {
    if (prefersReduced) {
      onClose();
      return;
    }
    setConfirmPulsing(true);
    if (closePulseTimerRef.current !== null) {
      window.clearTimeout(closePulseTimerRef.current);
    }
    closePulseTimerRef.current = window.setTimeout(() => {
      closePulseTimerRef.current = null;
      setConfirmPulsing(false);
      onClose();
    }, 210);
  };

  const syncCaretFromInput = (input: HTMLInputElement | null) => {
    if (!input) return;
    setCaretRawPos(input.selectionStart ?? input.value.length);
  };

  const handleStep = (direction: 'up' | 'down') => {
    haptic('tap');
    const nextVal = stepAmount(parsedMainAmount, direction);
    const nextStr = nextVal > 0 ? String(nextVal) : '';
    setMainAmountStr(nextStr);
    setCaretRawPos(nextStr.length);
    if (partialOpen && parsedPartialRaw > nextVal) {
      setPartialValueStr(nextVal > 0 ? String(nextVal) : '');
    }
    if (error) setError(null);
  };

  const buildUpdatePatch = (): UpdateEntryInput | null => {
    if (!entry) return null;
    const trimmedName = clientName.trim() || initialTitle;
    const matchedClient = findMatchingClientByName(clients, trimmedName);
    const nextTotalAmount = isPending
      ? Math.round((entry.paidAmount + parsedMainAmount) * 100) / 100
      : parsedMainAmount;

    const patch: UpdateEntryInput = {
      clientId: matchedClient?.id ?? entry.clientId ?? null,
      amount: nextTotalAmount,
      source: trimmedName,
      sender: trimmedName,
      note: note.trim() || null
    };
    if (!isPending && dateStr) {
      patch.receivedAt = dateStr;
    }
    return patch;
  };

  const handleSaveEditsOnly = async () => {
    if (!entry || submitLockRef.current) return;
    if (parsedMainAmount <= 0) {
      haptic('error');
      setError(dict.validationAmountPositive);
      return;
    }
    const patch = buildUpdatePatch();
    if (!patch) return;

    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      await onUpdateEntry(entry, patch);
      triggerCloseWithPulse();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : dict.errorSaveGeneric);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handlePrimarySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!entry || submitLockRef.current) return;
    if (!canSubmitMain) {
      haptic('error');
      setError(dict.validationAmountPositive);
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      if (!isPending) {
        const patch = buildUpdatePatch();
        if (patch) {
          await onUpdateEntry(entry, patch);
        }
        triggerCloseWithPulse();
        return;
      }

      // If user adjusted debt amount / name / note before confirming payment, persist edit first
      let entryToSettle = entry;
      if (hasMetadataOrAmountEdits) {
        const patch = buildUpdatePatch();
        if (patch) {
          await onUpdateEntry(entry, patch);
          entryToSettle = {
            ...entry,
            amount: patch.amount ?? entry.amount,
            remainingAmount: parsedMainAmount,
            sender: patch.sender ?? entry.sender,
            source: patch.source ?? entry.source,
            note: patch.note ?? entry.note
          };
        }
      }

      await onConfirmPartial(entryToSettle, payAmountNow, dateStr || undefined);
      triggerCloseWithPulse();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : dict.errorSaveGeneric);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleShareReminder = async () => {
    if (!entry) return;
    const name = clientName.trim() || linkedClient?.name || entry.sender || null;
    const amountForText = parsedMainAmount > 0 ? parsedMainAmount : entry.remainingAmount;
    const text = dict.clientRemindTemplate(name, formatMoney(amountForText, currency));
    const outcome = await shareOrCopyReminder(text, dict.clientRemindAction);
    if (outcome === 'shared') {
      onToast(dict.clientRemindSharedToast, 'success');
    } else if (outcome === 'copied') {
      onToast(dict.clientRemindCopiedToast, 'success');
    } else if (outcome === 'fallback') {
      onToast(text, 'info');
    }
  };

  const handleDelete = async () => {
    if (!entry || submitLockRef.current) return;
    if (!confirmDelete) {
      haptic('warning');
      setConfirmDelete(true);
      return;
    }
    submitLockRef.current = true;
    haptic('delete');
    setSubmitting(true);
    setError(null);
    try {
      await onDeleteEntry(entry);
      onClose();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : dict.errorDeleteGeneric);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleReopen = async () => {
    if (!entry || submitLockRef.current) return;
    submitLockRef.current = true;
    haptic('warning');
    setSubmitting(true);
    setError(null);
    try {
      await onReopenEntry(entry);
      onClose();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : dict.errorReopenGeneric);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const mainDotsText = formatDotInputDisplay(mainAmountStr, currencySymbol);
  const caretDisplayIndex = mapRawCaretToDisplayIndex(
    mainAmountStr,
    caretRawPos,
    mainDotsText,
    currencySymbol
  );
  const displayName = clientName.trim() || initialTitle || dict.entryFallbackTitle;

  useEffect(() => {
    if (!entry) {
      setMarqueeState({ overflowing: false, shiftPx: 0, durationSec: 8.5 });
      return;
    }

    const measure = () => {
      const vp = marqueeViewportRef.current;
      const track = marqueeTrackRef.current;
      if (!vp || !track) return;
      const overflow = Math.ceil(track.scrollWidth - vp.clientWidth);
      if (overflow > 2) {
        const shiftPx = overflow + 18;
        const durationSec = Number(Math.max(7.5, Math.min(14, 5.8 + overflow / 26)).toFixed(2));
        setMarqueeState((prev) =>
          prev.overflowing && prev.shiftPx === shiftPx && prev.durationSec === durationSec
            ? prev
            : { overflowing: true, shiftPx, durationSec }
        );
      } else {
        setMarqueeState((prev) =>
          !prev.overflowing ? prev : { overflowing: false, shiftPx: 0, durationSec: 8.5 }
        );
      }
    };

    const raf1 = window.requestAnimationFrame(() => {
      measure();
    });
    const timer = window.setTimeout(measure, 260);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && marqueeViewportRef.current) ro.observe(marqueeViewportRef.current);
    if (ro && marqueeTrackRef.current) ro.observe(marqueeTrackRef.current);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(timer);
      ro?.disconnect();
    };
  }, [entry, displayName, dateStr]);

  const marqueeStyle = marqueeState.overflowing
    ? ({
        '--marquee-shift': `-${marqueeState.shiftPx}px`,
        '--marquee-dur': `${marqueeState.durationSec}s`
      } as CSSProperties)
    : undefined;

  return (
    <Drawer.Root
      open={Boolean(entry)}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      repositionInputs={false}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="vaul-overlay" />
        <Drawer.Content
          className={`vaul-content is-velvet-sheet is-mode-received${
            keyboardOpen ? ' is-keyboard-open' : ''
          }${!isDesktop ? ' has-unified-cta' : ''}`}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
          }}
        >
          {/* Always-green velvety circular Veri gradient */}
          <div className="velvet-bg-layer is-received is-visible" aria-hidden="true" />
          <div className="velvet-breathe-layer is-received" aria-hidden="true" />
          <div
            className={`velvet-pulse-layer${confirmPulsing ? ' is-pulsing' : ''}`}
            aria-hidden="true"
          />

          <div className="velvet-sheet-chrome">
            <div className="vaul-handle-bar is-on-aura" aria-hidden="true" />

            {entry ? (
              <>
                {/* Single-row header: [Client Name (smart marquee) + quiet 12px Pencil] | [Date Pill] | [Trash2] | [X] */}
                <div className="sheet-header-fixed velvet-sheet-header">
                  <div className="pay-minimal-head">
                    <button
                      type="button"
                      className="pay-client-name-btn"
                      aria-label={dict.editClientNameAria}
                      onClick={() => {
                        haptic('tap');
                        setEditingName((v) => {
                          const next = !v;
                          if (next) {
                            window.setTimeout(() => {
                              nameInputRef.current?.focus({ preventScroll: true });
                            }, 40);
                          }
                          return next;
                        });
                      }}
                    >
                      <span
                        ref={marqueeViewportRef}
                        className={
                          marqueeState.overflowing
                            ? 'pay-marquee-viewport is-overflowing'
                            : 'pay-marquee-viewport'
                        }
                        style={marqueeStyle}
                      >
                        <Drawer.Title asChild>
                          <span ref={marqueeTrackRef} className="sheet-title pay-client-title pay-marquee-track">
                            {displayName}
                          </span>
                        </Drawer.Title>
                      </span>
                      <Pencil
                        size={12}
                        strokeWidth={2}
                        className="pay-client-pencil"
                        aria-hidden="true"
                      />
                    </button>

                    <div className="pay-minimal-head-right">
                      <OledDatePicker
                        value={dateStr}
                        onChange={setDateStr}
                        dict={dict}
                        label={dict.receivedDateLabel}
                        ariaLabel={dict.editEntryDateAria}
                        variant="pill"
                      />

                      <button
                        type="button"
                        className={
                          confirmDelete
                            ? 'sheet-close-btn is-velvet-close is-pay-head-btn is-delete-confirm'
                            : 'sheet-close-btn is-velvet-close is-pay-head-btn'
                        }
                        disabled={submitting}
                        onClick={() => void handleDelete()}
                        aria-label={
                          confirmDelete ? dict.historyDeleteConfirmBtn : dict.entryDeleteBtn
                        }
                      >
                        <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        className="sheet-close-btn is-velvet-close is-pay-head-btn"
                        onClick={onClose}
                        aria-label={dict.closeLabel}
                      >
                        <X size={17} strokeWidth={2.1} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <Drawer.Description className="sr-only">
                    {isPending
                      ? `${dict.partialHeaderPrefix} ${displayName}`
                      : `${dict.entryEditTitle} ${displayName}`}
                  </Drawer.Description>

                  {/* Inline borderless client name editor */}
                  <div className="css-grid-collapse" data-open={editingName ? 'true' : 'false'}>
                    <div className="css-grid-collapse-inner">
                      <div className="pay-inline-name-wrap">
                        <input
                          ref={nameInputRef}
                          type="text"
                          className="text-input is-velvet-input"
                          placeholder={dict.clientsNamePlaceholder}
                          aria-label={dict.editClientNameAria}
                          value={clientName}
                          onChange={(e) => setClientName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              setEditingName(false);
                            }
                          }}
                          onBlur={() => setEditingName(false)}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <form
                  id="entry-main-form"
                  className="sheet-scroll-body velvet-scroll-body is-pay-mode"
                  noValidate
                  onSubmit={handlePrimarySubmit}
                >
                  {/* Center Stage: Adaptive - / + Steppers around DotMatrix Debt Amount */}
                  <div className="pay-center-stage">
                    <div
                      className={
                        amountFocused
                          ? 'velvet-amount-stage is-pay-hero is-focused'
                          : 'velvet-amount-stage is-pay-hero'
                      }
                    >
                      <div className="velvet-amount-stepper-row">
                        <motion.button
                          type="button"
                          className="amount-stepper-circle"
                          aria-label={dict.stepDecreaseAria}
                          disabled={parsedMainAmount <= 0}
                          whileTap={prefersReduced ? undefined : { scale: 0.91 }}
                          transition={TACTILE_SPRING}
                          onClick={() => handleStep('down')}
                        >
                          <Minus size={18} strokeWidth={2.2} aria-hidden="true" />
                        </motion.button>

                        <div
                          className="velvet-amount-display"
                          onClick={() => mainAmountInputRef.current?.focus({ preventScroll: true })}
                        >
                          {theme !== 'swiss' ? (
                            <DotMatrixText
                              text={mainDotsText}
                              className={
                                parsedMainAmount > 0
                                  ? 'velvet-dot-amount'
                                  : 'velvet-dot-amount is-placeholder'
                              }
                              shimmer
                              paused={!entry}
                              showCaret={amountFocused}
                              caretDisplayIndex={caretDisplayIndex}
                            />
                          ) : (
                            <span
                              className={
                                parsedMainAmount > 0
                                  ? 'velvet-swiss-amount tabular'
                                  : 'velvet-swiss-amount is-placeholder tabular'
                              }
                            >
                              {mainDotsText}
                            </span>
                          )}
                          <input
                            ref={mainAmountInputRef}
                            type="text"
                            inputMode="decimal"
                            enterKeyHint="done"
                            className="velvet-amount-native-input"
                            aria-label={dict.amountLabel}
                            value={mainAmountStr}
                            onFocus={(e) => {
                              setAmountFocused(true);
                              syncCaretFromInput(e.currentTarget);
                            }}
                            onBlur={() => setAmountFocused(false)}
                            onPointerDown={(e) => {
                              const input = e.currentTarget;
                              const rect = input.getBoundingClientRect();
                              if (rect.width > 0 && mainAmountStr.length > 0) {
                                const ratio = Math.min(
                                  1,
                                  Math.max(0, (e.clientX - rect.left) / rect.width)
                                );
                                const numericEnd = getDotDisplayNumericEnd(mainDotsText);
                                const approxDispIdx = Math.round(ratio * numericEnd);
                                const rawIdx = mapDisplayIndexToRawIndex(
                                  mainAmountStr,
                                  approxDispIdx,
                                  mainDotsText,
                                  currencySymbol
                                );
                                window.requestAnimationFrame(() => {
                                  try {
                                    input.setSelectionRange(rawIdx, rawIdx);
                                  } catch {
                                    // ignore
                                  }
                                  setCaretRawPos(rawIdx);
                                });
                              }
                            }}
                            onSelect={(e) => syncCaretFromInput(e.currentTarget)}
                            onKeyUp={(e) => syncCaretFromInput(e.currentTarget)}
                            onChange={(e) => {
                              const next = e.target.value.replace(/[^\d.,\s]/g, '');
                              setMainAmountStr(next);
                              setCaretRawPos(e.target.selectionStart ?? next.length);
                              if (error) setError(null);
                            }}
                          />
                        </div>

                        <motion.button
                          type="button"
                          className="amount-stepper-circle"
                          aria-label={dict.stepIncreaseAria}
                          whileTap={prefersReduced ? undefined : { scale: 0.91 }}
                          transition={TACTILE_SPRING}
                          onClick={() => handleStep('up')}
                        >
                          <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                        </motion.button>
                      </div>

                      {isPending && entry.paidAmount > 0 ? (
                        <p className="velvet-pay-subtitle tabular">
                          {dict.entryPaidProgress(
                            formatMoney(entry.paidAmount, currency),
                            formatMoney(entry.amount, currency)
                          )}
                        </p>
                      ) : null}
                    </div>

                    {/* Collapsible "Частичная оплата" directly under debt amount (zero quick chips!) */}
                    {isPending ? (
                      <div className="partial-accordion-block">
                        <button
                          type="button"
                          className="partial-accordion-trigger"
                          aria-expanded={partialOpen}
                          onClick={() => {
                            haptic('tap');
                            setPartialOpen((v) => {
                              const next = !v;
                              if (next) {
                                window.setTimeout(() => {
                                  partialInputRef.current?.focus({ preventScroll: true });
                                }, 120);
                              }
                              return next;
                            });
                          }}
                        >
                          <span>{dict.partialToggleLabel}</span>
                          <ChevronDown
                            size={15}
                            strokeWidth={2}
                            className={
                              partialOpen ? 'quick-details-caret is-open' : 'quick-details-caret'
                            }
                            aria-hidden="true"
                          />
                        </button>

                        <div
                          className="css-grid-collapse"
                          data-open={partialOpen ? 'true' : 'false'}
                        >
                          <div className="css-grid-collapse-inner">
                            <div className="partial-accordion-body">
                              <div className="partial-input-pill">
                                <Minus
                                  size={15}
                                  strokeWidth={2.2}
                                  className="partial-input-minus"
                                  aria-hidden="true"
                                />
                                <input
                                  ref={partialInputRef}
                                  type="text"
                                  inputMode="decimal"
                                  className="partial-amount-input tabular"
                                  aria-label={dict.partialAmountAria}
                                  placeholder="0"
                                  value={partialValueStr}
                                  onChange={(e) => {
                                    setPartialValueStr(e.target.value.replace(/[^\d.,\s]/g, ''));
                                    if (error) setError(null);
                                  }}
                                />
                                <span className="partial-input-currency" aria-hidden="true">
                                  {currencySymbol}
                                </span>
                              </div>

                              <p className="partial-remaining-line tabular" aria-live="polite">
                                {partialRemaining <= 0
                                  ? dict.partialFullCloseText
                                  : dict.partialRemainingText(
                                      formatMoney(partialRemaining, currency)
                                    )}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {/* Bottom controls: Note + optional Save Edits pill + Flat Contact Pills (NO wrapper box!) */}
                  <div className="velvet-controls-stack">
                    <input
                      type="text"
                      className="text-input is-velvet-input is-velvet-note"
                      placeholder={dict.noteLabel}
                      aria-label={dict.noteLabel}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />

                    {isPending && hasMetadataOrAmountEdits ? (
                      <motion.button
                        type="button"
                        className="velvet-ghost-action-btn"
                        disabled={submitting || parsedMainAmount <= 0}
                        whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                        onClick={() => void handleSaveEditsOnly()}
                      >
                        <Check size={15} strokeWidth={2.2} aria-hidden="true" />
                        <span>{dict.entrySaveChanges}</span>
                      </motion.button>
                    ) : null}

                    {isPending ? (
                      <div
                        className="debtor-flat-pills-row"
                        aria-label={dict.clientsLinkedLabel}
                      >
                        {cleanPhoneHref ? (
                          <a
                            href={cleanPhoneHref}
                            className="debtor-action-pill"
                            onClick={() => haptic('tap')}
                          >
                            <Phone size={14} strokeWidth={2} aria-hidden="true" />
                            <span>{dict.clientCallAction}</span>
                          </a>
                        ) : null}
                        {telegramHref ? (
                          <a
                            href={telegramHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="debtor-action-pill"
                            onClick={() => haptic('tap')}
                          >
                            <Send size={14} strokeWidth={2} aria-hidden="true" />
                            <span>{dict.clientTelegramAction}</span>
                          </a>
                        ) : null}
                        <button
                          type="button"
                          className="debtor-action-pill"
                          onClick={() => void handleShareReminder()}
                        >
                          <Share2 size={14} strokeWidth={2} aria-hidden="true" />
                          <span>{dict.clientRemindAction}</span>
                        </button>
                      </div>
                    ) : (
                      <div className="velvet-secondary-row">
                        <motion.button
                          type="button"
                          className="velvet-ghost-action-btn"
                          disabled={submitting}
                          onClick={() => void handleReopen()}
                          whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                          transition={TACTILE_SPRING}
                        >
                          <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
                          <span>{dict.entryReopenBtn}</span>
                        </motion.button>
                      </div>
                    )}

                    <div className="form-error-slot" role="alert" aria-live="polite">
                      {error ? <p className="form-error">{error}</p> : null}
                    </div>
                  </div>
                </form>

                {isDesktop ? (
                  <div className="sheet-footer-fixed">
                    <ClickSpark
                      sparkCount={10}
                      sparkRadius={46}
                      sparkSize={12}
                      duration={480}
                      className="full-width-spark"
                    >
                      <motion.button
                        type="submit"
                        form="entry-main-form"
                        className={
                          isReceivedEntry
                            ? 'sheet-cta-btn is-velvet-received-cta tabular'
                            : 'sheet-cta-btn is-velvet-pending-cta tabular'
                        }
                        disabled={!canSubmitMain || submitting}
                        onPointerDown={() => haptic('tap')}
                        whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                        transition={TACTILE_SPRING}
                      >
                        <AuraRipple tone="cta" />
                        {ctaLabel}
                      </motion.button>
                    </ClickSpark>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

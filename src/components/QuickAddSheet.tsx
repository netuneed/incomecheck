import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BookUser, ChevronDown, Clock, Minus, Plus, Search, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import type { ClientItem, CreateEntryInput, ThemeId } from '../types/finance';
import { stepAmount } from '../lib/amountStepper';
import {
  findMatchingClientByName,
  normalizeClientKey,
  normalizeSearchText
} from '../lib/contacts';
import { computeQuickExpectedDate, formatRubles, getTodayYmd } from '../lib/format';
import { haptic, isNativeAndroid } from '../lib/nativeBridge';
import { isPersistentDockOrPortalTarget } from '../lib/uiHelpers';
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

interface QuickAddSheetProps {
  open: boolean;
  theme: ThemeId;
  keyboardOpen: boolean;
  isOnline: boolean;
  clients: ClientItem[];
  recentSenders: string[];
  initialClient?: ClientItem | null;
  initialStatus?: 'pending' | 'received';
  lastHourlyRates: Record<string, number>;
  dict: CopyDictionary;
  onSubmit: (input: CreateEntryInput) => Promise<void>;
  onAutoCreateClient: (name: string) => Promise<ClientItem | null>;
  onRequestPickContact: (onPicked: (contact: { name: string; phone: string }) => void) => void;
  onPrimaryCtaChange?: (cta: UnifiedPrimaryCta | null) => void;
  onClose: () => void;
}

interface ClientSuggestionChip {
  key: string;
  label: string;
  clientId: string | null;
  score: number;
}

export function QuickAddSheet({
  open,
  theme,
  keyboardOpen,
  isOnline,
  clients,
  recentSenders,
  initialClient = null,
  initialStatus = 'pending',
  lastHourlyRates,
  dict,
  onSubmit,
  onAutoCreateClient,
  onRequestPickContact,
  onPrimaryCtaChange,
  onClose
}: QuickAddSheetProps) {
  const prefersReduced = useReducedMotion();
  const isDesktop = useIsDesktop();
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const senderInputRef = useRef<HTMLInputElement | null>(null);
  const detailsBlockRef = useRef<HTMLDivElement | null>(null);
  const submitLockRef = useRef(false);
  const userInteractedRef = useRef(false);
  const closePulseTimerRef = useRef<number | null>(null);
  const nativeAndroid = isNativeAndroid();

  const [status, setStatus] = useState<'pending' | 'received'>('pending');
  const [inputMode, setInputMode] = useState<'amount' | 'hourly'>('amount');
  const [amountStr, setAmountStr] = useState('');
  const [amountFocused, setAmountFocused] = useState(false);
  const [caretRawPos, setCaretRawPos] = useState<number | null>(null);
  const [hoursStr, setHoursStr] = useState('8');
  const [rateStr, setRateStr] = useState('');
  const [sender, setSender] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState<string>(() => getTodayYmd());
  const [expectedPreset, setExpectedPreset] = useState<'none' | 'tomorrow' | 'friday' | 'custom'>('none');
  const [expectedCustomDate, setExpectedCustomDate] = useState<string>(() =>
    computeQuickExpectedDate('friday')
  );
  const [note, setNote] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmPulsing, setConfirmPulsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const defaultHourlyRate = useMemo(() => {
    const vals = Object.values(lastHourlyRates);
    return vals.length > 0 ? String(vals[0]) : '';
  }, [lastHourlyRates]);

  useEffect(() => {
    if (!open) {
      setConfirmPulsing(false);
      setAmountFocused(false);
      return;
    }

    userInteractedRef.current = false;
    const nextStatus = initialStatus ?? 'pending';
    setStatus(nextStatus);
    setCreatedAt(getTodayYmd());
    setExpectedPreset('none');
    setExpectedCustomDate(computeQuickExpectedDate('friday'));
    setError(null);
    setDetailsOpen(false);
    setInputMode('amount');
    setAmountStr('');
    setCaretRawPos(0);
    setNote('');
    setConfirmPulsing(false);
    setSelectedClientId(initialClient?.id ?? null);
    setSender(initialClient ? initialClient.name : '');
    setRateStr(defaultHourlyRate);

    // BUG-02: Separate Vaul drawer slide-in from IME keyboard rise so the sheet never jumps
    const focusDelayMs = isDesktop ? 120 : 360;
    const timerId = window.setTimeout(() => {
      if (userInteractedRef.current) return;
      const input = amountInputRef.current;
      if (input && document.activeElement !== input) {
        input.focus({ preventScroll: true });
        setCaretRawPos(input.selectionStart ?? input.value.length);
      }
    }, focusDelayMs);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [open, initialClient, initialStatus, defaultHourlyRate, isDesktop]);

  useEffect(() => {
    return () => {
      if (closePulseTimerRef.current !== null) {
        window.clearTimeout(closePulseTimerRef.current);
      }
    };
  }, []);

  const computedAmount =
    inputMode === 'hourly'
      ? Math.round((Number(hoursStr) || 0) * (Number(rateStr) || 0))
      : Number(amountStr.replace(/\s+/g, '').replace(',', '.')) || 0;

  const displayedAmountValue =
    inputMode === 'hourly' ? (computedAmount > 0 ? String(computedAmount) : '') : amountStr;

  const formattedDotsText = formatDotInputDisplay(displayedAmountValue);
  const hasEnteredAmount = displayedAmountValue.trim().length > 0 && computedAmount > 0;
  const caretDisplayIndex = mapRawCaretToDisplayIndex(
    displayedAmountValue,
    caretRawPos,
    formattedDotsText
  );

  // Popularity-ranked frequent client chips (2 rows, filtered live by "От кого" query)
  const frequentChips = useMemo<ClientSuggestionChip[]>(() => {
    const byKey = new Map<string, ClientSuggestionChip>();

    for (const client of clients) {
      const key = normalizeClientKey(client.name);
      if (!key) continue;
      const usageBoost = (client.usageCount ?? 0) * 100;
      const recencyBoost = client.lastUsedAt ? 10 : 0;
      byKey.set(key, {
        key,
        label: client.name,
        clientId: client.id,
        score: usageBoost + recencyBoost + 1
      });
    }

    recentSenders.forEach((name, idx) => {
      const trimmed = name.trim();
      const key = normalizeClientKey(trimmed);
      if (!key) return;
      const existing = byKey.get(key);
      if (existing) {
        existing.score += Math.max(1, 20 - idx);
      } else {
        byKey.set(key, {
          key,
          label: trimmed,
          clientId: null,
          score: Math.max(1, 18 - idx)
        });
      }
    });

    const queryNorm = normalizeSearchText(sender);
    const list = Array.from(byKey.values())
      .filter((chip) => !queryNorm || chip.key.includes(queryNorm))
      .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, dict.locale));

    return list.slice(0, 10);
  }, [clients, recentSenders, sender, dict.locale]);

  const trimmedSender = sender.trim();
  const matchedExistingClient = useMemo(
    () => (trimmedSender ? findMatchingClientByName(clients, trimmedSender) : null),
    [clients, trimmedSender]
  );
  const willAutoCreateClient = Boolean(trimmedSender && !matchedExistingClient && isOnline);

  const isReceivedMode = status === 'received';
  const ctaLabel =
    computedAmount > 0 ? `${dict.saveEntry} ${formatRubles(computedAmount)}` : dict.saveEntry;

  // Register unified mobile primary CTA while QuickAddSheet is open (BUG-04)
  useEffect(() => {
    if (!onPrimaryCtaChange) return;
    if (!open) {
      onPrimaryCtaChange(null);
      return;
    }
    onPrimaryCtaChange({
      visible: true,
      key: isReceivedMode ? 'quick-add-received' : 'quick-add-pending',
      label: ctaLabel,
      icon: 'none',
      tone: isReceivedMode ? 'velvet-received' : 'velvet-pending',
      disabled: submitting || computedAmount <= 0,
      formId: 'quick-add-form'
    });
    return () => {
      onPrimaryCtaChange(null);
    };
  }, [computedAmount, ctaLabel, isReceivedMode, onPrimaryCtaChange, open, submitting]);

  const syncCaretFromInput = (input: HTMLInputElement | null) => {
    if (!input) return;
    setCaretRawPos(input.selectionStart ?? input.value.length);
  };

  const applyAmountNumber = (nextVal: number) => {
    userInteractedRef.current = true;
    if (inputMode === 'hourly') setInputMode('amount');
    const nextStr = nextVal > 0 ? String(Math.round(nextVal)) : '';
    setAmountStr(nextStr);
    setCaretRawPos(nextStr.length);
    if (error) setError(null);
  };

  const handleStep = (direction: 'up' | 'down') => {
    haptic('tap');
    const nextVal = stepAmount(computedAmount, direction);
    applyAmountNumber(nextVal);
  };

  const handleQuickAmountChip = (preset: '+1000' | '5000' | '10000') => {
    haptic('tap');
    const nextVal =
      preset === '+1000' ? Math.max(0, Math.round(computedAmount)) + 1000 : Number(preset);
    applyAmountNumber(nextVal);
  };

  const handleSelectChip = (chip: ClientSuggestionChip) => {
    userInteractedRef.current = true;
    haptic('tap');
    const isAlreadyActive =
      (chip.clientId && selectedClientId === chip.clientId) ||
      (!chip.clientId && normalizeClientKey(sender) === chip.key);

    if (isAlreadyActive) {
      setSelectedClientId(null);
      setSender('');
      return;
    }
    setSelectedClientId(chip.clientId);
    setSender(chip.label);
  };

  const handlePickFromBook = () => {
    userInteractedRef.current = true;
    haptic('tap');
    onRequestPickContact(({ name }) => {
      if (name) {
        const matched = findMatchingClientByName(clients, name);
        setSelectedClientId(matched?.id ?? null);
        setSender(matched?.name ?? name);
      }
    });
  };

  const resolveExpectedAt = (): string | null => {
    if (status === 'received') return null;
    if (expectedPreset === 'none') return null;
    if (expectedPreset === 'custom') return expectedCustomDate || null;
    return computeQuickExpectedDate(expectedPreset);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    if (!Number.isFinite(computedAmount) || computedAmount <= 0) {
      haptic('error');
      setError(dict.validationAmountPositive);
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      let resolvedClientId = selectedClientId ?? matchedExistingClient?.id ?? null;
      const cleanSender = trimmedSender || null;

      // Auto-create unknown client on save (zero separate "Save as new" button, dedup via trim/lower/ё->е)
      if (cleanSender && !resolvedClientId && isOnline) {
        try {
          const created = await onAutoCreateClient(cleanSender);
          if (created) {
            resolvedClientId = created.id;
          }
        } catch {
          // Non-blocking: still save the entry even if client creation quota/network fails
        }
      }

      const resolvedSource = cleanSender || dict.entryFallbackTitle;
      await onSubmit({
        clientId: resolvedClientId,
        amount: computedAmount,
        status,
        source: resolvedSource,
        sender: cleanSender,
        hours: inputMode === 'hourly' ? Number(hoursStr) || null : null,
        hourlyRate: inputMode === 'hourly' ? Number(rateStr) || null : null,
        note: note.trim() || null,
        createdAt,
        expectedAt: resolveExpectedAt()
      });

      const finishClose = () => {
        setAmountStr('');
        setSender('');
        setNote('');
        setSelectedClientId(null);
        setDetailsOpen(false);
        setConfirmPulsing(false);
        onClose();
      };

      if (prefersReduced) {
        finishClose();
      } else {
        setConfirmPulsing(true);
        if (closePulseTimerRef.current !== null) {
          window.clearTimeout(closePulseTimerRef.current);
        }
        closePulseTimerRef.current = window.setTimeout(() => {
          closePulseTimerRef.current = null;
          finishClose();
        }, 210);
      }
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : dict.errorSaveGeneric);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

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
          className={`vaul-content is-velvet-sheet${
            isReceivedMode ? ' is-mode-received' : ' is-mode-pending'
          }${keyboardOpen ? ' is-keyboard-open' : ''}${!isDesktop ? ' has-unified-cta' : ''}`}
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
          {/* Pure CSS crossfading velvet gradient layers + lightweight breathing + confirm pulse */}
          <div
            className={
              isReceivedMode ? 'velvet-bg-layer is-received is-visible' : 'velvet-bg-layer is-received'
            }
            aria-hidden="true"
          />
          <div
            className={
              !isReceivedMode ? 'velvet-bg-layer is-pending is-visible' : 'velvet-bg-layer is-pending'
            }
            aria-hidden="true"
          />
          <div
            className={`velvet-breathe-layer${isReceivedMode ? ' is-received' : ' is-pending'}`}
            aria-hidden="true"
          />
          <div
            className={`velvet-pulse-layer${confirmPulsing ? ' is-pulsing' : ''}`}
            aria-hidden="true"
          />

          <div className="velvet-sheet-chrome">
            <div className="vaul-handle-bar is-on-aura" aria-hidden="true" />

            <div className="sheet-header-fixed velvet-sheet-header">
              <div className="sheet-head">
                <div>
                  <Drawer.Title className="sheet-title">{dict.addTitle}</Drawer.Title>
                  <Drawer.Description className="sr-only">{dict.addTitle}</Drawer.Description>
                </div>
                <button
                  type="button"
                  className="sheet-close-btn is-velvet-close"
                  onClick={onClose}
                  aria-label={dict.closeLabel}
                >
                  <X size={18} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              <div className="segmented-row is-velvet-segment" role="radiogroup" aria-label="Status">
                <button
                  type="button"
                  role="radio"
                  aria-checked={status === 'pending'}
                  className={
                    status === 'pending'
                      ? 'segment-btn is-velvet-seg is-active'
                      : 'segment-btn is-velvet-seg'
                  }
                  onClick={() => {
                    userInteractedRef.current = true;
                    haptic('tab');
                    setStatus('pending');
                  }}
                >
                  {dict.statusPending}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={status === 'received'}
                  className={
                    status === 'received'
                      ? 'segment-btn is-velvet-seg is-active'
                      : 'segment-btn is-velvet-seg'
                  }
                  onClick={() => {
                    userInteractedRef.current = true;
                    haptic('tab');
                    setStatus('received');
                  }}
                >
                  {initialClient ? dict.quickAddStatusReceivedAlt : dict.statusReceived}
                </button>
              </div>

              {/* Pinned adaptive - / + circular steppers + DotMatrix amount (BUG-06: never scrolled/cropped when details open) */}
              <div
                className={`velvet-amount-stage${amountFocused ? ' is-focused' : ''}${
                  detailsOpen ? ' is-compact' : ''
                }`}
              >
                <div className="velvet-amount-stepper-row">
                  <motion.button
                    type="button"
                    className="amount-stepper-circle"
                    aria-label={dict.stepDecreaseAria}
                    disabled={computedAmount <= 0}
                    whileTap={prefersReduced ? undefined : { scale: 0.91 }}
                    transition={TACTILE_SPRING}
                    onClick={() => handleStep('down')}
                  >
                    <Minus size={18} strokeWidth={2.2} aria-hidden="true" />
                  </motion.button>

                  <div
                    className="velvet-amount-display"
                    onClick={() => {
                      userInteractedRef.current = true;
                      amountInputRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    {theme === 'aura' ? (
                      <DotMatrixText
                        text={formattedDotsText}
                        className={
                          hasEnteredAmount
                            ? 'velvet-dot-amount'
                            : 'velvet-dot-amount is-placeholder'
                        }
                        shimmer
                        paused={!open}
                        showCaret={amountFocused && inputMode === 'amount'}
                        caretDisplayIndex={caretDisplayIndex}
                      />
                    ) : (
                      <span
                        className={
                          hasEnteredAmount
                            ? 'velvet-swiss-amount tabular'
                            : 'velvet-swiss-amount is-placeholder tabular'
                        }
                      >
                        {formattedDotsText}
                      </span>
                    )}
                    <input
                      ref={amountInputRef}
                      form="quick-add-form"
                      type="text"
                      inputMode="decimal"
                      enterKeyHint="next"
                      className="velvet-amount-native-input"
                      aria-label={dict.quickAddAmountAria}
                      placeholder={dict.amountPlaceholder}
                      value={displayedAmountValue}
                      readOnly={inputMode === 'hourly'}
                      onFocus={(e) => {
                        setAmountFocused(true);
                        syncCaretFromInput(e.currentTarget);
                      }}
                      onBlur={() => setAmountFocused(false)}
                      onPointerDown={(e) => {
                        userInteractedRef.current = true;
                        if (inputMode === 'hourly') return;
                        const input = e.currentTarget;
                        const rect = input.getBoundingClientRect();
                        if (rect.width > 0 && displayedAmountValue.length > 0) {
                          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                          const numericEnd = formattedDotsText.endsWith(' ₽')
                            ? formattedDotsText.length - 2
                            : formattedDotsText.length;
                          const approxDispIdx = Math.round(ratio * numericEnd);
                          const rawIdx = mapDisplayIndexToRawIndex(
                            displayedAmountValue,
                            approxDispIdx,
                            formattedDotsText
                          );
                          window.requestAnimationFrame(() => {
                            try {
                              input.setSelectionRange(rawIdx, rawIdx);
                            } catch {
                              // ignore unsupported selectionRange
                            }
                            setCaretRawPos(rawIdx);
                          });
                        }
                      }}
                      onSelect={(e) => syncCaretFromInput(e.currentTarget)}
                      onKeyUp={(e) => syncCaretFromInput(e.currentTarget)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          haptic('tap');
                          senderInputRef.current?.focus({ preventScroll: true });
                        }
                      }}
                      onChange={(e) => {
                        userInteractedRef.current = true;
                        if (inputMode === 'hourly') setInputMode('amount');
                        const sanitized = e.target.value.replace(/[^\d.,\s]/g, '');
                        setAmountStr(sanitized);
                        setCaretRawPos(e.target.selectionStart ?? sanitized.length);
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

                {/* 3 quick amount chips collapse smoothly when "More details" is expanded */}
                <div className="css-grid-collapse" data-open={!detailsOpen}>
                  <div className="css-grid-collapse-inner">
                    <div className="quick-amount-chips-row">
                      <motion.button
                        type="button"
                        className="choice-chip is-velvet-chip is-compact-pill tabular"
                        whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                        onClick={() => handleQuickAmountChip('+1000')}
                      >
                        +1 000
                      </motion.button>
                      <motion.button
                        type="button"
                        className={
                          computedAmount === 5000
                            ? 'choice-chip is-velvet-chip is-compact-pill is-active tabular'
                            : 'choice-chip is-velvet-chip is-compact-pill tabular'
                        }
                        whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                        onClick={() => handleQuickAmountChip('5000')}
                      >
                        5 000 ₽
                      </motion.button>
                      <motion.button
                        type="button"
                        className={
                          computedAmount === 10000
                            ? 'choice-chip is-velvet-chip is-compact-pill is-active tabular'
                            : 'choice-chip is-velvet-chip is-compact-pill tabular'
                        }
                        whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                        onClick={() => handleQuickAmountChip('10000')}
                      >
                        10 000 ₽
                      </motion.button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <form
              id="quick-add-form"
              className="sheet-scroll-body velvet-scroll-body"
              noValidate
              onSubmit={handleSubmit}
            >

              {/* Borderless Smart Search "От кого" + 2 rows of frequent clients */}
              <div className="velvet-controls-stack">
                <div className="velvet-sender-block">
                  <div className="velvet-sender-head">
                    <label htmlFor="quick-add-sender-input" className="field-label is-velvet-label">
                      {dict.senderLabel}
                    </label>
                    <span className="velvet-auto-client-hint" aria-live="polite">
                      {willAutoCreateClient ? dict.clientAutoCreateHint(trimmedSender) : ''}
                    </span>
                  </div>

                  <div className="velvet-search-field">
                    <Search
                      size={15}
                      strokeWidth={2}
                      className="velvet-search-icon"
                      aria-hidden="true"
                    />
                    <input
                      ref={senderInputRef}
                      id="quick-add-sender-input"
                      type="text"
                      className="text-input is-velvet-input is-velvet-search-input"
                      placeholder={dict.senderSearchPlaceholder}
                      aria-label={dict.senderLabel}
                      autoComplete="off"
                      value={sender}
                      onFocus={() => {
                        userInteractedRef.current = true;
                      }}
                      onChange={(e) => {
                        userInteractedRef.current = true;
                        const nextVal = e.target.value;
                        setSender(nextVal);
                        const matched = findMatchingClientByName(clients, nextVal);
                        setSelectedClientId(matched?.id ?? null);
                      }}
                    />
                    {sender.length > 0 ? (
                      <button
                        type="button"
                        className="velvet-search-clear"
                        aria-label={dict.historySearchClearAria}
                        onClick={() => {
                          haptic('tap');
                          setSender('');
                          setSelectedClientId(null);
                        }}
                      >
                        <X size={14} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  {/* Expanded 2-row frequent clients grid sorted by popularity */}
                  {frequentChips.length > 0 || nativeAndroid ? (
                    <div
                      className="velvet-frequent-clients-grid"
                      aria-label={dict.clientsSectionTitle}
                    >
                      {frequentChips.map((chip) => {
                        const active =
                          (chip.clientId && selectedClientId === chip.clientId) ||
                          (Boolean(trimmedSender) && normalizeClientKey(sender) === chip.key);
                        return (
                          <motion.button
                            key={chip.key}
                            type="button"
                            className={
                              active
                                ? 'choice-chip is-velvet-chip is-active'
                                : 'choice-chip is-velvet-chip'
                            }
                            whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                            onClick={() => handleSelectChip(chip)}
                          >
                            <span className="choice-chip-label">{chip.label}</span>
                          </motion.button>
                        );
                      })}

                      {nativeAndroid ? (
                        <motion.button
                          type="button"
                          className="choice-chip is-velvet-chip"
                          whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                          onClick={handlePickFromBook}
                        >
                          <BookUser size={13} strokeWidth={2.1} aria-hidden="true" />
                          <span>{dict.clientsPickFromBookBtn}</span>
                        </motion.button>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {/* Smooth CSS Grid Accordion for "Еще детали" (BUG-06 + BUG-08) */}
                <div className="quick-details-block" ref={detailsBlockRef}>
                  <button
                    type="button"
                    className="quick-details-toggle is-velvet-details-toggle"
                    aria-expanded={detailsOpen}
                    onClick={() => {
                      userInteractedRef.current = true;
                      haptic('tap');
                      setDetailsOpen((v) => !v);
                    }}
                  >
                    <span>
                      {detailsOpen ? dict.quickAddLessDetails : dict.quickAddMoreDetails}
                    </span>
                    <ChevronDown
                      size={15}
                      strokeWidth={1.9}
                      className={detailsOpen ? 'quick-details-caret is-open' : 'quick-details-caret'}
                      aria-hidden="true"
                    />
                  </button>

                  <div
                    className="css-grid-collapse"
                    data-open={detailsOpen ? 'true' : 'false'}
                    onTransitionEnd={(e) => {
                      if (e.propertyName === 'grid-template-rows' && detailsOpen) {
                        detailsBlockRef.current?.scrollIntoView({
                          block: 'nearest',
                          behavior: prefersReduced ? 'auto' : 'smooth'
                        });
                      }
                    }}
                  >
                    <div className="css-grid-collapse-inner">
                      <div className="quick-details-inner">
                        {status === 'pending' ? (
                          <div className="velvet-date-block">
                            <span className="field-label is-velvet-label">
                              {dict.whenExpectPaymentLabel}
                            </span>
                            <div className="chip-wrap is-velvet-chips">
                              <motion.button
                                type="button"
                                className={
                                  expectedPreset === 'none'
                                    ? 'choice-chip is-velvet-chip is-active'
                                    : 'choice-chip is-velvet-chip'
                                }
                                whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                                onClick={() => {
                                  haptic('tap');
                                  setExpectedPreset('none');
                                }}
                              >
                                {dict.chipNoDueDate}
                              </motion.button>
                              <motion.button
                                type="button"
                                className={
                                  expectedPreset === 'tomorrow'
                                    ? 'choice-chip is-velvet-chip is-active'
                                    : 'choice-chip is-velvet-chip'
                                }
                                whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                                onClick={() => {
                                  haptic('tap');
                                  setExpectedPreset('tomorrow');
                                }}
                              >
                                {dict.chipTomorrow}
                              </motion.button>
                              <motion.button
                                type="button"
                                className={
                                  expectedPreset === 'friday'
                                    ? 'choice-chip is-velvet-chip is-active'
                                    : 'choice-chip is-velvet-chip'
                                }
                                whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                                onClick={() => {
                                  haptic('tap');
                                  setExpectedPreset('friday');
                                }}
                              >
                                {dict.chipFriday}
                              </motion.button>
                              <motion.button
                                type="button"
                                className={
                                  expectedPreset === 'custom'
                                    ? 'choice-chip is-velvet-chip is-active'
                                    : 'choice-chip is-velvet-chip'
                                }
                                whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                                onClick={() => {
                                  haptic('tap');
                                  setExpectedPreset('custom');
                                }}
                              >
                                {dict.chipPickDate}
                              </motion.button>
                            </div>

                            {expectedPreset === 'custom' ? (
                              <OledDatePicker
                                value={expectedCustomDate}
                                onChange={setExpectedCustomDate}
                                dict={dict}
                                label={dict.whenExpectPaymentLabel}
                                ariaLabel={dict.whenExpectPaymentLabel}
                                variant="velvet"
                                defaultOpen
                              />
                            ) : null}
                          </div>
                        ) : null}

                        <input
                          type="text"
                          className="text-input is-velvet-input is-velvet-note"
                          placeholder={dict.noteLabel}
                          aria-label={dict.noteLabel}
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                        />

                        <div
                          className="segmented-row is-velvet-segment"
                          role="radiogroup"
                          aria-label="Input mode"
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={inputMode === 'amount'}
                            className={
                              inputMode === 'amount'
                                ? 'segment-btn is-velvet-seg is-active'
                                : 'segment-btn is-velvet-seg'
                            }
                            onClick={() => {
                              haptic('tab');
                              setInputMode('amount');
                            }}
                          >
                            {dict.modeAmount}
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={inputMode === 'hourly'}
                            className={
                              inputMode === 'hourly'
                                ? 'segment-btn is-velvet-seg is-active'
                                : 'segment-btn is-velvet-seg'
                            }
                            onClick={() => {
                              haptic('tab');
                              setInputMode('hourly');
                            }}
                          >
                            <Clock size={14} strokeWidth={2} aria-hidden="true" />
                            <span>{dict.modeHourly}</span>
                          </button>
                        </div>

                        {inputMode === 'hourly' ? (
                          <div className="two-col-grid">
                            <label className="field-group">
                              <span className="field-label is-velvet-label">{dict.hoursLabel}</span>
                              <input
                                type="number"
                                step="any"
                                min="0.1"
                                inputMode="decimal"
                                className="text-input is-velvet-input tabular"
                                value={hoursStr}
                                onWheel={(e) => e.currentTarget.blur()}
                                onChange={(e) => setHoursStr(e.target.value)}
                              />
                            </label>
                            <label className="field-group">
                              <span className="field-label is-velvet-label">{dict.rateLabel}</span>
                              <input
                                type="number"
                                step="any"
                                min="1"
                                inputMode="decimal"
                                className="text-input is-velvet-input tabular"
                                placeholder="500"
                                value={rateStr}
                                onWheel={(e) => e.currentTarget.blur()}
                                onChange={(e) => setRateStr(e.target.value)}
                              />
                            </label>
                          </div>
                        ) : null}

                        <div className="field-group">
                          <span className="field-label is-velvet-label">
                            {status === 'received' ? dict.receivedDateLabel : dict.dateLabel}
                          </span>
                          <OledDatePicker
                            value={createdAt}
                            onChange={setCreatedAt}
                            dict={dict}
                            label={status === 'received' ? dict.receivedDateLabel : dict.dateLabel}
                            variant="velvet"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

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
                  duration={460}
                  className="full-width-spark"
                >
                  <motion.button
                    type="submit"
                    form="quick-add-form"
                    className={
                      isReceivedMode
                        ? 'sheet-cta-btn is-velvet-received-cta tabular'
                        : 'sheet-cta-btn is-velvet-pending-cta tabular'
                    }
                    disabled={submitting || computedAmount <= 0}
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
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

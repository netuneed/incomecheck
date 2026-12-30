import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BookUser, ChevronDown, Clock, UserPlus, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import type { ClientItem, CreateClientInput, CreateEntryInput, ThemeId } from '../types/finance';
import { computeQuickExpectedDate, formatRubles, getTodayYmd } from '../lib/format';
import { haptic, isNativeAndroid } from '../lib/nativeBridge';
import { useIsDesktop } from '../lib/useIsDesktop';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';
import { DotMatrixText, formatDotInputDisplay } from './DotMatrixText';
import { OledDatePicker } from './OledDatePicker';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };
const DETAILS_EASE = [0.23, 1, 0.32, 1] as const;

interface QuickAddSheetProps {
  open: boolean;
  theme: ThemeId;
  keyboardOpen: boolean;
  userSources: string[];
  clients: ClientItem[];
  initialClient?: ClientItem | null;
  initialStatus?: 'pending' | 'received';
  lastHourlyRates: Record<string, number>;
  defaultSendersBySource: Record<string, string>;
  dict: CopyDictionary;
  onSubmit: (input: CreateEntryInput) => Promise<void>;
  onCreateClient: (input: CreateClientInput) => Promise<ClientItem | null>;
  onRequestPickContact: (onPicked: (contact: { name: string; phone: string }) => void) => void;
  onClose: () => void;
}

function isPersistentNavTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('.persistent-bottom-nav, .oled-date-portal-layer'))
  );
}

export function buildSourceChips(
  userSources: readonly string[],
  neutralPresets: readonly string[],
  otherLabel: string
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const otherNorm = otherLabel.trim().toLowerCase();

  const pushUnique = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const norm = trimmed.toLowerCase();
    if (norm === otherNorm || norm === 'другое' || norm === 'other') return;
    if (seen.has(norm)) return;
    seen.add(norm);
    result.push(trimmed);
  };

  // Show user's own top recurring sources first (max 3), then universal neutral presets
  for (const s of userSources.slice(0, 3)) {
    pushUnique(s);
  }
  for (const preset of neutralPresets) {
    pushUnique(preset);
  }
  result.push(otherLabel);
  return result;
}

export function QuickAddSheet({
  open,
  theme,
  keyboardOpen,
  userSources,
  clients,
  initialClient = null,
  initialStatus = 'received',
  lastHourlyRates,
  defaultSendersBySource,
  dict,
  onSubmit,
  onCreateClient,
  onRequestPickContact,
  onClose
}: QuickAddSheetProps) {
  const prefersReduced = useReducedMotion();
  const isDesktop = useIsDesktop();
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const scrollBodyRef = useRef<HTMLFormElement | null>(null);
  const submitLockRef = useRef(false);
  const clientCreateLockRef = useRef(false);
  const detailsScrollTimerRef = useRef<number | null>(null);
  const nativeAndroid = isNativeAndroid();

  const sourceChips = useMemo(
    () => buildSourceChips(userSources, dict.sourcePresets, dict.sourceOtherLabel),
    [userSources, dict.sourcePresets, dict.sourceOtherLabel]
  );

  const defaultPreset = sourceChips[0] ?? dict.sourceOtherLabel;

  const [status, setStatus] = useState<'pending' | 'received'>('received');
  const [inputMode, setInputMode] = useState<'amount' | 'hourly'>('amount');
  const [amountStr, setAmountStr] = useState('');
  const [amountFocused, setAmountFocused] = useState(false);
  const [hoursStr, setHoursStr] = useState('8');
  const [rateStr, setRateStr] = useState('');
  const [sourcePreset, setSourcePreset] = useState<string>(defaultPreset);
  const [customSource, setCustomSource] = useState<string>('');
  const [sender, setSender] = useState<string>(() => defaultSendersBySource[defaultPreset] ?? '');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [quickClientOpen, setQuickClientOpen] = useState(false);
  const [quickClientName, setQuickClientName] = useState('');
  const [quickClientPhone, setQuickClientPhone] = useState('');
  const [quickClientTelegram, setQuickClientTelegram] = useState('');
  const [creatingClient, setCreatingClient] = useState(false);
  const [createdAt, setCreatedAt] = useState<string>(() => getTodayYmd());
  const [expectedPreset, setExpectedPreset] = useState<'none' | 'tomorrow' | 'friday' | 'custom'>('friday');
  const [expectedCustomDate, setExpectedCustomDate] = useState<string>(() => computeQuickExpectedDate('friday'));
  const [note, setNote] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const nextStatus = initialStatus ?? (initialClient ? 'pending' : 'received');
    setStatus(nextStatus);
    setCreatedAt(getTodayYmd());
    setExpectedCustomDate(computeQuickExpectedDate('friday'));
    setError(null);
    setDetailsOpen(false);
    setInputMode('amount');
    setSelectedClientId(initialClient?.id ?? null);
    setQuickClientOpen(false);
    setQuickClientName('');
    setQuickClientPhone('');
    setQuickClientTelegram('');

    const debtPreset =
      nextStatus === 'pending' && initialClient
        ? sourceChips.find((s) => s === 'Долг' || s === 'Debt')
        : undefined;
    const initialPreset = debtPreset ?? sourceChips[0] ?? dict.sourceOtherLabel;
    setSourcePreset(initialPreset);
    setCustomSource('');
    setSender(initialClient ? initialClient.name : (defaultSendersBySource[initialPreset] ?? ''));
    const savedRate = lastHourlyRates[initialPreset];
    setRateStr(savedRate ? String(savedRate) : '');

    // Focus amount input immediately so numeric keyboard rises on Android WebView & mobile Safari
    const rafId = window.requestAnimationFrame(() => {
      amountInputRef.current?.focus({ preventScroll: true });
    });
    const timerId = window.setTimeout(() => {
      if (document.activeElement !== amountInputRef.current) {
        amountInputRef.current?.focus({ preventScroll: true });
      }
    }, 150);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [
    open,
    initialClient,
    initialStatus,
    sourceChips,
    defaultSendersBySource,
    lastHourlyRates,
    dict.sourceOtherLabel
  ]);

  useEffect(() => {
    return () => {
      if (detailsScrollTimerRef.current !== null) {
        window.clearTimeout(detailsScrollTimerRef.current);
      }
    };
  }, []);

  const computedAmount =
    inputMode === 'hourly'
      ? Math.round((Number(hoursStr) || 0) * (Number(rateStr) || 0))
      : Number(amountStr.replace(/\s+/g, '').replace(',', '.')) || 0;

  const displayedAmountValue =
    inputMode === 'hourly'
      ? computedAmount > 0
        ? String(computedAmount)
        : ''
      : amountStr;

  const formattedDotsText = formatDotInputDisplay(displayedAmountValue);
  const hasEnteredAmount = displayedAmountValue.trim().length > 0 && computedAmount > 0;

  const isOtherSource = sourcePreset === dict.sourceOtherLabel;
  const resolvedSource = isOtherSource
    ? customSource.trim() || dict.sourceOtherLabel
    : sourcePreset;

  const handleSelectSource = (presetId: string) => {
    haptic('tap');
    setSourcePreset(presetId);
    if (presetId !== dict.sourceOtherLabel) {
      setCustomSource('');
    }
    setSender(defaultSendersBySource[presetId] ?? '');
    const savedRate = lastHourlyRates[presetId];
    if (savedRate) {
      setRateStr(String(savedRate));
    }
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
      await onSubmit({
        clientId: selectedClientId,
        amount: computedAmount,
        status,
        source: resolvedSource,
        sender: sender.trim() || null,
        hours: inputMode === 'hourly' ? Number(hoursStr) || null : null,
        hourlyRate: inputMode === 'hourly' ? Number(rateStr) || null : null,
        note: note.trim() || null,
        createdAt,
        expectedAt: resolveExpectedAt()
      });
      setAmountStr('');
      setCustomSource('');
      setNote('');
      setSelectedClientId(null);
      setQuickClientOpen(false);
      setDetailsOpen(false);
      onClose();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleQuickCreateClient = async () => {
    if (clientCreateLockRef.current) return;
    const cleanName = (quickClientName.trim() || sender.trim()).slice(0, 80);
    if (!cleanName) {
      haptic('error');
      setError(dict.clientsNameRequiredError);
      return;
    }
    clientCreateLockRef.current = true;
    setCreatingClient(true);
    setError(null);
    try {
      const created = await onCreateClient({
        name: cleanName,
        phone: quickClientPhone.trim() || null,
        telegram: quickClientTelegram.trim() || null
      });
      if (created) {
        setSelectedClientId(created.id);
        setSender(created.name);
        setQuickClientOpen(false);
        setQuickClientName('');
        setQuickClientPhone('');
        setQuickClientTelegram('');
      }
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : 'Ошибка сохранения клиента');
    } finally {
      clientCreateLockRef.current = false;
      setCreatingClient(false);
    }
  };

  const handlePickFromBook = () => {
    haptic('tap');
    onRequestPickContact(({ name, phone }) => {
      setQuickClientOpen(true);
      if (name) {
        setQuickClientName(name);
        setSender(name);
      }
      if (phone) {
        setQuickClientPhone(phone);
      }
    });
  };

  const isReceivedMode = status === 'received';

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      shouldScaleBackground={!isDesktop}
      repositionInputs={false}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="vaul-overlay" />
        <Drawer.Content
          className={`vaul-content is-velvet-sheet${
            isReceivedMode ? ' is-mode-received' : ' is-mode-pending'
          }${keyboardOpen ? ' is-keyboard-open' : ''}`}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            amountInputRef.current?.focus({ preventScroll: true });
          }}
          onPointerDownOutside={(e) => {
            if (isPersistentNavTarget(e.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPersistentNavTarget(e.target)) e.preventDefault();
          }}
        >
          {/* Pure CSS crossfading velvet gradient layers (0 GPU loop cost) */}
          <div
            className={isReceivedMode ? 'velvet-bg-layer is-received is-visible' : 'velvet-bg-layer is-received'}
            aria-hidden="true"
          />
          <div
            className={!isReceivedMode ? 'velvet-bg-layer is-pending is-visible' : 'velvet-bg-layer is-pending'}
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
                  className={status === 'pending' ? 'segment-btn is-velvet-seg is-active' : 'segment-btn is-velvet-seg'}
                  onClick={() => {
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
                  className={status === 'received' ? 'segment-btn is-velvet-seg is-active' : 'segment-btn is-velvet-seg'}
                  onClick={() => {
                    haptic('tab');
                    setStatus('received');
                  }}
                >
                  {initialClient ? dict.quickAddStatusReceivedAlt : dict.statusReceived}
                </button>
              </div>
            </div>

            <form
              ref={scrollBodyRef}
              id="quick-add-form"
              className="sheet-scroll-body velvet-scroll-body"
              noValidate
              onSubmit={handleSubmit}
            >
              {/* Huge circular Dot-Matrix amount directly in dark velvet center */}
              <div
                className={amountFocused ? 'velvet-amount-stage is-focused' : 'velvet-amount-stage'}
                onClick={() => amountInputRef.current?.focus({ preventScroll: true })}
              >
                <span className="velvet-amount-label">{dict.amountLabel}</span>
                <div className="velvet-amount-display">
                  {theme === 'aura' ? (
                    <DotMatrixText
                      text={formattedDotsText}
                      className={hasEnteredAmount ? 'velvet-dot-amount' : 'velvet-dot-amount is-placeholder'}
                      shimmer
                      paused={!open}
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
                    type="text"
                    inputMode="decimal"
                    enterKeyHint="done"
                    className="velvet-amount-native-input"
                    aria-label={dict.quickAddAmountAria}
                    placeholder={dict.amountPlaceholder}
                    value={displayedAmountValue}
                    readOnly={inputMode === 'hourly'}
                    onFocus={() => setAmountFocused(true)}
                    onBlur={() => setAmountFocused(false)}
                    onChange={(e) => {
                      if (inputMode === 'hourly') setInputMode('amount');
                      const sanitized = e.target.value.replace(/[^\d.,\s]/g, '');
                      setAmountStr(sanitized);
                    }}
                  />
                </div>
              </div>

              {/* Source chips (user's own DB sources + neutral universal presets) */}
              <div className="velvet-controls-stack">
                <div className="chip-wrap is-velvet-chips">
                  {sourceChips.map((presetId) => (
                    <motion.button
                      key={presetId}
                      type="button"
                      className={
                        sourcePreset === presetId
                          ? 'choice-chip is-velvet-chip is-active'
                          : 'choice-chip is-velvet-chip'
                      }
                      whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                      onClick={() => handleSelectSource(presetId)}
                    >
                      {presetId}
                    </motion.button>
                  ))}
                </div>

                {isOtherSource ? (
                  <input
                    type="text"
                    className="text-input is-velvet-input"
                    placeholder={dict.customSourcePlaceholder}
                    aria-label={dict.customSourcePlaceholder}
                    value={customSource}
                    onChange={(e) => setCustomSource(e.target.value)}
                  />
                ) : null}

                <input
                  type="text"
                  className="text-input is-velvet-input"
                  placeholder={dict.senderLabel}
                  aria-label={dict.senderLabel}
                  value={sender}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setSender(nextVal);
                    if (selectedClientId) {
                      const matched = clients.find((c) => c.id === selectedClientId);
                      if (!matched || matched.name !== nextVal) {
                        setSelectedClientId(null);
                      }
                    }
                  }}
                />

                {/* Client picker chips + quick client creation */}
                <div className="chip-wrap is-velvet-chips" aria-label={dict.clientsSectionTitle}>
                  {clients.slice(0, 8).map((client) => {
                    const active = selectedClientId === client.id;
                    return (
                      <motion.button
                        key={client.id}
                        type="button"
                        className={
                          active
                            ? 'choice-chip is-velvet-chip is-active'
                            : 'choice-chip is-velvet-chip'
                        }
                        whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                        onClick={() => {
                          haptic('tap');
                          if (active) {
                            setSelectedClientId(null);
                          } else {
                            setSelectedClientId(client.id);
                            setSender(client.name);
                            setQuickClientOpen(false);
                          }
                        }}
                      >
                        <span>{client.name}</span>
                      </motion.button>
                    );
                  })}

                  <motion.button
                    type="button"
                    className={
                      quickClientOpen
                        ? 'choice-chip is-velvet-chip is-active'
                        : 'choice-chip is-velvet-chip'
                    }
                    whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                    onClick={() => {
                      haptic('tap');
                      setQuickClientOpen((v) => {
                        const next = !v;
                        if (next && !quickClientName && sender.trim()) {
                          setQuickClientName(sender.trim());
                        }
                        return next;
                      });
                    }}
                  >
                    <UserPlus size={13} strokeWidth={2.1} aria-hidden="true" />
                    <span>{dict.clientsQuickNewChip}</span>
                  </motion.button>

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

                {quickClientOpen ? (
                  <div className="velvet-inline-client-box">
                    <input
                      type="text"
                      className="text-input is-velvet-input"
                      placeholder={dict.clientsNamePlaceholder}
                      value={quickClientName}
                      onChange={(e) => setQuickClientName(e.target.value)}
                    />
                    <div className="two-col-grid">
                      <input
                        type="tel"
                        className="text-input is-velvet-input tabular"
                        placeholder={dict.clientsPhonePlaceholder}
                        value={quickClientPhone}
                        onChange={(e) => setQuickClientPhone(e.target.value)}
                      />
                      <input
                        type="text"
                        className="text-input is-velvet-input"
                        placeholder={dict.clientsTelegramPlaceholder}
                        value={quickClientTelegram}
                        onChange={(e) => setQuickClientTelegram(e.target.value)}
                      />
                    </div>
                    <div className="velvet-inline-client-actions">
                      <button
                        type="button"
                        className="velvet-ghost-action-btn"
                        disabled={creatingClient}
                        onClick={() => void handleQuickCreateClient()}
                      >
                        <UserPlus size={14} strokeWidth={2.1} aria-hidden="true" />
                        <span>{dict.clientsSaveBtn}</span>
                      </button>
                    </div>
                  </div>
                ) : null}

                {status === 'pending' ? (
                  <div className="velvet-date-block">
                    <div className="chip-wrap is-velvet-chips">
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
                        label={dict.expectedDateLabel}
                        ariaLabel={dict.expectedDateLabel}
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

                {/* Subtle centered "More details" toggle for Hourly Rate & Entry Date */}
                <div className="quick-details-block">
                  <button
                    type="button"
                    className="quick-details-toggle is-velvet-details-toggle"
                    aria-expanded={detailsOpen}
                    onClick={() => {
                      haptic('tap');
                      setDetailsOpen((v) => {
                        const next = !v;
                        if (next) {
                          if (detailsScrollTimerRef.current !== null) {
                            window.clearTimeout(detailsScrollTimerRef.current);
                          }
                          detailsScrollTimerRef.current = window.setTimeout(() => {
                            scrollBodyRef.current?.scrollTo({
                              top: scrollBodyRef.current.scrollHeight,
                              behavior: 'smooth'
                            });
                            detailsScrollTimerRef.current = null;
                          }, 120);
                        }
                        return next;
                      });
                    }}
                  >
                    <span>{detailsOpen ? dict.quickAddLessDetails : dict.quickAddMoreDetails}</span>
                    <ChevronDown
                      size={15}
                      strokeWidth={1.9}
                      className={detailsOpen ? 'quick-details-caret is-open' : 'quick-details-caret'}
                      aria-hidden="true"
                    />
                  </button>

                  <AnimatePresence initial={false}>
                    {detailsOpen ? (
                      <motion.div
                        key="quick-details-panel"
                        className="quick-details-panel"
                        initial={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        animate={prefersReduced ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                        exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        transition={{ duration: prefersReduced ? 0.05 : 0.22, ease: DETAILS_EASE }}
                      >
                        <div className="quick-details-inner">
                          <div className="segmented-row is-velvet-segment" role="radiogroup" aria-label="Input mode">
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
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>

                <div className="form-error-slot" role="alert" aria-live="polite">
                  {error ? <p className="form-error">{error}</p> : null}
                </div>
              </div>
            </form>

            <div className="sheet-footer-fixed">
              <ClickSpark
                sparkColor="#8AB99E"
                secondaryColor="#E6D7A8"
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
                  {computedAmount > 0
                    ? `${dict.saveEntry} ${formatRubles(computedAmount)}`
                    : dict.saveEntry}
                </motion.button>
              </ClickSpark>
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

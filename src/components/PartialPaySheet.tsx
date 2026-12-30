import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BookUser, Calendar, MessageSquareText, Phone, RotateCcw, Send, Trash2, UserPlus, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import type {
  ClientItem,
  CreateClientInput,
  EntryItem,
  ThemeId,
  ToastKind,
  UpdateEntryInput
} from '../types/finance';
import { computeQuickExpectedDate, formatRubles, formatShortDate, getTodayYmd } from '../lib/format';
import { haptic, isNativeAndroid } from '../lib/nativeBridge';
import { useIsDesktop } from '../lib/useIsDesktop';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';
import { DotMatrixText, formatDotInputDisplay } from './DotMatrixText';
import { OledDatePicker } from './OledDatePicker';
import { buildSourceChips } from './QuickAddSheet';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };
const DEBT_OR_OTHER_SOURCES = new Set(['Личный долг', 'Долг', 'Debt', 'Другое', 'Other']);

type ExpectedPreset = 'none' | 'tomorrow' | 'friday' | 'weekend' | 'custom';

interface PartialPaySheetProps {
  entry: EntryItem | null;
  theme: ThemeId;
  keyboardOpen: boolean;
  userSources: string[];
  clients: ClientItem[];
  dict: CopyDictionary;
  onConfirmPartial: (entry: EntryItem, paidAmount: number, receivedAt?: string) => Promise<void>;
  onUpdateEntry: (entry: EntryItem, patch: UpdateEntryInput) => Promise<void>;
  onDeleteEntry: (entry: EntryItem) => Promise<void>;
  onReopenEntry: (entry: EntryItem) => Promise<void>;
  onCreateClient: (input: CreateClientInput) => Promise<ClientItem | null>;
  onRequestPickContact: (onPicked: (contact: { name: string; phone: string }) => void) => void;
  onToast: (message: string, kind?: ToastKind) => void;
  onClose: () => void;
}

function isPersistentNavTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('.persistent-bottom-nav, .oled-date-portal-layer'))
  );
}

function DotSep() {
  return (
    <svg className="dot-sep-svg" width="4" height="4" viewBox="0 0 4 4" aria-hidden="true">
      <circle cx="2" cy="2" r="1.5" fill="currentColor" />
    </svg>
  );
}

interface QuickPayChip {
  key: string;
  amount: number;
  label: string;
}

function buildQuickPayChips(remaining: number, fullLabel: string): QuickPayChip[] {
  const chips: QuickPayChip[] = [];
  const added = new Set<number>();

  const pushChip = (amount: number, label: string, key: string) => {
    if (amount <= 0 || added.has(amount)) return;
    added.add(amount);
    chips.push({ key, amount, label });
  };

  // Pick a practical smaller step first (e.g. 2 000 ₽ or 1 000 ₽), then clean half if distinct
  const step =
    remaining > 2500 ? 2000 : remaining > 1200 ? 1000 : remaining > 600 ? 500 : 0;
  if (step > 0 && step < remaining) {
    pushChip(step, formatRubles(step), `step-${step}`);
  }

  const rawHalf = remaining >= 400 ? Math.round(remaining / 2 / 100) * 100 : Math.round(remaining / 2);
  if (rawHalf > 0 && rawHalf < remaining && !added.has(rawHalf)) {
    pushChip(rawHalf, formatRubles(rawHalf), `half-${rawHalf}`);
  }

  pushChip(remaining, fullLabel, 'full');
  return chips;
}

export function PartialPaySheet({
  entry,
  theme,
  keyboardOpen,
  userSources,
  clients,
  dict,
  onConfirmPartial,
  onUpdateEntry,
  onDeleteEntry,
  onReopenEntry,
  onCreateClient,
  onRequestPickContact,
  onToast,
  onClose
}: PartialPaySheetProps) {
  const prefersReduced = useReducedMotion();
  const isDesktop = useIsDesktop();
  const payInputRef = useRef<HTMLInputElement | null>(null);
  const editAmountInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);
  const clientCreateLockRef = useRef(false);
  const nativeAndroid = isNativeAndroid();

  const sourceChips = useMemo(
    () => buildSourceChips(userSources, dict.sourcePresets, dict.sourceOtherLabel),
    [userSources, dict.sourcePresets, dict.sourceOtherLabel]
  );

  const [tab, setTab] = useState<'pay' | 'edit'>('pay');
  const [amountFocused, setAmountFocused] = useState(false);

  // Partial payment state
  const [payValueStr, setPayValueStr] = useState('');
  const [payDateStr, setPayDateStr] = useState(() => getTodayYmd());
  const [payDateOpen, setPayDateOpen] = useState(false);

  // Edit entry state
  const [amountStr, setAmountStr] = useState('');
  const [sourcePreset, setSourcePreset] = useState<string>(dict.sourceOtherLabel);
  const [customSource, setCustomSource] = useState('');
  const [sender, setSender] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [quickClientOpen, setQuickClientOpen] = useState(false);
  const [quickClientName, setQuickClientName] = useState('');
  const [quickClientPhone, setQuickClientPhone] = useState('');
  const [quickClientTelegram, setQuickClientTelegram] = useState('');
  const [creatingClient, setCreatingClient] = useState(false);
  const [dateStr, setDateStr] = useState('');
  const [expectedPreset, setExpectedPreset] = useState<ExpectedPreset>('none');
  const [expectedCustomDate, setExpectedCustomDate] = useState('');
  const [note, setNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!entry) return;
    const isPending = entry.status === 'pending';
    setTab(isPending ? 'pay' : 'edit');
    setError(null);
    setPayDateOpen(false);
    setAmountFocused(false);

    setPayValueStr(String(entry.remainingAmount));
    setPayDateStr(getTodayYmd());

    setAmountStr(String(entry.amount));
    const isKnownPreset = sourceChips.includes(entry.source);
    if (isKnownPreset && entry.source !== dict.sourceOtherLabel) {
      setSourcePreset(entry.source);
      setCustomSource('');
    } else {
      setSourcePreset(dict.sourceOtherLabel);
      setCustomSource(
        entry.source === dict.sourceOtherLabel || entry.source === 'Другое' || entry.source === 'Other'
          ? ''
          : entry.source
      );
    }

    setSender(entry.sender ?? '');
    setSelectedClientId(entry.clientId ?? null);
    setQuickClientOpen(false);
    setQuickClientName('');
    setQuickClientPhone('');
    setQuickClientTelegram('');
    setDateStr(isPending ? entry.createdAt : (entry.receivedAt ?? entry.createdAt));

    if (!entry.expectedAt) {
      setExpectedPreset('none');
      setExpectedCustomDate(computeQuickExpectedDate('friday'));
    } else {
      setExpectedPreset('custom');
      setExpectedCustomDate(entry.expectedAt);
    }

    setNote(entry.note ?? '');
  }, [entry, sourceChips, dict.sourceOtherLabel]);

  const isPending = entry?.status === 'pending';
  const entryTitle = entry
    ? entry.sender && DEBT_OR_OTHER_SOURCES.has(entry.source)
      ? entry.sender
      : entry.source
    : '';

  const parsedPay = Number(payValueStr.replace(/\s+/g, '').replace(',', '.')) || 0;
  const isPayValid = Boolean(
    entry && isPending && parsedPay > 0 && parsedPay <= entry.remainingAmount + 0.001
  );

  const parsedEditAmount = Number(amountStr.replace(/\s+/g, '').replace(',', '.')) || 0;
  const editAmountBelowPaid = Boolean(
    entry &&
      isPending &&
      entry.paidAmount > 0 &&
      parsedEditAmount > 0 &&
      parsedEditAmount <= entry.paidAmount + 0.001
  );
  const isEditValid = Boolean(entry && parsedEditAmount > 0 && !editAmountBelowPaid);

  const resolvedSource =
    sourcePreset === dict.sourceOtherLabel
      ? customSource.trim() || dict.sourceOtherLabel
      : sourcePreset;

  const quickPayChips = useMemo(
    () => (entry && isPending ? buildQuickPayChips(entry.remainingAmount, dict.partialFullChip) : []),
    [entry, isPending, dict.partialFullChip]
  );

  const resolveExpectedAt = (): string | null => {
    if (!isPending) return null;
    if (expectedPreset === 'none') return null;
    if (expectedPreset === 'custom') return expectedCustomDate || null;
    return computeQuickExpectedDate(expectedPreset);
  };

  const handlePaySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    if (!entry || !isPayValid) {
      haptic('error');
      setError(dict.validationAmountPositive);
      return;
    }
    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirmPartial(entry, parsedPay, payDateStr || undefined);
      onClose();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const linkedClient = useMemo(() => {
    if (!entry) return null;
    if (entry.clientId) {
      const byId = clients.find((c) => c.id === entry.clientId);
      if (byId) return byId;
    }
    const senderLower = entry.sender?.trim().toLowerCase();
    if (senderLower) {
      return clients.find((c) => c.name.trim().toLowerCase() === senderLower) ?? null;
    }
    return null;
  }, [clients, entry]);

  const cleanPhoneHref = linkedClient?.phone
    ? `tel:${linkedClient.phone.replace(/[^\d+]/g, '')}`
    : null;
  const cleanTelegramHandle = linkedClient?.telegram
    ? linkedClient.telegram.replace(/^@/, '').replace(/^https?:\/\/(www\.)?t\.me\//i, '')
    : null;
  const telegramHref = cleanTelegramHandle ? `https://t.me/${encodeURIComponent(cleanTelegramHandle)}` : null;

  const handleCopyReminder = async () => {
    if (!entry) return;
    haptic('confirm');
    const name = linkedClient?.name ?? entry.sender ?? null;
    const text = dict.clientRemindTemplate(name, formatRubles(entry.remainingAmount));
    try {
      await navigator.clipboard.writeText(text);
      onToast(dict.clientRemindCopiedToast, 'success');
    } catch {
      onToast(text, 'info');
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
      if (phone) setQuickClientPhone(phone);
    });
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!entry || submitLockRef.current) return;
    if (editAmountBelowPaid) {
      haptic('error');
      setError(dict.entryAmountBelowPaidError(formatRubles(entry.paidAmount)));
      return;
    }
    if (!isEditValid) {
      haptic('error');
      setError(dict.validationAmountPositive);
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const patch: UpdateEntryInput = {
        clientId: selectedClientId,
        amount: parsedEditAmount,
        source: resolvedSource,
        sender: sender.trim() || null,
        note: note.trim() || null
      };
      if (isPending) {
        if (dateStr) patch.createdAt = dateStr;
        patch.expectedAt = resolveExpectedAt();
      } else if (dateStr) {
        patch.receivedAt = dateStr;
      }
      await onUpdateEntry(entry, patch);
      onClose();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!entry || submitLockRef.current) return;
    submitLockRef.current = true;
    haptic('delete');
    setSubmitting(true);
    setError(null);
    try {
      await onDeleteEntry(entry);
      onClose();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : 'Ошибка удаления');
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
      setError(err instanceof Error ? err.message : 'Ошибка переноса');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const subtitleText = entry
    ? isPending
      ? entry.paidAmount > 0
        ? dict.entryPaidProgress(formatRubles(entry.paidAmount), formatRubles(entry.amount))
        : `${dict.partialRemaining}: ${formatRubles(entry.remainingAmount)}`
      : `${dict.entryEditTitle} / ${formatRubles(entry.amount, { signed: true })}`
    : '';

  const isReceivedEntry = entry?.status === 'received';
  const payDotsText = formatDotInputDisplay(payValueStr);
  const editDotsText = formatDotInputDisplay(amountStr);

  return (
    <Drawer.Root
      open={Boolean(entry)}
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
            isReceivedEntry ? ' is-mode-received' : ' is-mode-pending'
          }${keyboardOpen ? ' is-keyboard-open' : ''}`}
          onPointerDownOutside={(e) => {
            if (isPersistentNavTarget(e.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPersistentNavTarget(e.target)) e.preventDefault();
          }}
        >
          {/* Pure CSS velvet gradient: lilac-peach for debts/pending, eucalyptus for received */}
          <div
            className={isReceivedEntry ? 'velvet-bg-layer is-received is-visible' : 'velvet-bg-layer is-received'}
            aria-hidden="true"
          />
          <div
            className={!isReceivedEntry ? 'velvet-bg-layer is-pending is-visible' : 'velvet-bg-layer is-pending'}
            aria-hidden="true"
          />

          <div className="velvet-sheet-chrome">
            <div className="vaul-handle-bar is-on-aura" aria-hidden="true" />

            {entry ? (
              <>
                <div className="sheet-header-fixed velvet-sheet-header">
                  <div className="velvet-centered-head">
                    <div className="velvet-centered-titles">
                      <Drawer.Title className="sheet-title velvet-pay-title">
                        {isPending && tab === 'pay' ? (
                          <>
                            <span>{dict.partialHeaderPrefix}</span>
                            <DotSep />
                            <span>{entryTitle}</span>
                          </>
                        ) : (
                          entryTitle
                        )}
                      </Drawer.Title>
                      <Drawer.Description className="velvet-pay-subtitle tabular">
                        {subtitleText}
                      </Drawer.Description>
                    </div>

                    <button
                      type="button"
                      className="sheet-close-btn is-velvet-close velvet-head-close"
                      onClick={onClose}
                      aria-label={dict.closeLabel}
                    >
                      <X size={18} strokeWidth={2.1} aria-hidden="true" />
                    </button>
                  </div>

                  {isPending ? (
                    <div className="segmented-row is-velvet-segment entry-mode-tabs" role="tablist" aria-label={entryTitle}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'pay'}
                        className={tab === 'pay' ? 'segment-btn is-velvet-seg is-active' : 'segment-btn is-velvet-seg'}
                        onClick={() => {
                          haptic('tab');
                          setTab('pay');
                          setError(null);
                        }}
                      >
                        {dict.entryTabPay}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'edit'}
                        className={tab === 'edit' ? 'segment-btn is-velvet-seg is-active' : 'segment-btn is-velvet-seg'}
                        onClick={() => {
                          haptic('tab');
                          setTab('edit');
                          setError(null);
                        }}
                      >
                        {dict.entryTabEdit}
                      </button>
                    </div>
                  ) : null}
                </div>

                {isPending && tab === 'pay' ? (
                  <>
                    <form
                      id="entry-pay-form"
                      className="sheet-scroll-body velvet-scroll-body is-pay-mode"
                      noValidate
                      onSubmit={handlePaySubmit}
                    >
                      {/* Huge circular Dot-Matrix amount in dark velvet center */}
                      <div
                        className={
                          amountFocused
                            ? 'velvet-amount-stage is-pay-hero is-focused'
                            : 'velvet-amount-stage is-pay-hero'
                        }
                        onClick={() => payInputRef.current?.focus({ preventScroll: true })}
                      >
                        <div className="velvet-amount-display">
                          {theme === 'aura' ? (
                            <DotMatrixText
                              text={payDotsText}
                              className={parsedPay > 0 ? 'velvet-dot-amount' : 'velvet-dot-amount is-placeholder'}
                              shimmer
                              paused={!entry}
                            />
                          ) : (
                            <span
                              className={
                                parsedPay > 0
                                  ? 'velvet-swiss-amount tabular'
                                  : 'velvet-swiss-amount is-placeholder tabular'
                              }
                            >
                              {payDotsText}
                            </span>
                          )}
                          <input
                            ref={payInputRef}
                            type="text"
                            inputMode="decimal"
                            enterKeyHint="done"
                            className="velvet-amount-native-input"
                            aria-label={dict.partialTitle}
                            value={payValueStr}
                            onFocus={() => setAmountFocused(true)}
                            onBlur={() => setAmountFocused(false)}
                            onChange={(e) => setPayValueStr(e.target.value.replace(/[^\d.,\s]/g, ''))}
                          />
                        </div>
                      </div>

                      {/* Quick amount chips + date chip */}
                      <div className="velvet-controls-stack">
                        <div className="chip-wrap is-velvet-chips is-centered-chips">
                          {quickPayChips.map((chip) => {
                            const isSelected = Math.abs(parsedPay - chip.amount) < 0.01;
                            return (
                              <motion.button
                                key={chip.key}
                                type="button"
                                className={
                                  isSelected
                                    ? 'choice-chip is-velvet-chip is-active tabular'
                                    : 'choice-chip is-velvet-chip tabular'
                                }
                                whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                                onClick={() => {
                                  haptic('tap');
                                  setPayValueStr(String(chip.amount));
                                }}
                              >
                                {chip.label}
                              </motion.button>
                            );
                          })}

                          <motion.button
                            type="button"
                            className={
                              payDateOpen
                                ? 'choice-chip is-velvet-chip is-active'
                                : 'choice-chip is-velvet-chip'
                            }
                            whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                            onClick={() => {
                              haptic('tap');
                              setPayDateOpen((v) => !v);
                            }}
                          >
                            <Calendar size={14} strokeWidth={2} aria-hidden="true" />
                            <span>{formatShortDate(payDateStr, dict)}</span>
                          </motion.button>
                        </div>

                        {payDateOpen ? (
                          <div className="field-group">
                            <span className="field-label is-velvet-label">{dict.receivedDateLabel}</span>
                            <OledDatePicker
                              value={payDateStr}
                              onChange={setPayDateStr}
                              dict={dict}
                              label={dict.receivedDateLabel}
                              variant="velvet"
                              defaultOpen
                            />
                          </div>
                        ) : null}

                        {linkedClient || entry.sender ? (
                          <div className="debtor-contact-strip" aria-label={dict.clientsLinkedLabel}>
                            {linkedClient ? (
                              <div className="debtor-contact-meta">
                                <span className="debtor-contact-name">{linkedClient.name}</span>
                                <span className="debtor-contact-sub tabular">
                                  {[
                                    linkedClient.phone,
                                    cleanTelegramHandle ? `@${cleanTelegramHandle}` : null
                                  ]
                                    .filter(Boolean)
                                    .join(' / ')}
                                </span>
                              </div>
                            ) : null}

                            <div className="debtor-contact-actions">
                              {cleanPhoneHref ? (
                                <a
                                  href={cleanPhoneHref}
                                  className="debtor-action-pill"
                                  onClick={() => haptic('tap')}
                                >
                                  <Phone size={14} strokeWidth={2.1} aria-hidden="true" />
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
                                  <Send size={14} strokeWidth={2.1} aria-hidden="true" />
                                  <span>{dict.clientTelegramAction}</span>
                                </a>
                              ) : null}
                              <button
                                type="button"
                                className="debtor-action-pill"
                                onClick={() => void handleCopyReminder()}
                              >
                                <MessageSquareText size={14} strokeWidth={2.1} aria-hidden="true" />
                                <span>{dict.clientRemindAction}</span>
                              </button>
                            </div>
                          </div>
                        ) : null}

                        {entry.note ? <p className="entry-note-preview is-velvet-note-preview">{entry.note}</p> : null}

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
                        duration={480}
                        className="full-width-spark"
                      >
                        <motion.button
                          type="submit"
                          form="entry-pay-form"
                          className="sheet-cta-btn is-velvet-pending-cta tabular"
                          disabled={!isPayValid || submitting}
                          onPointerDown={() => haptic('tap')}
                          whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                          transition={TACTILE_SPRING}
                        >
                          <AuraRipple tone="cta" />
                          {isPayValid
                            ? `${dict.partialConfirm} ${formatRubles(parsedPay)}`
                            : dict.partialConfirm}
                        </motion.button>
                      </ClickSpark>
                    </div>
                  </>
                ) : (
                  <>
                    <form
                      id="entry-edit-form"
                      className="sheet-scroll-body velvet-scroll-body"
                      noValidate
                      onSubmit={handleEditSubmit}
                    >
                      <div
                        className={amountFocused ? 'velvet-amount-stage is-focused' : 'velvet-amount-stage'}
                        onClick={() => editAmountInputRef.current?.focus({ preventScroll: true })}
                      >
                        <span className="velvet-amount-label">{dict.amountLabel}</span>
                        <div className="velvet-amount-display">
                          {theme === 'aura' ? (
                            <DotMatrixText
                              text={editDotsText}
                              className={
                                parsedEditAmount > 0
                                  ? 'velvet-dot-amount'
                                  : 'velvet-dot-amount is-placeholder'
                              }
                              shimmer
                              paused={!entry}
                            />
                          ) : (
                            <span className="velvet-swiss-amount tabular">{editDotsText}</span>
                          )}
                          <input
                            ref={editAmountInputRef}
                            type="text"
                            inputMode="decimal"
                            className="velvet-amount-native-input"
                            aria-label={dict.modeAmount}
                            value={amountStr}
                            onFocus={() => setAmountFocused(true)}
                            onBlur={() => setAmountFocused(false)}
                            onChange={(e) => setAmountStr(e.target.value.replace(/[^\d.,\s]/g, ''))}
                          />
                        </div>
                      </div>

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
                              onClick={() => {
                                haptic('tap');
                                setSourcePreset(presetId);
                                if (presetId !== dict.sourceOtherLabel) setCustomSource('');
                              }}
                            >
                              {presetId}
                            </motion.button>
                          ))}
                        </div>

                        {sourcePreset === dict.sourceOtherLabel ? (
                          <input
                            type="text"
                            className="text-input is-velvet-input"
                            placeholder={dict.customSourcePlaceholder}
                            value={customSource}
                            onChange={(e) => setCustomSource(e.target.value)}
                          />
                        ) : null}

                        <div className="two-col-grid">
                          <label className="field-group">
                            <span className="field-label is-velvet-label">{dict.senderLabel}</span>
                            <input
                              type="text"
                              className="text-input is-velvet-input"
                              placeholder={dict.senderPlaceholder}
                              value={sender}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setSender(nextVal);
                                if (selectedClientId) {
                                  const matched = clients.find((c) => c.id === selectedClientId);
                                  if (!matched || matched.name !== nextVal) setSelectedClientId(null);
                                }
                              }}
                            />
                          </label>
                          <div className="field-group">
                            <span className="field-label is-velvet-label">
                              {isPending ? dict.dateLabel : dict.receivedDateLabel}
                            </span>
                            <OledDatePicker
                              value={dateStr}
                              onChange={setDateStr}
                              dict={dict}
                              label={isPending ? dict.dateLabel : dict.receivedDateLabel}
                              variant="velvet"
                            />
                          </div>
                        </div>

                        {/* Link existing client or create one inline */}
                        <div className="chip-wrap is-velvet-chips" aria-label={dict.clientsSectionTitle}>
                          {selectedClientId ? (
                            <motion.button
                              type="button"
                              className="choice-chip is-velvet-chip"
                              whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                              onClick={() => {
                                haptic('tap');
                                setSelectedClientId(null);
                              }}
                            >
                              <span>{dict.clientsUnlinkChip}</span>
                            </motion.button>
                          ) : null}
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
                                  setSelectedClientId(active ? null : client.id);
                                  if (!active) {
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
                        ) : null}

                        {isPending ? (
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

                        <div className="form-error-slot" role="alert" aria-live="polite">
                          {editAmountBelowPaid ? (
                            <p className="form-error">
                              {dict.entryAmountBelowPaidError(formatRubles(entry.paidAmount))}
                            </p>
                          ) : error ? (
                            <p className="form-error">{error}</p>
                          ) : null}
                        </div>

                        {/* Secondary destructive / reopen actions cleanly inside scroll body */}
                        <div className={isPending ? 'velvet-secondary-row is-single' : 'two-col-grid'}>
                          {!isPending ? (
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
                          ) : null}

                          <motion.button
                            type="button"
                            className="velvet-danger-action-btn"
                            disabled={submitting}
                            onClick={() => void handleDelete()}
                            whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                            transition={TACTILE_SPRING}
                          >
                            <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                            <span>{dict.entryDeleteBtn}</span>
                          </motion.button>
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
                        duration={480}
                        className="full-width-spark"
                      >
                        <motion.button
                          type="submit"
                          form="entry-edit-form"
                          className={
                            isReceivedEntry
                              ? 'sheet-cta-btn is-velvet-received-cta tabular'
                              : 'sheet-cta-btn is-velvet-pending-cta tabular'
                          }
                          disabled={!isEditValid || submitting}
                          onPointerDown={() => haptic('tap')}
                          whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                          transition={TACTILE_SPRING}
                        >
                          <AuraRipple tone="cta" />
                          {dict.entrySaveChanges}
                        </motion.button>
                      </ClickSpark>
                    </div>
                  </>
                )}
              </>
            ) : null}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

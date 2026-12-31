import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import type {
  CreateExpenseInput,
  CurrencyCode,
  ExpenseItem,
  ThemeId,
  UpdateExpenseInput
} from '../types/finance';
import { formatBillingDayShort, formatMoney, getCurrencySymbol } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import { isPersistentDockOrPortalTarget } from '../lib/uiHelpers';
import { useIsDesktop } from '../lib/useIsDesktop';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';
import { DotMatrixText } from './DotMatrixText';
import type { UnifiedPrimaryCta } from './BottomDock';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

interface ExpensesSheetProps {
  open: boolean;
  month: string;
  theme: ThemeId;
  currency: CurrencyCode;
  expenses: ExpenseItem[];
  expensesTotal: number;
  busyExpenseIds: ReadonlySet<string>;
  keyboardOpen: boolean;
  dict: CopyDictionary;
  onToggleExpense: (expenseId: string) => void;
  onCreateExpense: (input: CreateExpenseInput) => Promise<void>;
  onUpdateExpense: (expenseId: string, input: UpdateExpenseInput) => Promise<void>;
  onDeleteExpense: (expense: ExpenseItem) => Promise<void>;
  onPrimaryCtaChange?: (cta: UnifiedPrimaryCta | null) => void;
  onClose: () => void;
}

export function ExpensesSheet({
  open,
  month,
  theme,
  currency,
  expenses,
  expensesTotal,
  busyExpenseIds,
  keyboardOpen,
  dict,
  onToggleExpense,
  onCreateExpense,
  onUpdateExpense,
  onDeleteExpense,
  onPrimaryCtaChange,
  onClose
}: ExpensesSheetProps) {
  const isDesktop = useIsDesktop();
  const [formMode, setFormMode] = useState<'closed' | 'add' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [dayStr, setDayStr] = useState('15');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (!open) {
      submitLockRef.current = false;
      setFormMode('closed');
      setEditingId(null);
      setConfirmDeleteId(null);
      setFormError(null);
    }
  }, [open]);

  useEffect(() => {
    if (formMode === 'closed') return;
    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus({ preventScroll: true });
    }, 240);
    return () => window.clearTimeout(timer);
  }, [formMode, editingId]);

  const paidCount = expenses.filter((item) => item.paid).length;
  const parsedAmount = Number(amountStr.replace(/\s+/g, '').replace(',', '.')) || 0;
  const parsedDay = Math.floor(Number(dayStr) || 0);
  const canSubmit = name.trim().length > 0 && parsedAmount > 0 && parsedDay >= 1 && parsedDay <= 31;

  const openAddForm = () => {
    haptic('tap');
    setEditingId(null);
    setConfirmDeleteId(null);
    setName('');
    setAmountStr('');
    setDayStr('15');
    setFormError(null);
    setFormMode('add');
    scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openEditForm = (item: ExpenseItem) => {
    haptic('tap');
    setEditingId(item.id);
    setConfirmDeleteId(null);
    setName(item.name);
    setAmountStr(String(item.amount));
    setDayStr(String(item.billingDay));
    setFormError(null);
    setFormMode('edit');
    scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeForm = () => {
    haptic('tap');
    setFormMode('closed');
    setEditingId(null);
    setFormError(null);
  };

  const isFormOpen = formMode !== 'closed';
  const openAddFormRef = useRef(openAddForm);
  openAddFormRef.current = openAddForm;

  // Register unified mobile CTA while ExpensesSheet is open (BUG-04)
  useEffect(() => {
    if (!onPrimaryCtaChange) return;
    if (!open) {
      onPrimaryCtaChange(null);
      return;
    }
    if (isFormOpen) {
      onPrimaryCtaChange({
        visible: false,
        key: 'expenses-form-open',
        label: dict.expenseAddToggle,
        tone: 'expenses-add'
      });
      return;
    }
    onPrimaryCtaChange({
      visible: true,
      key: 'expenses-add',
      label: dict.expenseAddToggle,
      icon: 'plus',
      tone: 'expenses-add',
      onClick: () => openAddFormRef.current()
    });
    return () => {
      onPrimaryCtaChange(null);
    };
  }, [dict.expenseAddToggle, isFormOpen, onPrimaryCtaChange, open]);

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    if (!canSubmit) {
      haptic('error');
      setFormError(dict.validationExpenseFields);
      return;
    }
    submitLockRef.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      if (formMode === 'edit' && editingId) {
        await onUpdateExpense(editingId, {
          name: name.trim(),
          amount: parsedAmount,
          billingDay: parsedDay
        });
      } else {
        await onCreateExpense({
          name: name.trim(),
          amount: parsedAmount,
          billingDay: parsedDay
        });
      }
      setName('');
      setAmountStr('');
      setDayStr('15');
      setEditingId(null);
      setFormMode('closed');
    } catch (err) {
      haptic('error');
      setFormError(err instanceof Error ? err.message : dict.errorSaveGeneric);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const currencySymbol = getCurrencySymbol(currency);
  const totalLabel = formatMoney(expensesTotal, currency);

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
          className={`vaul-content is-expenses-sheet${keyboardOpen ? ' is-keyboard-open' : ''}${
            isFormOpen ? ' is-expense-form-open' : ''
          }${!isDesktop && !isFormOpen ? ' has-unified-cta' : ''}`}
          onPointerDownOutside={(e) => {
            if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
          }}
        >
          <div className="expenses-sheet-hero">
            <div className="vaul-handle-bar is-on-aura" aria-hidden="true" />
            <button
              type="button"
              className="sheet-close-btn expenses-sheet-close"
              onClick={onClose}
              aria-label={dict.closeLabel}
            >
              <X size={18} strokeWidth={2.1} aria-hidden="true" />
            </button>

            <div className="expenses-hero-copy">
              <Drawer.Title className="expenses-hero-label">{dict.expensesTitle}</Drawer.Title>
              <Drawer.Description className="expenses-hero-paid">
                {dict.expensesPaidCount(paidCount, expenses.length)}
              </Drawer.Description>
              <div className="expenses-hero-total tabular">
                {theme !== 'swiss' ? (
                  <DotMatrixText text={totalLabel} className="sheet-dot-amount" shimmer paused={!open} />
                ) : (
                  <span className="sheet-swiss-amount">{totalLabel}</span>
                )}
              </div>
            </div>
          </div>

          <div ref={scrollBodyRef} className="sheet-scroll-body expenses-sheet-body">
            <AnimatePresence initial={false}>
              {isFormOpen ? (
                <motion.form
                  key={`expense-form-${formMode}-${editingId ?? 'new'}`}
                  className="expense-add-form"
                  noValidate
                  onSubmit={handleFormSubmit}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                >
                  <label className="field-group">
                    <span className="field-label">{dict.expenseNameLabel}</span>
                    <input
                      ref={nameInputRef}
                      type="text"
                      className="text-input"
                      placeholder={dict.expenseNamePlaceholder}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>

                  <div className="two-col-grid">
                    <label className="field-group">
                      <span className="field-label">
                        {dict.expenseAmountLabel(currencySymbol)}
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        className="text-input tabular"
                        placeholder="990"
                        value={amountStr}
                        onChange={(e) => setAmountStr(e.target.value)}
                      />
                    </label>
                    <label className="field-group">
                      <span className="field-label">{dict.expenseDayLabel}</span>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        className="text-input tabular"
                        value={dayStr}
                        onWheel={(e) => e.currentTarget.blur()}
                        onChange={(e) => setDayStr(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="form-error-slot" role="alert" aria-live="polite">
                    {formError ? <p className="form-error">{formError}</p> : null}
                  </div>

                  <div className="two-col-grid">
                    <motion.button
                      type="button"
                      className="secondary-action-btn"
                      onClick={closeForm}
                      whileTap={{ scale: 0.965 }}
                      transition={TACTILE_SPRING}
                    >
                      <AuraRipple tone="ghost" />
                      {dict.closeLabel}
                    </motion.button>
                    <ClickSpark
                      sparkCount={10}
                      sparkRadius={44}
                      sparkSize={12}
                      duration={480}
                      className="full-width-spark"
                    >
                      <motion.button
                        type="submit"
                        className="primary-submit-btn"
                        disabled={!canSubmit || submitting}
                        onPointerDown={() => haptic('tap')}
                        whileTap={{ scale: 0.965 }}
                        transition={TACTILE_SPRING}
                      >
                        <AuraRipple tone="cta" />
                        {formMode === 'edit' ? dict.expenseEditSubmit : dict.expenseAddSubmit}
                      </motion.button>
                    </ClickSpark>
                  </div>
                </motion.form>
              ) : null}
            </AnimatePresence>

            {expenses.length === 0 && !isFormOpen ? (
              <div className="empty-state expenses-empty-state">
                <p className="empty-state-title">{dict.expensesEmptyStateTitle}</p>
                <p className="empty-state-hint">{dict.expensesEmptyStateHint}</p>
              </div>
            ) : (
              <div className="expense-check-list is-spotify-flat">
                <AnimatePresence initial={false} mode="popLayout">
                  {expenses.map((item) => {
                    const isBusy = busyExpenseIds.has(item.id);
                    const isEditing = formMode === 'edit' && editingId === item.id;
                    const isConfirmingDelete = confirmDeleteId === item.id;
                    return (
                      <motion.div
                        key={item.id}
                        layout
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, x: 24, scale: 0.96 }}
                        transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                        className={
                          item.paid
                            ? isEditing
                              ? 'expense-item-shell is-paid is-editing'
                              : 'expense-item-shell is-paid'
                            : isEditing
                              ? 'expense-item-shell is-editing'
                              : 'expense-item-shell'
                        }
                      >
                        <button
                          type="button"
                          className="expense-check-toggle"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            haptic(item.paid ? 'tap' : 'confirm');
                            onToggleExpense(item.id);
                          }}
                          aria-pressed={item.paid}
                        >
                          <span className="expense-check-left">
                            <span className="check-circle" aria-hidden="true">
                              <Check size={14} strokeWidth={3} />
                            </span>
                            <span className="expense-text-stack">
                              <span className="expense-check-name">{item.name}</span>
                              <span className="expense-check-day">
                                {formatBillingDayShort(item.billingDay, month, dict)}
                              </span>
                            </span>
                          </span>
                          <span className="expense-check-amount tabular">
                            {formatMoney(item.amount, currency)}
                          </span>
                        </button>

                        <div className="expense-row-actions">
                          {isConfirmingDelete ? (
                            <>
                              <button
                                type="button"
                                className="expense-delete-confirm-pill"
                                disabled={isBusy}
                                onClick={() => {
                                  haptic('delete');
                                  setConfirmDeleteId(null);
                                  void onDeleteExpense(item);
                                }}
                                aria-label={dict.expenseDeleteAria(item.name)}
                              >
                                {dict.expenseDeleteConfirmBtn}
                              </button>
                              <button
                                type="button"
                                className="expense-edit-btn"
                                onClick={() => {
                                  haptic('tap');
                                  setConfirmDeleteId(null);
                                }}
                                aria-label={dict.settingsCancel}
                              >
                                <X size={15} strokeWidth={2} aria-hidden="true" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="expense-edit-btn"
                                disabled={isBusy}
                                onClick={() => openEditForm(item)}
                                aria-label={dict.expenseEditAria(item.name)}
                              >
                                <Pencil size={15} strokeWidth={1.9} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="expense-delete-btn"
                                disabled={isBusy}
                                onClick={() => {
                                  haptic('warning');
                                  setConfirmDeleteId(item.id);
                                }}
                                aria-label={dict.expenseDeleteAria(item.name)}
                              >
                                <Trash2 size={15} strokeWidth={1.9} aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </div>

          {isDesktop && !isFormOpen ? (
            <div className="sheet-footer-fixed">
              <motion.button
                key="add-expense-trigger"
                type="button"
                className="sheet-cta-btn is-expenses-add"
                onClick={openAddForm}
                whileTap={{ scale: 0.965 }}
                transition={TACTILE_SPRING}
              >
                <AuraRipple tone="ghost" />
                <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                <span>{dict.expenseAddToggle}</span>
              </motion.button>
            </div>
          ) : null}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

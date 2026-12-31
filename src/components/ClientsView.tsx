import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  BookUser,
  ChevronRight,
  Pencil,
  Phone,
  Plus,
  Search,
  Send,
  Share2,
  Tag,
  Trash2,
  UserPlus,
  X
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import { fetchClientEntries } from '../lib/api';
import { useAndroidBack } from '../lib/androidBackStack';
import {
  buildTelegramHref,
  buildTelHref,
  formatTelegramDisplay,
  getEntryDisplayTitle,
  normalizeClientKey,
  normalizeClientTags,
  normalizeSearchText
} from '../lib/contacts';
import { formatMoney, formatShortDate } from '../lib/format';
import { haptic, isNativeAndroid } from '../lib/nativeBridge';
import { isPersistentDockOrPortalTarget, shareOrCopyReminder } from '../lib/uiHelpers';
import type {
  ClientItem,
  CreateClientInput,
  CurrencyCode,
  EntryItem,
  ToastKind,
  UpdateClientInput
} from '../types/finance';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

function DotSep() {
  return (
    <svg className="dot-sep-svg" width="4" height="4" viewBox="0 0 4 4" aria-hidden="true">
      <circle cx="2" cy="2" r="1.5" fill="currentColor" />
    </svg>
  );
}

function entryMatchesClient(entry: EntryItem, client: ClientItem): boolean {
  if (entry.clientId && entry.clientId === client.id) return true;
  if (!entry.clientId && entry.sender) {
    return normalizeClientKey(entry.sender) === normalizeClientKey(client.name);
  }
  return false;
}

interface ClientsViewProps {
  clients: ClientItem[];
  pendingEntries: EntryItem[];
  receivedEntries: EntryItem[];
  currency: CurrencyCode;
  isOnline: boolean;
  isDesktop: boolean;
  keyboardOpen: boolean;
  closeSheetsSignal?: number;
  dashboardRevision?: string;
  dict: CopyDictionary;
  onCreateClient: (input: CreateClientInput) => Promise<ClientItem | null>;
  onUpdateClient: (id: string, patch: UpdateClientInput) => Promise<ClientItem | null>;
  onDeleteClient: (client: ClientItem) => Promise<void>;
  onRequestPickContact: (onPicked: (contact: { name: string; phone: string }) => void) => void;
  onAddDebtForClient: (client: ClientItem) => void;
  onSelectEntry: (entry: EntryItem) => void;
  onSheetVisibilityChange?: (open: boolean) => void;
  onToast: (message: string, kind?: ToastKind) => void;
}

export function ClientsView({
  clients,
  pendingEntries,
  receivedEntries,
  currency,
  isOnline,
  isDesktop,
  keyboardOpen,
  closeSheetsSignal = 0,
  dashboardRevision = '',
  dict,
  onCreateClient,
  onUpdateClient,
  onDeleteClient,
  onRequestPickContact,
  onAddDebtForClient,
  onSelectEntry,
  onSheetVisibilityChange,
  onToast
}: ClientsViewProps) {
  const prefersReduced = useReducedMotion();
  const nativeAndroid = isNativeAndroid();
  const [query, setQuery] = useState('');
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [mobileEditMode, setMobileEditMode] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [remoteEntries, setRemoteEntries] = useState<{
    clientId: string;
    revision: string;
    pending: EntryItem[];
    received: EntryItem[];
  } | null>(null);

  // Add / Edit Client form state (shared by mobile inline edit inside detail sheet & create/desktop edit drawer)
  const [formOpen, setFormOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientItem | null>(null);
  const [nameVal, setNameVal] = useState('');
  const [phoneVal, setPhoneVal] = useState('');
  const [tgVal, setTgVal] = useState('');
  const [noteVal, setNoteVal] = useState('');
  const [tagsVal, setTagsVal] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const formSubmitLockRef = useRef(false);
  const deleteLockRef = useRef(false);

  const selectedClient = useMemo(
    () => (selectedClientId ? clients.find((c) => c.id === selectedClientId) ?? null : null),
    [clients, selectedClientId]
  );

  // PB-01: Close all local ClientsView sheets whenever root App requests closeAllSheets()
  useEffect(() => {
    if (closeSheetsSignal === 0) return;
    if (!isDesktop) {
      setSelectedClientId(null);
    }
    setMobileEditMode(false);
    setFormOpen(false);
    setEditingClient(null);
    setConfirmDelete(false);
  }, [closeSheetsSignal, isDesktop]);

  // Android Back button: exit mobile edit mode -> close detail drawer -> close create drawer
  useAndroidBack(!isDesktop && Boolean(selectedClient) && !mobileEditMode, () => {
    haptic('tap');
    setSelectedClientId(null);
  });
  useAndroidBack(!isDesktop && Boolean(selectedClient) && mobileEditMode, () => {
    haptic('tap');
    setMobileEditMode(false);
    setEditingClient(null);
    setFormError(null);
  });
  useAndroidBack(formOpen, () => {
    haptic('tap');
    setFormOpen(false);
    setEditingClient(null);
  });

  useEffect(() => {
    onSheetVisibilityChange?.((!isDesktop && Boolean(selectedClient)) || formOpen);
  }, [isDesktop, selectedClient, formOpen, onSheetVisibilityChange]);

  useEffect(() => {
    return () => {
      onSheetVisibilityChange?.(false);
    };
  }, [onSheetVisibilityChange]);

  // PB-06: Load cross-month history tied to current dashboardRevision & clear stale remoteEntries offline
  useEffect(() => {
    if (!selectedClient) {
      setConfirmDelete(false);
      setMobileEditMode(false);
      return;
    }
    setConfirmDelete(false);
    if (!isOnline) {
      setRemoteEntries(null);
      return;
    }
    let cancelled = false;
    void fetchClientEntries(selectedClient.id)
      .then((res) => {
        if (cancelled) return;
        setRemoteEntries({
          clientId: selectedClient.id,
          revision: dashboardRevision,
          pending: res.pendingEntries,
          received: res.receivedEntries
        });
      })
      .catch(() => {
        if (!cancelled) {
          setRemoteEntries((curr) =>
            curr && curr.clientId === selectedClient.id ? curr : null
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedClient, isOnline, dashboardRevision]);

  const allUniqueTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const client of clients) {
      for (const tag of client.tags ?? []) {
        const key = normalizeSearchText(tag);
        if (!key) continue;
        const prev = counts.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          counts.set(key, { label: tag, count: 1 });
        }
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, dict.locale))
      .map((item) => item.label);
  }, [clients, dict.locale]);

  // Reset activeTagFilter if the last client with that tag was deleted/edited
  useEffect(() => {
    if (!activeTagFilter) return;
    const stillExists = allUniqueTags.some(
      (tag) => normalizeSearchText(tag) === normalizeSearchText(activeTagFilter)
    );
    if (!stillExists) {
      setActiveTagFilter(null);
    }
  }, [activeTagFilter, allUniqueTags]);

  const clientStats = useMemo(() => {
    const map = new Map<string, { pendingSum: number; pendingCount: number }>();
    for (const client of clients) {
      let sum = 0;
      let count = 0;
      for (const entry of pendingEntries) {
        if (entryMatchesClient(entry, client)) {
          sum += entry.remainingAmount;
          count += 1;
        }
      }
      map.set(client.id, { pendingSum: sum, pendingCount: count });
    }
    return map;
  }, [clients, pendingEntries]);

  const totalPendingAcrossClients = useMemo(() => {
    let sum = 0;
    for (const stat of clientStats.values()) {
      sum += stat.pendingSum;
    }
    return sum;
  }, [clientStats]);

  const normalizedQuery = normalizeSearchText(query);
  const filteredClients = useMemo(() => {
    const tagNorm = activeTagFilter ? normalizeSearchText(activeTagFilter) : '';
    const base = clients.filter((client) => {
      if (
        tagNorm &&
        !(client.tags ?? []).some((t) => normalizeSearchText(t) === tagNorm)
      ) {
        return false;
      }
      if (!normalizedQuery) return true;
      const name = normalizeSearchText(client.name);
      const phone = normalizeSearchText(client.phone);
      const tg = normalizeSearchText(client.telegram);
      const note = normalizeSearchText(client.note);
      const tagsMatch = (client.tags ?? []).some((t) =>
        normalizeSearchText(t).includes(normalizedQuery)
      );
      return (
        name.includes(normalizedQuery) ||
        phone.includes(normalizedQuery) ||
        tg.includes(normalizedQuery) ||
        note.includes(normalizedQuery) ||
        tagsMatch
      );
    });

    return [...base].sort((a, b) => {
      const aSum = clientStats.get(a.id)?.pendingSum ?? 0;
      const bSum = clientStats.get(b.id)?.pendingSum ?? 0;
      if (aSum !== bSum) return bSum - aSum;
      return a.name.localeCompare(b.name, dict.locale);
    });
  }, [activeTagFilter, clients, clientStats, dict.locale, normalizedQuery]);

  // Auto-select first visible client on desktop split-view
  useEffect(() => {
    if (!isDesktop) return;
    if (filteredClients.length === 0) {
      setSelectedClientId(null);
      return;
    }
    if (!selectedClientId || !filteredClients.some((c) => c.id === selectedClientId)) {
      setSelectedClientId(filteredClients[0].id);
    }
  }, [filteredClients, isDesktop, selectedClientId]);

  const populateFormFields = (client: ClientItem | null, prefill?: { name?: string; phone?: string }) => {
    setEditingClient(client);
    setNameVal(client ? client.name : (prefill?.name ?? ''));
    setPhoneVal(client ? (client.phone ?? '') : (prefill?.phone ?? ''));
    setTgVal(
      client?.telegram ? (formatTelegramDisplay(client.telegram) ?? client.telegram) : ''
    );
    setNoteVal(client?.note ?? '');
    setTagsVal(normalizeClientTags(client?.tags));
    setTagDraft('');
    setFormError(null);
  };

  const openCreateForm = (prefill?: { name?: string; phone?: string }) => {
    haptic('tap');
    setMobileEditMode(false);
    populateFormFields(null, prefill);
    setFormOpen(true);
  };

  const openEditForm = (client: ClientItem) => {
    haptic('tap');
    populateFormFields(client);
    if (!isDesktop) {
      // PB-06: Switch to edit mode inside the single open mobile detail drawer (no dual Vaul collision!)
      setMobileEditMode(true);
    } else {
      setFormOpen(true);
    }
  };

  const handleAddTagDraft = (rawText?: string) => {
    const candidate = (rawText ?? tagDraft).trim();
    if (!candidate) return;
    const parts = candidate.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) return;
    haptic('tap');
    setTagsVal((prev) => normalizeClientTags([...prev, ...parts]));
    setTagDraft('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    haptic('tap');
    const targetKey = normalizeSearchText(tagToRemove);
    setTagsVal((prev) => prev.filter((t) => normalizeSearchText(t) !== targetKey));
  };

  const handlePickFromBook = () => {
    haptic('tap');
    onRequestPickContact(({ name, phone }) => {
      if (formOpen || mobileEditMode) {
        if (name) setNameVal(name);
        if (phone) setPhoneVal(phone);
        setFormError(null);
      } else {
        openCreateForm({ name, phone });
      }
    });
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (formSubmitLockRef.current) return;
    const cleanName = nameVal.trim();
    if (!cleanName) {
      haptic('error');
      setFormError(dict.clientsNameRequiredError);
      return;
    }

    const finalTags = tagDraft.trim()
      ? normalizeClientTags([...tagsVal, ...tagDraft.split(/[,;]/)])
      : normalizeClientTags(tagsVal);

    formSubmitLockRef.current = true;
    setFormBusy(true);
    setFormError(null);
    try {
      const payload = {
        name: cleanName,
        phone: phoneVal.trim() || null,
        telegram: tgVal.trim() || null,
        note: noteVal.trim() || null,
        tags: finalTags
      };
      if (editingClient) {
        const updated = await onUpdateClient(editingClient.id, payload);
        setFormOpen(false);
        setMobileEditMode(false);
        setEditingClient(null);
        setTagDraft('');
        if (updated) {
          setSelectedClientId(updated.id);
        }
      } else {
        const created = await onCreateClient(payload);
        setFormOpen(false);
        setTagDraft('');
        if (created) {
          setSelectedClientId(created.id);
        }
      }
    } catch (err) {
      haptic('error');
      setFormError(err instanceof Error ? err.message : dict.errorClientSaveGeneric);
    } finally {
      formSubmitLockRef.current = false;
      setFormBusy(false);
    }
  };

  const usingSyncedRemote = Boolean(
    isOnline &&
      selectedClient &&
      remoteEntries &&
      remoteEntries.clientId === selectedClient.id &&
      remoteEntries.revision === dashboardRevision
  );

  const detailPendingEntries = useMemo(() => {
    if (!selectedClient) return [];
    if (usingSyncedRemote && remoteEntries) {
      return remoteEntries.pending;
    }
    return pendingEntries.filter((e) => entryMatchesClient(e, selectedClient));
  }, [pendingEntries, remoteEntries, selectedClient, usingSyncedRemote]);

  const detailReceivedEntries = useMemo(() => {
    if (!selectedClient) return [];
    if (usingSyncedRemote && remoteEntries) {
      return remoteEntries.received;
    }
    return receivedEntries.filter((e) => entryMatchesClient(e, selectedClient));
  }, [receivedEntries, remoteEntries, selectedClient, usingSyncedRemote]);

  const detailPendingSum = useMemo(
    () => detailPendingEntries.reduce((acc, item) => acc + item.remainingAmount, 0),
    [detailPendingEntries]
  );

  const handleShareReminder = async (client: ClientItem, pendingSum: number) => {
    const text =
      pendingSum > 0
        ? dict.clientRemindTemplate(client.name, formatMoney(pendingSum, currency))
        : dict.clientsRemindCheckinTemplate(client.name);
    const outcome = await shareOrCopyReminder(text, dict.clientRemindAction);
    if (outcome === 'shared') {
      onToast(dict.clientRemindSharedToast, 'success');
    } else if (outcome === 'copied') {
      onToast(dict.clientRemindCopiedToast, 'success');
    } else if (outcome === 'fallback') {
      onToast(text, 'info');
    }
  };

  const handleDeleteSelectedClient = async () => {
    if (!selectedClient || deleteLockRef.current) return;
    if (!confirmDelete) {
      haptic('warning');
      setConfirmDelete(true);
      return;
    }
    deleteLockRef.current = true;
    const target = selectedClient;
    setSelectedClientId(null);
    setConfirmDelete(false);
    setMobileEditMode(false);
    try {
      await onDeleteClient(target);
    } finally {
      deleteLockRef.current = false;
    }
  };

  const selectedTelHref = selectedClient ? buildTelHref(selectedClient.phone) : null;
  const selectedTgDisplay = selectedClient ? formatTelegramDisplay(selectedClient.telegram) : null;
  const selectedTgHref = selectedClient ? buildTelegramHref(selectedClient.telegram) : null;

  const renderClientFormFields = (formId: string) => (
    <form
      id={formId}
      className="sheet-scroll-body sheet-scroll-compact"
      noValidate
      onSubmit={handleFormSubmit}
    >
      {nativeAndroid ? (
        <button
          type="button"
          className="secondary-action-btn"
          onClick={handlePickFromBook}
        >
          <BookUser size={16} strokeWidth={2} aria-hidden="true" />
          <span>{dict.clientsPickFromBookBtn}</span>
        </button>
      ) : null}

      <label className="field-group">
        <span className="field-label">{dict.clientsNamePlaceholder}</span>
        <input
          type="text"
          className="text-input"
          placeholder={dict.clientsNamePlaceholder}
          value={nameVal}
          onChange={(e) => {
            setNameVal(e.target.value);
            if (formError) setFormError(null);
          }}
        />
      </label>

      <div className="two-col-grid">
        <label className="field-group">
          <span className="field-label">{dict.clientCallAction}</span>
          <input
            type="tel"
            className="text-input tabular"
            placeholder={dict.clientsPhonePlaceholder}
            value={phoneVal}
            onChange={(e) => setPhoneVal(e.target.value)}
          />
        </label>
        <label className="field-group">
          <span className="field-label">{dict.clientTelegramAction}</span>
          <input
            type="text"
            className="text-input"
            placeholder={dict.clientsTelegramPlaceholder}
            value={tgVal}
            onChange={(e) => setTgVal(e.target.value)}
          />
        </label>
      </div>

      <label className="field-group">
        <span className="field-label">{dict.noteLabel}</span>
        <input
          type="text"
          className="text-input"
          placeholder={dict.clientsNotePlaceholder}
          value={noteVal}
          onChange={(e) => setNoteVal(e.target.value)}
        />
      </label>

      {/* Client Tags editor (Variant A, v0.9.6) */}
      <div className="field-group">
        <span className="field-label">{dict.clientsTagsLabel}</span>
        {tagsVal.length > 0 ? (
          <div className="client-tags-editor-list">
            {tagsVal.map((tag) => (
              <span key={tag} className="client-tag-pill is-removable">
                <Tag size={11} strokeWidth={2} aria-hidden="true" />
                <span>{tag}</span>
                <button
                  type="button"
                  className="client-tag-remove-btn"
                  aria-label={dict.clientsTagRemoveAria(tag)}
                  onClick={() => handleRemoveTag(tag)}
                >
                  <X size={12} strokeWidth={2.4} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <div className="client-tag-input-row">
          <input
            type="text"
            className="text-input"
            placeholder={dict.clientsTagsPlaceholder}
            maxLength={24}
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                handleAddTagDraft();
              }
            }}
          />
          <button
            type="button"
            className="client-tag-add-btn"
            aria-label={dict.clientsTagAddAria}
            disabled={!tagDraft.trim() || tagsVal.length >= 10}
            onClick={() => handleAddTagDraft()}
          >
            <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="form-error-slot" role="alert" aria-live="polite">
        {formError ? <p className="form-error">{formError}</p> : null}
      </div>
    </form>
  );

  const clientListColumn = (
    <div className={isDesktop ? 'desktop-split-list-col' : 'clients-mobile-col'}>
      <div className="history-hero-header">
        <h1 className="history-hero-title">{dict.clientsSectionTitle}</h1>
        <p className="history-hero-subtitle tabular">
          <span>{dict.clientsCountText(clients.length)}</span>
          {totalPendingAcrossClients > 0 ? (
            <>
              <DotSep />
              <span className="clients-hero-pending">
                {dict.clientsExpectedPrefix} {formatMoney(totalPendingAcrossClients, currency)}
              </span>
            </>
          ) : null}
        </p>
      </div>

      {/* PB-19: Hide search pill when there are 0 clients and no active query */}
      {clients.length > 0 || query.length > 0 ? (
        <div className="history-search-pill">
          <Search size={16} strokeWidth={1.9} className="history-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="history-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={dict.clientsSearchPlaceholder}
            aria-label={dict.clientsSearchPlaceholder}
            autoComplete="off"
            spellCheck={false}
          />
          {query.length > 0 ? (
            <button
              type="button"
              className="history-search-clear"
              onClick={() => {
                haptic('tap');
                setQuery('');
              }}
              aria-label={dict.historySearchClearAria}
            >
              <X size={15} strokeWidth={2.2} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Client tags filter bar (v0.9.6 Variant A) */}
      {allUniqueTags.length > 0 ? (
        <div className="clients-tag-filter-row" role="group" aria-label={dict.clientsTagsLabel}>
          <button
            type="button"
            className={
              activeTagFilter === null
                ? 'choice-chip is-compact-tag-chip is-active'
                : 'choice-chip is-compact-tag-chip'
            }
            onClick={() => {
              haptic('tap');
              setActiveTagFilter(null);
            }}
          >
            {dict.clientsAllTagsChip}
          </button>
          {allUniqueTags.map((tag) => {
            const active =
              activeTagFilter !== null &&
              normalizeSearchText(activeTagFilter) === normalizeSearchText(tag);
            return (
              <button
                key={tag}
                type="button"
                className={
                  active
                    ? 'choice-chip is-compact-tag-chip is-active'
                    : 'choice-chip is-compact-tag-chip'
                }
                onClick={() => {
                  haptic('tap');
                  setActiveTagFilter(active ? null : tag);
                }}
              >
                <Tag size={11} strokeWidth={2} aria-hidden="true" />
                <span>{tag}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Quick actions: + Клиент (& Из книги strictly on native Android - PB-14) */}
      <div className={nativeAndroid ? 'clients-action-bar' : 'clients-action-bar is-single'}>
        <motion.button
          type="button"
          className="clients-action-btn is-primary"
          disabled={!isOnline}
          whileTap={prefersReduced ? undefined : { scale: 0.965 }}
          transition={TACTILE_SPRING}
          onClick={() => openCreateForm()}
        >
          <AuraRipple tone="cta" />
          <Plus size={16} strokeWidth={2.3} aria-hidden="true" />
          <span>{dict.clientsNewBtn}</span>
        </motion.button>

        {nativeAndroid ? (
          <motion.button
            type="button"
            className="clients-action-btn"
            disabled={!isOnline}
            whileTap={prefersReduced ? undefined : { scale: 0.965 }}
            transition={TACTILE_SPRING}
            onClick={handlePickFromBook}
          >
            <AuraRipple tone="ghost" />
            <BookUser size={16} strokeWidth={2} aria-hidden="true" />
            <span>{dict.clientsPickFromBookBtn}</span>
          </motion.button>
        ) : null}
      </div>

      {!isOnline ? <p className="clients-offline-hint">{dict.clientsOfflineHint}</p> : null}

      {/* Flat OLED Client Cards List */}
      {clients.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">{dict.clientsEmptyHint}</p>
        </div>
      ) : filteredClients.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">{dict.clientsSearchEmpty}</p>
        </div>
      ) : (
        <div className="clients-list" role="list">
          {filteredClients.map((client) => {
            const stat = clientStats.get(client.id) ?? { pendingSum: 0, pendingCount: 0 };
            const tgDisplay = formatTelegramDisplay(client.telegram);
            const hasContacts = Boolean(client.phone || tgDisplay);
            const clientTags = client.tags ?? [];
            const isSelected = isDesktop && selectedClient?.id === client.id;

            return (
              <div key={client.id} role="listitem">
                <button
                  type="button"
                  className={isSelected ? 'client-flat-card is-desktop-selected' : 'client-flat-card'}
                  onClick={() => {
                    haptic('tap');
                    setMobileEditMode(false);
                    setSelectedClientId(client.id);
                  }}
                >
                  <AuraRipple tone="ghost" />
                  <span className="client-card-main">
                    <span className="client-card-top-row">
                      <span className="client-card-name">{client.name}</span>
                      <ChevronRight
                        size={16}
                        strokeWidth={1.9}
                        className="client-card-chevron"
                        aria-hidden="true"
                      />
                    </span>

                    {hasContacts ? (
                      <span className="client-card-contacts tabular">
                        {client.phone ? <span>{client.phone}</span> : null}
                        {client.phone && tgDisplay ? <DotSep /> : null}
                        {tgDisplay ? <span>{tgDisplay}</span> : null}
                      </span>
                    ) : null}

                    {clientTags.length > 0 ? (
                      <span className="client-card-tags">
                        {clientTags.slice(0, 4).map((tag) => (
                          <span key={tag} className="client-tag-pill">
                            {tag}
                          </span>
                        ))}
                      </span>
                    ) : null}

                    {stat.pendingCount > 0 ? (
                      <span className="client-card-debt tabular">
                        <span>
                          {dict.clientsExpectedPrefix} {formatMoney(stat.pendingSum, currency)}
                        </span>
                        <DotSep />
                        <span>{stat.pendingCount}</span>
                      </span>
                    ) : (
                      <span className="client-card-idle">
                        {client.note || dict.clientsNoActiveDebt}
                      </span>
                    )}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderClientDetailContent = (client: ClientItem, insideDrawer: boolean) => {
    if (insideDrawer && mobileEditMode) {
      return (
        <>
          <div className="vaul-handle-bar" aria-hidden="true" />
          <div className="sheet-header-fixed">
            <div className="sheet-head">
              <div className="client-edit-back-head">
                <button
                  type="button"
                  className="sheet-close-btn"
                  aria-label={dict.settingsCancel}
                  onClick={() => {
                    haptic('tap');
                    setMobileEditMode(false);
                    setEditingClient(null);
                    setFormError(null);
                  }}
                >
                  <ArrowLeft size={17} strokeWidth={2.1} aria-hidden="true" />
                </button>
                <Drawer.Title className="sheet-title">{dict.clientsEditTitle}</Drawer.Title>
                <Drawer.Description className="sr-only">{dict.clientsEditTitle}</Drawer.Description>
              </div>
              <button
                type="button"
                className="sheet-close-btn"
                aria-label={dict.closeLabel}
                onClick={() => {
                  haptic('tap');
                  setMobileEditMode(false);
                  setEditingClient(null);
                  setSelectedClientId(null);
                }}
              >
                <X size={18} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </div>
          </div>

          {renderClientFormFields('client-inline-edit-form')}

          <div className="sheet-footer-fixed">
            <motion.button
              type="submit"
              form="client-inline-edit-form"
              className="sheet-cta-btn is-velvet-pending-cta"
              disabled={formBusy || !isOnline}
              whileTap={prefersReduced ? undefined : { scale: 0.965 }}
              transition={TACTILE_SPRING}
            >
              <UserPlus size={18} strokeWidth={2.1} aria-hidden="true" />
              <span>{dict.clientsSaveBtn}</span>
            </motion.button>
          </div>
        </>
      );
    }

    const clientTags = client.tags ?? [];
    return (
      <>
        <div
          className={insideDrawer ? 'client-detail-hero' : 'client-detail-hero is-desktop-pane-hero'}
        >
          {insideDrawer ? <div className="vaul-handle-bar is-on-aura" aria-hidden="true" /> : null}
          <div className="client-detail-head-row">
            <div className="client-detail-titles">
              {insideDrawer ? (
                <Drawer.Title className="sheet-title is-clamped-title">{client.name}</Drawer.Title>
              ) : (
                <h2 className="desktop-detail-title is-clamped-title">{client.name}</h2>
              )}
              {insideDrawer ? (
                <Drawer.Description className="client-detail-sub tabular">
                  {detailPendingEntries.length > 0 ? (
                    <>
                      <span className="client-detail-debt-text">
                        {dict.clientsExpectedPrefix} {formatMoney(detailPendingSum, currency)}
                      </span>
                      <DotSep />
                      <span>{detailPendingEntries.length}</span>
                    </>
                  ) : (
                    <span>{dict.clientsNoActiveDebt}</span>
                  )}
                </Drawer.Description>
              ) : (
                <p className="client-detail-sub tabular">
                  {detailPendingEntries.length > 0 ? (
                    <>
                      <span className="client-detail-debt-text">
                        {dict.clientsExpectedPrefix} {formatMoney(detailPendingSum, currency)}
                      </span>
                      <DotSep />
                      <span>{detailPendingEntries.length}</span>
                    </>
                  ) : (
                    <span>{dict.clientsNoActiveDebt}</span>
                  )}
                </p>
              )}
            </div>

            <div className="client-detail-head-actions">
              <button
                type="button"
                className="sheet-close-btn"
                disabled={!isOnline}
                aria-label={`${dict.clientsEditTitle}: ${client.name}`}
                onClick={() => openEditForm(client)}
              >
                <Pencil size={16} strokeWidth={2} aria-hidden="true" />
              </button>
              {insideDrawer ? (
                <button
                  type="button"
                  className="sheet-close-btn"
                  aria-label={dict.closeLabel}
                  onClick={() => {
                    haptic('tap');
                    setSelectedClientId(null);
                  }}
                >
                  <X size={18} strokeWidth={2.1} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          {/* Quick contact pills: Позвонить / Telegram / Напомнить */}
          <div className="client-detail-quick-actions">
            {selectedTelHref ? (
              <a href={selectedTelHref} className="client-quick-pill" onClick={() => haptic('tap')}>
                <Phone size={15} strokeWidth={2} aria-hidden="true" />
                <span>{dict.clientCallAction}</span>
              </a>
            ) : null}

            {selectedTgHref ? (
              <a
                href={selectedTgHref}
                target="_blank"
                rel="noopener noreferrer"
                className="client-quick-pill"
                onClick={() => haptic('tap')}
              >
                <Send size={15} strokeWidth={2} aria-hidden="true" />
                <span>{dict.clientTelegramAction}</span>
              </a>
            ) : null}

            <button
              type="button"
              className="client-quick-pill"
              onClick={() => void handleShareReminder(client, detailPendingSum)}
            >
              <Share2 size={15} strokeWidth={2} aria-hidden="true" />
              <span>{dict.clientRemindAction}</span>
            </button>
          </div>
        </div>

        <div
          className={
            insideDrawer
              ? 'sheet-scroll-body client-detail-scroll'
              : 'sheet-scroll-body client-detail-scroll is-desktop-pane-scroll'
          }
        >
          {client.name.length > 36 || client.phone || selectedTgDisplay || client.note || clientTags.length > 0 ? (
            <div className="client-info-summary">
              {client.name.length > 36 ? (
                <span className="client-info-full-name">{client.name}</span>
              ) : null}
              {client.phone ? <span className="client-info-line tabular">{client.phone}</span> : null}
              {selectedTgDisplay ? <span className="client-info-line">{selectedTgDisplay}</span> : null}
              {client.note ? <span className="client-info-note">{client.note}</span> : null}
              {clientTags.length > 0 ? (
                <div className="client-detail-tags">
                  {clientTags.map((tag) => (
                    <span key={tag} className="client-tag-pill">
                      <Tag size={11} strokeWidth={2} aria-hidden="true" />
                      <span>{tag}</span>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {!isOnline ? (
            <p className="settings-quiet-hint">{dict.clientsOfflineEntriesNote}</p>
          ) : null}

          {detailPendingEntries.length === 0 && detailReceivedEntries.length === 0 ? (
            <p className="settings-empty-note">{dict.clientsNoEntriesHint}</p>
          ) : null}

          {detailPendingEntries.length > 0 ? (
            <div className="client-entries-group">
              <h3 className="client-entries-heading">{dict.clientsActiveDebtsTitle}</h3>
              <div className="client-entries-list" role="list">
                {detailPendingEntries.map((entry) => {
                  const title = getEntryDisplayTitle(entry, dict.entryFallbackTitle);
                  const dateText = entry.expectedAt
                    ? `${dict.expectedByPrefix} ${formatShortDate(entry.expectedAt, dict)}`
                    : `${dict.sincePrefix} ${formatShortDate(entry.createdAt, dict)}`;
                  const metaParts = [dateText, entry.note].filter(Boolean);
                  return (
                    <div key={entry.id} role="listitem">
                      <button
                        type="button"
                        className="history-row history-row-btn"
                        onClick={() => {
                          haptic('tap');
                          if (insideDrawer) setSelectedClientId(null);
                          onSelectEntry(entry);
                        }}
                      >
                        <AuraRipple tone="ghost" />
                        <span className="history-left">
                          <span className="history-source">{title}</span>
                          <span className="history-meta">{metaParts.join(' / ')}</span>
                        </span>
                        <span className="client-entry-pending-amt tabular">
                          {formatMoney(entry.remainingAmount, currency)}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {detailReceivedEntries.length > 0 ? (
            <div className="client-entries-group">
              <h3 className="client-entries-heading">{dict.clientsPaidHistoryTitle}</h3>
              <div className="client-entries-list" role="list">
                {detailReceivedEntries.map((entry) => {
                  const title = getEntryDisplayTitle(entry, dict.entryFallbackTitle);
                  const dateText = formatShortDate(entry.receivedAt ?? entry.createdAt, dict);
                  const metaParts = [dateText, entry.note].filter(Boolean);
                  return (
                    <div key={entry.id} role="listitem">
                      <button
                        type="button"
                        className="history-row history-row-btn"
                        onClick={() => {
                          haptic('tap');
                          if (insideDrawer) setSelectedClientId(null);
                          onSelectEntry(entry);
                        }}
                      >
                        <AuraRipple tone="ghost" />
                        <span className="history-left">
                          <span className="history-source">{title}</span>
                          <span className="history-meta">{metaParts.join(' / ')}</span>
                        </span>
                        <span className="history-amount tabular">
                          {formatMoney(entry.amount, currency, { signed: true })}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="client-delete-zone">
            {confirmDelete ? (
              <div className="settings-inline-form">
                <p className="settings-quiet-hint">{dict.clientsDeleteConfirmHint}</p>
                <div className="two-col-grid">
                  <button
                    type="button"
                    className="secondary-action-btn"
                    onClick={() => {
                      haptic('tap');
                      setConfirmDelete(false);
                    }}
                  >
                    {dict.settingsCancel}
                  </button>
                  <button
                    type="button"
                    className="danger-action-btn"
                    disabled={!isOnline}
                    onClick={() => void handleDeleteSelectedClient()}
                  >
                    <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                    <span>{dict.entryDeleteBtn}</span>
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="settings-coral-logout-btn"
                disabled={!isOnline}
                onClick={() => void handleDeleteSelectedClient()}
              >
                <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                <span>{dict.clientsDeleteBtn}</span>
              </button>
            )}
          </div>
        </div>

        <div className={insideDrawer ? 'sheet-footer-fixed' : 'desktop-pane-footer'}>
          <ClickSpark
            sparkCount={10}
            sparkRadius={46}
            sparkSize={12}
            duration={460}
            className="full-width-spark"
          >
            <motion.button
              type="button"
              className="sheet-cta-btn is-velvet-pending-cta"
              whileTap={prefersReduced ? undefined : { scale: 0.965 }}
              transition={TACTILE_SPRING}
              onClick={() => {
                haptic('tap');
                if (insideDrawer) setSelectedClientId(null);
                onAddDebtForClient(client);
              }}
            >
              <AuraRipple tone="cta" />
              <Plus size={19} strokeWidth={2.3} aria-hidden="true" />
              <span>{dict.clientsAddDebtCta}</span>
            </motion.button>
          </ClickSpark>
        </div>
      </>
    );
  };

  return (
    <section
      className={isDesktop ? 'clients-section is-desktop-split' : 'clients-section'}
      aria-label={dict.clientsSectionTitle}
    >
      {isDesktop ? (
        <div className="desktop-split-layout is-clients-split">
          {clientListColumn}

          <aside className="desktop-detail-pane is-client-detail" aria-label={dict.clientsSectionTitle}>
            {selectedClient ? (
              renderClientDetailContent(selectedClient, false)
            ) : (
              <div className="desktop-detail-empty">
                <p className="empty-state-title">{dict.desktopSelectClientHint}</p>
              </div>
            )}
          </aside>
        </div>
      ) : (
        clientListColumn
      )}

      {/* Client Detail & Inline Edit OLED Drawer (mobile only, single Drawer.Root - PB-06) */}
      <Drawer.Root
        open={!isDesktop && Boolean(selectedClient)}
        onOpenChange={(next) => {
          if (!next) {
            setSelectedClientId(null);
            setMobileEditMode(false);
            setEditingClient(null);
          }
        }}
        repositionInputs={false}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="vaul-overlay" />
          <Drawer.Content
            className={`vaul-content is-client-detail-sheet${keyboardOpen ? ' is-keyboard-open' : ''}`}
            onPointerDownOutside={(e) => {
              if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
            }}
            onInteractOutside={(e) => {
              if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
            }}
          >
            {selectedClient ? renderClientDetailContent(selectedClient, true) : null}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      {/* Add Client (and Desktop Edit) OLED Drawer */}
      <Drawer.Root
        open={formOpen}
        onOpenChange={(next) => {
          if (!next) {
            setFormOpen(false);
            setEditingClient(null);
          }
        }}
        repositionInputs={false}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="vaul-overlay" />
          <Drawer.Content
            className={`vaul-content is-client-form-sheet${keyboardOpen ? ' is-keyboard-open' : ''}`}
            onPointerDownOutside={(e) => {
              if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
            }}
            onInteractOutside={(e) => {
              if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
            }}
          >
            <div className="vaul-handle-bar" aria-hidden="true" />
            <div className="sheet-header-fixed">
              <div className="sheet-head">
                <div>
                  <Drawer.Title className="sheet-title">
                    {editingClient ? dict.clientsEditTitle : dict.clientsNewTitle}
                  </Drawer.Title>
                  <Drawer.Description className="sr-only">
                    {editingClient ? dict.clientsEditTitle : dict.clientsNewTitle}
                  </Drawer.Description>
                </div>
                <button
                  type="button"
                  className="sheet-close-btn"
                  aria-label={dict.closeLabel}
                  onClick={() => {
                    haptic('tap');
                    setFormOpen(false);
                    setEditingClient(null);
                  }}
                >
                  <X size={18} strokeWidth={2.1} aria-hidden="true" />
                </button>
              </div>
            </div>

            {renderClientFormFields('client-upsert-form')}

            <div className="sheet-footer-fixed">
              <motion.button
                type="submit"
                form="client-upsert-form"
                className="sheet-cta-btn is-velvet-pending-cta"
                disabled={formBusy || !isOnline}
                whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                transition={TACTILE_SPRING}
              >
                <UserPlus size={18} strokeWidth={2.1} aria-hidden="true" />
                <span>{dict.clientsSaveBtn}</span>
              </motion.button>
            </div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </section>
  );
}

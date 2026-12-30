import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  BookUser,
  ChevronRight,
  MessageSquareText,
  Pencil,
  Phone,
  Plus,
  Search,
  Send,
  Trash2,
  UserPlus,
  X
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import { fetchClientEntries } from '../lib/api';
import { useAndroidBack } from '../lib/androidBackStack';
import { formatRubles, formatShortDate } from '../lib/format';
import { haptic } from '../lib/nativeBridge';
import type {
  ClientItem,
  CreateClientInput,
  EntryItem,
  ToastKind,
  UpdateClientInput
} from '../types/finance';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

function isPersistentNavTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('.persistent-bottom-nav'));
}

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
    return entry.sender.trim().toLowerCase() === client.name.trim().toLowerCase();
  }
  return false;
}

function cleanTelHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, '');
  return digits.length > 0 ? `tel:${digits}` : null;
}

function cleanTgHandle(telegram: string | null): string | null {
  if (!telegram) return null;
  const cleaned = telegram.replace(/^@+/, '').replace(/^https?:\/\/(www\.)?t\.me\//i, '').trim();
  return cleaned.length > 0 ? cleaned : null;
}

interface ClientsViewProps {
  clients: ClientItem[];
  pendingEntries: EntryItem[];
  receivedEntries: EntryItem[];
  isOnline: boolean;
  isDesktop: boolean;
  keyboardOpen: boolean;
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
  isOnline,
  isDesktop,
  keyboardOpen,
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
  const [query, setQuery] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [remoteEntries, setRemoteEntries] = useState<{
    clientId: string;
    pending: EntryItem[];
    received: EntryItem[];
  } | null>(null);

  // Add / Edit Client Drawer state
  const [formOpen, setFormOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientItem | null>(null);
  const [nameVal, setNameVal] = useState('');
  const [phoneVal, setPhoneVal] = useState('');
  const [tgVal, setTgVal] = useState('');
  const [noteVal, setNoteVal] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const formSubmitLockRef = useRef(false);
  const deleteLockRef = useRef(false);

  const selectedClient = useMemo(
    () => (selectedClientId ? clients.find((c) => c.id === selectedClientId) ?? null : null),
    [clients, selectedClientId]
  );

  // Android Back button: close mobile client detail drawer first, then add/edit form drawer on top
  useAndroidBack(!isDesktop && Boolean(selectedClient), () => {
    haptic('tap');
    setSelectedClientId(null);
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

  // Load full cross-month history for selected client in the background
  useEffect(() => {
    if (!selectedClient) {
      setConfirmDelete(false);
      return;
    }
    setConfirmDelete(false);
    if (!isOnline) return;
    let cancelled = false;
    void fetchClientEntries(selectedClient.id)
      .then((res) => {
        if (cancelled) return;
        setRemoteEntries({
          clientId: selectedClient.id,
          pending: res.pendingEntries,
          received: res.receivedEntries
        });
      })
      .catch(() => {
        // Keep dashboard-hydrated entries if offline/transient error
      });
    return () => {
      cancelled = true;
    };
  }, [selectedClient, isOnline, pendingEntries, receivedEntries]);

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

  const normalizedQuery = query.trim().toLowerCase();
  const filteredClients = useMemo(() => {
    const base = !normalizedQuery
      ? clients
      : clients.filter((client) => {
          const name = client.name.toLowerCase();
          const phone = (client.phone ?? '').toLowerCase();
          const tg = (client.telegram ?? '').toLowerCase();
          const note = (client.note ?? '').toLowerCase();
          return (
            name.includes(normalizedQuery) ||
            phone.includes(normalizedQuery) ||
            tg.includes(normalizedQuery) ||
            note.includes(normalizedQuery)
          );
        });

    // Sort debtors with highest open balance first, then alphabetically
    return [...base].sort((a, b) => {
      const aSum = clientStats.get(a.id)?.pendingSum ?? 0;
      const bSum = clientStats.get(b.id)?.pendingSum ?? 0;
      if (aSum !== bSum) return bSum - aSum;
      return a.name.localeCompare(b.name, dict.locale);
    });
  }, [clients, clientStats, dict.locale, normalizedQuery]);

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

  const openCreateForm = (prefill?: { name?: string; phone?: string }) => {
    haptic('tap');
    setEditingClient(null);
    setNameVal(prefill?.name ?? '');
    setPhoneVal(prefill?.phone ?? '');
    setTgVal('');
    setNoteVal('');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (client: ClientItem) => {
    haptic('tap');
    if (!isDesktop) {
      setSelectedClientId(null);
    }
    setEditingClient(client);
    setNameVal(client.name);
    setPhoneVal(client.phone ?? '');
    setTgVal(client.telegram ? `@${cleanTgHandle(client.telegram) ?? client.telegram}` : '');
    setNoteVal(client.note ?? '');
    setFormError(null);
    setFormOpen(true);
  };

  const handlePickFromBook = () => {
    haptic('tap');
    onRequestPickContact(({ name, phone }) => {
      if (formOpen) {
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

    formSubmitLockRef.current = true;
    setFormBusy(true);
    setFormError(null);
    try {
      const payload = {
        name: cleanName,
        phone: phoneVal.trim() || null,
        telegram: tgVal.trim() || null,
        note: noteVal.trim() || null
      };
      if (editingClient) {
        const updated = await onUpdateClient(editingClient.id, payload);
        setFormOpen(false);
        setEditingClient(null);
        if (updated) {
          setSelectedClientId(updated.id);
        }
      } else {
        const created = await onCreateClient(payload);
        setFormOpen(false);
        if (created) {
          setSelectedClientId(created.id);
        }
      }
    } catch (err) {
      haptic('error');
      setFormError(err instanceof Error ? err.message : 'Ошибка сохранения клиента');
    } finally {
      formSubmitLockRef.current = false;
      setFormBusy(false);
    }
  };

  const detailPendingEntries = useMemo(() => {
    if (!selectedClient) return [];
    if (remoteEntries && remoteEntries.clientId === selectedClient.id) {
      return remoteEntries.pending;
    }
    return pendingEntries.filter((e) => entryMatchesClient(e, selectedClient));
  }, [pendingEntries, remoteEntries, selectedClient]);

  const detailReceivedEntries = useMemo(() => {
    if (!selectedClient) return [];
    if (remoteEntries && remoteEntries.clientId === selectedClient.id) {
      return remoteEntries.received;
    }
    return receivedEntries.filter((e) => entryMatchesClient(e, selectedClient));
  }, [receivedEntries, remoteEntries, selectedClient]);

  const detailPendingSum = useMemo(
    () => detailPendingEntries.reduce((acc, item) => acc + item.remainingAmount, 0),
    [detailPendingEntries]
  );

  const handleCopyReminder = async (client: ClientItem, pendingSum: number) => {
    haptic('confirm');
    const text =
      pendingSum > 0
        ? dict.clientRemindTemplate(client.name, formatRubles(pendingSum))
        : dict.clientsRemindCheckinTemplate(client.name);
    try {
      await navigator.clipboard.writeText(text);
      onToast(dict.clientRemindCopiedToast, 'success');
    } catch {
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
    try {
      await onDeleteClient(target);
    } finally {
      deleteLockRef.current = false;
    }
  };

  const selectedTelHref = selectedClient ? cleanTelHref(selectedClient.phone) : null;
  const selectedTg = selectedClient ? cleanTgHandle(selectedClient.telegram) : null;
  const selectedTgHref = selectedTg ? `https://t.me/${encodeURIComponent(selectedTg)}` : null;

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
                {dict.clientsExpectedPrefix} {formatRubles(totalPendingAcrossClients)}
              </span>
            </>
          ) : null}
        </p>
      </div>

      {/* Spotify-style search pill */}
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

      {/* Quick actions: + Клиент & Из книги */}
      <div className="clients-action-bar">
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
      </div>

      {!isOnline ? (
        <p className="clients-offline-hint">{dict.offlineBadge}: {dict.loadError}</p>
      ) : null}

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
            const tg = cleanTgHandle(client.telegram);
            const hasContacts = Boolean(client.phone || tg);
            const isSelected = isDesktop && selectedClient?.id === client.id;

            return (
              <div key={client.id} role="listitem">
                <button
                  type="button"
                  className={isSelected ? 'client-flat-card is-desktop-selected' : 'client-flat-card'}
                  onClick={() => {
                    haptic('tap');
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
                        {client.phone && tg ? <DotSep /> : null}
                        {tg ? <span>@{tg}</span> : null}
                      </span>
                    ) : null}

                    {stat.pendingCount > 0 ? (
                      <span className="client-card-debt tabular">
                        <span>
                          {dict.clientsExpectedPrefix} {formatRubles(stat.pendingSum)}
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

  const renderClientDetailContent = (client: ClientItem, insideDrawer: boolean) => (
    <>
      <div className={insideDrawer ? 'client-detail-hero' : 'client-detail-hero is-desktop-pane-hero'}>
        {insideDrawer ? <div className="vaul-handle-bar is-on-aura" aria-hidden="true" /> : null}
        <div className="client-detail-head-row">
          <div className="client-detail-titles">
            {insideDrawer ? (
              <Drawer.Title className="sheet-title">{client.name}</Drawer.Title>
            ) : (
              <h2 className="desktop-detail-title">{client.name}</h2>
            )}
            {insideDrawer ? (
              <Drawer.Description className="client-detail-sub tabular">
                {detailPendingEntries.length > 0 ? (
                  <>
                    <span className="client-detail-debt-text">
                      {dict.clientsExpectedPrefix} {formatRubles(detailPendingSum)}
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
                      {dict.clientsExpectedPrefix} {formatRubles(detailPendingSum)}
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
            onClick={() => void handleCopyReminder(client, detailPendingSum)}
          >
            <MessageSquareText size={15} strokeWidth={2} aria-hidden="true" />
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
        {client.phone || selectedTg || client.note ? (
          <div className="client-info-summary">
            {client.phone ? <span className="client-info-line tabular">{client.phone}</span> : null}
            {selectedTg ? <span className="client-info-line">@{selectedTg}</span> : null}
            {client.note ? <span className="client-info-note">{client.note}</span> : null}
          </div>
        ) : null}

        {detailPendingEntries.length === 0 && detailReceivedEntries.length === 0 ? (
          <p className="settings-empty-note">{dict.clientsNoEntriesHint}</p>
        ) : null}

        {detailPendingEntries.length > 0 ? (
          <div className="client-entries-group">
            <h3 className="client-entries-heading">{dict.clientsActiveDebtsTitle}</h3>
            <div className="client-entries-list" role="list">
              {detailPendingEntries.map((entry) => {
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
                        <span className="history-source">{entry.source}</span>
                        <span className="history-meta">{metaParts.join(' / ')}</span>
                      </span>
                      <span className="client-entry-pending-amt tabular">
                        {formatRubles(entry.remainingAmount)}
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
                        <span className="history-source">{entry.source}</span>
                        <span className="history-meta">{metaParts.join(' / ')}</span>
                      </span>
                      <span className="history-amount tabular">
                        {formatRubles(entry.amount, { signed: true })}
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
          sparkColor="#8AB99E"
          secondaryColor="#E6D7A8"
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

      {/* Client Detail OLED Drawer (mobile only) */}
      <Drawer.Root
        open={!isDesktop && Boolean(selectedClient)}
        onOpenChange={(next) => {
          if (!next) setSelectedClientId(null);
        }}
        shouldScaleBackground
        repositionInputs={false}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="vaul-overlay" />
          <Drawer.Content
            className={`vaul-content is-client-detail-sheet${keyboardOpen ? ' is-keyboard-open' : ''}`}
            onPointerDownOutside={(e) => {
              if (isPersistentNavTarget(e.target)) e.preventDefault();
            }}
            onInteractOutside={(e) => {
              if (isPersistentNavTarget(e.target)) e.preventDefault();
            }}
          >
            {selectedClient ? renderClientDetailContent(selectedClient, true) : null}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      {/* Add / Edit Client OLED Drawer (centered dialog on desktop) */}
      <Drawer.Root
        open={formOpen}
        onOpenChange={(next) => {
          if (!next) {
            setFormOpen(false);
            setEditingClient(null);
          }
        }}
        shouldScaleBackground={!isDesktop}
        repositionInputs={false}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="vaul-overlay" />
          <Drawer.Content
            className={`vaul-content is-client-form-sheet${keyboardOpen ? ' is-keyboard-open' : ''}`}
            onPointerDownOutside={(e) => {
              if (isPersistentNavTarget(e.target)) e.preventDefault();
            }}
            onInteractOutside={(e) => {
              if (isPersistentNavTarget(e.target)) e.preventDefault();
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

            <form
              id="client-upsert-form"
              className="sheet-scroll-body sheet-scroll-compact"
              noValidate
              onSubmit={handleFormSubmit}
            >
              <button
                type="button"
                className="secondary-action-btn"
                onClick={handlePickFromBook}
              >
                <BookUser size={16} strokeWidth={2} aria-hidden="true" />
                <span>{dict.clientsPickFromBookBtn}</span>
              </button>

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

              <div className="form-error-slot" role="alert" aria-live="polite">
                {formError ? <p className="form-error">{formError}</p> : null}
              </div>
            </form>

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

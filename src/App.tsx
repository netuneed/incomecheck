import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, RefreshCw, WifiOff, X } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { DICTIONARIES } from './i18n/dictionary';
import {
  ApiError,
  createClient,
  createEntry,
  createExpense,
  deleteAccount,
  deleteClient,
  deleteEntry,
  deleteExpense,
  fetchAuthStatus,
  fetchDashboard,
  fetchNotificationPreferences,
  isNetworkFailure,
  logoutAccount,
  markEntryReceived,
  reopenEntry,
  syncOfflineBatch,
  toggleExpensePaid,
  undoAction,
  updateClient,
  updateEntry,
  updateExpense,
  updateNotificationPreferences
} from './lib/api';
import {
  checkForAppUpdate,
  dismissUpdateVersion,
  getDismissedUpdateVersion,
  IS_PLAY_FLAVOR,
  shouldPromptUpdateSheet,
  type AppUpdateInfo
} from './lib/appUpdates';
import { findMatchingClientByName, getEntryDisplayTitle, normalizeClientKey } from './lib/contacts';
import { formatMoney, getTodayYmd, shiftMonth } from './lib/format';
import {
  DEFAULT_NOTIFICATION_PREFS,
  clearLocalReminders,
  loadLocalNotificationPrefs,
  normalizeNotificationPrefs,
  saveLocalNotificationPrefs,
  syncLocalReminders
} from './lib/localReminders';
import {
  clearNativeSessionToken,
  getHapticMode,
  haptic,
  pickNativePhoneContact,
  registerNativeBackHandler,
  setHapticMode,
  subscribeNativeAppResume,
  subscribeNativeNetwork,
  syncNativeStatusBarStyle
} from './lib/nativeBridge';
import {
  getDocumentThemeColor,
  normalizeUserPrefs,
  PREFS_STORAGE_KEY,
  resolveLangMode
} from './lib/preferences';
import { dispatchAndroidBackStack } from './lib/androidBackStack';
import { useIsDesktop } from './lib/useIsDesktop';
import { trackAnonymousEvent } from './lib/telemetry';
import {
  applyOfflineOpToDashboard,
  clearAllUserLocalData,
  createEmptyDashboard,
  enqueueOfflineOp,
  generateClientUuid,
  getCachedDashboard,
  getLastUser,
  getOutbox,
  removeSyncedOps,
  saveCachedDashboard,
  saveLastUser
} from './lib/offlineStore';
import {
  clearPinUnlockState,
  hasPinForUser,
  markPinUnlocked,
  shouldRequirePinUnlock
} from './lib/pinCrypto';
import { useKeyboardOpen } from './lib/useKeyboardOpen';
import type {
  ActiveTab,
  AuthUser,
  ClientItem,
  CreateClientInput,
  CreateEntryInput,
  CreateExpenseInput,
  DashboardPayload,
  EntitlementsFlags,
  EntryItem,
  ExpenseItem,
  NotificationPrefs,
  OfflineOp,
  RegistrationMode,
  TelegramConfig,
  TelegramLinkInfo,
  ToastKind,
  UpdateClientInput,
  UpdateEntryInput,
  UpdateExpenseInput,
  UserPrefs
} from './types/finance';
import { AuthScreen } from './components/AuthScreen';
import { PinLockScreen } from './components/PinLockScreen';
import { HeaderBar } from './components/HeaderBar';
import { HeroBalance, type HeroWavePulse } from './components/HeroBalance';
import { ExpensesCard } from './components/ExpensesCard';
import { WaitingListCard } from './components/WaitingListCard';
import { WaitingSheet } from './components/WaitingSheet';
import { HistoryView } from './components/HistoryView';
import { ClientsView } from './components/ClientsView';
import { BottomDock, type UnifiedPrimaryCta } from './components/BottomDock';
import { DesktopSidebar } from './components/DesktopSidebar';
import { SettingsSheet } from './components/SettingsSheet';
import { ExpensesSheet } from './components/ExpensesSheet';
import { CalendarSheet } from './components/CalendarSheet';
import { TopMonthMenu } from './components/TopMonthMenu';
import { QuickAddSheet } from './components/QuickAddSheet';
import { PartialPaySheet } from './components/PartialPaySheet';
import { ContactPickerDisclaimerSheet } from './components/ContactPickerDisclaimerSheet';
import { DeleteAccountSheet } from './components/DeleteAccountSheet';
import { TopToast, type TopToastData } from './components/TopToast';
import { UpdateSheet } from './components/UpdateSheet';

function loadPrefs(): UserPrefs {
  const storedHaptic = getHapticMode();
  let parsed: Record<string, unknown> | null = null;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const json = JSON.parse(raw);
      if (json && typeof json === 'object') {
        parsed = json as Record<string, unknown>;
      }
    }
  } catch {
    // ignore storage errors
  }
  const normalized = normalizeUserPrefs(parsed, { storedHaptic });
  setHapticMode(normalized.haptics);
  return normalized;
}

function readInviteFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('invite')?.trim().toUpperCase() ?? '';
  } catch {
    return '';
  }
}

function clearInviteFromUrl(): void {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('invite')) {
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  } catch {
    // ignore
  }
}

function entryToastLabel(entry: EntryItem, fallback: string): string {
  return getEntryDisplayTitle(entry, fallback);
}

function DotSep() {
  return (
    <svg className="dot-sep-svg" width="4" height="4" viewBox="0 0 4 4" aria-hidden="true">
      <circle cx="2" cy="2" r="1.5" fill="currentColor" />
    </svg>
  );
}

interface ToastInput {
  message: string;
  kind?: ToastKind;
  offline?: boolean;
  undoActionId?: string;
}

export function App() {
  const [todayYmd, setTodayYmd] = useState<string>(() => getTodayYmd());
  const currentMonth = todayYmd.slice(0, 7);
  const currentYear = Number(todayYmd.slice(0, 4));

  const [prefs, setPrefs] = useState<UserPrefs>(loadPrefs);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIFICATION_PREFS);
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [entitlements, setEntitlements] = useState<EntitlementsFlags>({
    betaProUnlocked: false,
    selfHostedFullAccess: false
  });
  const [needsOwnerSetup, setNeedsOwnerSetup] = useState(false);
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>('invite');
  const [telegramConfig, setTelegramConfig] = useState<TelegramConfig>({
    enabled: false,
    botUsername: null
  });
  const [telegramLink, setTelegramLink] = useState<TelegramLinkInfo | null>(null);
  const [passkeyCount, setPasskeyCount] = useState(0);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [pinLocked, setPinLocked] = useState(false);
  const [initialInviteCode] = useState<string>(readInviteFromUrl);
  const [authOfflineHint, setAuthOfflineHint] = useState<string | null>(null);
  const isDesktop = useIsDesktop();

  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateSheetOpen, setUpdateSheetOpen] = useState(false);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);

  const [contactDisclaimerOpen, setContactDisclaimerOpen] = useState(false);
  const contactPickerCallbackRef = useRef<((contact: { name: string; phone: string }) => void) | null>(
    null
  );

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [outboxCount, setOutboxCount] = useState(0);
  const [syncing, setSyncing] = useState(false);

  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyEntryIds, setBusyEntryIds] = useState<Set<string>>(() => new Set());
  const [busyExpenseIds, setBusyExpenseIds] = useState<Set<string>>(() => new Set());
  const busyEntryIdsRef = useRef<Set<string>>(new Set());
  const busyExpenseIdsRef = useRef<Set<string>>(new Set());
  const [toast, setToast] = useState<TopToastData | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expensesOpen, setExpensesOpen] = useState(false);
  const [waitingOpen, setWaitingOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [topMonthMenuOpen, setTopMonthMenuOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [quickAddInitialClient, setQuickAddInitialClient] = useState<ClientItem | null>(null);
  const [quickAddInitialStatus, setQuickAddInitialStatus] = useState<'pending' | 'received'>('pending');
  const [clientsSheetOpen, setClientsSheetOpen] = useState(false);
  const [closeSheetsSignal, setCloseSheetsSignal] = useState(0);
  const [sheetPrimaryCta, setSheetPrimaryCta] = useState<UnifiedPrimaryCta | null>(null);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [partialEntry, setPartialEntry] = useState<EntryItem | null>(null);
  const [heroPulse, setHeroPulse] = useState<HeroWavePulse>({ seq: 0, energy: 0, x: 0 });
  const keyboardOpen = useKeyboardOpen();
  const lastActivityMarkRef = useRef(0);
  const [dashboardRevisionCounter, setDashboardRevisionCounter] = useState(0);

  const triggerHeroPulse = useCallback((energy = 1.15, x = 0.5) => {
    setHeroPulse((prev) => ({ seq: prev.seq + 1, energy, x }));
  }, []);

  const acquireEntryBusy = useCallback((id: string): boolean => {
    if (busyEntryIdsRef.current.has(id)) return false;
    busyEntryIdsRef.current.add(id);
    setBusyEntryIds(new Set(busyEntryIdsRef.current));
    return true;
  }, []);

  const releaseEntryBusy = useCallback((id: string): void => {
    if (!busyEntryIdsRef.current.delete(id)) return;
    setBusyEntryIds(new Set(busyEntryIdsRef.current));
  }, []);

  const acquireExpenseBusy = useCallback((id: string): boolean => {
    if (busyExpenseIdsRef.current.has(id)) return false;
    busyExpenseIdsRef.current.add(id);
    setBusyExpenseIds(new Set(busyExpenseIdsRef.current));
    return true;
  }, []);

  const releaseExpenseBusy = useCallback((id: string): void => {
    if (!busyExpenseIdsRef.current.delete(id)) return;
    setBusyExpenseIds(new Set(busyExpenseIdsRef.current));
  }, []);

  const toastTimerRef = useRef<number | null>(null);
  const syncInFlightRef = useRef(false);
  const resolvedLang = resolveLangMode(prefs.lang);
  const dict = DICTIONARIES[resolvedLang];

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', prefs.theme);
    root.setAttribute('data-aura-palette', prefs.auraPalette);
    root.setAttribute('data-mono-accent', prefs.monoAccent);
    root.setAttribute('data-corners', prefs.corners);
    root.lang = resolvedLang === 'en' ? 'en' : 'ru';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', getDocumentThemeColor(prefs.theme));
    }
    void syncNativeStatusBarStyle(prefs.theme);
    setHapticMode(prefs.haptics);
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage errors
    }
  }, [prefs, resolvedLang]);

  const dismissToast = useCallback(() => {
    setToast(null);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const showToast = useCallback((next: ToastInput) => {
    setToast({
      id: Date.now(),
      message: next.message,
      kind: next.kind ?? 'success',
      offline: next.offline,
      undoActionId: next.undoActionId
    });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5200);
  }, []);

  const handleSessionExpired = useCallback(() => {
    clearNativeSessionToken();
    setAuthUser(null);
    setTelegramLink(null);
    setPinLocked(false);
    setDashboard(null);
    setSettingsOpen(false);
  }, []);

  // Bootstrap auth status (instant offline-first cold start + background revalidation)
  useEffect(() => {
    const controller = new AbortController();

    // Hydrate last known user & cached dashboard immediately on frame 1 so cold start
    // never stalls on a blank black screen if network/VPN is slow or offline.
    const cachedUser = getLastUser();
    if (cachedUser) {
      setAuthUser(cachedUser);
      const hasPin = hasPinForUser(cachedUser.id);
      setPinEnabled(hasPin);
      setPinLocked(hasPin ? shouldRequirePinUnlock(cachedUser.id) : false);
      setOutboxCount(getOutbox(cachedUser.id).length);
      const cachedDash =
        getCachedDashboard(cachedUser.id, currentMonth) ??
        createEmptyDashboard(currentMonth, todayYmd);
      setDashboard(cachedDash);
      setAuthReady(true);
    }

    async function bootstrap() {
      try {
        const status = await fetchAuthStatus(controller.signal);
        setNeedsOwnerSetup(status.needsOwnerSetup);
        setRegistrationMode(status.registrationMode);
        if (status.entitlements) {
          setEntitlements(status.entitlements);
        }
        setTelegramConfig(status.telegram ?? { enabled: false, botUsername: null });
        setTelegramLink(status.telegramLink ?? null);
        setAuthOfflineHint(null);
        setIsOnline(true);

        if (status.authenticated && status.user) {
          setAuthUser(status.user);
          saveLastUser(status.user);
          setPasskeyCount(status.passkeyCount);
          const hasPin = hasPinForUser(status.user.id);
          setPinEnabled(hasPin);
          setPinLocked(hasPin ? shouldRequirePinUnlock(status.user.id) : false);
          setOutboxCount(getOutbox(status.user.id).length);
          const cached = getCachedDashboard(status.user.id, currentMonth);
          if (cached) setDashboard(cached);
        } else {
          if (cachedUser) {
            clearNativeSessionToken();
          }
          setAuthUser(null);
          setTelegramLink(null);
          setPinEnabled(false);
          setPinLocked(false);
          setDashboard(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          if (!cachedUser) {
            setAuthOfflineHint(dict.loadError);
          }
        }
      } finally {
        setAuthReady(true);
      }
    }

    void bootstrap();
    return () => controller.abort();
  }, [currentMonth, dict.loadError, todayYmd]);

  const loadDashboard = useCallback(
    async (month: string, signal?: AbortSignal) => {
      if (!authUser) return;
      const userId = authUser.id;

      // Show cached copy immediately while revalidating
      const cached = getCachedDashboard(userId, month);
      if (cached) {
        setDashboard(cached);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        if (!cached) {
          setDashboard(createEmptyDashboard(month, todayYmd));
        }
        setError(null);
        return;
      }

      try {
        const data = await fetchDashboard(month, signal);
        setIsOnline(true);
        // If user has unsent local ops, apply them on top of server state until flush finishes
        const pendingOps = getOutbox(userId);
        let merged = data;
        for (const op of pendingOps) {
          merged = applyOfflineOpToDashboard(merged, op, month);
        }
        setDashboard(merged);
        setDashboardRevisionCounter((c) => c + 1);
        saveCachedDashboard(userId, merged);
        setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          if (!cached) {
            setDashboard(createEmptyDashboard(month, todayYmd));
          }
          setError(null);
          return;
        }
        setError(err instanceof Error ? err.message : 'Load error');
      }
    },
    [authUser, handleSessionExpired, todayYmd]
  );

  const flushOutbox = useCallback(
    async (silent = false) => {
      if (!authUser || syncInFlightRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      const ops = getOutbox(authUser.id);
      if (ops.length === 0) {
        setOutboxCount(0);
        return;
      }

      syncInFlightRef.current = true;
      setSyncing(true);
      try {
        const res = await syncOfflineBatch(ops);
        const doneIds = res.results.map((r) => r.clientOpId);
        const remaining = removeSyncedOps(authUser.id, doneIds);
        setOutboxCount(remaining.length);
        setIsOnline(true);
        await loadDashboard(selectedMonth);
        if (!silent && res.syncedCount > 0) {
          showToast({ message: dict.offlineSyncedToast(res.syncedCount), kind: 'success' });
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
        }
      } finally {
        syncInFlightRef.current = false;
        setSyncing(false);
      }
    },
    [authUser, dict, handleSessionExpired, loadDashboard, selectedMonth, showToast]
  );

  // Sync listeners: online / offline / visibilitychange
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (authUser && !pinLocked) {
        void flushOutbox(false);
      }
    };
    const onOffline = () => {
      setIsOnline(false);
    };
    const refreshTodayIfCrossedMidnight = () => {
      const fresh = getTodayYmd();
      setTodayYmd((prev) => (prev === fresh ? prev : fresh));
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (authUser && !pinLocked && pinEnabled) {
          markPinUnlocked(authUser.id);
        }
        return;
      }
      if (document.visibilityState === 'visible') {
        refreshTodayIfCrossedMidnight();
        if (authUser) {
          if (pinEnabled && !pinLocked && shouldRequirePinUnlock(authUser.id)) {
            setPinLocked(true);
            return;
          }
          if (navigator.onLine && !pinLocked) {
            void flushOutbox(false);
          }
        }
      }
    };

    const onUserActivity = () => {
      if (!authUser || pinLocked || !pinEnabled) return;
      const now = Date.now();
      if (now - lastActivityMarkRef.current >= 30_000) {
        lastActivityMarkRef.current = now;
        markPinUnlocked(authUser.id);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pointerdown', onUserActivity, { passive: true });
    window.addEventListener('keydown', onUserActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    const unsubNativeNet = subscribeNativeNetwork((connected) => {
      setIsOnline(connected);
      if (connected && authUser && !pinLocked) {
        void flushOutbox(false);
      }
    });
    const unsubNativeResume = subscribeNativeAppResume(refreshTodayIfCrossedMidnight);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pointerdown', onUserActivity);
      window.removeEventListener('keydown', onUserActivity);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubNativeNet();
      unsubNativeResume();
    };
  }, [authUser, flushOutbox, pinEnabled, pinLocked]);

  // Android system Back button: close top registered child layer -> open sheet -> return to Home -> minimize app
  useEffect(() => {
    return registerNativeBackHandler(() => {
      if (dispatchAndroidBackStack()) {
        return true;
      }
      if (updateSheetOpen) {
        setUpdateSheetOpen(false);
        haptic('tap');
        return true;
      }
      if (deleteAccountOpen) {
        setDeleteAccountOpen(false);
        haptic('tap');
        return true;
      }
      if (contactDisclaimerOpen) {
        setContactDisclaimerOpen(false);
        haptic('tap');
        return true;
      }
      if (topMonthMenuOpen) {
        setTopMonthMenuOpen(false);
        haptic('tap');
        return true;
      }
      if (partialEntry) {
        setPartialEntry(null);
        haptic('tap');
        return true;
      }
      if (addOpen) {
        setAddOpen(false);
        haptic('tap');
        return true;
      }
      if (expensesOpen) {
        setExpensesOpen(false);
        haptic('tap');
        return true;
      }
      if (waitingOpen) {
        setWaitingOpen(false);
        haptic('tap');
        return true;
      }
      if (calendarOpen) {
        setCalendarOpen(false);
        haptic('tap');
        return true;
      }
      if (settingsOpen) {
        setSettingsOpen(false);
        haptic('tap');
        return true;
      }
      if (activeTab !== 'home') {
        setActiveTab('home');
        haptic('tab');
        return true;
      }
      return false;
    });
  }, [
    activeTab,
    addOpen,
    calendarOpen,
    contactDisclaimerOpen,
    deleteAccountOpen,
    expensesOpen,
    partialEntry,
    settingsOpen,
    topMonthMenuOpen,
    updateSheetOpen,
    waitingOpen
  ]);

  const runAppUpdateCheck = useCallback(
    async (options?: { forceOpen?: boolean; signal?: AbortSignal }) => {
      if (IS_PLAY_FLAVOR) return;
      const info = await checkForAppUpdate(options?.signal);
      if (!info) return;
      setUpdateInfo(info);
      if (shouldPromptUpdateSheet(info, getDismissedUpdateVersion(), Boolean(options?.forceOpen))) {
        setUpdateSheetOpen(true);
      }
    },
    []
  );

  // Anonymous daily app_open counter (opt-out in Settings, zero PII) + Direct APK update check (startup, resume & push tap)
  useEffect(() => {
    if (!authUser || pinLocked) return;
    trackAnonymousEvent('app_open');
    if (IS_PLAY_FLAVOR) return;
    const controller = new AbortController();
    const win = window as Window & { __incomecheckOpenUpdateSheet?: boolean };
    const openedFromPush = Boolean(win.__incomecheckOpenUpdateSheet);
    if (openedFromPush) {
      win.__incomecheckOpenUpdateSheet = false;
    }
    void runAppUpdateCheck({ forceOpen: openedFromPush, signal: controller.signal });

    const onPushOpenUpdateSheet = () => {
      win.__incomecheckOpenUpdateSheet = false;
      void runAppUpdateCheck({ forceOpen: true });
    };
    window.addEventListener('incomecheck:open-update-sheet', onPushOpenUpdateSheet);

    const unsubResumeUpdate = subscribeNativeAppResume(() => {
      void runAppUpdateCheck({ forceOpen: false });
    });

    return () => {
      controller.abort();
      window.removeEventListener('incomecheck:open-update-sheet', onPushOpenUpdateSheet);
      unsubResumeUpdate();
    };
  }, [authUser, pinLocked, runAppUpdateCheck]);

  // Hydrate notification preferences (local immediate + background sync with graceful v0.6.0 404 fallback)
  useEffect(() => {
    if (!authUser) {
      setNotifPrefs(DEFAULT_NOTIFICATION_PREFS);
      return;
    }
    const localPrefs = loadLocalNotificationPrefs(authUser.id);
    setNotifPrefs(localPrefs);

    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    let cancelled = false;
    void fetchNotificationPreferences()
      .then((serverPrefs) => {
        if (cancelled || !serverPrefs) return;
        const normalized = normalizeNotificationPrefs(serverPrefs);
        setNotifPrefs(normalized);
        saveLocalNotificationPrefs(authUser.id, normalized);
      })
      .catch(() => {
        // Keep local preferences on transient offline / older server errors
      });
    return () => {
      cancelled = true;
    };
  }, [authUser]);

  // Keep local Android reminders in sync whenever entries, expenses, currency, or notification prefs change
  useEffect(() => {
    if (!authUser || pinLocked || !dashboard) return;
    void syncLocalReminders(dashboard, notifPrefs, { dict, currency: prefs.currency });
  }, [authUser, dashboard, dict, notifPrefs, pinLocked, prefs.currency]);

  useEffect(() => {
    if (!authUser || pinLocked) return;
    const controller = new AbortController();
    void loadDashboard(selectedMonth, controller.signal);
    if (navigator.onLine && getOutbox(authUser.id).length > 0) {
      void flushOutbox(false);
    }
    return () => controller.abort();
  }, [authUser, pinLocked, selectedMonth, loadDashboard, flushOutbox]);

  const queueOfflineAction = useCallback(
    (op: OfflineOp, toastMessage?: string) => {
      if (!authUser) return;
      const nextOutbox = enqueueOfflineOp(authUser.id, op);
      setOutboxCount(nextOutbox.length);
      setDashboard((prev) => {
        const base = prev ?? createEmptyDashboard(selectedMonth, todayYmd);
        const updated = applyOfflineOpToDashboard(base, op, selectedMonth);
        saveCachedDashboard(authUser.id, updated);
        return updated;
      });
      setDashboardRevisionCounter((c) => c + 1);
      haptic('warning');
      showToast({
        message: toastMessage ?? dict.offlineSavedLocallyToast,
        kind: 'warn',
        offline: true
      });
    },
    [authUser, dict.offlineSavedLocallyToast, selectedMonth, showToast, todayYmd]
  );

  const handleAuthenticated = useCallback(
    (user: AuthUser, pkCount: number, tgLink?: TelegramLinkInfo | null) => {
      clearInviteFromUrl();
      setAuthUser(user);
      saveLastUser(user);
      setNeedsOwnerSetup(false);
      setPasskeyCount(pkCount);
      if (tgLink !== undefined) {
        setTelegramLink(tgLink);
      } else {
        void fetchAuthStatus()
          .then((st) => setTelegramLink(st.telegramLink ?? null))
          .catch(() => {});
      }
      const hasPin = hasPinForUser(user.id);
      setPinEnabled(hasPin);
      if (hasPin) {
        markPinUnlocked(user.id);
      }
      setPinLocked(false);
      setOutboxCount(getOutbox(user.id).length);
      setError(null);
    },
    []
  );

  const handleLogout = useCallback(async () => {
    const userId = authUser?.id;
    try {
      if (navigator.onLine) {
        await logoutAccount();
      }
    } catch {
      // ignore network error on logout; still wipe local device data
    }
    if (userId) {
      clearPinUnlockState(userId);
      clearAllUserLocalData(userId);
    }
    clearNativeSessionToken();
    void clearLocalReminders();
    setAuthUser(null);
    setTelegramLink(null);
    setPinEnabled(false);
    setPinLocked(false);
    setDashboard(null);
    setOutboxCount(0);
    setSettingsOpen(false);
    setExpensesOpen(false);
    setWaitingOpen(false);
    setAddOpen(false);
    setDeleteAccountOpen(false);
    setPartialEntry(null);
  }, [authUser]);

  const handleDeleteAccount = useCallback(
    async (input: { password?: string; confirmSession?: boolean }) => {
      const userId = authUser?.id;
      await deleteAccount(input);
      if (userId) {
        clearPinUnlockState(userId);
        clearAllUserLocalData(userId);
      }
      clearNativeSessionToken();
      void clearLocalReminders();
      setAuthUser(null);
      setTelegramLink(null);
      setPinEnabled(false);
      setPinLocked(false);
      setDashboard(null);
      setOutboxCount(0);
      setSettingsOpen(false);
      setExpensesOpen(false);
      setWaitingOpen(false);
      setCalendarOpen(false);
      setAddOpen(false);
      setDeleteAccountOpen(false);
      setPartialEntry(null);
      setActiveTab('home');
      showToast({ message: dict.deleteAccountDoneToast, kind: 'info' });
    },
    [authUser, dict.deleteAccountDoneToast, showToast]
  );

  const handleUpdatePrefs = useCallback((patch: Partial<UserPrefs>) => {
    if (patch.haptics) {
      setHapticMode(patch.haptics);
    }
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleUpdateNotifPrefs = useCallback(
    async (patch: Partial<NotificationPrefs>) => {
      if (!authUser) return;
      const next = normalizeNotificationPrefs({ ...notifPrefs, ...patch });
      setNotifPrefs(next);
      saveLocalNotificationPrefs(authUser.id, next);

      if (dashboard) {
        const wantsLocal = next.channel === 'app' || next.channel === 'both';
        void syncLocalReminders(dashboard, next, {
          requestPermission: wantsLocal,
          forceReschedule: true,
          dict,
          currency: prefs.currency
        });
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      try {
        const res = await updateNotificationPreferences(patch);
        if (res.preferences) {
          const normalized = normalizeNotificationPrefs(res.preferences);
          setNotifPrefs(normalized);
          saveLocalNotificationPrefs(authUser.id, normalized);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
        }
      }
    },
    [authUser, dashboard, dict, handleSessionExpired, notifPrefs, prefs.currency]
  );

  const handleMarkReceived = useCallback(
    async (entry: EntryItem) => {
      if (!authUser) return;
      if (!acquireEntryBusy(entry.id)) return;
      const label = entryToastLabel(entry, dict.entryFallbackTitle);
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'mark_received',
        payload: { entryId: entry.id, receivedAt: getTodayYmd() }
      };

      if (!navigator.onLine) {
        releaseEntryBusy(entry.id);
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const res = await markEntryReceived(entry.id, {
          receivedAt: op.payload.receivedAt,
          idempotencyKey: op.clientOpId
        });
        await loadDashboard(selectedMonth);
        haptic('confirm');
        trackAnonymousEvent('entry_received');
        showToast({
          message: dict.receivedToast(label, formatMoney(entry.remainingAmount, prefs.currency)),
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
        }
      } finally {
        releaseEntryBusy(entry.id);
      }
    },
    [
      acquireEntryBusy,
      authUser,
      dict,
      handleSessionExpired,
      loadDashboard,
      prefs.currency,
      queueOfflineAction,
      releaseEntryBusy,
      selectedMonth,
      showToast
    ]
  );

  const recentSenders = useMemo(() => {
    if (!dashboard) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of [...dashboard.pendingEntries, ...dashboard.receivedEntries]) {
      const s = item.sender?.trim();
      if (!s) continue;
      const key = normalizeClientKey(s);
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(s);
    }
    return list;
  }, [dashboard]);

  const monthsWithEntries = useMemo(() => {
    if (!dashboard) return [];
    if (Array.isArray(dashboard.monthsWithEntries)) {
      return dashboard.monthsWithEntries;
    }
    const set = new Set<string>(dashboard.availableMonths);
    if (dashboard.receivedEntries.length === 0) {
      set.delete(selectedMonth);
    }
    return Array.from(set);
  }, [dashboard, selectedMonth]);

  const closeAllSheets = useCallback(() => {
    setTopMonthMenuOpen(false);
    setAddOpen(false);
    setExpensesOpen(false);
    setWaitingOpen(false);
    setPartialEntry(null);
    setCalendarOpen(false);
    setSettingsOpen(false);
    setDeleteAccountOpen(false);
    setContactDisclaimerOpen(false);
    setUpdateSheetOpen(false);
    setSheetPrimaryCta(null);
    setCloseSheetsSignal((s) => s + 1);
  }, []);

  const handlePartialReceive = useCallback(
    async (entry: EntryItem, paidAmount: number, receivedAt?: string) => {
      if (!authUser) return;
      if (!acquireEntryBusy(entry.id)) return;
      const label = entryToastLabel(entry, dict.entryFallbackTitle);
      const effectiveDate = receivedAt || getTodayYmd();
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'mark_received',
        payload: { entryId: entry.id, paidAmount, receivedAt: effectiveDate }
      };

      if (!navigator.onLine) {
        releaseEntryBusy(entry.id);
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const res = await markEntryReceived(entry.id, {
          paidAmount,
          receivedAt: effectiveDate,
          idempotencyKey: op.clientOpId
        });
        await loadDashboard(selectedMonth);
        const isPartialPayment = paidAmount < entry.remainingAmount - 0.01;
        haptic(isPartialPayment ? 'double' : 'confirm');
        showToast({
          message: dict.receivedToast(label, formatMoney(paidAmount, prefs.currency)),
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
          return;
        }
        throw err;
      } finally {
        releaseEntryBusy(entry.id);
      }
    },
    [
      acquireEntryBusy,
      authUser,
      dict,
      handleSessionExpired,
      loadDashboard,
      prefs.currency,
      queueOfflineAction,
      releaseEntryBusy,
      selectedMonth,
      showToast
    ]
  );

  const handleUpdateEntry = useCallback(
    async (entry: EntryItem, patch: UpdateEntryInput) => {
      if (!authUser) return;
      if (!acquireEntryBusy(entry.id)) return;
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'update_entry',
        payload: { entryId: entry.id, ...patch }
      };

      if (!navigator.onLine) {
        releaseEntryBusy(entry.id);
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const res = await updateEntry(entry.id, patch);
        await loadDashboard(selectedMonth);
        haptic('confirm');
        showToast({
          message: dict.entryUpdatedToast,
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
          return;
        }
        throw err;
      } finally {
        releaseEntryBusy(entry.id);
      }
    },
    [
      acquireEntryBusy,
      authUser,
      dict,
      handleSessionExpired,
      loadDashboard,
      queueOfflineAction,
      releaseEntryBusy,
      selectedMonth,
      showToast
    ]
  );

  const handleDeleteEntry = useCallback(
    async (entry: EntryItem) => {
      if (!authUser) return;
      if (!acquireEntryBusy(entry.id)) return;
      const label = entryToastLabel(entry, dict.entryFallbackTitle);
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'delete_entry',
        payload: { entryId: entry.id }
      };

      if (!navigator.onLine) {
        releaseEntryBusy(entry.id);
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const res = await deleteEntry(entry.id);
        await loadDashboard(selectedMonth);
        showToast({
          message: dict.entryDeletedToast(label),
          kind: 'info',
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
          return;
        }
        throw err;
      } finally {
        releaseEntryBusy(entry.id);
      }
    },
    [
      acquireEntryBusy,
      authUser,
      dict,
      handleSessionExpired,
      loadDashboard,
      queueOfflineAction,
      releaseEntryBusy,
      selectedMonth,
      showToast
    ]
  );

  const handleReopenEntry = useCallback(
    async (entry: EntryItem) => {
      if (!authUser) return;
      if (!acquireEntryBusy(entry.id)) return;
      const label = entryToastLabel(entry, dict.entryFallbackTitle);
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'reopen_entry',
        payload: { entryId: entry.id }
      };

      if (!navigator.onLine) {
        releaseEntryBusy(entry.id);
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const res = await reopenEntry(entry.id);
        await loadDashboard(selectedMonth);
        showToast({
          message: dict.entryReopenedToast(label),
          kind: 'info',
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
          return;
        }
        throw err;
      } finally {
        releaseEntryBusy(entry.id);
      }
    },
    [
      acquireEntryBusy,
      authUser,
      dict,
      handleSessionExpired,
      loadDashboard,
      queueOfflineAction,
      releaseEntryBusy,
      selectedMonth,
      showToast
    ]
  );

  const handleUndo = useCallback(async () => {
    const targetActionId = toast?.undoActionId;
    if (!targetActionId) return;
    setToast(null);
    try {
      await undoAction(targetActionId);
      await loadDashboard(selectedMonth);
      haptic('confirm');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleSessionExpired();
      } else {
        haptic('error');
      }
    }
  }, [handleSessionExpired, loadDashboard, selectedMonth, toast]);

  const handleToggleExpense = useCallback(
    async (expenseId: string) => {
      if (!authUser) return;
      if (!acquireExpenseBusy(expenseId)) return;
      const targetExp = dashboard?.expenses.find((e) => e.id === expenseId);
      const nextPaid = targetExp ? !targetExp.paid : true;
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'toggle_expense_paid',
        payload: { expenseId, month: selectedMonth, targetPaid: nextPaid }
      };

      if (!navigator.onLine) {
        releaseExpenseBusy(expenseId);
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        await toggleExpensePaid(expenseId, selectedMonth, nextPaid);
        await loadDashboard(selectedMonth);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
        }
      } finally {
        releaseExpenseBusy(expenseId);
      }
    },
    [
      acquireExpenseBusy,
      authUser,
      dashboard?.expenses,
      dict.offlineSavedLocallyToast,
      handleSessionExpired,
      loadDashboard,
      queueOfflineAction,
      releaseExpenseBusy,
      selectedMonth
    ]
  );

  const handleCreateExpense = useCallback(
    async (input: CreateExpenseInput) => {
      if (!authUser) return;
      const id = input.id ?? generateClientUuid();
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'create_expense',
        payload: { ...input, id }
      };

      if (!navigator.onLine) {
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const res = await createExpense({ ...input, id }, { idempotencyKey: op.clientOpId });
        await loadDashboard(selectedMonth);
        haptic('confirm');
        showToast({
          message: dict.expenseAddedToast(res.expense.name),
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
          return;
        }
        throw err;
      }
    },
    [authUser, dict, handleSessionExpired, loadDashboard, queueOfflineAction, selectedMonth, showToast]
  );

  const handleUpdateExpense = useCallback(
    async (expenseId: string, input: UpdateExpenseInput) => {
      if (!authUser) return;
      if (!acquireExpenseBusy(expenseId)) return;
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'update_expense',
        payload: { expenseId, ...input }
      };

      if (!navigator.onLine) {
        releaseExpenseBusy(expenseId);
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const res = await updateExpense(expenseId, input);
        await loadDashboard(selectedMonth);
        haptic('confirm');
        showToast({
          message: dict.expenseUpdatedToast(res.expense.name),
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
          return;
        }
        throw err;
      } finally {
        releaseExpenseBusy(expenseId);
      }
    },
    [
      acquireExpenseBusy,
      authUser,
      dict,
      handleSessionExpired,
      loadDashboard,
      queueOfflineAction,
      releaseExpenseBusy,
      selectedMonth,
      showToast
    ]
  );

  const handleDeleteExpense = useCallback(
    async (expense: ExpenseItem) => {
      if (!authUser) return;
      if (!acquireExpenseBusy(expense.id)) return;
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'delete_expense',
        payload: { expenseId: expense.id }
      };

      if (!navigator.onLine) {
        releaseExpenseBusy(expense.id);
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const res = await deleteExpense(expense.id);
        await loadDashboard(selectedMonth);
        showToast({
          message: dict.expenseDeletedToast(expense.name),
          kind: 'info',
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
        }
      } finally {
        releaseExpenseBusy(expense.id);
      }
    },
    [
      acquireExpenseBusy,
      authUser,
      dict,
      handleSessionExpired,
      loadDashboard,
      queueOfflineAction,
      releaseExpenseBusy,
      selectedMonth,
      showToast
    ]
  );

  const handleCreateEntry = useCallback(
    async (input: CreateEntryInput) => {
      if (!authUser) return;
      const id = input.id ?? generateClientUuid();
      const op: OfflineOp = {
        clientOpId: generateClientUuid(),
        createdAt: new Date().toISOString(),
        kind: 'add_entry',
        payload: { ...input, id }
      };

      if (!navigator.onLine) {
        setIsOnline(false);
        queueOfflineAction(op, dict.offlineSavedLocallyToast);
        return;
      }

      try {
        const label =
          input.sender?.trim() || input.source?.trim() || dict.entryFallbackTitle;
        const res = await createEntry({ ...input, id }, { idempotencyKey: op.clientOpId });
        await loadDashboard(selectedMonth);
        haptic('confirm');
        trackAnonymousEvent('entry_created');
        showToast({
          message: dict.addedToast(label, formatMoney(input.amount, prefs.currency)),
          undoActionId: res.actionId
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (isNetworkFailure(err)) {
          setIsOnline(false);
          queueOfflineAction(op, dict.offlineSavedLocallyToast);
          return;
        }
        throw err;
      }
    },
    [
      authUser,
      dict,
      handleSessionExpired,
      loadDashboard,
      prefs.currency,
      queueOfflineAction,
      selectedMonth,
      showToast
    ]
  );

  const handleCreateClient = useCallback(
    async (input: CreateClientInput): Promise<ClientItem | null> => {
      if (!authUser) return null;
      const res = await createClient(input);
      await loadDashboard(selectedMonth);
      haptic('confirm');
      trackAnonymousEvent('client_created');
      showToast({ message: dict.clientsSavedToast(res.client.name), kind: 'success' });
      return res.client;
    },
    [authUser, dict, loadDashboard, selectedMonth, showToast]
  );

  const handleAutoCreateClient = useCallback(
    async (name: string): Promise<ClientItem | null> => {
      if (!authUser || !navigator.onLine) return null;
      const trimmed = name.trim();
      if (!trimmed) return null;
      const existing = findMatchingClientByName(dashboard?.clients ?? [], trimmed);
      if (existing) return existing;
      const res = await createClient({ name: trimmed });
      trackAnonymousEvent('client_created');
      showToast({ message: dict.clientAutoCreatedToast, kind: 'info' });
      return res.client;
    },
    [authUser, dashboard?.clients, dict.clientAutoCreatedToast, showToast]
  );

  const handleUpdateClient = useCallback(
    async (id: string, patch: UpdateClientInput): Promise<ClientItem | null> => {
      if (!authUser) return null;
      const res = await updateClient(id, patch);
      await loadDashboard(selectedMonth);
      haptic('confirm');
      showToast({ message: dict.clientsSavedToast(res.client.name), kind: 'success' });
      return res.client;
    },
    [authUser, dict, loadDashboard, selectedMonth, showToast]
  );

  const handleDeleteClient = useCallback(
    async (client: ClientItem) => {
      if (!authUser) return;
      haptic('delete');
      await deleteClient(client.id);
      await loadDashboard(selectedMonth);
      showToast({ message: dict.clientsDeletedToast(client.name), kind: 'info' });
    },
    [authUser, dict, loadDashboard, selectedMonth, showToast]
  );

  const handleRequestPickContact = useCallback(
    (onPicked: (contact: { name: string; phone: string }) => void) => {
      contactPickerCallbackRef.current = onPicked;
      setContactDisclaimerOpen(true);
    },
    []
  );

  const handleConfirmNativeContactPick = useCallback(async () => {
    setContactDisclaimerOpen(false);
    const result = await pickNativePhoneContact();
    if (result.status === 'picked' && (result.name || result.phone)) {
      const picked = { name: result.name ?? '', phone: result.phone ?? '' };
      contactPickerCallbackRef.current?.(picked);
      haptic('confirm');
      if (picked.name) {
        showToast({ message: dict.contactPickedToast(picked.name), kind: 'success' });
      }
    }
    contactPickerCallbackRef.current = null;
  }, [dict, showToast]);

  const handleManualContactEntry = useCallback(() => {
    setContactDisclaimerOpen(false);
    contactPickerCallbackRef.current?.({ name: '', phone: '' });
    contactPickerCallbackRef.current = null;
  }, []);

  if (!authReady) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="app-viewport" aria-busy="true" />
      </MotionConfig>
    );
  }

  if (!authUser) {
    return (
      <MotionConfig reducedMotion="user">
        <AuthScreen
          needsOwnerSetup={needsOwnerSetup}
          registrationMode={registrationMode}
          telegramConfig={telegramConfig}
          initialInviteCode={initialInviteCode}
          prefs={prefs}
          dict={dict}
          offlineHint={authOfflineHint}
          onUpdatePrefs={handleUpdatePrefs}
          onToast={(message, kind) => showToast({ message, kind })}
          onAuthenticated={handleAuthenticated}
        />
        <TopToast
          toast={toast}
          undoLabel={dict.undoLabel}
          dismissAria={dict.toastDismissAria}
          hasSidebar={false}
          onUndo={() => void handleUndo()}
          onDismiss={dismissToast}
        />
      </MotionConfig>
    );
  }

  if (pinLocked) {
    return (
      <MotionConfig reducedMotion="user">
        <PinLockScreen
          user={authUser}
          isOnline={isOnline}
          hasPasskey={passkeyCount > 0}
          offlinePendingCount={outboxCount}
          dict={dict}
          onUnlocked={() => {
            markPinUnlocked(authUser.id);
            setPinLocked(false);
          }}
          onLogout={() => void handleLogout()}
        />
      </MotionConfig>
    );
  }

  const clients = dashboard?.clients ?? [];
  const showOfflinePill = !isOnline || outboxCount > 0 || syncing;
  const showUpdateBanner =
    !IS_PLAY_FLAVOR &&
    Boolean(updateInfo?.hasUpdate && updateInfo.downloadUrl) &&
    !updateBannerDismissed;
  const anyBottomSheetOpen =
    settingsOpen ||
    expensesOpen ||
    waitingOpen ||
    calendarOpen ||
    addOpen ||
    clientsSheetOpen ||
    deleteAccountOpen ||
    Boolean(partialEntry) ||
    contactDisclaimerOpen ||
    updateSheetOpen;
  const anyOverlayOpen = anyBottomSheetOpen || topMonthMenuOpen;
  const navTone: 'dark' | 'velvet-light' =
    prefs.theme === 'aura' && (addOpen || Boolean(partialEntry)) ? 'velvet-light' : 'dark';
  const isScrollListView = activeTab === 'history' || activeTab === 'clients';
  const dashboardRevision = `${selectedMonth}:${dashboardRevisionCounter}`;

  const openQuickAddDefault = () => {
    closeAllSheets();
    setQuickAddInitialClient(null);
    setQuickAddInitialStatus('pending');
    triggerHeroPulse(1.35, 0.5);
    setAddOpen(true);
  };

  const hasSheetManagedCta = addOpen || Boolean(partialEntry) || expensesOpen || waitingOpen;
  const hideUnifiedCta =
    settingsOpen ||
    calendarOpen ||
    clientsSheetOpen ||
    deleteAccountOpen ||
    contactDisclaimerOpen ||
    updateSheetOpen ||
    topMonthMenuOpen;

  const unifiedPrimaryCta: UnifiedPrimaryCta =
    hasSheetManagedCta && sheetPrimaryCta
      ? sheetPrimaryCta
      : {
          visible: !hideUnifiedCta,
          key: 'home-add',
          label: dict.addIncomeCta.replace(/^\+\s*/, ''),
          icon: 'plus',
          tone: 'primary',
          onClick: openQuickAddDefault
        };

  return (
    <MotionConfig reducedMotion="user">
      {isDesktop ? (
        <DesktopSidebar
          activeTab={activeTab}
          calendarOpen={calendarOpen}
          settingsOpen={settingsOpen}
          paused={anyOverlayOpen}
          theme={prefs.theme}
          user={authUser}
          dict={dict}
          onSelectTab={(tab) => {
            closeAllSheets();
            if (tab !== activeTab) {
              triggerHeroPulse(0.95, tab === 'home' ? 0.35 : 0.65);
            }
            setActiveTab(tab);
          }}
          onToggleCalendar={() => {
            const next = !calendarOpen;
            closeAllSheets();
            setCalendarOpen(next);
          }}
          onToggleSettings={() => {
            const next = !settingsOpen;
            closeAllSheets();
            setSettingsOpen(next);
          }}
          onAddIncome={openQuickAddDefault}
          onWavePulse={(relX) => triggerHeroPulse(1.35, relX)}
        />
      ) : null}

      <div className="app-viewport has-desktop-sidebar">
        {isScrollListView ? (
          <div
            className={
              activeTab === 'clients' ? 'history-top-aura is-clients-aura' : 'history-top-aura'
            }
            aria-hidden="true"
          />
        ) : null}
        <main
          className={`app-frame${showOfflinePill ? ' has-offline-pill' : ''}${isScrollListView ? ' is-history-view' : ''}`}
        >
          {activeTab !== 'clients' ? (
            <HeaderBar
              month={selectedMonth}
              currentYear={currentYear}
              monthMenuOpen={topMonthMenuOpen}
              dict={dict}
              onPrevMonth={() => {
                setTopMonthMenuOpen(false);
                triggerHeroPulse(1.05, 0.25);
                setSelectedMonth((m) => shiftMonth(m, -1));
              }}
              onNextMonth={() => {
                setTopMonthMenuOpen(false);
                triggerHeroPulse(1.05, 0.75);
                setSelectedMonth((m) => shiftMonth(m, 1));
              }}
              onToggleMonthMenu={() => setTopMonthMenuOpen((v) => !v)}
            />
          ) : null}

          <AnimatePresence>
            {showOfflinePill ? (
              <motion.div
                key="offline-pill"
                className="offline-pill-row"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
              >
                <button
                  type="button"
                  className={isOnline ? 'offline-status-pill is-syncable' : 'offline-status-pill'}
                  onClick={() => {
                    if (isOnline) void flushOutbox(false);
                  }}
                  disabled={!isOnline || syncing}
                >
                  {syncing ? (
                    <RefreshCw size={14} strokeWidth={2.2} className="spin-icon" aria-hidden="true" />
                  ) : !isOnline ? (
                    <WifiOff size={14} strokeWidth={2.2} aria-hidden="true" />
                  ) : (
                    <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" />
                  )}
                  <span>
                    {syncing
                      ? dict.offlineSyncing
                      : !isOnline
                        ? dict.offlineBadge
                        : dict.offlineSyncNow}
                  </span>
                  {outboxCount > 0 ? (
                    <>
                      <DotSep />
                      <span className="tabular">{dict.offlinePendingCount(outboxCount)}</span>
                    </>
                  ) : null}
                </button>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <AnimatePresence>
            {showUpdateBanner && updateInfo?.downloadUrl ? (
              <motion.div
                key="update-banner"
                className="update-banner-row"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
              >
                <button
                  type="button"
                  className="update-status-pill"
                  onClick={() => {
                    haptic('tap');
                    setUpdateSheetOpen(true);
                  }}
                >
                  <Download size={14} strokeWidth={2.2} aria-hidden="true" />
                  <span>{dict.updateAvailableLabel(updateInfo.latestVersion)}</span>
                </button>
                <button
                  type="button"
                  className="update-dismiss-btn"
                  aria-label={dict.closeLabel}
                  onClick={() => {
                    haptic('tap');
                    setUpdateBannerDismissed(true);
                  }}
                >
                  <X size={14} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {error && !dashboard ? (
            <div className="error-card">
              <p className="empty-state-title">{dict.loadError}</p>
              <button
                type="button"
                className="primary-submit-btn"
                onClick={() => void loadDashboard(selectedMonth)}
              >
                {dict.retryLabel}
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'home' ? (
                <HeroBalance
                  receivedTotal={dashboard?.receivedTotal ?? 0}
                  pendingTotal={dashboard?.pendingTotal ?? 0}
                  theme={prefs.theme}
                  auraPalette={prefs.auraPalette}
                  monoAccent={prefs.monoAccent}
                  currency={prefs.currency}
                  dict={dict}
                  externalPulse={heroPulse}
                  paused={anyOverlayOpen}
                />
              ) : null}

              <div className={activeTab === 'home' ? 'dashboard-stack is-home' : 'dashboard-stack is-history'}>
                {activeTab === 'home' ? (
                  <motion.div
                    key="tab-home"
                    className="dashboard-tab-panel is-home"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                  >
                    <ExpensesCard
                      expensesTotal={dashboard?.expensesTotal ?? 0}
                      afterExpenses={dashboard?.afterExpenses ?? 0}
                      currency={prefs.currency}
                      dict={dict}
                      onOpenExpenses={() => setExpensesOpen(true)}
                      onWavePulse={(relX) => triggerHeroPulse(1.0, relX)}
                    />

                    <WaitingListCard
                      entries={dashboard?.pendingEntries ?? []}
                      pendingTotal={dashboard?.pendingTotal ?? 0}
                      today={dashboard?.today ?? todayYmd}
                      currency={prefs.currency}
                      busyEntryIds={busyEntryIds}
                      dict={dict}
                      onMarkReceived={(entry) => {
                        triggerHeroPulse(1.45, 0.78);
                        void handleMarkReceived(entry);
                      }}
                      onOpenPartial={(entry) => setPartialEntry(entry)}
                      onOpenWaitingSheet={() => setWaitingOpen(true)}
                      onWavePulse={(relX) => triggerHeroPulse(1.15, relX)}
                    />
                  </motion.div>
                ) : activeTab === 'history' ? (
                  <motion.div
                    key="tab-history"
                    className="dashboard-tab-panel is-history"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                  >
                    <HistoryView
                      entries={dashboard?.receivedEntries ?? []}
                      receivedTotal={dashboard?.receivedTotal ?? 0}
                      selectedMonth={selectedMonth}
                      theme={prefs.theme}
                      currency={prefs.currency}
                      isDesktop={isDesktop}
                      dict={dict}
                      onSelectEntry={(entry) => setPartialEntry(entry)}
                      onReopenEntry={handleReopenEntry}
                      onDeleteEntry={handleDeleteEntry}
                    />
                  </motion.div>
                ) : (
                  <motion.div
                    key="tab-clients"
                    className="dashboard-tab-panel is-history"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                  >
                    <ClientsView
                      clients={clients}
                      pendingEntries={dashboard?.pendingEntries ?? []}
                      receivedEntries={dashboard?.receivedEntries ?? []}
                      currency={prefs.currency}
                      isOnline={isOnline}
                      isDesktop={isDesktop}
                      keyboardOpen={keyboardOpen}
                      closeSheetsSignal={closeSheetsSignal}
                      dashboardRevision={dashboardRevision}
                      dict={dict}
                      onCreateClient={handleCreateClient}
                      onUpdateClient={handleUpdateClient}
                      onDeleteClient={handleDeleteClient}
                      onRequestPickContact={handleRequestPickContact}
                      onAddDebtForClient={(client) => {
                        setQuickAddInitialClient(client);
                        setQuickAddInitialStatus('pending');
                        setAddOpen(true);
                      }}
                      onSelectEntry={(entry) => setPartialEntry(entry)}
                      onSheetVisibilityChange={setClientsSheetOpen}
                      onToast={(message, kind) => showToast({ message, kind })}
                    />
                  </motion.div>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      <TopToast
        toast={toast}
        undoLabel={dict.undoLabel}
        dismissAria={dict.toastDismissAria}
        hasSidebar={isDesktop}
        onUndo={() => void handleUndo()}
        onDismiss={dismissToast}
      />

      <TopMonthMenu
        open={topMonthMenuOpen}
        selectedMonth={selectedMonth}
        currentMonth={currentMonth}
        monthsWithEntries={monthsWithEntries}
        dict={dict}
        onSelectMonth={setSelectedMonth}
        onClose={() => setTopMonthMenuOpen(false)}
      />

      {!isDesktop ? (
        <BottomDock
          activeTab={activeTab}
          calendarOpen={calendarOpen}
          settingsOpen={settingsOpen}
          primaryCta={unifiedPrimaryCta}
          keyboardOpen={keyboardOpen}
          navTone={navTone}
          dict={dict}
          onSelectTab={(tab) => {
            closeAllSheets();
            if (tab !== activeTab) {
              triggerHeroPulse(0.95, tab === 'home' ? 0.35 : 0.65);
            }
            setActiveTab(tab);
          }}
          onToggleCalendar={() => {
            const next = !calendarOpen;
            closeAllSheets();
            setCalendarOpen(next);
          }}
          onToggleSettings={() => {
            const next = !settingsOpen;
            closeAllSheets();
            setSettingsOpen(next);
          }}
          onWavePulse={(relX) => triggerHeroPulse(1.35, relX)}
        />
      ) : null}

      <SettingsSheet
        open={settingsOpen}
        prefs={prefs}
        notifPrefs={notifPrefs}
        user={authUser}
        entitlements={entitlements}
        clientsCount={clients.length}
        updateInfo={updateInfo}
        isOnline={isOnline}
        pinEnabled={pinEnabled}
        offlinePendingCount={outboxCount}
        keyboardOpen={keyboardOpen}
        telegramConfig={telegramConfig}
        telegramLink={telegramLink}
        dict={dict}
        onUpdatePrefs={handleUpdatePrefs}
        onUpdateNotifPrefs={handleUpdateNotifPrefs}
        onOpenClients={() => {
          closeAllSheets();
          setActiveTab('clients');
        }}
        onRequestDeleteAccount={() => setDeleteAccountOpen(true)}
        onOpenUpdateSheet={() => {
          if (!IS_PLAY_FLAVOR) {
            setSettingsOpen(false);
            setUpdateSheetOpen(true);
          }
        }}
        onUserUpdated={(nextUser) => {
          setAuthUser(nextUser);
          saveLastUser(nextUser);
        }}
        onUpdateInfoChanged={setUpdateInfo}
        onPinChanged={setPinEnabled}
        onPasskeyCountChanged={setPasskeyCount}
        onTelegramLinkChanged={setTelegramLink}
        onLockNow={() => {
          clearPinUnlockState(authUser.id);
          setPinLocked(true);
        }}
        onLogout={handleLogout}
        onToast={(message, kind) => showToast({ message, kind })}
        onClose={() => setSettingsOpen(false)}
      />

      <ExpensesSheet
        open={expensesOpen}
        month={selectedMonth}
        today={dashboard?.today ?? todayYmd}
        theme={prefs.theme}
        currency={prefs.currency}
        expenses={dashboard?.expenses ?? []}
        expensesTotal={dashboard?.expensesTotal ?? 0}
        busyExpenseIds={busyExpenseIds}
        keyboardOpen={keyboardOpen}
        dict={dict}
        onToggleExpense={handleToggleExpense}
        onCreateExpense={handleCreateExpense}
        onUpdateExpense={handleUpdateExpense}
        onDeleteExpense={handleDeleteExpense}
        onPrimaryCtaChange={setSheetPrimaryCta}
        onClose={() => setExpensesOpen(false)}
      />

      <WaitingSheet
        open={waitingOpen}
        theme={prefs.theme}
        currency={prefs.currency}
        today={dashboard?.today ?? todayYmd}
        entries={dashboard?.pendingEntries ?? []}
        pendingTotal={dashboard?.pendingTotal ?? 0}
        busyEntryIds={busyEntryIds}
        keyboardOpen={keyboardOpen}
        dict={dict}
        onMarkReceived={(entry) => {
          triggerHeroPulse(1.45, 0.78);
          void handleMarkReceived(entry);
        }}
        onSelectEntry={(entry) => setPartialEntry(entry)}
        onAddDebt={openQuickAddDefault}
        onPrimaryCtaChange={setSheetPrimaryCta}
        onClose={() => setWaitingOpen(false)}
      />

      <CalendarSheet
        open={calendarOpen}
        selectedMonth={selectedMonth}
        currentMonth={currentMonth}
        monthsWithEntries={monthsWithEntries}
        keyboardOpen={keyboardOpen}
        dict={dict}
        onSelectMonth={(month) => {
          setSelectedMonth(month);
          if (activeTab === 'clients') {
            setActiveTab('home');
          }
        }}
        onClose={() => setCalendarOpen(false)}
      />

      <QuickAddSheet
        open={addOpen}
        theme={prefs.theme}
        currency={prefs.currency}
        keyboardOpen={keyboardOpen}
        isOnline={isOnline}
        clients={clients}
        recentSenders={recentSenders}
        initialClient={quickAddInitialClient}
        initialStatus={quickAddInitialStatus}
        lastHourlyRates={dashboard?.lastHourlyRates ?? {}}
        dict={dict}
        onSubmit={handleCreateEntry}
        onAutoCreateClient={handleAutoCreateClient}
        onRequestPickContact={handleRequestPickContact}
        onPrimaryCtaChange={setSheetPrimaryCta}
        onClose={() => {
          setAddOpen(false);
          setQuickAddInitialClient(null);
        }}
      />

      <PartialPaySheet
        entry={partialEntry}
        theme={prefs.theme}
        currency={prefs.currency}
        keyboardOpen={keyboardOpen}
        clients={clients}
        dict={dict}
        onConfirmPartial={handlePartialReceive}
        onUpdateEntry={handleUpdateEntry}
        onDeleteEntry={handleDeleteEntry}
        onReopenEntry={handleReopenEntry}
        onPrimaryCtaChange={setSheetPrimaryCta}
        onToast={(message, kind) => showToast({ message, kind })}
        onClose={() => setPartialEntry(null)}
      />

      <ContactPickerDisclaimerSheet
        open={contactDisclaimerOpen}
        dict={dict}
        onConfirmPick={() => void handleConfirmNativeContactPick()}
        onManualEntry={handleManualContactEntry}
        onClose={() => {
          setContactDisclaimerOpen(false);
          contactPickerCallbackRef.current = null;
        }}
      />

      <DeleteAccountSheet
        open={deleteAccountOpen}
        username={authUser.username}
        isOnline={isOnline}
        keyboardOpen={keyboardOpen}
        dict={dict}
        onConfirmDelete={handleDeleteAccount}
        onClose={() => setDeleteAccountOpen(false)}
      />

      {!IS_PLAY_FLAVOR ? (
        <UpdateSheet
          open={updateSheetOpen}
          updateInfo={updateInfo}
          dict={dict}
          onDismissLater={() => {
            if (updateInfo?.latestVersion) {
              dismissUpdateVersion(updateInfo.latestVersion);
            }
            setUpdateSheetOpen(false);
          }}
          onClose={() => setUpdateSheetOpen(false)}
        />
      ) : null}
    </MotionConfig>
  );
}

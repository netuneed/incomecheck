import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Bell,
  BellRing,
  BookUser,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Crown,
  Download,
  FileSpreadsheet,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Pencil,
  Phone,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  Vibrate,
  X
} from 'lucide-react';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import {
  createApiToken,
  createInvite,
  createLicenseKey,
  deletePasskey,
  fetchAdminMetrics,
  fetchApiTokens,
  fetchInvites,
  fetchLicenseKeys,
  fetchPasskeys,
  fetchPasskeyRegisterOptions,
  linkTelegramAccount,
  redeemLicenseKey,
  revokeApiToken,
  revokeInvite,
  revokeLicenseKey,
  unlinkTelegramAccount,
  updateTelegramNotifications,
  verifyPasskeyRegister
} from '../lib/api';
import { checkForAppUpdate, IS_PLAY_FLAVOR, type AppUpdateInfo } from '../lib/appUpdates';
import {
  getLocalNotificationPermission,
  getNativeApiBaseUrl,
  haptic,
  isNativePlatform,
  sendTestLocalNotification,
  setHapticMode,
  type LocalNotificationPermissionState
} from '../lib/nativeBridge';
import { clearPinForUser, isPinCryptoSupported, setPinForUser } from '../lib/pinCrypto';
import { isTelemetryEnabled, setTelemetryEnabled } from '../lib/telemetry';
import type {
  AdminMetricsPayload,
  ApiTokenItem,
  AuthUser,
  ClientItem,
  CreateClientInput,
  EntitlementsFlags,
  HapticMode,
  HeroAnimationMode,
  InviteItem,
  LangMode,
  LicenseKeyItem,
  NotificationChannel,
  NotificationPrefs,
  PasskeyItem,
  TelegramConfig,
  TelegramLinkInfo,
  TelegramWidgetUser,
  ThemeId,
  ToastKind,
  UpdateClientInput,
  UserPrefs
} from '../types/finance';
import { TelegramIcon, TelegramLoginButton } from './TelegramLoginButton';

interface SettingsSheetProps {
  open: boolean;
  prefs: UserPrefs;
  notifPrefs: NotificationPrefs;
  user: AuthUser;
  entitlements: EntitlementsFlags;
  clients: ClientItem[];
  updateInfo: AppUpdateInfo | null;
  isOnline: boolean;
  pinEnabled: boolean;
  offlinePendingCount: number;
  keyboardOpen: boolean;
  telegramConfig: TelegramConfig;
  telegramLink: TelegramLinkInfo | null;
  dict: CopyDictionary;
  onUpdatePrefs: (patch: Partial<UserPrefs>) => void;
  onUpdateNotifPrefs: (patch: Partial<NotificationPrefs>) => Promise<void>;
  onCreateClient: (input: CreateClientInput) => Promise<ClientItem | null>;
  onUpdateClient: (id: string, patch: UpdateClientInput) => Promise<ClientItem | null>;
  onDeleteClient: (client: ClientItem) => Promise<void>;
  onRequestPickContact: (onPicked: (contact: { name: string; phone: string }) => void) => void;
  onUserUpdated: (user: AuthUser) => void;
  onUpdateInfoChanged: (info: AppUpdateInfo | null) => void;
  onPinChanged: (enabled: boolean) => void;
  onPasskeyCountChanged: (count: number) => void;
  onTelegramLinkChanged: (link: TelegramLinkInfo | null) => void;
  onLockNow: () => void;
  onLogout: () => Promise<void>;
  onToast: (message: string, kind?: ToastKind) => void;
  onClose: () => void;
}

const REMINDER_TIME_OPTIONS = [
  '07:00',
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '18:00',
  '20:00',
  '21:00'
] as const;

const MENU_EASE = [0.23, 1, 0.32, 1] as const;

function isPersistentNavTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('.persistent-bottom-nav'));
}

export function SettingsSheet({
  open,
  prefs,
  notifPrefs,
  user,
  entitlements,
  clients,
  updateInfo,
  isOnline,
  pinEnabled,
  offlinePendingCount,
  keyboardOpen,
  telegramConfig,
  telegramLink,
  dict,
  onUpdatePrefs,
  onUpdateNotifPrefs,
  onCreateClient,
  onUpdateClient,
  onDeleteClient,
  onRequestPickContact,
  onUserUpdated,
  onUpdateInfoChanged,
  onPinChanged,
  onPasskeyCountChanged,
  onTelegramLinkChanged,
  onLockNow,
  onLogout,
  onToast,
  onClose
}: SettingsSheetProps) {
  const prefersReduced = useReducedMotion();
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [licenseKeys, setLicenseKeys] = useState<LicenseKeyItem[]>([]);
  const [adminMetrics, setAdminMetrics] = useState<AdminMetricsPayload | null>(null);

  // Clients inline form state
  const [clientFormOpen, setClientFormOpen] = useState(false);
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientTelegram, setClientTelegram] = useState('');
  const [clientNote, setClientNote] = useState('');
  const [clientError, setClientError] = useState<string | null>(null);
  const [clientBusy, setClientBusy] = useState(false);

  // License key redemption & owner generation (hidden in play flavor)
  const [redeemCode, setRedeemCode] = useState('');
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [createdLicenseCode, setCreatedLicenseCode] = useState<string | null>(null);

  // Privacy telemetry & direct update check
  const [telemetryOn, setTelemetryOn] = useState<boolean>(() => isTelemetryEnabled());
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const [pinEditing, setPinEditing] = useState(false);
  const [pinValue, setPinValue] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramError, setTelegramError] = useState<string | null>(null);

  const [notifPerm, setNotifPerm] = useState<LocalNotificationPermissionState>('prompt');
  const [notifTesting, setNotifTesting] = useState(false);
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const timeMenuRef = useRef<HTMLDivElement | null>(null);

  const [inviteLabel, setInviteLabel] = useState('');
  const [inviteMaxUses, setInviteMaxUses] = useState<1 | 5>(1);
  const [createdInvite, setCreatedInvite] = useState<{ code: string; url: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [tokenLabel, setTokenLabel] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  const [confirmLogout, setConfirmLogout] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const supportsWebAuthn = typeof window !== 'undefined' && browserSupportsWebAuthn();
  const supportsPinCrypto = isPinCryptoSupported();
  const nativePlatform = isNativePlatform();

  const loadSecurityData = useCallback(async () => {
    if (!isOnline) return;
    try {
      const [pkRes, tokRes] = await Promise.all([fetchPasskeys(), fetchApiTokens()]);
      setPasskeys(pkRes.passkeys);
      onPasskeyCountChanged(pkRes.passkeys.length);
      setTokens(tokRes.tokens);
      if (user.role === 'owner') {
        const [invRes, metRes] = await Promise.all([
          fetchInvites(),
          fetchAdminMetrics().catch(() => null)
        ]);
        setInvites(invRes.invites);
        setAdminMetrics(metRes);
        if (!IS_PLAY_FLAVOR) {
          const lkRes = await fetchLicenseKeys().catch(() => null);
          if (lkRes) setLicenseKeys(lkRes.licenseKeys);
        }
      }
    } catch {
      // ignore transient offline/network errors when opening settings
    }
  }, [isOnline, onPasskeyCountChanged, user.role]);

  useEffect(() => {
    if (!open) {
      setPinEditing(false);
      setPinValue('');
      setPinConfirm('');
      setPinError(null);
      setTelegramError(null);
      setConfirmLogout(false);
      setTimeMenuOpen(false);
      setClientFormOpen(false);
      setEditingClientId(null);
      setClientError(null);
      setRedeemError(null);
      return;
    }
    setTelemetryOn(isTelemetryEnabled());
    void loadSecurityData();
    void getLocalNotificationPermission().then(setNotifPerm);
  }, [open, loadSecurityData]);

  useEffect(() => {
    if (!timeMenuOpen) return;
    const onPointerDown = (e: globalThis.PointerEvent) => {
      if (timeMenuRef.current && !timeMenuRef.current.contains(e.target as Node)) {
        setTimeMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTimeMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [timeMenuOpen]);

  const handleHapticModeSelect = (nextMode: HapticMode) => {
    setHapticMode(nextMode);
    onUpdatePrefs({ haptics: nextMode });
    if (nextMode !== 'off') {
      haptic('confirm', nextMode);
    }
  };

  const handleNotifChannelSelect = async (channel: NotificationChannel) => {
    haptic('tab');
    if (channel === 'off') {
      setTimeMenuOpen(false);
    }
    await onUpdateNotifPrefs({ channel });
    if (channel === 'app' || channel === 'both') {
      const perm = await getLocalNotificationPermission();
      setNotifPerm(perm);
    }
  };

  const handleNotifTimeSelect = async (time: string) => {
    haptic('tap');
    setTimeMenuOpen(false);
    await onUpdateNotifPrefs({ reminderTime: time });
  };

  const handleToggleNotifKind = async (kind: 'debtors' | 'expenses') => {
    haptic('tap');
    if (kind === 'debtors') {
      await onUpdateNotifPrefs({ debtorsEnabled: !notifPrefs.debtorsEnabled });
    } else {
      await onUpdateNotifPrefs({ expensesEnabled: !notifPrefs.expensesEnabled });
    }
  };

  const handleTestNotification = async () => {
    setNotifTesting(true);
    try {
      const result = await sendTestLocalNotification({
        title: dict.notifTestTitle,
        body: dict.notifTestBody
      });
      if (result === 'scheduled') {
        setNotifPerm('granted');
        haptic('confirm');
        onToast(dict.notifTestScheduledToast, 'success');
      } else if (result === 'web_preview') {
        haptic('confirm');
        onToast(dict.notifTestWebPreviewToast, 'info');
      } else if (result === 'denied') {
        setNotifPerm('denied');
        haptic('warning');
        onToast(dict.notifPermissionDeniedToast, 'warn');
      } else {
        haptic('error');
        onToast(dict.notifPermissionDeniedToast, 'warn');
      }
    } finally {
      setNotifTesting(false);
    }
  };

  const handleLinkTelegram = async (tgUser: TelegramWidgetUser) => {
    setTelegramError(null);
    setTelegramBusy(true);
    try {
      const res = await linkTelegramAccount(tgUser);
      onTelegramLinkChanged(res.telegramLink);
      haptic('confirm');
      onToast(dict.settingsTelegramLinkedToast, 'success');
    } catch (err) {
      haptic('error');
      setTelegramError(err instanceof Error ? err.message : 'Не удалось привязать Telegram');
    } finally {
      setTelegramBusy(false);
    }
  };

  const handleUnlinkTelegram = async () => {
    setTelegramError(null);
    setTelegramBusy(true);
    haptic('delete');
    try {
      await unlinkTelegramAccount();
      onTelegramLinkChanged(null);
      onToast(dict.settingsTelegramUnlinkedToast, 'info');
    } catch (err) {
      haptic('error');
      setTelegramError(err instanceof Error ? err.message : 'Не удалось отвязать Telegram');
    } finally {
      setTelegramBusy(false);
    }
  };

  const handleToggleTelegramNotifications = async () => {
    if (!telegramLink) return;
    const nextEnabled = !telegramLink.notificationsEnabled;
    setTelegramError(null);
    setTelegramBusy(true);
    haptic('tap');
    try {
      const res = await updateTelegramNotifications(nextEnabled);
      onTelegramLinkChanged(res.telegramLink);
      haptic('confirm');
      onToast(
        nextEnabled ? dict.settingsTelegramNotifOnToast : dict.settingsTelegramNotifOffToast,
        nextEnabled ? 'success' : 'info'
      );
    } catch (err) {
      haptic('error');
      setTelegramError(err instanceof Error ? err.message : 'Ошибка обновления уведомлений');
    } finally {
      setTelegramBusy(false);
    }
  };

  const copyText = async (value: string, key: string) => {
    haptic('tap');
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSavePin = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    if (!/^\d{4}$/.test(pinValue)) {
      haptic('error');
      setPinError(dict.validationPinFourDigits);
      return;
    }
    if (pinValue !== pinConfirm) {
      haptic('error');
      setPinError(dict.pinMismatchError);
      return;
    }
    try {
      await setPinForUser(user.id, pinValue);
      onPinChanged(true);
      setPinEditing(false);
      setPinValue('');
      setPinConfirm('');
      haptic('confirm');
      onToast(dict.settingsPinSavedToast, 'success');
    } catch (err) {
      haptic('error');
      setPinError(err instanceof Error ? err.message : 'Ошибка сохранения PIN');
    }
  };

  const handleDisablePin = () => {
    haptic('delete');
    clearPinForUser(user.id);
    onPinChanged(false);
    setPinEditing(false);
    setPinValue('');
    setPinConfirm('');
    onToast(dict.settingsPinDisabledToast, 'info');
  };

  const handleAddPasskey = async () => {
    setPasskeyError(null);
    haptic('tap');
    setPasskeyBusy(true);
    try {
      const { challengeId, options } = await fetchPasskeyRegisterOptions();
      const attestation = await startRegistration({ optionsJSON: options });
      await verifyPasskeyRegister({ challengeId, response: attestation });
      await loadSecurityData();
      haptic('confirm');
      onToast(dict.settingsPasskeyAddedToast, 'success');
    } catch (err) {
      if (!(err instanceof Error && err.name === 'NotAllowedError')) {
        haptic('error');
        setPasskeyError(err instanceof Error ? err.message : 'Не удалось добавить Passkey');
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    haptic('delete');
    setBusyAction(true);
    try {
      await deletePasskey(id);
      const next = passkeys.filter((p) => p.id !== id);
      setPasskeys(next);
      onPasskeyCountChanged(next.length);
      onToast(dict.settingsPasskeyDeletedToast, 'info');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();
    haptic('tap');
    setBusyAction(true);
    try {
      const res = await createInvite({
        label: inviteLabel.trim() || undefined,
        maxUses: inviteMaxUses,
        expiresInDays: 7
      });
      const baseOrigin = getNativeApiBaseUrl() ?? window.location.origin;
      const fullUrl = `${baseOrigin}${res.invitePath}`;
      setCreatedInvite({ code: res.code, url: fullUrl });
      setInviteLabel('');
      setInvites((prev) => [res.invite, ...prev]);
      haptic('confirm');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeInvite = async (id: string) => {
    haptic('delete');
    setBusyAction(true);
    try {
      await revokeInvite(id);
      setInvites((prev) => prev.map((inv) => (inv.id === id ? { ...inv, active: false } : inv)));
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateToken = async (e: FormEvent) => {
    e.preventDefault();
    haptic('tap');
    const label = tokenLabel.trim() || 'CLI / AI';
    setBusyAction(true);
    try {
      const res = await createApiToken(label);
      setCreatedToken(res.token);
      setTokenLabel('');
      setTokens((prev) => [res.tokenMeta, ...prev]);
      haptic('confirm');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    haptic('delete');
    setBusyAction(true);
    try {
      await revokeApiToken(id);
      setTokens((prev) => prev.filter((tok) => tok.id !== id));
    } finally {
      setBusyAction(false);
    }
  };

  const handleLogoutClick = () => {
    if (offlinePendingCount > 0 && !confirmLogout) {
      haptic('warning');
      setConfirmLogout(true);
      return;
    }
    haptic('delete');
    onClose();
    void onLogout();
  };

  const openAddClientForm = () => {
    haptic('tap');
    setEditingClientId(null);
    setClientName('');
    setClientPhone('');
    setClientTelegram('');
    setClientNote('');
    setClientError(null);
    setClientFormOpen(true);
  };

  const openEditClientForm = (client: ClientItem) => {
    haptic('tap');
    setEditingClientId(client.id);
    setClientName(client.name);
    setClientPhone(client.phone ?? '');
    setClientTelegram(client.telegram ? `@${client.telegram}` : '');
    setClientNote(client.note ?? '');
    setClientError(null);
    setClientFormOpen(true);
  };

  const handleSaveClient = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = clientName.trim();
    if (!cleanName) {
      haptic('error');
      setClientError(dict.clientsNameRequiredError);
      return;
    }
    setClientBusy(true);
    setClientError(null);
    try {
      const payload = {
        name: cleanName,
        phone: clientPhone.trim() || null,
        telegram: clientTelegram.trim() || null,
        note: clientNote.trim() || null
      };
      if (editingClientId) {
        await onUpdateClient(editingClientId, payload);
      } else {
        await onCreateClient(payload);
      }
      setClientFormOpen(false);
      setEditingClientId(null);
      setClientName('');
      setClientPhone('');
      setClientTelegram('');
      setClientNote('');
    } catch (err) {
      haptic('error');
      setClientError(err instanceof Error ? err.message : 'Ошибка сохранения клиента');
    } finally {
      setClientBusy(false);
    }
  };

  const handlePickClientFromBook = () => {
    haptic('tap');
    onRequestPickContact(({ name, phone }) => {
      setClientFormOpen(true);
      if (name) setClientName(name);
      if (phone) setClientPhone(phone);
      setClientError(null);
    });
  };

  const handleCopyAiImportPrompt = async () => {
    const promptText =
      'Помоги сверить мои операции из банковской выписки (Сбер, Т-Банк, Альфа, ВТБ, Ozon и др.) с IncomeCheck строго по протоколу Proposal -> Confirm + Undo (см. IMPORT_WITH_AI.md). Не спрашивай логины, пароли, СМС-коды и номера карт. Сначала переведи операции в JSON/CSV (date, amount, direction, title, subtitle, message, phone, telegram), запусти reconcile-preview, покажи сводную таблицу и примени reconcile-apply только после моего подтверждения.';
    await copyText(promptText, 'ai-prompt');
    onToast(dict.settingsAiImportPromptCopied, 'success');
  };

  const handleRedeemLicense = async (e: FormEvent) => {
    e.preventDefault();
    if (IS_PLAY_FLAVOR) return;
    const trimmed = redeemCode.trim();
    if (trimmed.length < 6) {
      haptic('error');
      setRedeemError(dict.settingsLicensePlaceholder);
      return;
    }
    setRedeemBusy(true);
    setRedeemError(null);
    try {
      const res = await redeemLicenseKey(trimmed);
      onUserUpdated(res.user);
      setRedeemCode('');
      haptic('confirm');
      onToast(dict.settingsLicenseRedeemedToast, 'success');
    } catch (err) {
      haptic('error');
      setRedeemError(err instanceof Error ? err.message : 'Не удалось активировать ключ');
    } finally {
      setRedeemBusy(false);
    }
  };

  const handleCreateLicenseKey = async (durationDays: number | null) => {
    if (IS_PLAY_FLAVOR) return;
    haptic('tap');
    setBusyAction(true);
    try {
      const res = await createLicenseKey({
        label: durationDays === null ? 'Pro навсегда' : `Pro ${durationDays} дн.`,
        durationDays,
        source: 'manual_gift'
      });
      setCreatedLicenseCode(res.code);
      setLicenseKeys((prev) => [res.licenseKey, ...prev]);
      haptic('confirm');
      onToast(dict.settingsLicenseCreatedToast, 'success');
    } catch (err) {
      haptic('error');
      onToast(err instanceof Error ? err.message : 'Ошибка создания ключа', 'warn');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeLicenseKey = async (id: string) => {
    if (IS_PLAY_FLAVOR) return;
    haptic('delete');
    setBusyAction(true);
    try {
      await revokeLicenseKey(id);
      setLicenseKeys((prev) => prev.map((k) => (k.id === id ? { ...k, active: false } : k)));
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleTelemetry = () => {
    const next = !telemetryOn;
    haptic('tap');
    setTelemetryOn(next);
    setTelemetryEnabled(next);
  };

  const handleManualUpdateCheck = async () => {
    if (IS_PLAY_FLAVOR) return;
    haptic('tap');
    setCheckingUpdate(true);
    try {
      const info = await checkForAppUpdate();
      onUpdateInfoChanged(info);
      if (info?.hasUpdate) {
        haptic('confirm');
        onToast(dict.updateAvailableLabel(info.latestVersion), 'info');
      } else {
        onToast(dict.updateUpToDateToast, 'info');
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const planBadgeLabel =
    user.role === 'owner' || user.plan === 'owner_lifetime'
      ? dict.settingsPlanOwner
      : entitlements.selfHostedFullAccess
        ? dict.settingsPlanSelfHosted
        : user.plan === 'pro'
          ? dict.settingsPlanPro
          : entitlements.betaProUnlocked
            ? dict.settingsPlanProBeta
            : dict.settingsPlanFree;

  const themes: Array<{ id: ThemeId; label: string }> = [
    { id: 'aura', label: dict.themeAura },
    { id: 'swiss', label: dict.themeSwiss }
  ];

  const langs: Array<{ id: LangMode; label: string }> = [
    { id: 'hybrid', label: dict.langHybrid },
    { id: 'ru', label: dict.langRu },
    { id: 'en', label: dict.langEn }
  ];

  const anims: Array<{ id: HeroAnimationMode; label: string }> = [
    { id: 'waves', label: dict.animWaves },
    { id: 'aurora', label: dict.animAurora },
    { id: 'silk', label: dict.animSilk },
    { id: 'off', label: dict.animOff }
  ];

  const hapticModes: Array<{ id: HapticMode; label: string }> = [
    { id: 'off', label: dict.hapticsOff },
    { id: 'soft', label: dict.hapticsSoft },
    { id: 'strong', label: dict.hapticsStrong }
  ];

  const notifChannels: Array<{ id: NotificationChannel; label: string }> = [
    { id: 'app', label: dict.notifChannelApp },
    { id: 'telegram', label: dict.notifChannelTelegram },
    { id: 'both', label: dict.notifChannelBoth },
    { id: 'off', label: dict.notifChannelOff }
  ];

  const wantsTelegramChannel = notifPrefs.channel === 'telegram' || notifPrefs.channel === 'both';
  const telegramNotifNote = wantsTelegramChannel
    ? !telegramConfig.enabled
      ? dict.notifTelegramBotPendingHint
      : !telegramLink
        ? dict.notifTelegramNotLinkedHint
        : null
    : null;

  const localNotifActive = notifPrefs.channel === 'app' || notifPrefs.channel === 'both';
  const showAndroidDeniedHint = nativePlatform && localNotifActive && notifPerm === 'denied';
  const appVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.8.0';

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      shouldScaleBackground
    >
      <Drawer.Portal>
        <Drawer.Overlay className="vaul-overlay" />
        <Drawer.Content
          className={`vaul-content is-settings-sheet${keyboardOpen ? ' is-keyboard-open' : ''}`}
          onPointerDownOutside={(e) => {
            if (isPersistentNavTarget(e.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPersistentNavTarget(e.target)) e.preventDefault();
          }}
        >
          {/* Quiet lilac-graphite header spotlight dissolving into pure #000000 */}
          <div className="settings-sheet-hero">
            <div className="vaul-handle-bar is-on-aura" aria-hidden="true" />
            <div className="settings-hero-row">
              <Drawer.Title className="settings-hero-title">{dict.settingsTitle}</Drawer.Title>
              <Drawer.Description className="sr-only">{dict.settingsTitle}</Drawer.Description>
              <button
                type="button"
                className="sheet-close-btn settings-hero-close"
                onClick={() => {
                  haptic('tap');
                  onClose();
                }}
                aria-label={dict.closeLabel}
              >
                <X size={18} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="sheet-scroll-body settings-scroll-body">
            {/* Appearance & Tactile Haptics */}
            <section className="settings-section-group" aria-label={dict.themeLabel}>
              <div className="field-group">
                <span className="field-label">{dict.themeLabel}</span>
                <div className="segmented-row" role="radiogroup" aria-label={dict.themeLabel}>
                  {themes.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={prefs.theme === item.id}
                      className={prefs.theme === item.id ? 'segment-btn is-active' : 'segment-btn'}
                      onClick={() => {
                        haptic('tab');
                        onUpdatePrefs({ theme: item.id });
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">{dict.languageLabel}</span>
                <div className="segmented-row" role="radiogroup" aria-label={dict.languageLabel}>
                  {langs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={prefs.lang === item.id}
                      className={prefs.lang === item.id ? 'segment-btn is-active' : 'segment-btn'}
                      onClick={() => {
                        haptic('tab');
                        onUpdatePrefs({ lang: item.id });
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">{dict.animationLabel}</span>
                <div className="segmented-row" role="radiogroup" aria-label={dict.animationLabel}>
                  {anims.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={prefs.heroAnimation === item.id}
                      className={prefs.heroAnimation === item.id ? 'segment-btn is-active' : 'segment-btn'}
                      onClick={() => {
                        haptic('tab');
                        onUpdatePrefs({ heroAnimation: item.id });
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Tactile Haptics */}
            <section className="settings-section-group" aria-label={dict.settingsHapticsLabel}>
              <div className="settings-section-head">
                <Vibrate size={15} strokeWidth={1.9} aria-hidden="true" />
                <h3 className="settings-section-title">{dict.settingsHapticsLabel}</h3>
              </div>
              <div className="segmented-row" role="radiogroup" aria-label={dict.settingsHapticsLabel}>
                {hapticModes.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={prefs.haptics === item.id}
                    className={prefs.haptics === item.id ? 'segment-btn is-active' : 'segment-btn'}
                    onClick={() => handleHapticModeSelect(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            {/* Notifications (Flat Spotify rows + custom OLED time picker) */}
            <section className="settings-section-group" aria-label={dict.settingsNotificationsTitle}>
              <div className="settings-section-head">
                <Bell size={15} strokeWidth={1.9} aria-hidden="true" />
                <h3 className="settings-section-title">{dict.settingsNotificationsTitle}</h3>
              </div>

              <div className="field-group">
                <span className="field-label">{dict.notifChannelLabel}</span>
                <div
                  className="segmented-row is-compact-4"
                  role="radiogroup"
                  aria-label={dict.notifChannelLabel}
                >
                  {notifChannels.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={notifPrefs.channel === item.id}
                      className={
                        notifPrefs.channel === item.id ? 'segment-btn is-active' : 'segment-btn'
                      }
                      onClick={() => void handleNotifChannelSelect(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {telegramNotifNote ? (
                  <p className="settings-quiet-hint">{telegramNotifNote}</p>
                ) : null}
              </div>

              {notifPrefs.channel !== 'off' ? (
                <div className="settings-spotify-item">
                  <div className="settings-time-block" ref={timeMenuRef}>
                    <div className="settings-row-between settings-time-row">
                      <div className="settings-text-col">
                        <span className="settings-item-name settings-tg-title-row">
                          <Clock size={15} strokeWidth={1.9} aria-hidden="true" />
                          <span>{dict.notifTimeLabel}</span>
                        </span>
                      </div>

                      <button
                        type="button"
                        className={
                          timeMenuOpen
                            ? 'oled-select-trigger is-open tabular'
                            : 'oled-select-trigger tabular'
                        }
                        aria-haspopup="menu"
                        aria-expanded={timeMenuOpen}
                        aria-label={dict.notifTimeLabel}
                        onClick={() => {
                          haptic('tap');
                          setTimeMenuOpen((v) => !v);
                        }}
                      >
                        <span>{notifPrefs.reminderTime}</span>
                        <ChevronDown
                          size={15}
                          strokeWidth={2}
                          className={timeMenuOpen ? 'month-label-caret is-open' : 'month-label-caret'}
                          aria-hidden="true"
                        />
                      </button>
                    </div>

                    <AnimatePresence initial={false}>
                      {timeMenuOpen ? (
                        <motion.div
                          key="oled-time-panel"
                          className="oled-time-panel"
                          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                          animate={prefersReduced ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                          exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                          transition={{ duration: prefersReduced ? 0.05 : 0.2, ease: MENU_EASE }}
                        >
                          <div
                            className="oled-time-grid"
                            role="menu"
                            aria-label={dict.notifTimeLabel}
                          >
                            {REMINDER_TIME_OPTIONS.map((slot) => {
                              const active = notifPrefs.reminderTime === slot;
                              return (
                                <button
                                  key={slot}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={active}
                                  className={
                                    active
                                      ? 'oled-time-option is-active tabular'
                                      : 'oled-time-option tabular'
                                  }
                                  onClick={() => void handleNotifTimeSelect(slot)}
                                >
                                  <span>{slot}</span>
                                  {active ? (
                                    <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </div>

                  <div className="settings-row-between settings-switch-row">
                    <span className="settings-item-name settings-notif-label">
                      {dict.notifDebtorsLabel}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={notifPrefs.debtorsEnabled}
                      aria-label={dict.notifDebtorsLabel}
                      className={
                        notifPrefs.debtorsEnabled ? 'settings-switch-btn is-on' : 'settings-switch-btn'
                      }
                      onClick={() => void handleToggleNotifKind('debtors')}
                    >
                      <span className="settings-switch-track">
                        <span className="settings-switch-thumb" />
                      </span>
                    </button>
                  </div>

                  <div className="settings-row-between settings-switch-row">
                    <span className="settings-item-name settings-notif-label">
                      {dict.notifExpensesLabel}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={notifPrefs.expensesEnabled}
                      aria-label={dict.notifExpensesLabel}
                      className={
                        notifPrefs.expensesEnabled
                          ? 'settings-switch-btn is-on'
                          : 'settings-switch-btn'
                      }
                      onClick={() => void handleToggleNotifKind('expenses')}
                    >
                      <span className="settings-switch-track">
                        <span className="settings-switch-thumb" />
                      </span>
                    </button>
                  </div>
                </div>
              ) : null}

              {showAndroidDeniedHint ? (
                <p className="settings-quiet-hint is-warn">{dict.notifPermissionDeniedHint}</p>
              ) : null}

              <motion.button
                type="button"
                className="secondary-action-btn"
                disabled={notifTesting}
                whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                onClick={() => void handleTestNotification()}
              >
                <BellRing size={16} strokeWidth={2} aria-hidden="true" />
                <span>{dict.notifTestButton}</span>
              </motion.button>
            </section>

            {/* Clients (Flat Spotify section directly on #000000) */}
            <section className="settings-section-group" aria-label={dict.clientsSectionTitle}>
              <div className="settings-row-between">
                <div className="settings-section-head">
                  <Users size={15} strokeWidth={1.9} aria-hidden="true" />
                  <h3 className="settings-section-title">{dict.clientsSectionTitle}</h3>
                </div>
                <div className="settings-inline-actions">
                  <motion.button
                    type="button"
                    className="settings-text-action"
                    disabled={!isOnline}
                    whileTap={{ scale: 0.95 }}
                    onClick={handlePickClientFromBook}
                  >
                    <BookUser size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{dict.clientsPickFromBookBtn}</span>
                  </motion.button>
                  <motion.button
                    type="button"
                    className="settings-text-action"
                    disabled={!isOnline}
                    whileTap={{ scale: 0.95 }}
                    onClick={openAddClientForm}
                  >
                    <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
                    <span>{dict.clientsAddBtn}</span>
                  </motion.button>
                </div>
              </div>

              {clientFormOpen ? (
                <form className="settings-inline-form" noValidate onSubmit={handleSaveClient}>
                  <input
                    type="text"
                    className="text-input"
                    placeholder={dict.clientsNamePlaceholder}
                    value={clientName}
                    onChange={(e) => {
                      setClientName(e.target.value);
                      if (clientError) setClientError(null);
                    }}
                  />
                  <div className="two-col-grid">
                    <input
                      type="tel"
                      className="text-input tabular"
                      placeholder={dict.clientsPhonePlaceholder}
                      value={clientPhone}
                      onChange={(e) => setClientPhone(e.target.value)}
                    />
                    <input
                      type="text"
                      className="text-input"
                      placeholder={dict.clientsTelegramPlaceholder}
                      value={clientTelegram}
                      onChange={(e) => setClientTelegram(e.target.value)}
                    />
                  </div>
                  <input
                    type="text"
                    className="text-input"
                    placeholder={dict.clientsNotePlaceholder}
                    value={clientNote}
                    onChange={(e) => setClientNote(e.target.value)}
                  />
                  <div className="form-error-slot" role="alert" aria-live="polite">
                    {clientError ? <p className="form-error">{clientError}</p> : null}
                  </div>
                  <div className="two-col-grid">
                    <button
                      type="button"
                      className="secondary-action-btn"
                      onClick={() => {
                        haptic('tap');
                        setClientFormOpen(false);
                        setEditingClientId(null);
                      }}
                    >
                      {dict.settingsCancel}
                    </button>
                    <motion.button
                      type="submit"
                      className="primary-submit-btn"
                      disabled={clientBusy || !isOnline}
                      whileTap={{ scale: 0.97 }}
                    >
                      {dict.clientsSaveBtn}
                    </motion.button>
                  </div>
                </form>
              ) : null}

              {clients.length === 0 ? (
                <p className="settings-empty-note">{dict.clientsEmptyHint}</p>
              ) : (
                <div className="settings-item-list">
                  {clients.map((client) => {
                    const telHref = client.phone ? `tel:${client.phone.replace(/[^\d+]/g, '')}` : null;
                    const tgHref = client.telegram
                      ? `https://t.me/${encodeURIComponent(client.telegram.replace(/^@/, ''))}`
                      : null;
                    const metaText = [
                      client.phone,
                      client.telegram ? `@${client.telegram.replace(/^@/, '')}` : null,
                      client.note
                    ]
                      .filter(Boolean)
                      .join(' / ');
                    return (
                      <div key={client.id} className="settings-flat-row">
                        <div className="settings-text-col">
                          <span className="settings-item-name">{client.name}</span>
                          {metaText ? (
                            <span className="settings-item-meta tabular">{metaText}</span>
                          ) : null}
                        </div>
                        <div className="settings-client-row-actions">
                          {telHref ? (
                            <a
                              href={telHref}
                              className="settings-icon-action"
                              aria-label={`${dict.clientCallAction}: ${client.name}`}
                              onClick={() => haptic('tap')}
                            >
                              <Phone size={15} strokeWidth={2} aria-hidden="true" />
                            </a>
                          ) : null}
                          {tgHref ? (
                            <a
                              href={tgHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="settings-icon-action"
                              aria-label={`${dict.clientTelegramAction}: ${client.name}`}
                              onClick={() => haptic('tap')}
                            >
                              <Send size={15} strokeWidth={2} aria-hidden="true" />
                            </a>
                          ) : null}
                          <button
                            type="button"
                            className="settings-icon-action"
                            disabled={!isOnline}
                            aria-label={client.name}
                            onClick={() => openEditClientForm(client)}
                          >
                            <Pencil size={14} strokeWidth={2} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="expense-delete-btn"
                            disabled={!isOnline}
                            aria-label={`${dict.entryDeleteBtn}: ${client.name}`}
                            onClick={() => void onDeleteClient(client)}
                          >
                            <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Security & Sign-in: Pure flat Spotify rows directly on #000000 (0 nested boxes) */}
            <section className="settings-section-group" aria-label={dict.settingsSecuritySection}>
              <div className="settings-section-head">
                <ShieldCheck size={15} strokeWidth={1.9} aria-hidden="true" />
                <h3 className="settings-section-title">{dict.settingsSecuritySection}</h3>
              </div>

              {/* Local 4-digit PIN */}
              <div className="settings-spotify-item">
                <div className="settings-row-between">
                  <div className="settings-text-col">
                    <span className="settings-item-name">{dict.settingsPinLabel}</span>
                    <span className="settings-item-meta">
                      {pinEnabled ? dict.settingsPinOn : dict.settingsPinOff}
                    </span>
                  </div>
                  {supportsPinCrypto ? (
                    <div className="settings-inline-actions">
                      <motion.button
                        type="button"
                        className="settings-text-action"
                        whileTap={{ scale: 0.95 }}
                        onClick={() => {
                          haptic('tap');
                          setPinEditing((v) => !v);
                          setPinError(null);
                        }}
                      >
                        <Lock size={14} strokeWidth={2.1} aria-hidden="true" />
                        <span>{pinEnabled ? dict.settingsPinChange : dict.settingsPinEnable}</span>
                      </motion.button>
                      {pinEnabled ? (
                        <motion.button
                          type="button"
                          className="settings-text-action is-danger"
                          whileTap={{ scale: 0.95 }}
                          onClick={handleDisablePin}
                        >
                          {dict.settingsPinDisable}
                        </motion.button>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {pinEditing ? (
                  <form className="settings-inline-form" noValidate onSubmit={handleSavePin}>
                    <div className="two-col-grid">
                      <label className="field-group">
                        <span className="field-label">{dict.pinSetupTitle}</span>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          className="text-input tabular"
                          placeholder="0000"
                          value={pinValue}
                          onChange={(e) => {
                            setPinValue(e.target.value.replace(/\D/g, '').slice(0, 4));
                            if (pinError) setPinError(null);
                          }}
                        />
                      </label>
                      <label className="field-group">
                        <span className="field-label">{dict.pinConfirmTitle}</span>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          className="text-input tabular"
                          placeholder="0000"
                          value={pinConfirm}
                          onChange={(e) => {
                            setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4));
                            if (pinError) setPinError(null);
                          }}
                        />
                      </label>
                    </div>
                    <div className="form-error-slot" role="alert" aria-live="polite">
                      {pinError ? <p className="form-error">{pinError}</p> : null}
                    </div>
                    <motion.button
                      type="submit"
                      className="primary-submit-btn"
                      disabled={pinValue.length !== 4 || pinConfirm.length !== 4}
                      whileTap={{ scale: 0.97 }}
                    >
                      {dict.settingsPinSave}
                    </motion.button>
                  </form>
                ) : null}
              </div>

              {/* Passkeys */}
              <div className="settings-spotify-item">
                <div className="settings-row-between">
                  <div className="settings-text-col">
                    <span className="settings-item-name">{dict.settingsPasskeysTitle}</span>
                    {passkeys.length === 0 ? (
                      <span className="settings-item-meta">{dict.settingsPasskeyEmpty}</span>
                    ) : null}
                  </div>
                  {supportsWebAuthn ? (
                    <motion.button
                      type="button"
                      className="settings-text-action"
                      disabled={!isOnline || passkeyBusy}
                      whileTap={{ scale: 0.95 }}
                      onClick={() => void handleAddPasskey()}
                    >
                      <Fingerprint size={15} strokeWidth={2} aria-hidden="true" />
                      <span>{dict.settingsPasskeyAdd}</span>
                    </motion.button>
                  ) : null}
                </div>

                {passkeyError ? <p className="form-error">{passkeyError}</p> : null}

                {passkeys.length > 0 ? (
                  <div className="settings-item-list">
                    {passkeys.map((pk) => (
                      <div key={pk.id} className="settings-flat-row">
                        <div className="settings-text-col">
                          <span className="settings-item-name">{pk.deviceLabel}</span>
                          <span className="settings-item-meta tabular">
                            {pk.createdAt.slice(0, 10)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="expense-delete-btn"
                          disabled={!isOnline || busyAction}
                          onClick={() => void handleDeletePasskey(pk.id)}
                          aria-label={pk.deviceLabel}
                        >
                          <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Telegram link & future reminders */}
              <div className="settings-spotify-item">
                <div className="settings-row-between">
                  <div className="settings-text-col">
                    <span className="settings-item-name settings-tg-title-row">
                      <TelegramIcon size={15} />
                      <span>{dict.settingsTelegramTitle}</span>
                    </span>
                    <span className="settings-item-meta">
                      {telegramLink
                        ? telegramLink.username
                          ? `@${telegramLink.username}`
                          : (telegramLink.firstName ?? `ID ${telegramLink.telegramId}`)
                        : dict.settingsTelegramUnlinked}
                    </span>
                  </div>

                  {telegramLink ? (
                    <motion.button
                      type="button"
                      className="settings-text-action is-danger"
                      disabled={!isOnline || telegramBusy}
                      whileTap={{ scale: 0.95 }}
                      onClick={() => void handleUnlinkTelegram()}
                    >
                      {dict.settingsTelegramUnlink}
                    </motion.button>
                  ) : null}
                </div>

                {!telegramLink ? (
                  <TelegramLoginButton
                    enabled={telegramConfig.enabled && isOnline}
                    botUsername={telegramConfig.botUsername}
                    label={dict.settingsTelegramLink}
                    disabledHint={
                      !telegramConfig.enabled ? dict.settingsTelegramBotPending : undefined
                    }
                    busy={telegramBusy}
                    compact
                    onAuth={(u) => void handleLinkTelegram(u)}
                    onUnavailable={
                      !telegramConfig.enabled && isOnline
                        ? () => {
                            haptic('warning');
                            onToast(dict.authTelegramUnavailableToast, 'info');
                          }
                        : undefined
                    }
                  />
                ) : null}

                {telegramError ? <p className="form-error">{telegramError}</p> : null}

                {telegramLink ? (
                  <div className="settings-row-between settings-switch-row">
                    <span className="settings-item-meta settings-notif-label">
                      {dict.settingsTelegramNotifications}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(telegramLink.notificationsEnabled)}
                      aria-label={dict.settingsTelegramNotifications}
                      className={
                        telegramLink.notificationsEnabled
                          ? 'settings-switch-btn is-on'
                          : 'settings-switch-btn'
                      }
                      disabled={!isOnline || telegramBusy}
                      onClick={() => void handleToggleTelegramNotifications()}
                    >
                      <span className="settings-switch-track">
                        <span className="settings-switch-thumb" />
                      </span>
                    </button>
                  </div>
                ) : null}
              </div>
            </section>

            {/* Owner Invites */}
            {user.role === 'owner' ? (
              <section className="settings-section-group" aria-label={dict.settingsInvitesTitle}>
                <div className="settings-section-head">
                  <UserPlus size={15} strokeWidth={1.9} aria-hidden="true" />
                  <h3 className="settings-section-title">{dict.settingsInvitesTitle}</h3>
                </div>

                <form className="settings-inline-form" noValidate onSubmit={handleCreateInvite}>
                  <input
                    type="text"
                    className="text-input"
                    placeholder={dict.settingsInviteLabelPlaceholder}
                    value={inviteLabel}
                    onChange={(e) => setInviteLabel(e.target.value)}
                  />
                  <div className="settings-row-between">
                    <div className="chip-wrap">
                      <button
                        type="button"
                        className={inviteMaxUses === 1 ? 'choice-chip is-active' : 'choice-chip'}
                        onClick={() => {
                          haptic('tap');
                          setInviteMaxUses(1);
                        }}
                      >
                        1x
                      </button>
                      <button
                        type="button"
                        className={inviteMaxUses === 5 ? 'choice-chip is-active' : 'choice-chip'}
                        onClick={() => {
                          haptic('tap');
                          setInviteMaxUses(5);
                        }}
                      >
                        5x
                      </button>
                    </div>
                    <motion.button
                      type="submit"
                      className="settings-pill-btn is-accent"
                      disabled={!isOnline || busyAction}
                      whileTap={{ scale: 0.95 }}
                    >
                      <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
                      <span>{dict.settingsInviteCreate}</span>
                    </motion.button>
                  </div>
                </form>

                {createdInvite ? (
                  <div className="settings-secret-reveal">
                    <code className="secret-code tabular">{createdInvite.code}</code>
                    <motion.button
                      type="button"
                      className="settings-pill-btn is-accent"
                      whileTap={{ scale: 0.95 }}
                      onClick={() => void copyText(createdInvite.url, 'invite')}
                    >
                      {copiedKey === 'invite' ? (
                        <Check size={14} strokeWidth={2.4} aria-hidden="true" />
                      ) : (
                        <Copy size={14} strokeWidth={2.1} aria-hidden="true" />
                      )}
                      <span>
                        {copiedKey === 'invite' ? dict.settingsInviteCopied : dict.settingsInviteCopyLink}
                      </span>
                    </motion.button>
                  </div>
                ) : null}

                {invites.filter((i) => i.active).length === 0 ? (
                  <p className="settings-empty-note">{dict.settingsInviteEmpty}</p>
                ) : (
                  <div className="settings-item-list">
                    {invites
                      .filter((i) => i.active)
                      .map((inv) => (
                        <div key={inv.id} className="settings-flat-row">
                          <div className="settings-text-col">
                            <span className="settings-item-name">{inv.label}</span>
                            <span className="settings-item-meta tabular">
                              {dict.settingsInviteUses(inv.usesCount, inv.maxUses)}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="expense-delete-btn"
                            disabled={!isOnline || busyAction}
                            onClick={() => void handleRevokeInvite(inv.id)}
                            aria-label={inv.label}
                          >
                            <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </section>
            ) : null}

            {/* Personal CLI / AI API Key & Universal Bank Import via AI */}
            <section className="settings-section-group" aria-label={dict.settingsTokensTitle}>
              <div className="settings-section-head">
                <KeyRound size={15} strokeWidth={1.9} aria-hidden="true" />
                <h3 className="settings-section-title">{dict.settingsTokensTitle}</h3>
              </div>

              <form className="settings-inline-form" noValidate onSubmit={handleCreateToken}>
                <input
                  type="text"
                  className="text-input"
                  placeholder={dict.settingsTokenLabelPlaceholder}
                  value={tokenLabel}
                  onChange={(e) => setTokenLabel(e.target.value)}
                />
                <motion.button
                  type="submit"
                  className="secondary-action-btn"
                  disabled={!isOnline || busyAction}
                  whileTap={{ scale: 0.97 }}
                >
                  <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                  <span>{dict.settingsTokenCreate}</span>
                </motion.button>
              </form>

              {createdToken ? (
                <div className="settings-secret-reveal">
                  <span className="settings-item-meta">{dict.settingsTokenOnceHint}</span>
                  <code className="secret-code">{createdToken}</code>
                  <motion.button
                    type="button"
                    className="settings-pill-btn is-accent"
                    whileTap={{ scale: 0.95 }}
                    onClick={() => void copyText(createdToken, 'token')}
                  >
                    {copiedKey === 'token' ? (
                      <Check size={14} strokeWidth={2.4} aria-hidden="true" />
                    ) : (
                      <Copy size={14} strokeWidth={2.1} aria-hidden="true" />
                    )}
                    <span>
                      {copiedKey === 'token' ? dict.settingsInviteCopied : dict.settingsTokenCopy}
                    </span>
                  </motion.button>
                </div>
              ) : null}

              {tokens.length === 0 ? (
                <p className="settings-empty-note">{dict.settingsTokenEmpty}</p>
              ) : (
                <div className="settings-item-list">
                  {tokens.map((tok) => (
                    <div key={tok.id} className="settings-flat-row">
                      <div className="settings-text-col">
                        <span className="settings-item-name">{tok.label}</span>
                        <span className="settings-item-meta tabular">{tok.createdAt.slice(0, 10)}</span>
                      </div>
                      <button
                        type="button"
                        className="expense-delete-btn"
                        disabled={!isOnline || busyAction}
                        onClick={() => void handleRevokeToken(tok.id)}
                        aria-label={tok.label}
                      >
                        <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Universal AI bank import quick guide */}
              <div className="settings-spotify-item">
                <div className="settings-text-col">
                  <span className="settings-item-name settings-tg-title-row">
                    <FileSpreadsheet size={15} strokeWidth={1.9} aria-hidden="true" />
                    <span>{dict.settingsAiImportTitle}</span>
                  </span>
                  <span className="settings-item-meta">{dict.settingsAiImportSubtitle}</span>
                </div>
                <motion.button
                  type="button"
                  className="secondary-action-btn"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => void handleCopyAiImportPrompt()}
                >
                  {copiedKey === 'ai-prompt' ? (
                    <Check size={15} strokeWidth={2.2} aria-hidden="true" />
                  ) : (
                    <Copy size={15} strokeWidth={2} aria-hidden="true" />
                  )}
                  <span>
                    {copiedKey === 'ai-prompt'
                      ? dict.settingsInviteCopied
                      : dict.settingsAiImportCopyPrompt}
                  </span>
                </motion.button>
              </div>
            </section>

            {/* Open-Core Pro License Keys (strictly hidden in Google Play flavor) */}
            {!IS_PLAY_FLAVOR ? (
              <section className="settings-section-group" aria-label={dict.settingsLicenseRedeemTitle}>
                <div className="settings-section-head">
                  <Crown size={15} strokeWidth={1.9} aria-hidden="true" />
                  <h3 className="settings-section-title">
                    {user.role === 'owner'
                      ? dict.settingsLicenseOwnerTitle
                      : dict.settingsLicenseRedeemTitle}
                  </h3>
                </div>

                {user.role === 'owner' ? (
                  <>
                    <div className="two-col-grid">
                      <motion.button
                        type="button"
                        className="secondary-action-btn"
                        disabled={!isOnline || busyAction}
                        whileTap={{ scale: 0.97 }}
                        onClick={() => void handleCreateLicenseKey(30)}
                      >
                        <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
                        <span>{dict.settingsLicenseCreate30d}</span>
                      </motion.button>
                      <motion.button
                        type="button"
                        className="secondary-action-btn"
                        disabled={!isOnline || busyAction}
                        whileTap={{ scale: 0.97 }}
                        onClick={() => void handleCreateLicenseKey(null)}
                      >
                        <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
                        <span>{dict.settingsLicenseCreateLifetime}</span>
                      </motion.button>
                    </div>

                    {createdLicenseCode ? (
                      <div className="settings-secret-reveal">
                        <code className="secret-code tabular">{createdLicenseCode}</code>
                        <motion.button
                          type="button"
                          className="settings-pill-btn is-accent"
                          whileTap={{ scale: 0.95 }}
                          onClick={() => void copyText(createdLicenseCode, 'license')}
                        >
                          {copiedKey === 'license' ? (
                            <Check size={14} strokeWidth={2.4} aria-hidden="true" />
                          ) : (
                            <Copy size={14} strokeWidth={2.1} aria-hidden="true" />
                          )}
                          <span>
                            {copiedKey === 'license'
                              ? dict.settingsInviteCopied
                              : dict.settingsLicenseCopyCode}
                          </span>
                        </motion.button>
                      </div>
                    ) : null}

                    {licenseKeys.filter((k) => k.active).length === 0 ? (
                      <p className="settings-empty-note">{dict.settingsLicenseEmpty}</p>
                    ) : (
                      <div className="settings-item-list">
                        {licenseKeys
                          .filter((k) => k.active)
                          .slice(0, 6)
                          .map((lk) => (
                            <div key={lk.id} className="settings-flat-row">
                              <div className="settings-text-col">
                                <span className="settings-item-name">{lk.label}</span>
                                <span className="settings-item-meta tabular">
                                  {lk.createdAt.slice(0, 10)}
                                </span>
                              </div>
                              <button
                                type="button"
                                className="expense-delete-btn"
                                disabled={!isOnline || busyAction}
                                onClick={() => void handleRevokeLicenseKey(lk.id)}
                                aria-label={lk.label}
                              >
                                <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                              </button>
                            </div>
                          ))}
                      </div>
                    )}
                  </>
                ) : (
                  <form className="settings-inline-form" noValidate onSubmit={handleRedeemLicense}>
                    <input
                      type="text"
                      className="text-input tabular"
                      autoCapitalize="characters"
                      spellCheck={false}
                      placeholder={dict.settingsLicensePlaceholder}
                      value={redeemCode}
                      onChange={(e) => {
                        setRedeemCode(e.target.value.toUpperCase());
                        if (redeemError) setRedeemError(null);
                      }}
                    />
                    <div className="form-error-slot" role="alert" aria-live="polite">
                      {redeemError ? <p className="form-error">{redeemError}</p> : null}
                    </div>
                    <motion.button
                      type="submit"
                      className="secondary-action-btn"
                      disabled={!isOnline || redeemBusy || redeemCode.trim().length < 6}
                      whileTap={{ scale: 0.97 }}
                    >
                      <Crown size={15} strokeWidth={2} aria-hidden="true" />
                      <span>{dict.settingsLicenseRedeemBtn}</span>
                    </motion.button>
                  </form>
                )}
              </section>
            ) : null}

            {/* Anonymous Privacy-First Telemetry & Owner Metrics */}
            <section className="settings-section-group" aria-label={dict.settingsTelemetryTitle}>
              <div className="settings-section-head">
                <BarChart3 size={15} strokeWidth={1.9} aria-hidden="true" />
                <h3 className="settings-section-title">{dict.settingsTelemetryTitle}</h3>
              </div>

              <div className="settings-spotify-item">
                <div className="settings-row-between settings-switch-row">
                  <div className="settings-text-col settings-notif-label">
                    <span className="settings-item-name">{dict.settingsTelemetryLabel}</span>
                    <span className="settings-item-meta">{dict.settingsTelemetryHint}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={telemetryOn}
                    aria-label={dict.settingsTelemetryLabel}
                    className={telemetryOn ? 'settings-switch-btn is-on' : 'settings-switch-btn'}
                    onClick={handleToggleTelemetry}
                  >
                    <span className="settings-switch-track">
                      <span className="settings-switch-thumb" />
                    </span>
                  </button>
                </div>

                {user.role === 'owner' && adminMetrics ? (
                  <div className="owner-metrics-grid" aria-label={dict.settingsOwnerMetricsTitle}>
                    <div className="owner-metric-cell">
                      <span className="owner-metric-val tabular">{adminMetrics.totalUsers}</span>
                      <span className="owner-metric-lbl">{dict.settingsOwnerMetricsUsers}</span>
                    </div>
                    <div className="owner-metric-cell">
                      <span className="owner-metric-val tabular">{adminMetrics.proUsers}</span>
                      <span className="owner-metric-lbl">{dict.settingsOwnerMetricsPro}</span>
                    </div>
                    <div className="owner-metric-cell">
                      <span className="owner-metric-val tabular">{adminMetrics.eventsToday}</span>
                      <span className="owner-metric-lbl">{dict.settingsOwnerMetricsToday}</span>
                    </div>
                    <div className="owner-metric-cell">
                      <span className="owner-metric-val tabular">{adminMetrics.eventsLast7Days}</span>
                      <span className="owner-metric-lbl">{dict.settingsOwnerMetrics7d}</span>
                    </div>
                  </div>
                ) : null}
              </div>
            </section>

            {/* Account & Logout: clean flat row + plan badge + coral Logout */}
            <section className="settings-section-group" aria-label={dict.settingsAccountSection}>
              <div className="settings-spotify-item">
                <div className="settings-row-between">
                  <div className="settings-text-col">
                    <span className="settings-item-name">{user.displayName}</span>
                    <span className="settings-item-meta">@{user.username}</span>
                  </div>
                  <div className="settings-inline-actions">
                    <span className="role-pill">{planBadgeLabel}</span>
                    <span className="role-pill is-subtle">
                      {user.role === 'owner' ? dict.settingsOwnerBadge : dict.settingsUserBadge}
                    </span>
                  </div>
                </div>
              </div>

              {confirmLogout ? (
                <div className="settings-inline-form">
                  <p className="form-error">{dict.settingsLogoutOfflineWarn(offlinePendingCount)}</p>
                  <div className="two-col-grid">
                    <button
                      type="button"
                      className="secondary-action-btn"
                      onClick={() => {
                        haptic('tap');
                        setConfirmLogout(false);
                      }}
                    >
                      {dict.settingsCancel}
                    </button>
                    <button
                      type="button"
                      className="danger-action-btn"
                      onClick={handleLogoutClick}
                    >
                      {dict.settingsLogoutConfirm}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="settings-logout-zone">
                  {!IS_PLAY_FLAVOR && updateInfo?.hasUpdate && updateInfo.downloadUrl ? (
                    <a
                      href={updateInfo.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="secondary-action-btn"
                      onClick={() => haptic('tap')}
                    >
                      <Download size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{dict.updateAvailableLabel(updateInfo.latestVersion)}</span>
                    </a>
                  ) : !IS_PLAY_FLAVOR ? (
                    <motion.button
                      type="button"
                      className="secondary-action-btn"
                      disabled={!isOnline || checkingUpdate}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => void handleManualUpdateCheck()}
                    >
                      <Download size={15} strokeWidth={2} aria-hidden="true" />
                      <span>{dict.updateCheckBtn}</span>
                    </motion.button>
                  ) : null}

                  {pinEnabled ? (
                    <motion.button
                      type="button"
                      className="secondary-action-btn"
                      whileTap={{ scale: 0.97 }}
                      onClick={() => {
                        haptic('tap');
                        onClose();
                        onLockNow();
                      }}
                    >
                      <Lock size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{dict.settingsLockNow}</span>
                    </motion.button>
                  ) : null}

                  <motion.button
                    type="button"
                    className="settings-coral-logout-btn"
                    whileTap={{ scale: 0.97 }}
                    onClick={handleLogoutClick}
                  >
                    <LogOut size={16} strokeWidth={2} aria-hidden="true" />
                    <span>{dict.settingsLogout}</span>
                  </motion.button>
                </div>
              )}

              <p className="settings-version-footer tabular">IncomeCheck v{appVersion}</p>
            </section>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

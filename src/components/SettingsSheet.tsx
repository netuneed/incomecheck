import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Crown,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Palette,
  Plus,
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
  fetchUserExport,
  redeemLicenseKey,
  revokeApiToken,
  revokeInvite,
  revokeLicenseKey,
  unlinkTelegramAccount,
  updateTelegramNotifications,
  verifyPasskeyRegister
} from '../lib/api';
import { checkForAppUpdate, IS_PLAY_FLAVOR, type AppUpdateInfo } from '../lib/appUpdates';
import { useAndroidBack } from '../lib/androidBackStack';
import { CURRENCIES } from '../lib/format';
import {
  getLocalNotificationPermission,
  getNativeApiBaseUrl,
  haptic,
  isNativeAndroid,
  isNativePlatform,
  resolveApiUrl,
  sendTestLocalNotification,
  setHapticMode,
  shareNativeExportFile,
  type LocalNotificationPermissionState
} from '../lib/nativeBridge';
import { clearPinForUser, isPinCryptoSupported, setPinForUser } from '../lib/pinCrypto';
import { isTelemetryEnabled, setTelemetryEnabled } from '../lib/telemetry';
import { isPersistentDockOrPortalTarget } from '../lib/uiHelpers';
import type {
  AdminMetricsPayload,
  ApiTokenItem,
  AuraPaletteId,
  AuthUser,
  CornersMode,
  CurrencyCode,
  EntitlementsFlags,
  HapticMode,
  InviteItem,
  LangMode,
  LicenseKeyItem,
  MonoAccentId,
  NotificationChannel,
  NotificationPrefs,
  PasskeyItem,
  TelegramConfig,
  TelegramLinkInfo,
  ThemeId,
  ToastKind,
  UserPrefs
} from '../types/finance';
import { TelegramBotAuthModal } from './TelegramBotAuthModal';
import { TelegramIcon, TelegramLoginButton } from './TelegramLoginButton';

interface SettingsSheetProps {
  open: boolean;
  prefs: UserPrefs;
  notifPrefs: NotificationPrefs;
  user: AuthUser;
  entitlements: EntitlementsFlags;
  clientsCount: number;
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
  onOpenClients: () => void;
  onRequestDeleteAccount: () => void;
  onOpenUpdateSheet?: () => void;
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

export function SettingsSheet({
  open,
  prefs,
  notifPrefs,
  user,
  entitlements,
  clientsCount,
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
  onOpenClients,
  onRequestDeleteAccount,
  onOpenUpdateSheet,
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

  // Manual export state
  const [exportBusy, setExportBusy] = useState<'json' | 'csv' | null>(null);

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
  const [telegramLinkModalOpen, setTelegramLinkModalOpen] = useState(false);
  const [telegramError, setTelegramError] = useState<string | null>(null);

  const [notifPerm, setNotifPerm] = useState<LocalNotificationPermissionState>('prompt');
  const [notifTesting, setNotifTesting] = useState(false);
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const timeMenuRef = useRef<HTMLDivElement | null>(null);

  useAndroidBack(timeMenuOpen, () => {
    haptic('tap');
    setTimeMenuOpen(false);
  });
  useAndroidBack(telegramLinkModalOpen, () => {
    haptic('tap');
    setTelegramLinkModalOpen(false);
  });

  const [inviteLabel, setInviteLabel] = useState('');
  const [inviteMaxUses, setInviteMaxUses] = useState<1 | 5>(1);
  const [createdInvite, setCreatedInvite] = useState<{ code: string; url: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [tokenLabel, setTokenLabel] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  const [confirmLogout, setConfirmLogout] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const actionLockRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const runAction = useCallback(
    async (task: () => Promise<void>, fallbackError?: string) => {
      if (actionLockRef.current) return;
      actionLockRef.current = true;
      setBusyAction(true);
      try {
        await task();
      } catch (err) {
        haptic('error');
        onToast(
          err instanceof Error && err.message ? err.message : (fallbackError ?? dict.errorActionGeneric),
          'warn'
        );
      } finally {
        actionLockRef.current = false;
        setBusyAction(false);
      }
    },
    [dict.errorActionGeneric, onToast]
  );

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
      setTelegramLinkModalOpen(false);
      setConfirmLogout(false);
      setTimeMenuOpen(false);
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

  const handleStartLinkTelegram = () => {
    setTelegramError(null);
    haptic('tap');
    setTelegramLinkModalOpen(true);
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
      setTelegramError(err instanceof Error ? err.message : dict.errorTelegramUnlinkGeneric);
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
      setTelegramError(err instanceof Error ? err.message : dict.errorTelegramNotifGeneric);
    } finally {
      setTelegramBusy(false);
    }
  };

  const copyText = async (value: string, key: string) => {
    haptic('tap');
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
        copyTimerRef.current = null;
      }, 2200);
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
      setPinError(err instanceof Error ? err.message : dict.errorPinSaveGeneric);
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
        setPasskeyError(err instanceof Error ? err.message : dict.errorPasskeyGeneric);
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    haptic('delete');
    await runAction(async () => {
      await deletePasskey(id);
      const next = passkeys.filter((p) => p.id !== id);
      setPasskeys(next);
      onPasskeyCountChanged(next.length);
      onToast(dict.settingsPasskeyDeletedToast, 'info');
    });
  };

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();
    haptic('tap');
    await runAction(async () => {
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
    });
  };

  const handleRevokeInvite = async (id: string) => {
    haptic('delete');
    await runAction(async () => {
      await revokeInvite(id);
      setInvites((prev) => prev.map((inv) => (inv.id === id ? { ...inv, active: false } : inv)));
    });
  };

  const handleCreateToken = async (e: FormEvent) => {
    e.preventDefault();
    haptic('tap');
    const label = tokenLabel.trim() || 'CLI / AI';
    await runAction(async () => {
      const res = await createApiToken(label);
      setCreatedToken(res.token);
      setTokenLabel('');
      setTokens((prev) => [res.tokenMeta, ...prev]);
      haptic('confirm');
    });
  };

  const handleRevokeToken = async (id: string) => {
    haptic('delete');
    await runAction(async () => {
      await revokeApiToken(id);
      setTokens((prev) => prev.filter((tok) => tok.id !== id));
    });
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

  const handleExportData = async (format: 'json' | 'csv') => {
    if (!isOnline) return;
    haptic('tap');
    setExportBusy(format);
    try {
      const { text, contentType, filename } = await fetchUserExport(format);

      // PB-04: On native Android WebView, never fake a blob: anchor download.
      // Use FileProvider + ACTION_SEND first, falling back honestly to clipboard copy.
      if (isNativeAndroid()) {
        const shared = await shareNativeExportFile({
          filename,
          mimeType: contentType,
          content: text,
          title: filename
        });
        if (shared) {
          haptic('confirm');
          onToast(dict.settingsExportDoneToast(format), 'success');
          return;
        }
        try {
          await navigator.clipboard.writeText(text);
          haptic('confirm');
          onToast(dict.settingsExportCopiedToast(format), 'success');
          return;
        } catch {
          throw new Error(dict.settingsExportErrorToast);
        }
      }

      const blob = new Blob([text], { type: contentType });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      haptic('confirm');
      onToast(dict.settingsExportDoneToast(format), 'success');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      haptic('error');
      onToast(err instanceof Error ? err.message : dict.settingsExportErrorToast, 'warn');
    } finally {
      setExportBusy(null);
    }
  };

  const handleCopyAiImportPrompt = async () => {
    await copyText(dict.settingsAiImportPrompt, 'ai-prompt');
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
      setRedeemError(err instanceof Error ? err.message : dict.errorLicenseRedeemGeneric);
    } finally {
      setRedeemBusy(false);
    }
  };

  const handleCreateLicenseKey = async (durationDays: number | null) => {
    if (IS_PLAY_FLAVOR) return;
    haptic('tap');
    await runAction(async () => {
      const res = await createLicenseKey({
        label:
          durationDays === null ? dict.settingsLicenseLabelLifetime : dict.settingsLicenseLabel30d,
        durationDays,
        source: 'manual_gift'
      });
      setCreatedLicenseCode(res.code);
      setLicenseKeys((prev) => [res.licenseKey, ...prev]);
      haptic('confirm');
      onToast(dict.settingsLicenseCreatedToast, 'success');
    }, dict.errorLicenseCreateGeneric);
  };

  const handleRevokeLicenseKey = async (id: string) => {
    if (IS_PLAY_FLAVOR) return;
    haptic('delete');
    await runAction(async () => {
      await revokeLicenseKey(id);
      setLicenseKeys((prev) => prev.map((k) => (k.id === id ? { ...k, active: false } : k)));
    });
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
        if (info.downloadUrl && onOpenUpdateSheet) {
          onOpenUpdateSheet();
        } else {
          onToast(dict.updateAvailableLabel(info.latestVersion), 'info');
        }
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
    { id: 'white', label: dict.themeWhite },
    { id: 'swiss', label: dict.themeSwiss }
  ];

  const auraPalettes: Array<{ id: AuraPaletteId; label: string; sub: string }> = [
    { id: 'multi', label: dict.auraPaletteMulti, sub: dict.auraPaletteMultiSub },
    { id: 'classic', label: dict.auraPaletteClassic, sub: dict.auraPaletteClassicSub },
    { id: 'mono', label: dict.auraPaletteMono, sub: dict.auraPaletteMonoSub }
  ];

  const monoAccents: Array<{ id: MonoAccentId; label: string; swatch: string }> = [
    { id: 'rose', label: dict.monoAccentRose, swatch: '#E5B1D5' },
    { id: 'green', label: dict.monoAccentGreen, swatch: '#8AB99E' },
    { id: 'cobalt', label: dict.monoAccentCobalt, swatch: '#5B86FF' },
    { id: 'peach', label: dict.monoAccentPeach, swatch: '#E6A084' }
  ];

  const cornersOptions: Array<{ id: CornersMode; label: string }> = [
    { id: 'squircle', label: dict.cornersSquircle },
    { id: 'round', label: dict.cornersRound }
  ];

  const roleBadgeLabel =
    user.role === 'owner' ? dict.settingsOwnerBadge : dict.settingsUserBadge;
  const showSeparateRoleBadge =
    planBadgeLabel.trim().toLowerCase() !== roleBadgeLabel.trim().toLowerCase();

  const langs: Array<{ id: LangMode; label: string }> = [
    { id: 'auto', label: dict.langAuto },
    { id: 'ru', label: dict.langRu },
    { id: 'en', label: dict.langEn },
    { id: 'ru-en', label: dict.langRuEn }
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
  const appVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.9.8';
  const showPalettePicker = prefs.theme !== 'swiss';
  const showMonoAccentPicker = showPalettePicker && prefs.auraPalette === 'mono';

  return (
    <>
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
          className={`vaul-content is-settings-sheet${keyboardOpen ? ' is-keyboard-open' : ''}`}
          onPointerDownOutside={(e) => {
            if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPersistentDockOrPortalTarget(e.target)) e.preventDefault();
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
            {/* ==================== 1. Внешний вид ==================== */}
            <section
              className="settings-section-group is-major-section"
              aria-label={dict.settingsSectionAppearance}
            >
              <div className="settings-major-head">
                <Palette size={16} strokeWidth={2} aria-hidden="true" />
                <h3 className="settings-major-title">{dict.settingsSectionAppearance}</h3>
              </div>

              <div className="field-group">
                <span className="field-label">{dict.themeLabel}</span>
                <div className="segmented-row is-compact-3" role="radiogroup" aria-label={dict.themeLabel}>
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

              {showPalettePicker ? (
                <div className="field-group">
                  <span className="field-label">{dict.auraPaletteLabel}</span>
                  <div
                    className="segmented-row is-palette-row is-palette-3"
                    role="radiogroup"
                    aria-label={dict.auraPaletteLabel}
                  >
                    {auraPalettes.map((item) => {
                      const active = prefs.auraPalette === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={
                            active ? 'segment-btn is-palette-btn is-active' : 'segment-btn is-palette-btn'
                          }
                          onClick={() => {
                            haptic('tab');
                            onUpdatePrefs({ auraPalette: item.id });
                          }}
                        >
                          <span className="palette-btn-title">{item.label}</span>
                          <span className="palette-btn-sub">{item.sub}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="css-grid-collapse" data-open={showMonoAccentPicker ? 'true' : 'false'}>
                <div className="css-grid-collapse-inner">
                  <div className="field-group settings-mono-accent-group">
                    <span className="field-label">{dict.monoAccentLabel}</span>
                    <div
                      className="mono-accent-grid"
                      role="radiogroup"
                      aria-label={dict.monoAccentLabel}
                    >
                      {monoAccents.map((item) => {
                        const active = prefs.monoAccent === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={active ? 'mono-accent-pill is-active' : 'mono-accent-pill'}
                            onClick={() => {
                              haptic('tab');
                              onUpdatePrefs({ monoAccent: item.id });
                            }}
                          >
                            <svg
                              className="mono-swatch-svg"
                              width="12"
                              height="12"
                              viewBox="0 0 12 12"
                              aria-hidden="true"
                            >
                              <circle cx="6" cy="6" r="5" fill={item.swatch} />
                            </svg>
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">{dict.cornersLabel}</span>
                <div className="segmented-row" role="radiogroup" aria-label={dict.cornersLabel}>
                  {cornersOptions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={prefs.corners === item.id}
                      className={prefs.corners === item.id ? 'segment-btn is-active' : 'segment-btn'}
                      onClick={() => {
                        haptic('tab');
                        onUpdatePrefs({ corners: item.id });
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">{dict.languageLabel}</span>
                <div
                  className="segmented-row is-compact-4"
                  role="radiogroup"
                  aria-label={dict.languageLabel}
                >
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
                <span className="field-label">{dict.currencyLabel}</span>
                <div
                  className="currency-grid-6"
                  role="radiogroup"
                  aria-label={dict.currencyLabel}
                >
                  {CURRENCIES.map((item) => {
                    const active = prefs.currency === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={item.labelEn}
                        className={active ? 'currency-pill-btn is-active' : 'currency-pill-btn'}
                        onClick={() => {
                          haptic('tab');
                          onUpdatePrefs({ currency: item.code as CurrencyCode });
                        }}
                      >
                        <span className="currency-pill-symbol">{item.symbol}</span>
                        <span className="currency-pill-code">{item.code}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* ==================== 2. Уведомления и отклик ==================== */}
            <section
              className="settings-section-group is-major-section"
              aria-label={dict.settingsSectionNotifications}
            >
              <div className="settings-major-head">
                <Bell size={16} strokeWidth={2} aria-hidden="true" />
                <h3 className="settings-major-title">{dict.settingsSectionNotifications}</h3>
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
                <div className="css-grid-collapse" data-open={telegramNotifNote ? 'true' : 'false'}>
                  <div className="css-grid-collapse-inner">
                    {telegramNotifNote ? (
                      <p className="settings-quiet-hint">{telegramNotifNote}</p>
                    ) : null}
                  </div>
                </div>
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

              <div className="css-grid-collapse" data-open={showAndroidDeniedHint ? 'true' : 'false'}>
                <div className="css-grid-collapse-inner">
                  {showAndroidDeniedHint ? (
                    <p className="settings-quiet-hint is-warn">{dict.notifPermissionDeniedHint}</p>
                  ) : null}
                </div>
              </div>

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

              <div className="field-group settings-subblock">
                <span className="field-label settings-label-with-icon">
                  <Vibrate size={14} strokeWidth={1.9} aria-hidden="true" />
                  <span>{dict.settingsHapticsLabel}</span>
                </span>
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
              </div>
            </section>

            {/* ==================== 3. Аккаунт и безопасность ==================== */}
            <section
              className="settings-section-group is-major-section"
              aria-label={dict.settingsSectionAccount}
            >
              <div className="settings-major-head">
                <ShieldCheck size={16} strokeWidth={2} aria-hidden="true" />
                <h3 className="settings-major-title">{dict.settingsSectionAccount}</h3>
              </div>

              {/* Profile & plan row */}
              <div className="settings-spotify-item">
                <div className="settings-row-between">
                  <div className="settings-text-col">
                    <span className="settings-item-name">{user.displayName}</span>
                    <span className="settings-item-meta">@{user.username}</span>
                  </div>
                  <div className="settings-inline-actions">
                    <span className="role-pill">{planBadgeLabel}</span>
                    {showSeparateRoleBadge ? (
                      <span className="role-pill is-subtle">{roleBadgeLabel}</span>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Telegram link & reminders */}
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
                    busy={telegramBusy || telegramLinkModalOpen}
                    compact
                    onStart={handleStartLinkTelegram}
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

                <div className="css-grid-collapse" data-open={telegramError ? 'true' : 'false'}>
                  <div className="css-grid-collapse-inner">
                    {telegramError ? <p className="form-error">{telegramError}</p> : null}
                  </div>
                </div>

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

                <div className="css-grid-collapse" data-open={passkeyError ? 'true' : 'false'}>
                  <div className="css-grid-collapse-inner">
                    {passkeyError ? <p className="form-error">{passkeyError}</p> : null}
                  </div>
                </div>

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
                    <Lock size={15} strokeWidth={2} aria-hidden="true" />
                    <span>{dict.settingsLockNow}</span>
                  </motion.button>
                ) : null}
              </div>

              {/* Open-Core Pro License Keys (strictly hidden in Google Play flavor) */}
              {!IS_PLAY_FLAVOR ? (
                <div className="settings-subblock">
                  <div className="settings-section-head">
                    <Crown size={15} strokeWidth={1.9} aria-hidden="true" />
                    <h4 className="settings-section-title">
                      {user.role === 'owner'
                        ? dict.settingsLicenseOwnerTitle
                        : dict.settingsLicenseRedeemTitle}
                    </h4>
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
                </div>
              ) : null}

              {/* Owner Invites */}
              {user.role === 'owner' ? (
                <div className="settings-subblock">
                  <div className="settings-section-head">
                    <UserPlus size={15} strokeWidth={1.9} aria-hidden="true" />
                    <h4 className="settings-section-title">{dict.settingsInvitesTitle}</h4>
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
                </div>
              ) : null}

              {/* Personal CLI / AI API Keys & Universal Bank Import via AI */}
              <div className="settings-subblock">
                <div className="settings-section-head">
                  <KeyRound size={15} strokeWidth={1.9} aria-hidden="true" />
                  <h4 className="settings-section-title">{dict.settingsTokensTitle}</h4>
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
              </div>
            </section>

            {/* ==================== 4. Данные и система ==================== */}
            <section
              className="settings-section-group is-major-section"
              aria-label={dict.settingsSectionData}
            >
              <div className="settings-major-head">
                <Database size={16} strokeWidth={2} aria-hidden="true" />
                <h3 className="settings-major-title">{dict.settingsSectionData}</h3>
              </div>

              <motion.button
                type="button"
                className="settings-link-row-btn"
                whileTap={prefersReduced ? undefined : { scale: 0.985 }}
                onClick={() => {
                  haptic('tab');
                  onClose();
                  onOpenClients();
                }}
              >
                <span className="settings-link-row-left">
                  <Users size={16} strokeWidth={1.9} className="settings-link-icon" aria-hidden="true" />
                  <span className="settings-item-name">{dict.clientsSectionTitle}</span>
                  <span className="role-pill is-subtle tabular">{clientsCount}</span>
                </span>
                <span className="settings-link-row-right">
                  <span>{dict.clientsOpenAction}</span>
                  <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
                </span>
              </motion.button>

              <div className="two-col-grid">
                <motion.button
                  type="button"
                  className="secondary-action-btn"
                  disabled={!isOnline || exportBusy !== null}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => void handleExportData('json')}
                >
                  <Download size={15} strokeWidth={2} aria-hidden="true" />
                  <span>{dict.settingsExportJsonBtn}</span>
                </motion.button>
                <motion.button
                  type="button"
                  className="secondary-action-btn"
                  disabled={!isOnline || exportBusy !== null}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => void handleExportData('csv')}
                >
                  <FileSpreadsheet size={15} strokeWidth={2} aria-hidden="true" />
                  <span>{dict.settingsExportCsvBtn}</span>
                </motion.button>
              </div>

              {!IS_PLAY_FLAVOR && updateInfo?.hasUpdate && updateInfo.downloadUrl ? (
                <motion.button
                  type="button"
                  className="secondary-action-btn"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => {
                    haptic('tap');
                    if (onOpenUpdateSheet) {
                      onOpenUpdateSheet();
                    }
                  }}
                >
                  <Download size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{dict.updateAvailableLabel(updateInfo.latestVersion)}</span>
                </motion.button>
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

              <a
                href={resolveApiUrl('/privacy')}
                target="_blank"
                rel="noopener noreferrer"
                className="settings-link-row-btn"
                onClick={() => haptic('tap')}
              >
                <span className="settings-link-row-left">
                  <ShieldCheck size={15} strokeWidth={1.9} className="settings-link-icon" aria-hidden="true" />
                  <span className="settings-item-name">{dict.privacyPolicyLink}</span>
                </span>
                <ExternalLink size={15} strokeWidth={1.9} className="settings-link-row-right" aria-hidden="true" />
              </a>

              <div className="settings-spotify-item">
                <div className="settings-row-between settings-switch-row">
                  <div className="settings-text-col settings-notif-label">
                    <span className="settings-item-name settings-tg-title-row">
                      <BarChart3 size={15} strokeWidth={1.9} aria-hidden="true" />
                      <span>{dict.settingsTelemetryLabel}</span>
                    </span>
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
                  <motion.button
                    type="button"
                    className="settings-coral-logout-btn"
                    whileTap={{ scale: 0.97 }}
                    onClick={handleLogoutClick}
                  >
                    <LogOut size={16} strokeWidth={2} aria-hidden="true" />
                    <span>{dict.settingsLogout}</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    className="settings-delete-account-btn"
                    disabled={!isOnline}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => {
                      haptic('warning');
                      onRequestDeleteAccount();
                    }}
                  >
                    <Trash2 size={15} strokeWidth={1.9} aria-hidden="true" />
                    <span>{dict.deleteAccountBtn}</span>
                  </motion.button>
                </div>
              )}

              <p className="settings-version-footer tabular">IncomeCheck v{appVersion}</p>
            </section>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>

    <TelegramBotAuthModal
      open={telegramLinkModalOpen}
      mode="link"
      botUsername={telegramConfig.botUsername}
      dict={dict}
      onLinkSuccess={(link) => {
        onTelegramLinkChanged(link);
        onToast(dict.settingsTelegramLinkedToast, 'success');
      }}
      onError={(msg) => setTelegramError(msg)}
      onClose={() => setTelegramLinkModalOpen(false)}
    />
    </>
  );
}

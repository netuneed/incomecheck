import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import { Network } from '@capacitor/network';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import type { HapticMode, HapticPattern } from '../types/finance';

interface ContactPickerPluginApi {
  pickPhoneContact(): Promise<{ cancelled?: boolean; name?: string; phone?: string }>;
}

interface ExternalBrowserPluginApi {
  openUrl(options: { url: string; fallbackUrl?: string }): Promise<{ opened?: boolean; usedFallback?: boolean }>;
}

interface FileExportPluginApi {
  shareTextFile(options: {
    filename: string;
    mimeType: string;
    content: string;
    title?: string;
  }): Promise<{ shared?: boolean; filename?: string }>;
}

const ContactPickerPlugin = registerPlugin<ContactPickerPluginApi>('ContactPicker');
const ExternalBrowserPlugin = registerPlugin<ExternalBrowserPluginApi>('ExternalBrowser');
const FileExportPlugin = registerPlugin<FileExportPluginApi>('FileExport');

const SERVER_URL_STORAGE_KEY = 'incomecheck_server_url';
const HAPTICS_MODE_STORAGE_KEY = 'incomecheck_haptics_mode_v1';

// NOTE(Stage 3 / production): migrate the mobile Bearer session token
// from WebView storage to Android Keystore / EncryptedSharedPreferences backed
// by native BiometricPrompt.
const NATIVE_SESSION_TOKEN_KEY = 'incomecheck_native_session_token_v1';

export const NOTIFICATION_CHANNEL_ID = 'incomecheck_reminders';
export const NOTIFICATION_SMALL_ICON = 'ic_stat_plus';
export const NOTIFICATION_ICON_COLOR = '#8AB99E';

let channelReady = false;

export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform();
}

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export interface PickedContactResult {
  status: 'picked' | 'cancelled' | 'unsupported' | 'error';
  name?: string;
  phone?: string;
}

/**
 * Launches Android's system ACTION_PICK contact selector for a single phone number
 * WITHOUT requesting the broad READ_CONTACTS permission.
 * UI MUST show the explicit privacy disclaimer BEFORE calling this function.
 */
export async function shareNativeExportFile(options: {
  filename: string;
  mimeType: string;
  content: string;
  title?: string;
}): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await FileExportPlugin.shareTextFile(options);
    return Boolean(res?.shared);
  } catch {
    return false;
  }
}

export async function pickNativePhoneContact(): Promise<PickedContactResult> {
  if (!isNativeAndroid()) {
    return { status: 'unsupported' };
  }
  try {
    const res = await ContactPickerPlugin.pickPhoneContact();
    if (!res || res.cancelled) {
      return { status: 'cancelled' };
    }
    return {
      status: 'picked',
      name: (res.name ?? '').trim(),
      phone: (res.phone ?? '').trim()
    };
  } catch {
    return { status: 'error' };
  }
}

function sanitizeApiBaseUrl(raw: string | undefined | null, allowLoopbackHttp: boolean): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === 'https:') {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
    if (
      allowLoopbackHttp &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === '10.0.2.2' || parsed.hostname === 'localhost')
    ) {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
    return null;
  } catch {
    return null;
  }
}

export function getNativeApiBaseUrl(): string | null {
  if (!isNativePlatform()) return null;

  // Build-time VITE_API_BASE_URL allows loopback HTTP (127.0.0.1 / 10.0.2.2) ONLY when explicitly configured.
  const envUrl = sanitizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL, true);
  if (envUrl) return envUrl;

  // Optional debug fallback stored by user; enforce HTTPS unless running in Vite dev mode.
  try {
    const stored = window.localStorage.getItem(SERVER_URL_STORAGE_KEY);
    return sanitizeApiBaseUrl(stored, import.meta.env.DEV);
  } catch {
    return null;
  }
}

export function resolveApiUrl(path: string): string {
  if (!isNativePlatform()) return path;
  if (/^https?:\/\//i.test(path)) return path;
  const base = getNativeApiBaseUrl();
  if (!base) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export function getNativeSessionToken(): string | null {
  if (!isNativePlatform()) return null;
  try {
    const token = window.localStorage.getItem(NATIVE_SESSION_TOKEN_KEY)?.trim();
    return token && token.length >= 16 ? token : null;
  } catch {
    return null;
  }
}

export function setNativeSessionToken(token: string | null): void {
  if (!isNativePlatform()) return;
  try {
    if (token && token.trim().length >= 16) {
      window.localStorage.setItem(NATIVE_SESSION_TOKEN_KEY, token.trim());
    } else {
      window.localStorage.removeItem(NATIVE_SESSION_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearNativeSessionToken(): void {
  if (!isNativePlatform()) return;
  try {
    window.localStorage.removeItem(NATIVE_SESSION_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function syncNativeStatusBarStyle(theme: 'aura' | 'white' | 'swiss'): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: theme === 'white' ? Style.Light : Style.Dark });
  } catch {
    // ignore if StatusBar plugin unavailable
  }
}

export async function initNativeUi(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: true });
    const currentTheme = document.documentElement.getAttribute('data-theme');
    await StatusBar.setStyle({ style: currentTheme === 'white' ? Style.Light : Style.Dark });
    const info = await StatusBar.getInfo().catch(() => null);
    if (info && typeof info.height === 'number' && info.height > 0) {
      const currentTop = parseFloat(
        document.documentElement.style.getPropertyValue('--native-inset-top') || '0'
      );
      if (!Number.isFinite(currentTop) || currentTop <= 0) {
        document.documentElement.style.setProperty('--native-inset-top', `${Math.round(info.height)}px`);
      }
    }
  } catch {
    // ignore if StatusBar plugin unavailable on current device/web
  }
}

export function hideNativeSplashAfterFirstFrame(): void {
  if (!isNativePlatform()) return;
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      void SplashScreen.hide({ fadeOutDuration: 180 }).catch(() => {
        // ignore splash hide errors
      });
    });
  });
}

// ==================== Haptic Feedback Engine ====================

export function getHapticMode(): HapticMode {
  if (typeof window === 'undefined') return 'strong';
  try {
    const raw = window.localStorage.getItem(HAPTICS_MODE_STORAGE_KEY);
    if (raw === 'off' || raw === 'soft' || raw === 'strong') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'strong';
}

export function setHapticMode(mode: HapticMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HAPTICS_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

function safeWebVibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore unsupported or blocked vibration API calls
  }
}

function runNativeImpact(style: ImpactStyle): void {
  void Haptics.impact({ style }).catch(() => {});
}

function runNativeVibrate(duration: number): void {
  void Haptics.vibrate({ duration }).catch(() => {});
}

function runNativeNotification(type: NotificationType): void {
  void Haptics.notification({ type }).catch(() => {});
}

const WEB_PATTERNS: Record<HapticPattern, { soft: number | number[]; strong: number | number[] }> = {
  tap: { soft: 10, strong: 20 },
  tab: { soft: 8, strong: 16 },
  month: { soft: 12, strong: 24 },
  confirm: { soft: [16, 38, 22], strong: [28, 48, 36] },
  double: { soft: [14, 58, 24], strong: [26, 65, 42] },
  warning: { soft: [20, 44, 20], strong: [34, 50, 34] },
  error: { soft: [24, 42, 24, 42, 28], strong: [40, 48, 40, 48, 48] },
  delete: { soft: [24, 55, 14], strong: [40, 60, 24] }
};

export function haptic(pattern: HapticPattern, modeOverride?: HapticMode): void {
  const mode = modeOverride ?? getHapticMode();
  if (mode === 'off') return;

  if (!isNativePlatform()) {
    safeWebVibrate(WEB_PATTERNS[pattern][mode]);
    return;
  }

  const strong = mode === 'strong';
  switch (pattern) {
    case 'tap':
      if (strong) {
        runNativeImpact(ImpactStyle.Medium);
      } else {
        runNativeVibrate(14);
      }
      break;
    case 'tab':
      if (strong) {
        runNativeImpact(ImpactStyle.Light);
      } else {
        runNativeVibrate(10);
      }
      break;
    case 'month':
      runNativeImpact(strong ? ImpactStyle.Medium : ImpactStyle.Light);
      break;
    case 'confirm':
      if (strong) {
        runNativeImpact(ImpactStyle.Medium);
        window.setTimeout(() => runNativeNotification(NotificationType.Success), 55);
      } else {
        runNativeNotification(NotificationType.Success);
      }
      break;
    case 'double':
      runNativeImpact(strong ? ImpactStyle.Medium : ImpactStyle.Light);
      window.setTimeout(
        () => runNativeImpact(strong ? ImpactStyle.Heavy : ImpactStyle.Medium),
        strong ? 75 : 68
      );
      break;
    case 'warning':
      runNativeNotification(NotificationType.Warning);
      if (strong) {
        window.setTimeout(() => runNativeImpact(ImpactStyle.Medium), 90);
      }
      break;
    case 'error':
      runNativeNotification(NotificationType.Error);
      if (strong) {
        window.setTimeout(() => runNativeImpact(ImpactStyle.Heavy), 90);
      }
      break;
    case 'delete':
      runNativeImpact(strong ? ImpactStyle.Heavy : ImpactStyle.Medium);
      window.setTimeout(
        () => {
          if (strong) {
            runNativeImpact(ImpactStyle.Medium);
          } else {
            runNativeVibrate(16);
          }
        },
        strong ? 85 : 78
      );
      break;
  }
}

export function hapticLight(): void {
  haptic('tap');
}

export function hapticSuccess(): void {
  haptic('confirm');
}

export function hapticError(): void {
  haptic('error');
}

// ==================== Local Notifications Native Bridge ====================

export type LocalNotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export async function ensureNotificationChannel(): Promise<void> {
  if (!isNativeAndroid() || channelReady) return;
  try {
    await LocalNotifications.createChannel({
      id: NOTIFICATION_CHANNEL_ID,
      name: 'IncomeCheck Напоминания',
      description: 'Утренние напоминания о выплатах и расходниках',
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: NOTIFICATION_ICON_COLOR
    });
    channelReady = true;
  } catch {
    // ignore channel creation errors on older/unsupported runtimes
  }
}

export async function getLocalNotificationPermission(): Promise<LocalNotificationPermissionState> {
  if (!isNativePlatform()) {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    return 'prompt';
  }
  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display === 'granted') return 'granted';
    if (status.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

export async function requestLocalNotificationPermission(): Promise<LocalNotificationPermissionState> {
  if (!isNativePlatform()) {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    try {
      const res = await Notification.requestPermission();
      if (res === 'granted') return 'granted';
      if (res === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'unsupported';
    }
  }
  try {
    const status = await LocalNotifications.requestPermissions();
    if (status.display === 'granted') return 'granted';
    if (status.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

export async function cancelPendingLocalNotifications(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel({
        notifications: pending.notifications.map((item) => ({ id: item.id }))
      });
    }
  } catch {
    // ignore cleanup errors
  }
}

export async function scheduleLocalNotificationItems(
  items: LocalNotificationSchema[]
): Promise<boolean> {
  if (!isNativePlatform()) return false;
  try {
    await ensureNotificationChannel();
    await cancelPendingLocalNotifications();
    if (items.length === 0) return true;
    await LocalNotifications.schedule({
      notifications: items.map((item) => ({
        ...item,
        smallIcon: item.smallIcon ?? NOTIFICATION_SMALL_ICON,
        iconColor: item.iconColor ?? NOTIFICATION_ICON_COLOR,
        channelId: item.channelId ?? NOTIFICATION_CHANNEL_ID,
        autoCancel: true
      }))
    });
    return true;
  } catch {
    return false;
  }
}

export async function sendTestLocalNotification(input: {
  title: string;
  body: string;
}): Promise<'scheduled' | 'web_preview' | 'denied' | 'error'> {
  if (!isNativePlatform()) {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(input.title, {
          body: input.body,
          icon: '/icons/icon-192.png'
        });
      } catch {
        // ignore web notification constructor errors
      }
    }
    return 'web_preview';
  }

  try {
    let permission = await getLocalNotificationPermission();
    if (permission !== 'granted') {
      permission = await requestLocalNotificationPermission();
    }
    if (permission !== 'granted') {
      return 'denied';
    }

    await ensureNotificationChannel();
    const fireAt = new Date(Date.now() + 1200);
    await LocalNotifications.schedule({
      notifications: [
        {
          id: 999_001,
          title: input.title,
          body: input.body,
          smallIcon: NOTIFICATION_SMALL_ICON,
          iconColor: NOTIFICATION_ICON_COLOR,
          channelId: NOTIFICATION_CHANNEL_ID,
          autoCancel: true,
          schedule: { at: fireAt, allowWhileIdle: true },
          extra: { source: 'incomecheck', kind: 'test' }
        }
      ]
    });
    return 'scheduled';
  } catch {
    return 'error';
  }
}

// ==================== Hardware Back & Network ====================

/**
 * Registers Android hardware/gesture Back button behavior.
 * Return `true` from `onBack` when handled inside the app (e.g., closing a drawer or
 * returning to Home); return `false` to minimize the app.
 */
export function registerNativeBackHandler(onBack: () => boolean): () => void {
  if (!isNativeAndroid()) return () => {};

  let disposed = false;
  let removeFn: (() => Promise<void>) | null = null;

  void CapApp.addListener('backButton', () => {
    const handled = onBack();
    if (!handled) {
      void CapApp.minimizeApp().catch(() => {
        // ignore
      });
    }
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
      } else {
        removeFn = () => handle.remove();
      }
    })
    .catch(() => {
      // ignore
    });

  return () => {
    disposed = true;
    if (removeFn) {
      void removeFn();
    }
  };
}

export function subscribeNativeNetwork(onChange: (connected: boolean) => void): () => void {
  if (!isNativePlatform()) return () => {};

  let disposed = false;
  let removeFn: (() => Promise<void>) | null = null;

  void Network.getStatus()
    .then((status) => {
      if (!disposed) {
        onChange(status.connected);
      }
    })
    .catch(() => {
      // ignore
    });

  void Network.addListener('networkStatusChange', (status) => {
    if (!disposed) {
      onChange(status.connected);
    }
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
      } else {
        removeFn = () => handle.remove();
      }
    })
    .catch(() => {
      // ignore
    });

  return () => {
    disposed = true;
    if (removeFn) {
      void removeFn();
    }
  };
}

// ==================== External URL, Telegram Bot Deep Link & PKCE ====================

export async function openExternalUrl(rawUrl: string, fallbackUrl?: string): Promise<boolean> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  if (isNativeAndroid()) {
    try {
      await ExternalBrowserPlugin.openUrl({
        url: trimmed,
        ...(fallbackUrl ? { fallbackUrl } : {})
      });
      return true;
    } catch {
      // Fall through to window.open fallback
    }
  }

  const webTarget = fallbackUrl && /^tg:/i.test(trimmed) ? fallbackUrl : trimmed;
  try {
    const win = window.open(webTarget, '_blank', 'noopener,noreferrer');
    if (win) return true;
  } catch {
    // ignore popup errors
  }

  try {
    window.location.href = webTarget;
    return true;
  } catch {
    return false;
  }
}

/**
 * Launches Telegram / AyuGram directly into @botUsername with ?start=auth_<stateToken>.
 * On Android, tries tg://resolve first so third-party Telegram clients (AyuGram) open directly
 * without an intermediate browser hop, falling back cleanly to https://t.me/<bot>?start=...
 */
export async function openTelegramBotDeepLink(
  botUsername: string,
  stateToken: string
): Promise<boolean> {
  const cleanBot = botUsername.trim().replace(/^@+/, '');
  const cleanState = stateToken.trim().toLowerCase();
  const httpsUrl = `https://t.me/${encodeURIComponent(cleanBot)}?start=auth_${cleanState}`;
  if (isNativeAndroid()) {
    const tgUrl = `tg://resolve?domain=${encodeURIComponent(cleanBot)}&start=auth_${cleanState}`;
    return openExternalUrl(tgUrl, httpsUrl);
  }
  return openExternalUrl(httpsUrl);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function generateRandomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function sha256HexBrowser(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await window.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = generateRandomHex(32);
  const challenge = await sha256HexBrowser(verifier);
  return { verifier, challenge };
}

export function getClientDeviceLabel(): string {
  if (isNativeAndroid()) return 'Android · IncomeCheck APK';
  if (typeof navigator === 'undefined') return 'Веб-браузер';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'Android · Браузер';
  if (/iphone|ipad/i.test(ua)) return 'iPhone / iPad · Браузер';
  if (/windows/i.test(ua)) return 'Windows · Браузер';
  if (/macintosh|mac os/i.test(ua)) return 'macOS · Браузер';
  if (/linux/i.test(ua)) return 'Linux · Браузер';
  return 'Веб-браузер';
}

export function subscribeNativeAppResume(onResume: () => void): () => void {
  if (!isNativePlatform()) return () => {};

  let disposed = false;
  let removeFn: (() => Promise<void>) | null = null;

  void CapApp.addListener('appStateChange', (state) => {
    if (!disposed && state.isActive) {
      onResume();
    }
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
      } else {
        removeFn = () => handle.remove();
      }
    })
    .catch(() => {
      // ignore
    });

  return () => {
    disposed = true;
    if (removeFn) {
      void removeFn();
    }
  };
}

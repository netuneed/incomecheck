import { IS_PLAY_FLAVOR } from './appUpdates';
import { getNativeSessionToken, isNativeAndroid, isNativePlatform, resolveApiUrl } from './nativeBridge';

const TELEMETRY_OPT_IN_KEY = 'incomecheck_telemetry_opt_in_v1';
const TELEMETRY_LAST_OPEN_DAY_KEY = 'incomecheck_telemetry_last_open_day_v1';

export type TelemetryEventName =
  | 'app_open'
  | 'entry_created'
  | 'entry_received'
  | 'client_created'
  | 'expense_toggled'
  | 'sync_completed'
  | 'reminder_tested';

export function isTelemetryEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(TELEMETRY_OPT_IN_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function setTelemetryEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TELEMETRY_OPT_IN_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function resolvePlatform(): 'web' | 'android_direct' | 'android_play' {
  if (!isNativeAndroid()) return 'web';
  return IS_PLAY_FLAVOR ? 'android_play' : 'android_direct';
}

export function trackAnonymousEvent(event: TelemetryEventName): void {
  if (!isTelemetryEnabled()) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  if (event === 'app_open') {
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (window.localStorage.getItem(TELEMETRY_LAST_OPEN_DAY_KEY) === today) {
        return;
      }
      window.localStorage.setItem(TELEMETRY_LAST_OPEN_DAY_KEY, today);
    } catch {
      // ignore storage errors
    }
  }

  const native = isNativePlatform();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (native) {
    const token = getNativeSessionToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const appVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.9.4';
  void fetch(resolveApiUrl('/api/telemetry'), {
    method: 'POST',
    credentials: native ? 'omit' : 'include',
    headers,
    body: JSON.stringify({
      event,
      appVersion,
      platform: resolvePlatform()
    })
  }).catch(() => {
    // Strictly fire-and-forget; never interrupt user flow
  });
}

import { resolveApiUrl } from './nativeBridge';
import {
  isNewerVersion,
  shouldPromptForVersion,
  type UpdateVersionCandidate
} from './updateVersion';

export const IS_PLAY_FLAVOR: boolean =
  typeof __BUILD_FLAVOR__ !== 'undefined' && __BUILD_FLAVOR__ === 'play';

const DISMISSED_UPDATE_VERSION_KEY = 'incomecheck_dismissed_update_version_v1';

export type AppUpdateInfo = UpdateVersionCandidate;
export { isNewerVersion };

export function getDismissedUpdateVersion(): string | null {
  if (IS_PLAY_FLAVOR || typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(DISMISSED_UPDATE_VERSION_KEY)?.trim();
    return val || null;
  } catch {
    return null;
  }
}

export function dismissUpdateVersion(version: string): void {
  if (IS_PLAY_FLAVOR || typeof window === 'undefined') return;
  const clean = version.trim().replace(/^v/i, '');
  if (!clean) return;
  try {
    window.localStorage.setItem(DISMISSED_UPDATE_VERSION_KEY, clean);
  } catch {
    // ignore storage errors
  }
}

export function shouldPromptUpdateSheet(
  info: AppUpdateInfo | null,
  dismissedVersion: string | null,
  forceOpen = false
): boolean {
  if (IS_PLAY_FLAVOR) return false;
  return shouldPromptForVersion(info, dismissedVersion, forceOpen);
}

export async function checkForAppUpdate(signal?: AbortSignal): Promise<AppUpdateInfo | null> {
  // Compile-time dead-code elimination for Google Play builds: ZERO update check code ships in play flavor
  if (IS_PLAY_FLAVOR) {
    return null;
  }

  const currentVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.9.8';
  try {
    const res = await fetch(resolveApiUrl('/api/app/version'), {
      method: 'GET',
      credentials: 'omit',
      signal
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      latestVersion?: string;
      downloadUrl?: string | null;
      releaseNotes?: string | null;
    };
    const latestVersion = data.latestVersion?.trim() || currentVersion;
    return {
      latestVersion,
      currentVersion,
      hasUpdate: isNewerVersion(latestVersion, currentVersion),
      downloadUrl: data.downloadUrl ?? null,
      releaseNotes: data.releaseNotes ?? null
    };
  } catch {
    return null;
  }
}

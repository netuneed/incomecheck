import { resolveApiUrl } from './nativeBridge';

export const IS_PLAY_FLAVOR: boolean =
  typeof __BUILD_FLAVOR__ !== 'undefined' && __BUILD_FLAVOR__ === 'play';

export interface AppUpdateInfo {
  latestVersion: string;
  currentVersion: string;
  hasUpdate: boolean;
  downloadUrl: string | null;
  releaseNotes: string | null;
}

function parseSemver(version: string): [number, number, number] {
  const clean = version.trim().replace(/^v/i, '').split('-')[0] ?? '';
  const parts = clean.split('.').map((p) => Number.parseInt(p, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0
  ];
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseSemver(candidate);
  const b = parseSemver(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

export async function checkForAppUpdate(signal?: AbortSignal): Promise<AppUpdateInfo | null> {
  // Compile-time dead-code elimination for Google Play builds: ZERO update check code ships in play flavor
  if (IS_PLAY_FLAVOR) {
    return null;
  }

  const currentVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.8.0';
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

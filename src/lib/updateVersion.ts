export interface UpdateVersionCandidate {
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

export function shouldPromptForVersion(
  info: UpdateVersionCandidate | null,
  dismissedVersion: string | null,
  forceOpen = false
): boolean {
  if (!info || !info.hasUpdate || !info.downloadUrl) return false;
  if (forceOpen) return true;
  if (!dismissedVersion) return true;
  const normLatest = info.latestVersion.trim().replace(/^v/i, '');
  const normDismissed = dismissedVersion.trim().replace(/^v/i, '');
  if (normLatest === normDismissed) return false;
  return isNewerVersion(normLatest, normDismissed);
}

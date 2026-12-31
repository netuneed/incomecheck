import type {
  AuraPaletteId,
  CornersMode,
  CurrencyCode,
  HapticMode,
  LangMode,
  MonoAccentId,
  ResolvedLangMode,
  ThemeId,
  UserPrefs
} from '../types/finance.js';

export const PREFS_STORAGE_KEY = 'incomecheck_prefs_v1';

export const VALID_THEMES: readonly ThemeId[] = ['aura', 'white', 'swiss'] as const;
export const VALID_PALETTES: readonly AuraPaletteId[] = ['multi', 'classic', 'mono'] as const;
export const VALID_MONO_ACCENTS: readonly MonoAccentId[] = [
  'rose',
  'green',
  'cobalt',
  'peach'
] as const;
export const VALID_CORNERS: readonly CornersMode[] = ['squircle', 'round'] as const;
export const VALID_CURRENCIES: readonly CurrencyCode[] = [
  'RUB',
  'USD',
  'EUR',
  'KZT',
  'UAH',
  'GBP'
] as const;

export function normalizeTheme(value: unknown): ThemeId {
  if (value === 'white' || value === 'swiss' || value === 'aura') return value;
  return 'aura';
}

export function normalizeAuraPalette(value: unknown): AuraPaletteId {
  if (value === 'multi' || value === 'classic' || value === 'mono') return value;
  // Legacy v0.9.6 values ('original', 'semantic') upgrade cleanly to default 'multi'
  return 'multi';
}

export function normalizeMonoAccent(value: unknown): MonoAccentId {
  if (value === 'rose' || value === 'green' || value === 'cobalt' || value === 'peach') {
    return value;
  }
  return 'rose';
}

export function normalizeCorners(value: unknown): CornersMode {
  if (value === 'round' || value === 'squircle') return value;
  return 'squircle';
}

export function normalizeLangMode(value: unknown): LangMode {
  if (value === 'auto' || value === 'ru' || value === 'en' || value === 'ru-en') {
    return value;
  }
  // Legacy v0.9.6 'hybrid' maps cleanly to 'ru-en'
  if (value === 'hybrid') return 'ru-en';
  return 'auto';
}

export function resolveLangMode(
  mode: LangMode,
  navigatorLanguage?: string | null
): ResolvedLangMode {
  if (mode === 'ru' || mode === 'en' || mode === 'ru-en') {
    return mode;
  }
  const sysLang = (
    navigatorLanguage ??
    (typeof navigator !== 'undefined' ? navigator.language : 'ru')
  )
    .trim()
    .toLowerCase();
  return sysLang.startsWith('ru') ? 'ru' : 'en';
}

export function normalizeCurrency(
  value: unknown,
  resolvedLang: ResolvedLangMode,
  hasLegacyPrefs = false
): CurrencyCode {
  if (
    value === 'RUB' ||
    value === 'USD' ||
    value === 'EUR' ||
    value === 'KZT' ||
    value === 'UAH' ||
    value === 'GBP'
  ) {
    return value;
  }
  if (hasLegacyPrefs) return 'RUB';
  return resolvedLang === 'en' ? 'USD' : 'RUB';
}

export function normalizeHapticMode(value: unknown, fallback: HapticMode = 'strong'): HapticMode {
  if (value === 'off' || value === 'soft' || value === 'strong') {
    return value;
  }
  return fallback;
}

export function normalizeUserPrefs(
  raw: Record<string, unknown> | null | undefined,
  options?: {
    navigatorLanguage?: string | null;
    storedHaptic?: HapticMode;
  }
): UserPrefs {
  const hasRaw = Boolean(raw && typeof raw === 'object');
  const lang = normalizeLangMode(raw?.lang);
  const resolvedLang = resolveLangMode(lang, options?.navigatorLanguage);
  const haptics = normalizeHapticMode(raw?.haptics, options?.storedHaptic ?? 'strong');

  return {
    theme: normalizeTheme(raw?.theme),
    auraPalette: normalizeAuraPalette(raw?.auraPalette),
    monoAccent: normalizeMonoAccent(raw?.monoAccent),
    corners: normalizeCorners(raw?.corners),
    lang,
    currency: normalizeCurrency(raw?.currency, resolvedLang, hasRaw),
    haptics
  };
}

export function getDocumentThemeColor(theme: ThemeId): string {
  return theme === 'white' ? '#F6F6F3' : '#000000';
}

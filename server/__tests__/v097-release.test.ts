import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DICTIONARIES } from '../../src/i18n/dictionary.js';
import {
  formatDotInputDisplay,
  getDotDisplayNumericEnd,
  mapDisplayIndexToRawIndex,
  mapRawCaretToDisplayIndex
} from '../../src/lib/caretMap.js';
import { DOT_GLYPHS, formatDotAmount, layoutDotMatrix } from '../../src/lib/dotMatrixGlyphs.js';
import {
  ALL_CURRENCY_SYMBOLS_LIST,
  CURRENCIES,
  CURRENCY_SYMBOLS,
  formatMoney,
  getCurrencySymbol
} from '../../src/lib/format.js';
import {
  getDocumentThemeColor,
  normalizeAuraPalette,
  normalizeCorners,
  normalizeCurrency,
  normalizeHapticMode,
  normalizeLangMode,
  normalizeMonoAccent,
  normalizeTheme,
  normalizeUserPrefs,
  resolveLangMode
} from '../../src/lib/preferences.js';
import { filterAndSortWaitingEntries, isWaitingEntryOverdue } from '../../src/lib/waitingFilter.js';
import type { CurrencyCode, EntryItem } from '../../src/types/finance.js';

function makeEntry(overrides: Partial<EntryItem>): EntryItem {
  const amount = overrides.amount ?? 10000;
  return {
    id: overrides.id ?? 'e-1',
    amount,
    paidAmount: overrides.paidAmount ?? 0,
    remainingAmount: overrides.remainingAmount ?? amount,
    status: overrides.status ?? 'pending',
    source: overrides.source ?? 'Проект',
    sender: overrides.sender ?? null,
    clientId: overrides.clientId ?? null,
    hours: overrides.hours ?? null,
    hourlyRate: overrides.hourlyRate ?? null,
    note: overrides.note ?? null,
    createdAt: overrides.createdAt ?? '2026-12-10',
    expectedAt: overrides.expectedAt ?? null,
    receivedAt: overrides.receivedAt ?? null,
    isDue: overrides.isDue ?? false,
    ...overrides
  };
}

test('v0.9.7 formats all 6 currencies consistently with sign, grouping, and zero values', () => {
  const expected: Array<[CurrencyCode, string, string, string, string]> = [
    ['RUB', '₽', '12 500 ₽', '+12 500 ₽', '-3 200 ₽'],
    ['USD', '$', '12 500 $', '+12 500 $', '-3 200 $'],
    ['EUR', '€', '12 500 €', '+12 500 €', '-3 200 €'],
    ['KZT', '₸', '12 500 ₸', '+12 500 ₸', '-3 200 ₸'],
    ['UAH', '₴', '12 500 ₴', '+12 500 ₴', '-3 200 ₴'],
    ['GBP', '£', '12 500 £', '+12 500 £', '-3 200 £']
  ];

  assert.equal(CURRENCIES.length, 6);
  assert.equal(ALL_CURRENCY_SYMBOLS_LIST.length, 6);

  for (const [code, sym, pos, signed, neg] of expected) {
    assert.equal(CURRENCY_SYMBOLS[code], sym);
    assert.equal(getCurrencySymbol(code), sym);
    assert.equal(formatMoney(12500, code), pos);
    assert.equal(formatMoney(12500, code, { signed: true }), signed);
    assert.equal(formatMoney(-3200, code), neg);
    assert.equal(formatMoney(0, code), `0 ${sym}`);
    assert.equal(formatMoney(0, code, { signed: true }), `0 ${sym}`);
  }
});

test('v0.9.7 DotMatrixText has crisp 5x7 glyphs and caret mapping for all 6 currency symbols', () => {
  const symbols = ['₽', '$', '€', '₸', '₴', '£'] as const;

  for (const sym of symbols) {
    const glyph = DOT_GLYPHS[sym];
    assert.ok(glyph, `Missing DOT_GLYPHS entry for ${sym}`);
    assert.equal(glyph.length, 7, `Glyph ${sym} must have 7 rows`);
    for (const row of glyph) {
      assert.equal(row.length, 5, `Glyph ${sym} row must have width 5`);
      assert.match(row, /^[.#]{5}$/, `Glyph ${sym} must only contain . and #`);
    }

    const formatted = formatDotAmount(12500, sym);
    assert.equal(formatted, `+12 500 ${sym}`);

    const layout = layoutDotMatrix(formatted);
    assert.ok(layout.dots.length > 30, `Expected dots for ${formatted}`);
    assert.equal(layout.charBoundaries.length, formatted.length + 1);

    const inputDisplay = formatDotInputDisplay('12500', sym);
    assert.equal(inputDisplay, `12 500 ${sym}`);
    assert.equal(getDotDisplayNumericEnd(inputDisplay), 6);
    assert.equal(mapRawCaretToDisplayIndex('12500', 5, inputDisplay, sym), 6);
    assert.equal(mapDisplayIndexToRawIndex('12500', 8, inputDisplay, sym), 5);
  }
});

test('v0.9.7 language resolution (auto/ru/en/ru-en) and dictionaries behave deterministically', () => {
  assert.equal(normalizeLangMode('auto'), 'auto');
  assert.equal(normalizeLangMode('ru'), 'ru');
  assert.equal(normalizeLangMode('en'), 'en');
  assert.equal(normalizeLangMode('ru-en'), 'ru-en');
  assert.equal(normalizeLangMode('hybrid'), 'ru-en');
  assert.equal(normalizeLangMode('invalid'), 'auto');

  assert.equal(resolveLangMode('auto', 'ru-RU'), 'ru');
  assert.equal(resolveLangMode('auto', 'ru'), 'ru');
  assert.equal(resolveLangMode('auto', 'en-US'), 'en');
  assert.equal(resolveLangMode('auto', 'de-DE'), 'en');
  assert.equal(resolveLangMode('ru', 'en-US'), 'ru');
  assert.equal(resolveLangMode('en', 'ru-RU'), 'en');
  assert.equal(resolveLangMode('ru-en', 'en-US'), 'ru-en');

  const ruDict = DICTIONARIES.ru;
  const enDict = DICTIONARIES.en;
  const ruEnDict = DICTIONARIES['ru-en'];

  assert.equal(ruDict.expensesTitle, 'Расходы');
  assert.equal(ruDict.waitingTitle, 'Ожидается оплата');
  assert.equal(ruDict.addIncomeCta, 'Доход');
  assert.equal(ruDict.netAfterExpensesPrefix, 'Чистыми:');

  assert.equal(enDict.expensesTitle, 'Expenses');
  assert.equal(enDict.waitingTitle, 'Waiting for payment');
  assert.equal(enDict.addIncomeCta, 'Income');
  assert.equal(enDict.netAfterExpensesPrefix, 'Net:');

  assert.equal(ruEnDict.expensesTitle, 'EXPENSES');
  assert.equal(ruEnDict.waitingTitle, 'WAITING FOR PAYMENT');
  assert.equal(ruEnDict.addIncomeCta, 'Income');
  assert.equal(ruEnDict.netAfterExpensesPrefix, 'Чистыми:');
});

test('v0.9.7 WaitingSheet filter/sort/search handles overdue, by_date, ё->е, and amounts across currencies', () => {
  const today = '2026-12-20';
  const entries: EntryItem[] = [
    makeEntry({
      id: 'w-overdue-early',
      sender: 'Артём Соколов',
      amount: 15000,
      remainingAmount: 15000,
      expectedAt: '2026-12-10',
      createdAt: '2026-12-01'
    }),
    makeEntry({
      id: 'w-soon',
      sender: 'Студия Север',
      amount: 8500,
      remainingAmount: 8500,
      expectedAt: '2026-12-22',
      createdAt: '2026-12-12'
    }),
    makeEntry({
      id: 'w-nodate',
      sender: 'Дизайн Бюро',
      amount: 4200,
      remainingAmount: 4200,
      expectedAt: null,
      createdAt: '2026-12-19'
    }),
    makeEntry({
      id: 'w-overdue-late',
      sender: 'Маркетинг Плюс',
      amount: 21000,
      remainingAmount: 21000,
      expectedAt: '2026-12-18',
      createdAt: '2026-12-05'
    })
  ];

  const overdueCount = entries.filter((e) => isWaitingEntryOverdue(e, today)).length;
  assert.equal(overdueCount, 2);

  // Overdue filter returns only expectedAt <= today sorted earliest due first
  const overdueOnly = filterAndSortWaitingEntries(entries, {
    filter: 'overdue',
    query: '',
    today
  });
  assert.deepEqual(
    overdueOnly.map((e) => e.id),
    ['w-overdue-early', 'w-overdue-late']
  );

  // by_date puts entries with expectedAt sorted ascending before undated entries
  const byDate = filterAndSortWaitingEntries(entries, {
    filter: 'by_date',
    query: '',
    today
  });
  assert.deepEqual(
    byDate.map((e) => e.id),
    ['w-overdue-early', 'w-overdue-late', 'w-soon', 'w-nodate']
  );

  // Search with ё->е normalization
  const searchYo = filterAndSortWaitingEntries(entries, {
    filter: 'all',
    query: 'артем',
    today
  });
  assert.deepEqual(
    searchYo.map((e) => e.id),
    ['w-overdue-early']
  );

  // Search by amount with currency symbol
  const searchAmount = filterAndSortWaitingEntries(entries, {
    filter: 'all',
    query: '8 500 $',
    today,
    currency: 'USD'
  });
  assert.deepEqual(
    searchAmount.map((e) => e.id),
    ['w-soon']
  );
});

test('v0.9.7 haptic default is strong and preference normalizers handle themes, palettes, mono, corners & currency', () => {
  const nativeBridgeTs = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/nativeBridge.ts'),
    'utf8'
  );
  assert.ok(
    nativeBridgeTs.includes("return 'strong';"),
    'nativeBridge.ts getHapticMode() must default to strong'
  );

  assert.equal(normalizeHapticMode(undefined), 'strong');
  assert.equal(normalizeHapticMode('soft'), 'soft');
  assert.equal(normalizeHapticMode('off'), 'off');

  assert.equal(normalizeTheme('aura'), 'aura');
  assert.equal(normalizeTheme('white'), 'white');
  assert.equal(normalizeTheme('swiss'), 'swiss');
  assert.equal(normalizeTheme('unknown'), 'aura');

  assert.equal(normalizeAuraPalette('multi'), 'multi');
  assert.equal(normalizeAuraPalette('classic'), 'classic');
  assert.equal(normalizeAuraPalette('mono'), 'mono');
  // Legacy v0.9.6 'original' and removed 'semantic' map cleanly to default 'multi'
  assert.equal(normalizeAuraPalette('original'), 'multi');
  assert.equal(normalizeAuraPalette('semantic'), 'multi');

  assert.equal(normalizeMonoAccent('rose'), 'rose');
  assert.equal(normalizeMonoAccent('green'), 'green');
  assert.equal(normalizeMonoAccent('cobalt'), 'cobalt');
  assert.equal(normalizeMonoAccent('peach'), 'peach');
  assert.equal(normalizeMonoAccent('invalid'), 'rose');

  assert.equal(normalizeCorners('squircle'), 'squircle');
  assert.equal(normalizeCorners('round'), 'round');
  assert.equal(normalizeCorners('weird'), 'squircle');

  assert.equal(normalizeCurrency('USD', 'ru'), 'USD');
  assert.equal(normalizeCurrency(undefined, 'en'), 'USD');
  assert.equal(normalizeCurrency(undefined, 'ru'), 'RUB');
  assert.equal(normalizeCurrency(undefined, 'ru-en'), 'RUB');

  // Fresh user with English browser gets auto->en and USD default, squircle, multi, strong
  const freshEn = normalizeUserPrefs(null, { navigatorLanguage: 'en-US' });
  assert.equal(freshEn.lang, 'auto');
  assert.equal(freshEn.currency, 'USD');
  assert.equal(freshEn.theme, 'aura');
  assert.equal(freshEn.auraPalette, 'multi');
  assert.equal(freshEn.corners, 'squircle');
  assert.equal(freshEn.haptics, 'strong');

  // Existing pre-v0.9.7 user with saved legacy prefs stays on RUB (no silent breaking switch)
  const legacyRu = normalizeUserPrefs(
    { lang: 'ru', theme: 'aura', auraPalette: 'semantic' },
    { navigatorLanguage: 'en-US' }
  );
  assert.equal(legacyRu.auraPalette, 'multi');
  assert.equal(legacyRu.currency, 'RUB');
  assert.equal(legacyRu.corners, 'squircle');
  assert.equal(legacyRu.haptics, 'strong');

  assert.equal(getDocumentThemeColor('white'), '#F6F6F3');
  assert.equal(getDocumentThemeColor('swiss'), '#000000');
  assert.equal(getDocumentThemeColor('aura'), '#000000');
});

test('v0.9.7 static anti-regression checks: no semantic, no extra Hero anims, squircle support, equal pay buttons, smooth details', () => {
  const appCss = fs.readFileSync(path.resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
  const settingsTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/SettingsSheet.tsx'),
    'utf8'
  );
  const heroAuraTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/HeroAura.tsx'),
    'utf8'
  );
  const quickAddTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/QuickAddSheet.tsx'),
    'utf8'
  );
  const partialPayTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PartialPaySheet.tsx'),
    'utf8'
  );
  const waitingSheetTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WaitingSheet.tsx'),
    'utf8'
  );
  const buildGradle = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/build.gradle'),
    'utf8'
  );

  assert.equal(appCss.includes("data-aura-palette='semantic'"), false, 'Semantic CSS palette must be removed');
  assert.equal(settingsTsx.includes("'semantic'"), false, 'Semantic option must be removed from SettingsSheet');
  assert.equal(heroAuraTsx.includes("'aurora'"), false, 'HeroAura must be Waves-only (no aurora)');
  assert.equal(heroAuraTsx.includes("'silk'"), false, 'HeroAura must be Waves-only (no silk)');
  assert.equal(partialPayTsx.includes('is-quiet-delete'), false, 'PartialPaySheet delete button must not use is-quiet-delete');
  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.equal(
    stripComments(quickAddTsx).includes('scrollIntoView'),
    false,
    'QuickAddSheet must not call scrollIntoView on details toggle'
  );
  assert.equal(
    stripComments(partialPayTsx).includes('scrollIntoView'),
    false,
    'PartialPaySheet must not call scrollIntoView on details toggle'
  );
  assert.ok(appCss.includes('@supports (corner-shape: squircle)'), 'app.css must declare native squircle @supports block');
  assert.ok(appCss.includes('corner-shape: superellipse(1.6)'), 'app.css must use superellipse(1.6)');
  assert.ok(appCss.includes('--glow-rim-card:'), 'app.css must declare directional --glow-rim-card token');
  assert.ok(appCss.includes('--glow-rim-cta:'), 'app.css must declare directional --glow-rim-cta token');
  assert.ok(waitingSheetTsx.includes('export function WaitingSheet'), 'WaitingSheet component must exist');
  assert.equal(waitingSheetTsx.includes('shouldScaleBackground'), false, 'WaitingSheet must not use shouldScaleBackground');
  assert.ok(buildGradle.includes('versionCode 16'), 'android/app/build.gradle must have versionCode 16');
  assert.ok(buildGradle.includes('versionName "0.9.7"'), 'android/app/build.gradle must have versionName "0.9.7"');
});

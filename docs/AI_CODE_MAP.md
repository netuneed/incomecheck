# IncomeCheck - Карта кода и анти-туннельные правила

Эта карта обновляется вручную при изменении архитектуры (без хрупких номеров строк). Машинный индекс модулей, экспортов, API-роутов и таблиц БД генерируется командой `npm.cmd run code:index` -> `docs/CODE_INDEX.generated.md`.

## 1. Архитектура и потоки данных

- **Frontend (`src/`)**: React 19 + Vite + TypeScript + Vaul (нижние шторки) + Motion + `lucide-react` + `NumberFlow`.
  - Единый корень состояния: `src/App.tsx`. Управляет сессией, выбранным месяцем, `todayYmd` (автообновляется в полночь), `closeSheetsSignal` (единый диспетчер закрытия шторок), темой (`aura` / `white` / `swiss`), палитрой Aura (`multi` / `classic` / `mono`), моно-акцентом (`rose` / `green` / `cobalt` / `peach`), формой углов (`squircle` / `round`), языком (`auto` / `ru` / `en` / `ru-en`), валютой (`RUB` / `USD` / `EUR` / `KZT` / `UAH` / `GBP`), шторкой `WaitingSheet`, OLED-шторкой обновлений `UpdateSheet` (только `!IS_PLAY_FLAVOR`), офлайн-кэшем и единой нижней кнопкой CTA (`unifiedPrimaryCta`).
  - Стили и токены: `src/styles/app.css` (единый CSS-файл с токенами для `Aura Dark` (`Aura Multi` с бледным приглушенным оранжево-индиго `WAITING` / `Aura Classic` / `Mono` 4 оттенка), `Светлая (White)` (воздушный пастельно-шалфейный зеленый + мятная кнопка `"Пришло"` + угольно-сливовые волны `Waves`) и `Warm Swiss Dark`, направленным глянцевым кантом `--glow-rim-card` / `--glow-rim-cta` поверх `--glow-cta`, нативным `@supports (corner-shape: squircle)` с `superellipse(1.6)`, матовым стеклом вторичных CTA и плотной непрозрачной зеленой кнопкой CTA).
  - Локализация: `src/i18n/dictionary.ts` (`ru` / `en` / `ru-en`, никаких хардкод-строк в компонентах; `auto` разрешается через `src/lib/preferences.ts`).
  - Офлайн-слой: `src/lib/offlineStore.ts` (кэш дашборда и клиентов в `localStorage` / IndexedDB + очередь `outbox` с идемпотентным `clientOpId`).
  - Нативный мост Android/Capacitor: `src/lib/nativeBridge.ts` (виброотдача по умолчанию `'strong'`, контакты, `FileExportPlugin`, локальные уведомления с валютой, автоадаптация `StatusBar` для светлой/темной тем).
  - Анимация фона Hero: `src/components/HeroAura.tsx` (только режим `Waves`, цвета динамически читаются из CSS-токенов `--wave-rgb-*` и реагируют на `theme` / `auraPalette` / `monoAccent`).
- **Backend (`server/`)**: Hono + `node:sqlite` (`WAL`) + Zod.
  - Точка входа: `server/index.ts` (HTTP-сервер, Telegram polling/webhook relay, корректный graceful shutdown по `SIGTERM`/`SIGINT` за `< 2s`).
  - Роуты: `server/app.ts` (авторизация, дашборд, операции, расходники, клиенты с `tags[]`, синк, экспорт JSON/CSV, уведомления, правовые страницы `/privacy`, `/delete-account`, админ-метрики).
  - БД и миграции: `server/db.ts` (схема таблиц + аддитивные миграции `runAdditiveMigrations`, в том числе `clients.tags_json` и поля разовых расходов `expenses.kind`, `expenses.month`, `expenses.expense_date` + индекс `idx_expenses_user_kind_month`).
  - Валидация: `server/validation.ts` (Zod-схемы).
  - Санитайзер контактов и дат: `server/contacts.ts`.
- **Android (`android/`)**: Capacitor wrapper (`direct` APK с фоновым `WorkManager` `UpdateCheckWorker` раз в 8 часов и `UpdateScheduler` строго в `android/app/src/direct/` + чистый `play` AAB с пустой заглушкой `android/app/src/play/java/ru/incomecheck/app/UpdateScheduler.java`, без `work-runtime`, self-update, `REQUEST_INSTALL_PACKAGES` и `READ_CONTACTS`). Нативный экспорт файлов через `FileExportPlugin.java` + `FileProvider`.

## 2. Шкала `z-index` (CSS-токены в `src/styles/app.css`)

| Токен | Значение | Назначение |
| --- | --- | --- |
| `--z-header` | `20` | Шапка экрана и выбор месяца |
| `--z-sidebar` | `40` | Левая панель Desktop (`>= 960px`) |
| `--z-vaul-overlay` | `60` | Подложка основных Vaul-шторок |
| `--z-vaul-content` | `70` | Основные Vaul-шторки (`+ Income`, `Оплата`, `Расходники`, `Ожидается оплата` / `WaitingSheet`, `Календарь`, `Настройки`, `Клиенты`) |
| `--z-cta-dock` | `80` | Единая фиксированная кнопка CTA (`BottomDock`) |
| `--z-bottom-nav` | `85` | Постоянные 5 голых иконок нижней навигации |
| `--z-top-modal-overlay` | `90` | Подложка верхних подтверждений (`ContactDisclaimer`, `DeleteAccount`, `TelegramBotAuth`, `UpdateSheet`) |
| `--z-top-modal-content` | `95` | Контент верхних подтверждений |
| `--z-date-picker` | `110` | Кастомный `OledDatePicker` (поверх любой шторки) |
| `--z-toast` | `120` | `TopToast` (всегда самый верхний слой) |

## 3. Общие утилиты (единые источники правды)

- **Нормализация настроек и миграции**: `src/lib/preferences.ts` (`normalizeTheme`, `normalizeAuraPalette`, `normalizeMonoAccent`, `normalizeCorners`, `normalizeLangMode`, `resolveLangMode`, `normalizeCurrency`, `normalizeHapticMode`, `normalizeUserPrefs`, `getDocumentThemeColor`).
- **Фильтрация и поиск шторки `WaitingSheet`**: `src/lib/waitingFilter.ts` (`filterAndSortWaitingEntries`, `countOverdueWaiting` с поддержкой `all` / `overdue` / `by_date`, нормализации `ё -> е` и поиска по суммам во всех 6 валютах).
- **Форматирование валют и дат**: `src/lib/format.ts` (`CURRENCIES`, `CURRENCY_SYMBOLS`, `getCurrencySymbol`, `formatMoney`, `formatRubles`, `formatShortDate` с годом при отличии от текущего, `clampBillingDay`, `formatBillingDayShort`).
- **Круглоточечный шрифт и каретка**: `src/components/DotMatrixText.tsx` (`DOT_GLYPHS` с глифами `₽ $ € ₸ ₴ £`, `layoutDotMatrix`, `formatDotAmount`, `DotMatrixText`, `DotMatrixAmount`) + `src/lib/caretMap.ts` (`getDotDisplayNumericEnd`, `formatDotInputDisplay`, `mapRawCaretToDisplayIndex`, `mapDisplayIndexToRawIndex`).
- **Санитайзер контактов, Telegram, `tel:`, тегов и поиска (`ё -> е`)**:
  - Frontend: `src/lib/contacts.ts` (`normalizeSearchText`, `normalizeClientKey`, `normalizeTelegramContact`, `sanitizePhone`, `buildTelHref`, `normalizeClientTags`, `findMatchingClientByName`, `getEntryDisplayTitle`).
  - Backend: `server/contacts.ts` (зеркальная реализация + `clampBillingDay`, `resolveEffectiveTodayYmd`).
- **Адаптивный шаг суммы `−` / `+`**: `src/lib/amountStepper.ts` (`getAdaptiveStep`, `stepAmount`: `< 5 000` -> `500`, `>= 5 000` -> `1 000`, `5 000 -> - -> 4 500`, минимум `0`).
- **Общие UI-хелперы**: `src/lib/uiHelpers.ts` (`isPersistentDockOrPortalTarget` для защиты кликов по нижнему бару/календарю при открытых Vaul-шторках, `shareOrCopyReminder` для системного Share с fallback в буфер обмена).

## 4. Хрупкие пары и классы-близнецы

- **Единый диспетчер шторок (`PB-01`)**: переключение вкладок/модалок в `App.tsx` обязано закрывать предыдущую шторку (включая `WaitingSheet`) и инкрементировать `closeSheetsSignal` (чтобы `ClientsView` тоже закрывал внутренние шторки). Все `Drawer.Root` БЕЗ `shouldScaleBackground` (нет `vaul-drawer-wrapper`).
- **Единый фиксированный CTA (`BUG-04`)**: на мобильных (`< 960px`) кнопка `+ Income` и главные кнопки `QuickAddSheet` / `PartialPaySheet` / `ExpensesSheet` / `WaitingSheet` живут в одном слое `BottomDock` (`56px`, отступы `16px` сверху и снизу). На Desktop (`>= 960px`) кнопка рендерится внутри футера модалки. Главная зеленая CTA всегда 100% непрозрачна (`opacity: 1`), включая disabled-состояние.
- **Всегда зеленые шторки денег (`v0.9.7`)**: `+ Income` (`QuickAddSheet`) и `Оплата` (`PartialPaySheet`) всегда используют богатый круговой зеленый Veri-градиент независимо от переключателя `В ожидании <-> Получено`.
- **Умная бегущая строка `PartialPaySheet` (`v0.9.7`)**: однострочная шапка `[Имя + 12px Pencil] | [Дата] | [Trash2] | [X]`, равный фон и `100%` непрозрачность у `Trash2` и `X`; `@property --marquee-left-fade` держит левый край на 100% четким на старте/паузе и плавно включает левое затухание только во время сдвига влево.
- **Плавное раскрытие `"Еще детали"` (`v0.9.7`)**: `.css-grid-collapse-inner` использует flex-колонку без схлопывающихся margin и без `onTransitionEnd -> scrollIntoView`.
- **Офлайн и серверная формула дашборда (`PB-03`, `PB-11`, `v0.9.8`)**: `server/app.ts` и `src/lib/offlineStore.ts` (`recomputeDashboardTotals`) должны одинаково считать `clampBillingDay`, разовые (`kind === 'one_time'` строго за выбранный `month`, авто-оплата, исключение из напоминаний `localReminders.ts`) и ежемесячные расходы, `nextExpense` (в другом месяце от 1-го числа) и `monthsWithEntries` (строго `status = 'received'`).
- **Темы (`PB-08`)**: в `Warm Swiss Dark` и `White` запрещены хардкод-цвета Aura. Все свечения, волны `HeroAura`, спарки (`ClickSpark`) и градиенты идут только через CSS-переменные `:root` / `[data-theme='aura'|'white'|'swiss']` / `[data-aura-palette='multi'|'classic'|'mono']` / `[data-mono-accent='rose'|'green'|'cobalt'|'peach']`.
- **Инвариант UI-тестов (`v070-notifications-version.test.ts`)**: в `src/components/*.tsx` запрещены `<select>` и Unicode-иконки (`×`, `✓`, `→`, `•`, `★` и др.), а каждая `<form>` обязана иметь `noValidate`.
- **Неубиваемость рабочей БД**: локальная `data/incomecheck.db` и серверная БД неприкосновенны. Тесты, Playwright и проверки используют только временную копию через `INCOMECHECK_DB_PATH`.

## 5. Шесть анти-туннельных правил разработки

1. **Перед правкой UI или фичи читай карту и индекс**: открой `docs/AI_CODE_MAP.md` и проверь связанные модули в `docs/CODE_INDEX.generated.md`, чтобы не плодить дубли логики и CSS.
2. **Обновляй обе стороны пары**: правишь расчеты дашборда, теги или санитайзер контактов - проверь одновременно `server/*` и `src/lib/*` (`offlineStore.ts`, `contacts.ts`).
3. **Не хардкодь палитру, валюту и строки**: любой цвет, тень или градиент - только через CSS-токен (`--gradient-*`, `--glow-*`, `--cta-*`, `--wave-*`), любая сумма - через `formatMoney(value, currency)` и `DotMatrixAmount`, любая подпись - через `src/i18n/dictionary.ts` (`ru` / `en` / `ru-en`).
4. **Не ставь шторку поверх шторки на мобильных**: редактирование сущности внутри открытой шторки переключает режим внутри той же шторки (как в `ClientsView`), а поверх шторок разрешены только верхние слои `--z-top-modal-*` и `--z-date-picker`.
5. **Проверяй крайние состояния**: `0` записей, отрицательный остаток после расходников, длинное имя/заметка (`60+` символов), конец месяца (`28/29/30/31`), открытая экранная клавиатура, `prefers-reduced-motion: reduce`, все 6 валют и все темы включая `White` и `Mono`.
6. **После правок прогоняй индекс и матрицу**: `npm.cmd run code:index`, `npm.cmd run test`, `npm.cmd run test:ui-matrix` и визуальный гейт (`asdefender_check_gate` + слепой критик).

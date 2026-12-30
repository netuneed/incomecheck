# IncomeCheck - Карта кода и анти-туннельные правила

Эта карта обновляется вручную при изменении архитектуры (без хрупких номеров строк). Машинный индекс модулей, экспортов, API-роутов и таблиц БД генерируется командой `npm.cmd run code:index` -> `docs/CODE_INDEX.generated.md`.

## 1. Архитектура и потоки данных

- **Frontend (`src/`)**: React 19 + Vite + TypeScript + Vaul (нижние шторки) + Motion + `lucide-react` + `NumberFlow`.
  - Единый корень состояния: `src/App.tsx`. Управляет сессией, выбранным месяцем, `todayYmd` (автообновляется в полночь), `closeSheetsSignal` (единый диспетчер закрытия шторок), темой (`aura` / `swiss`), палитрой Aura (`original` / `semantic`), офлайн-кэшем и единой нижней кнопкой CTA (`unifiedPrimaryCta`).
  - Стили и токены: `src/styles/app.css` (единый CSS-файл со строгими CSS-переменными для `Aura Original`, `Aura Semantic` и `Warm Swiss Dark`).
  - Локализация: `src/i18n/dictionary.ts` (`ru` / `en`, никаких хардкод-строк в компонентах).
  - Офлайн-слой: `src/lib/offlineStore.ts` (кэш дашборда и клиентов в `localStorage` / IndexedDB + очередь `outbox` с идемпотентным `clientOpId`).
  - Нативный мост Android/Capacitor: `src/lib/nativeBridge.ts` (тактильный отклик, контакты, `FileExportPlugin`, локальные уведомления, статус-бар).
- **Backend (`server/`)**: Hono + `node:sqlite` (`WAL`) + Zod.
  - Точка входа: `server/index.ts` (HTTP-сервер, Telegram polling/webhook relay, корректный graceful shutdown по `SIGTERM`/`SIGINT` за `< 2s`).
  - Роуты: `server/app.ts` (авторизация, дашборд, операции, расходники, клиенты с `tags[]`, синк, экспорт JSON/CSV, уведомления, правовые страницы `/privacy`, `/delete-account`, админ-метрики).
  - БД и миграции: `server/db.ts` (схема таблиц + аддитивные миграции `runAdditiveMigrations`, в том числе `clients.tags_json`).
  - Валидация: `server/validation.ts` (Zod-схемы).
  - Санитайзер контактов и дат: `server/contacts.ts`.
- **Android (`android/`)**: Capacitor wrapper (`direct` APK с проверкой обновлений + чистый `play` AAB без self-update, `REQUEST_INSTALL_PACKAGES` и `READ_CONTACTS`). Нативный экспорт файлов через `FileExportPlugin.java` + `FileProvider`.

## 2. Шкала `z-index` (CSS-токены в `src/styles/app.css`)

| Токен | Значение | Назначение |
| --- | --- | --- |
| `--z-header` | `20` | Шапка экрана и выбор месяца |
| `--z-sidebar` | `40` | Левая панель Desktop (`>= 960px`) |
| `--z-vaul-overlay` | `60` | Подложка основных Vaul-шторок |
| `--z-vaul-content` | `70` | Основные Vaul-шторки (`+ Income`, `Оплата`, `Расходники`, `Календарь`, `Настройки`, `Клиенты`) |
| `--z-cta-dock` | `80` | Единая фиксированная кнопка CTA (`BottomDock`) |
| `--z-bottom-nav` | `85` | Постоянные 5 голых иконок нижней навигации |
| `--z-top-modal-overlay` | `90` | Подложка верхних подтверждений (`ContactDisclaimer`, `DeleteAccount`, `TelegramBotAuth`) |
| `--z-top-modal-content` | `95` | Контент верхних подтверждений |
| `--z-date-picker` | `110` | Кастомный `OledDatePicker` (поверх любой шторки) |
| `--z-toast` | `120` | `TopToast` (всегда самый верхний слой) |

## 3. Общие утилиты (единые источники правды)

- **Санитайзер контактов, Telegram, `tel:`, тегов и поиска (`ё -> е`)**:
  - Frontend: `src/lib/contacts.ts` (`normalizeSearchText`, `normalizeClientKey`, `normalizeTelegramContact`, `sanitizePhone`, `buildTelHref`, `normalizeClientTags`, `findMatchingClientByName`, `getEntryDisplayTitle`).
  - Backend: `server/contacts.ts` (зеркальная реализация + `clampBillingDay`, `resolveEffectiveTodayYmd`).
- **Адаптивный шаг суммы `−` / `+`**: `src/lib/amountStepper.ts` (`getAdaptiveStep`, `stepAmount`: `< 5 000 ₽` -> `500 ₽`, `>= 5 000 ₽` -> `1 000 ₽`, `5 000 -> - -> 4 500`, минимум `0`).
- **Общие UI-хелперы**: `src/lib/uiHelpers.ts` (`isPersistentDockOrPortalTarget` для защиты кликов по нижнему бару/календарю при открытых Vaul-шторках, `shareOrCopyReminder` для системного Share с fallback в буфер обмена).
- **Форматирование и даты**: `src/lib/format.ts` (`formatRubles`, `formatShortDate` с годом при отличии от текущего, `clampBillingDay`, `formatBillingDayShort`).

## 4. Хрупкие пары и классы-близнецы

- **Единый диспетчер шторок (`PB-01`)**: переключение вкладок/модалок в `App.tsx` обязано закрывать предыдущую шторку и инкрементировать `closeSheetsSignal` (чтобы `ClientsView` тоже закрывал внутренние шторки). Все `Drawer.Root` БЕЗ `shouldScaleBackground` (нет `vaul-drawer-wrapper`).
- **Единый фиксированный CTA (`BUG-04`)**: на мобильных (`< 960px`) кнопка `+ Income` и главные кнопки `QuickAddSheet` / `PartialPaySheet` / `ExpensesSheet` живут в одном слое `BottomDock` (`56px`, отступы `16px` сверху и снизу). На Desktop (`>= 960px`) кнопка рендерится внутри футера модалки.
- **Офлайн и серверная формула дашборда (`PB-03`, `PB-11`)**: `server/app.ts` и `src/lib/offlineStore.ts` (`recomputeDashboardTotals`) должны одинаково считать `clampBillingDay`, `nextExpense` (в другом месяце от 1-го числа) и `monthsWithEntries` (строго `status = 'received'`).
- **Темы (`PB-08`)**: в `Warm Swiss Dark` запрещены хардкод-цвета Aura (`#8ab99e`, `rgba(138, 185, 158, ...)`). Все свечения, спарки (`ClickSpark`) и градиенты идут только через CSS-переменные `:root` / `[data-theme='aura']` / `[data-aura-palette='semantic']` / `[data-theme='swiss']`.
- **Инвариант UI-тестов (`v070-notifications-version.test.ts`)**: в `src/components/*.tsx` запрещены `<select>` и Unicode-иконки (`×`, `✓`, `→`, `•`, `★` и др.), а каждая `<form>` обязана иметь `noValidate`.
- **Неубиваемость рабочей БД**: локальная `data/incomecheck.db` и серверная БД неприкосновенны. Тесты, Playwright и проверки используют только временную копию через `INCOMECHECK_DB_PATH`.

## 5. Шесть анти-туннельных правил разработки

1. **Перед правкой UI или фичи читай карту и индекс**: открой `docs/AI_CODE_MAP.md` и проверь связанные модули в `docs/CODE_INDEX.generated.md`, чтобы не плодить дубли логики и CSS.
2. **Обновляй обе стороны пары**: правишь расчеты дашборда, теги или санитайзер контактов - проверь одновременно `server/*` и `src/lib/*` (`offlineStore.ts`, `contacts.ts`).
3. **Не хардкодь палитру и строки**: любой цвет, тень или градиент - только через CSS-токен (`--gradient-*`, `--glow-*`, `--cta-*`), любая подпись или ошибка - только через `src/i18n/dictionary.ts` (RU + EN).
4. **Не ставь шторку поверх шторки на мобильных**: редактирование сущности внутри открытой шторки переключает режим внутри той же шторки (как в `ClientsView`), а поверх шторок разрешены только верхние слои `--z-top-modal-*` и `--z-date-picker`.
5. **Проверяй крайние состояния**: `0` записей, отрицательный остаток после расходников, длинное имя/заметка (`60+` символов), конец месяца (`28/29/30/31`), открытая экранная клавиатура, `prefers-reduced-motion: reduce`.
6. **После правок прогоняй индекс и матрицу**: `npm.cmd run code:index`, `npm.cmd run test`, `npm.cmd run test:ui-matrix` и визуальный гейт (`asdefender_check_gate` + слепой критик).

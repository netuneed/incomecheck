# IncomeCheck - Аудит параллельных багов и архитектура процесса разработки (v0.9.5)

Дата аудита: 30.12.2026
Среда проверки:
- Реальное физическое Android-устройство (Android `direct` APK `v0.9.5`, read-only обход экранов без изменения пользовательских данных).
- Живой Playwright (`390x844`, `360x800`, `1440x900`) против локального сервера `v0.9.5` на изолированной временной БД (`INCOMECHECK_DB_PATH`).
- Полная ревизия кода `src/`, `server/`, `android/app/src/main/java/ru/incomecheck/app/MainActivity.java`.
- Боевая БД `data/incomecheck.db` не затрагивалась (SHA256 подтвержден до и после аудита).

8 багов пользователя (`BUG-01..BUG-08` из `docs/BUG_TRIAGE_REPORT.md`) исключены из списка ниже. Ниже собраны **22 параллельных бага**, которые еще не озвучивались.

---

## Часть 1. Параллельные баги (`PB-01` - `PB-22`)

### Сводная таблица

| ID | Приоритет | Экран / слой | Короткая суть | Подтверждение |
|---|---|---|---|---|
| PB-01 | Критично | Клиенты -> Календарь/Настройки | Двойная шторка и сломанный фокус-трэп при тапе по нижнему доку из открытой карточки клиента | Playwright `390x844` + код |
| PB-02 | Критично | Клиенты + Оплата + API | Порча Telegram-ников (`t.me/`, `telegram.me/`, `?query`, `+7...`) и битые ссылки `tel:` / `tel:+` | Playwright + API + код |
| PB-03 | Критично | EXPENSES + Календарь + API | Даты `"30 фев"` / `"31 фев"`, конфликт часовых поясов `UTC vs Local` на границе года, сломанный `nextExpense` в других месяцах | Playwright `390x844` + код |
| PB-04 | Критично | Настройки -> Экспорт (Android) | Ложный тост `"Экспорт готов"` при отказе `navigator.share`: `blob:` ссылка в Android WebView не скачивается | Ревизия кода |
| PB-05 | Критично | Настройки + PIN | 6 мутаций в Настройках молча глотают ошибки; `submitPin` вызывается внутри React updater; выход с PIN без предупреждения об офлайн-очереди | Ревизия кода |
| PB-06 | Критично | Клиенты (`ClientsView`) | Рассинхрон истории чеков клиента (офлайн / смена месяца / устаревший `remoteEntries`) + конфликт двух Vaul Drawer при редактировании на мобилке | Ревизия кода |
| PB-07 | Важно | AuthScreen (Desktop `>= 1024px`) | `TopToast` смещен на `+120px` вправо от центра экрана (`left: 240px` без сайдбара) | Playwright `1440x900` + код |
| PB-08 | Важно | Все экраны (`Warm Swiss Dark`) | Утечки Aura-цветов (`#0e0e13`, зеленое свечение QR-кода, мятные бейджи и `ClickSpark`), низкий контраст `#dc2626` на `#161618` | Playwright `1440x900` & `390x844` + код |
| PB-09 | Важно | История (`HistoryView`) | Переполнение неразрывными строками, поломки поиска (`ё`, `12500000 ₽`), залипание фильтра после пустого месяца, неформатированная ставка | Playwright `390x844` & `1440x900` + код |
| PB-10 | Важно | Вся локализация (`EN` / `RU`) | Дубль бейджа `[Owner] [Owner]`, русские fallback-ошибки/ключи/промпт/уведомления в `EN`, `EXPENSES` в `RU`, хардкод `locales="ru-RU"` | Playwright `1440x900` & `360x800` + код |
| PB-11 | Важно | Календарь + Клиенты | `Календарь` с вкладки `Клиенты` срабатывает вхолостую; точки `monthsWithEntries` горят на пустых месяцах; нет кнопки `"Текущий месяц"` при уходе на другой год | Реальный Galaxy S24 + Playwright |
| PB-12 | Важно | EXPENSES (`ExpensesSheet` / `Card`) | Пустая черная дыра при 0 расходников; нет акцента минуса в `"После расходников"`; шапка `149px` не сжимается при клавиатуре | Реальный Galaxy S24 + Playwright |
| PB-13 | Важно | Mobile shell (`App.tsx`) | Скрытый `DesktopSidebar` тикает `DotMatrixText` shimmer каждые 8.5с на телефоне и дублирует `.dock-add-btn` в DOM | Playwright + код |
| PB-14 | Важно | Клиенты (`ClientsView`) | Кнопка `Из книги` видна на Desktop Web; в офлайне показывается пугающее `"Офлайн: Не удалось загрузить данные..."` | Playwright `1440x900` & `390x844` + код |
| PB-15 | Важно | Клиенты (Mobile detail) | Вложенная серая коробка `.client-info-summary` (нарушение `DESIGN.md`) + заголовок 80 симв. занимает `135px` (5 строк) | Playwright `390x844` + код |
| PB-16 | Важно | Главная (`360px` + большие суммы) | Перенос `WAITING FOR PAYMENT`, обрезка до `"Зарпл..."`, отсутствие `clamp()` у сумм `EXPENSES` и отсутствие года в `formatShortDate` | Playwright `360x800` & `1440x900` + код |
| PB-17 | Полировка | Шторки Vaul + Настройки | Уходящий `Drawer.Overlay` ~500ms перехватывает тапы на Главной + техническое `"Фон Hero (React Bits)"` в UI | Реальный Galaxy S24 + код |
| PB-18 | Полировка | Модалки поверх тостов | `TopToast` (`z-index: 80`) накрывается оверлеем верхних модалок (`z-index: 90`) | Playwright `1440x900` + код |
| PB-19 | Полировка | Клиенты (0 записей) | Строка поиска отображается при 0 клиентов (в `HistoryView` при 0 записей скрыта) | Реальный Galaxy S24 + код |
| PB-20 | Полировка | AuthScreen + HeaderBar | Остались GPU-дорогие анимации `filter: blur(...)` при смене режима входа и месяца | Ревизия кода |
| PB-21 | Полировка | Настройки (`SettingsSheet`) | Сдвиг верстки от ошибок Passkey/Telegram/Notifications + неочищаемый `setTimeout` в `copyText` | Ревизия кода |
| PB-22 | Полировка | EXPENSES (`ExpensesSheet`) | Удаление расходника в 1 тап рядом с `Pencil` без подтверждения (в офлайне нет `Undo`) | Ревизия кода |

---

### Подробный разбор: Критично

#### PB-01. Двойная шторка и сломанный фокус-трэп при тапе по нижнему доку из карточки клиента
- Экран: `Клиенты` -> `Календарь` / `Настройки` (Mobile `< 1024px`).
- Воспроизведение: Открыть вкладку `Клиенты` -> нажать на клиента (откроется нижняя шторка `is-client-detail-sheet`) -> нажать иконку `Календарь` или `Настройки` в нижней панели `persistent-bottom-nav`.
- Наблюдаемый дефект: `CalendarSheet` или `SettingsSheet` открывается поверх незакрытой карточки клиента (`overlayCount = 2`, обе шторки на `z-index: 55`). После закрытия верхней шторки через `Escape` нижняя карточка клиента остается открытой с потерянным фокусом и блокирует клики по экрану.
- Причина в коде: `src/App.tsx:860-868` (`closeAllSheets`) сбрасывает только стейты шторок корневого `App`, но не закрывает локальные `selectedClientId` и `formOpen` внутри `src/components/ClientsView.tsx:101, 111`. При нажатии на `Календарь` или `Настройки` `activeTab` остается `'clients'`, поэтому `ClientsView` не размонтируется.
- Системная тактика починки: Убрать разрозненные булевы флаги шторок по дочерним компонентам. Либо держать единый `activeOverlay` (discriminated union) в `App.tsx`, либо пробрасывать счетчик/сигнал `closeSheetsSignal` во все экраны с локальными шторками, чтобы открытие любой шторки гарантированно закрывало все остальные.

#### PB-02. Порча Telegram-ников и битые `tel:` ссылки при стандартных форматах контактов
- Экран: `Клиенты` (`ClientsView`), `Оплата долга` (`PartialPaySheet`), API `POST/PATCH /api/clients`.
- Воспроизведение:
  1. Сохранить клиента с Telegram `t.me/noprotocol_user`, `https://t.me/slash_user/?start=123`, `https://telegram.me/old_domain_user` или `https://t.me/+79991112233`.
  2. Сохранить клиента с телефоном `---` или `+` и привязать к долгу.
- Наблюдаемый дефект:
  - В БД записываются испорченные ники: `tmenoprotocol_user`, `slash_userstart123`, `httpstelegrammeold_domain_user`, `79991112233` (без `+`). Все кнопки `Telegram` ведут на 404 или чужие аккаунты.
  - В `PartialPaySheet` для телефона `---` отображается кнопка `Позвонить` с пустым `href="tel:"`.
  - В `ClientsView` для телефона `+` отображается кнопка `Позвонить` с битым `href="tel:+"`.
- Причина в коде: Логика санитизации дублирована в 3 разных местах с разными багами:
  - `server/app.ts:465-473` (`sanitizeTelegramHandle`): регулярка `/^https?:\/\/(www\.)?t\.me\//i` не снимает `t.me/` без схемы, `telegram.me/`, суффиксы `/?...` и вырезает `+` из телефонных ссылок, а затем `.replace(/[^a-zA-Z0-9_]/g, '')` склеивает обломки URL в один ник.
  - `src/components/ClientsView.tsx:48-57` (`cleanTelHref`, `cleanTgHandle`): проверяет `digits.length > 0`, что пропускает одиночный `+`; регулярка Telegram также не знает про `t.me/` без схемы и `telegram.me/`.
  - `src/components/PartialPaySheet.tsx:258-263`: `cleanPhoneHref` вообще не проверяет наличие цифр, выдавая `"tel:"`; `cleanTelegramHandle` снимает только одну `@` и не делает `.trim()`.
- Системная тактика починки: Вынести разбор телефона и Telegram в единый общий модуль (или зеркальные функции `normalizeTelegramContact` / `buildTelHref` с общим набором юнит-тестов на оба слоя). Снимать протокол `https?://`, `www.`, `t.me/`, `telegram.me/`, обрезать путь/query после первого `/` или `?`, поддерживать `+<digits>` для телефонных ссылок Telegram, а для `tel:` требовать минимум 3 цифры (`/\d{3,}/`).

#### PB-03. Даты `"30 фев"` / `"31 фев"`, конфликт часовых поясов `UTC vs Local` и сломанный `nextExpense` в других месяцах
- Экран: `EXPENSES` (`ExpensesCard`, `ExpensesSheet`), `Календарь`, `GET /api/dashboard`.
- Воспроизведение:
  1. Создать расходник с `billingDay = 30` или `31`, затем переключить месяц на Февраль (`2026-02`).
  2. Сравнить расчет `today` на границе дня/года (`22:00 UTC` 31 декабря = `01:00 MSK` 1 января).
  3. Открыть прошлый/будущий месяц при просмотре 30 декабря.
- Наблюдаемый дефект:
  - В карточке `EXPENSES` и шторке `ExpensesSheet` отображаются несуществующие даты `"30 фев"` / `"31 фев"`.
  - `server/app.ts:567-573` (`getTodayYmd`) берет время сервера (на VPS это UTC), тогда как `src/lib/format.ts:51-54` берет локальное время телефона. В новогоднюю ночь (00:00-02:59 MSK, а в Сибири 00:00-06:59) клиент запрашивает `2027-01`, а сервер считает `today = 2026-12-31`, ломая статусы `isDue` и расчет ближайшего списания.
  - `server/app.ts:3951-3957` вычисляет `nextExpense` по `currentDay` сегодняшнего дня (`30`) даже при открытии февраля или прошлого месяца, показывая `30 фев` вместо неоплаченного расхода 5-го числа.
  - В `src/App.tsx:188-190` `initialToday` и `currentMonth` вычисляются в теле компонента, но `selectedMonth` и кэш `OledDatePicker` (`OledDatePicker.tsx:101-102`) не обновляются при переходе через полночь, если приложение оставалось открытым в фоне.
  - В офлайне `src/lib/offlineStore.ts:94-105` при переключении на некэшированный месяц клонирует чужой `fallback.nextExpense` без пересчета.
- Причина в коде: `src/lib/format.ts:45-49` (`formatBillingDayShort`), `server/app.ts:567-573, 3951-3957`, `src/lib/offlineStore.ts:94-105`, `src/components/OledDatePicker.tsx:101-102`.
- Системная тактика починки: Ввести `clampBillingDay(billingDay, monthYm)` и использовать его в `formatBillingDayShort`, `server/app.ts` и `localReminders.ts`. Передавать клиентский `today` (YYYY-MM-DD, валидируемый сервером в окне `+-1 день` от UTC) в `/api/dashboard`; для `month !== currentMonth` искать `nextExpense` от `day = 1`; в `offlineStore.ts` прогонять fallback через `recomputeDashboardTotals`; пересчитывать `today` на `visibilitychange`/`appStateChange`.

#### PB-04. Ложный успех экспорта JSON/CSV на Android WebView
- Экран: `Настройки` -> `Экспорт JSON` / `Экспорт CSV` (Android APK).
- Воспроизведение: На Android WebView нажать `Экспорт JSON` или `Экспорт CSV`, когда `navigator.canShare({ files })` недоступен или пользователь закрыл системный диалог Share.
- Наблюдаемый дефект: Код падает в fallback `<a href="blob:..." download=...>.click()`. В Android WebView `blob:` URL не запускает скачивание файла (нет `DownloadListener`, а системный `DownloadManager` не читает `blob:` из WebView). При этом показывается зеленый тост `"Экспорт JSON готов"`, а файла на устройстве нет. Если пользователь нажал "Отмена" в диалоге `navigator.share`, `catch` также проваливается в этот сломанный fallback и рапортует успех.
- Причина в коде: `src/components/SettingsSheet.tsx:480-516` и отсутствие нативной выгрузки в `android/app/src/main/java/ru/incomecheck/app/MainActivity.java`.
- Системная тактика починки: В `catch` вокруг `navigator.share` проверять `err.name === 'AbortError'` и выходить тихо. На Android (`isNativeAndroid()`) реализовать экспорт через нативный плагин/FileProvider (`Intent.ACTION_SEND` или `ACTION_CREATE_DOCUMENT`), а при его отсутствии честно копировать текст в буфер с соответствующим тостом, никогда не имитируя скачивание `blob:` в WebView.

#### PB-05. Молчаливые падения 6 мутаций в Настройках + сайд-эффект в React updater на `PinLockScreen` + тихий выход с офлайн-очередью
- Экран: `Настройки` (`SettingsSheet`), `Экран PIN` (`PinLockScreen`).
- Воспроизведение:
  1. В Настройках при ошибке сервера (429/403/500/сеть) нажать: удалить Passkey, создать/отозвать приглашение, создать/отозвать API-ключ, отозвать ключ Pro.
  2. На `PinLockScreen` нажать `"Выйти из аккаунта"` при наличии несинхронизированных офлайн-записей (`outboxCount > 0`).
  3. На `PinLockScreen` в dev/StrictMode ввести неверный 4-значный PIN.
- Наблюдаемый дефект:
  - 6 обработчиков в Настройках падают как unhandled promise rejection без сообщения пользователю.
  - На `PinLockScreen` выход без предупреждения стирает всю офлайн-очередь (в `SettingsSheet` предупреждение есть).
  - Вызов `submitPin(next)` внутри `setDigits((prev) => ...)` нарушает контракт чистых updater-функций React 19: при двойном вызове updater (StrictMode / concurrent render) списывается 2 попытки за 1 ввод PIN и быстрее срабатывает 30-секундная блокировка.
- Причина в коде: `src/components/SettingsSheet.tsx:444-500, 588-598` (отсутствуют `catch`), `src/components/PinLockScreen.tsx:107-118` (`submitPin` внутри `setDigits`), `src/components/PinLockScreen.tsx:314-319` + `src/App.tsx:1544-1559` (нет `offlinePendingCount`).
- Системная тактика починки: Ввести в `SettingsSheet` единую обертку `runAction` с `try/catch/finally`, `useRef`-локом и показом ошибки в `onToast(..., 'warn')`. В `PinLockScreen` вынести `submitPin` из updater через `digitsRef` (или `useEffect`), а перед выходом с `PinLockScreen` при `outboxCount > 0` требовать подтверждение.

#### PB-06. Рассинхрон истории чеков клиента и конфликт двух Drawer при редактировании на мобилке
- Экран: `Клиенты` (`ClientsView`).
- Воспроизведение:
  1. Открыть клиента с оплаченными чеками за прошлый месяц при выбранном пустом месяце или в офлайне.
  2. Открыть чек клиента, изменить/удалить его и вернуться к клиенту.
  3. На мобильном нажать на карандаш редактирования внутри карточки клиента, а затем закрыть форму редактирования.
- Наблюдаемый дефект:
  - До ответа `GET /api/clients/:id/entries` (и всегда в офлайне) в карточке клиента отображаются чеки только за выбранный в хедере месяц, а потом список скачком подменяется полной кросс-месячной историей. При потере сети или после правки чека устаревший `remoteEntries` для того же `clientId` остается на экране.
  - На мобильном `openEditForm` синхронно делает `setSelectedClientId(null)` и `setFormOpen(true)` в один кадр (два `Drawer.Root` одновременно крутят scroll-lock), а при закрытии формы пользователь не возвращается в карточку клиента.
- Причина в коде: `src/components/ClientsView.tsx:162-177, 235-245, 287-302`.
- Системная тактика починки: Привязать кэш `remoteEntries` к ревизии `dashboard` и явно сбрасывать/обновлять при мутациях; в офлайне показывать короткую метку `"Показаны чеки за выбранный месяц"`. На мобильном переключать режим просмотра/редактирования внутри одной шторки либо возвращать `selectedClientId` при отмене редактирования.

---

### Подробный разбор: Важно

#### PB-07. `TopToast` на Desktop `AuthScreen` смещен на `+120px` вправо от центра
- Экран: `AuthScreen` (Desktop `>= 1024px`).
- Воспроизведение: На Desktop (`1440x900`) на экране входа/регистрации вызвать любой тост (например, сразу после выхода или при отключенном Telegram).
- Наблюдаемый дефект: Форма входа центрирована по `x = 720px`, а верхний тост уезжает на `x = 840px` (`+120px` вправо, подтверждено визуально).
- Причина в коде: `src/styles/app.css:6657-6659` задает `.top-toast-anchor { left: 240px; }` глобально для `@media (min-width: 1024px)`, предполагая наличие сайдбара даже на `AuthScreen`.
- Системная тактика починки: Пробрасывать `hasSidebar` в `TopToast` и вешать `left: 240px` только на `.top-toast-anchor.has-desktop-sidebar`.

#### PB-08. Утечки палитры `Aura Dark` и низкий контраст в теме `Warm Swiss Dark`
- Экран: Все экраны в теме `Warm Swiss Dark` (особенно Desktop модалки, `TelegramBotAuthModal`, `OledDatePicker`, `WaitingListCard`, `ContactPickerDisclaimerSheet`, кнопки с `ClickSpark`).
- Воспроизведение: Включить `Warm Swiss Dark` и открыть Главную, `Клиенты`, `OledDatePicker`, `Настройки`, `Привязать Telegram` (QR).
- Наблюдаемый дефект:
  - Все Desktop-модалки (`is-settings-sheet`, `is-tg-bot-sheet`, `is-contact-disclaimer-sheet`, `is-calendar-sheet`, `is-client-form-sheet`, `is-oled-date-sheet`) имеют холодный синеватый фон `#0e0e13` (Aura) вместо `#000000` / теплого `#141416`.
  - QR-рамка `.tg-qr-frame` светит мятно-зеленым ореолом `rgba(138, 185, 158, 0.16)`.
  - Иконка дисклеймера контактов, плашка обновлений, статус подтверждения Telegram и hover у `OledDatePicker` используют захардкоженные мятно-зеленые RGBA из Aura рядом с оранжевым `#FF5500`.
  - В 6 компонентах `<ClickSpark>` выпускает мятно-золотые искры поверх оранжевых кнопок.
  - В `WAITING FOR PAYMENT` красный текст `"пора проверить"` / `"time to check"` (`#dc2626`) на фоне `#161618` дает контраст `~3.1:1` (ниже WCAG AA `4.5:1`).
- Причина в коде: `src/styles/app.css:395, 5194, 5247, 6149, 6298, 6320, 6932-6970`; `src/components/BottomDock.tsx:48`, `DesktopSidebar.tsx:148`, `ClientsView.tsx:762`, `QuickAddSheet.tsx:833`, `PartialPaySheet.tsx:664, 1068`, `ExpensesSheet.tsx:266`, `WaitingListCard.tsx:175`.
- Системная тактика починки: Запретить буквальные RGBA-акценты вне `:root` и `[data-theme='swiss']` (добавить токены `--surface-dialog-desktop`, `--tint-accent-soft`, `--tint-positive-soft`, `--glow-qr-frame`, поднять `--accent-due` в Swiss до `#f87171`). Для `ClickSpark` завести единый helper `getSparkPalette(theme)` (или читать цвета из CSS-переменных внутри `ClickSpark.tsx`).

#### PB-09. `HistoryView`: переполнение длинных строк, пробелы/ё в поиске, залипание фильтра и удаление в 1 клик
- Экран: `История` (`HistoryView`, Mobile и Desktop).
- Воспроизведение:
  1. Открыть запись с длинным неразрывным комментарием или названием.
  2. Искать `"федор"` при записи `"Фёдор Семёнов"`, либо `"12500000 ₽"` при записи `12 500 000 ₽`.
  3. Ввести несуществующий запрос -> перейти на пустой месяц -> вернуться обратно.
- Наблюдаемый дефект:
  - На мобильном длинная строка раздувает элемент списка до `197px` и дает `rowOverflowX: true`; на Desktop в правой панели `.desktop-entry-note` обрезается правым краем карточки.
  - Поиск `"федор"` возвращает `0` результатов; `"12500000 ₽"` возвращает `0` результатов.
  - После возврата с пустого месяца (где строка поиска скрылась) старый `query` остается активным, показывая пользователю `"Ничего не найдено"` вместо его записей.
  - В списке почасовка рендерится как `3 ч по 15000 ₽` (без пробела разрядов), тогда как справа `3 ч x 15 000 ₽`.
  - На Desktop в правой панели кнопка `Удалить` удаляет запись в 1 клик без подтверждения.
- Причина в коде: `src/components/HistoryView.tsx:43-59, 101, 148, 327`; `src/styles/app.css:1954-1968, 6868`.
- Системная тактика починки: Единая утилита `normalizeSearchText` (`toLowerCase().replace(/ё/g, 'е')`) и нормализация числового запроса (удаление пробелов, `₽`, `+`); сбрасывать `query` при смене `selectedMonth` (или оставлять поиск видимым пока `query !== ''`); добавить `overflow-wrap: anywhere` и `-webkit-line-clamp` для списочных строк (`HistoryView`, `ClientsView`); форматировать `hourlyRate` через `formatRubles`; добавить 2-шаговое подтверждение удаления на Desktop.

#### PB-10. Локализация (`EN` / `RU`): дубль `[Owner] [Owner]`, русские утечки в `EN`, `EXPENSES` в `RU` и хардкод `ru-RU`
- Экран: `Настройки`, все формы, `LocalReminders`, `HeroBalance`, `ExpensesCard`, `WaitingListCard`.
- Воспроизведение: Переключить язык на `English`, создать ключ `Pro 30d`, посмотреть блок аккаунта, вызвать ошибку сети или проверить `RU`-режим в Настройках.
- Наблюдаемый дефект:
  - В `EN` рядом с именем владельца стоят два одинаковых бейджа `[Owner] [Owner]` (`SettingsSheet.tsx:1649-1653`).
  - Ключ `Pro 30d` создается с русским лейблом `"Pro 30 дн."` (`SettingsSheet.tsx:559`); AI-промпт всегда копируется на русском (`SettingsSheet.tsx:521`).
  - Системные уведомления Android (`src/lib/localReminders.ts:207-230`) полностью на русском без учета `dict`.
  - Fallback-ошибки в `src/lib/api.ts:112, 118, 605`, `src/lib/pinCrypto.ts:95, 98`, `SettingsSheet.tsx`, `QuickAddSheet.tsx`, `PartialPaySheet.tsx`, `ClientsView.tsx`, `ExpensesSheet.tsx`, `DeleteAccountSheet.tsx`, `AuthScreen.tsx` захардкожены на русском (плюс русские ответы ошибок из `server/app.ts` / `server/validation.ts`).
  - В чисто русском режиме `RU` строка `notifExpensesLabel` пишет `"Дни списания EXPENSES"` (`dictionary.ts:624`), а в `EN` `offlineSyncedToast(1)` пишет `"Synced 1 offline changes"` (`dictionary.ts:1058`).
  - В `<NumberFlow>` (`HeroBalance.tsx:86, 105`, `ExpensesCard.tsx:78, 103`, `WaitingListCard.tsx:72`) захардкожено `locales="ru-RU"`.
- Причина в коде: Отсутствие правила "никаких строковых литералов UI вне `dictionary.ts`" и отсутствие автоматической проверки `EN`-локали.
- Системная тактика починки: Вынести все fallback-сообщения, лейблы ключей, AI-промпт и шаблоны уведомлений в `dictionary.ts`; не показывать второй бейдж роли, если `planBadgeLabel === roleBadgeLabel`; передавать `dict` в `syncLocalReminders`; добавить простую проверку в тесты на отсутствие кириллицы в `EN`-отрисовке.

#### PB-11. `Календарь`: холостой выбор месяца на вкладке `Клиенты`, ложные точки `monthsWithEntries` и потеря кнопки `"Текущий месяц"`
- Экран: `Календарь` (`CalendarSheet`, `TopMonthMenu`), `Клиенты`.
- Воспроизведение:
  1. Открыть вкладку `Клиенты` -> открыть `Календарь` -> выбрать прошлый месяц.
  2. На аккаунте с 0 поступлений и 1 `pending`-записью в декабре (реальный Galaxy S24!) открыть `Календарь`.
  3. Пролистать год до `2024` при выбранном текущем месяце (`2026-12`).
- Наблюдаемый дефект:
  - Выбор месяца на `Клиенты` закрывает шторку без какого-либо видимого эффекта (`HeaderBar` скрыт, данные не меняются).
  - Точка под `"Дек"` горит, хотя в декабре `0 ₽` поступлений и пустая `История` (`s24_calendar.png` + `s24_history.png`).
  - На пролистанном `2024` году кнопка `"Текущий месяц"` не появляется (`selectedMonth === currentMonth`), приходится кликать стрелки обратно вручную.
- Причина в коде: `src/App.tsx:1805-1820` (`CalendarSheet` на `activeTab === 'clients'` только меняет `selectedMonth`, не переключая вкладку); `server/app.ts:3972-3978` включает `pending`-записи в `monthsWithEntries`; `src/components/TopMonthMenu.tsx:125` проверяет только `selectedMonth !== currentMonth` без `viewYear !== currentYear`.
- Системная тактика починки: При выборе месяца из `CalendarSheet` на вкладке `clients` автоматически переключаться на `'home'`; в `monthsWithEntries` учитывать только `status = 'received'` (или разделять точки поступлений и ожиданий); показывать `"Текущий месяц"` при `selectedMonth !== currentMonth || viewYear !== currentYear`.

#### PB-12. `EXPENSES`: пустая шторка без подсказки, незаметный минус в `"После расходников"` и несжимаемый hero при клавиатуре
- Экран: `EXPENSES` (`ExpensesCard`, `ExpensesSheet`).
- Воспроизведение: Открыть `EXPENSES` при 0 расходников (`s24_expenses_open.png`), открыть месяц с расходниками > дохода (`pw_06`), открыть `+ Добавить расходник` при поднятой клавиатуре (`pw_25`).
- Наблюдаемый дефект:
  - При `0` расходников внутри шторки нет поясняющего `empty-state` (пустой разрыв и резкий край градиента).
  - Отрицательный остаток `-77 400 ₽` отображается тем же белым цветом, что и положительный (легко не заметить минус).
  - При клавиатуре (`.is-keyboard-open`) верхний `expenses-sheet-hero` остается `149px` высотой, занимая треть видимого экрана и прижимая форму создания/редактирования вниз.
- Причина в коде: `src/components/ExpensesSheet.tsx:289-364`, `src/components/ExpensesCard.tsx:100-108`, `src/styles/app.css:2300-2332` (правила `.is-keyboard-open` прописаны только для `.velvet-*`).
- Системная тактика починки: Добавить `empty-state` в `ExpensesSheet`; добавить модификатор `.is-negative` для `afterExpenses < 0` в обеих темах; распространить компактный режим `.is-keyboard-open` на `.is-expenses-sheet` (сжимать или сворачивать `.expenses-sheet-hero`, когда открыта форма + клавиатура).

#### PB-13. Скрытый `DesktopSidebar` тикает `DotMatrixText` shimmer каждые 8.5с на телефонах
- Экран: Все экраны на Mobile (`< 1024px`).
- Воспроизведение: Открыть приложение на экране `< 1024px` и посмотреть DOM (`document.querySelectorAll('.dock-add-btn').length === 2`).
- Наблюдаемый дефект: `DesktopSidebar` скрыт через CSS `display: none`, но остается смонтированным в React-дереве; его `<DotMatrixText text="IncomeCheck" shimmer />` без `paused` каждые 8.5 секунд запускает `setState` и SMIL-анимацию в фоне на телефоне. Аналогично `BottomDock` остается в DOM на Desktop.
- Причина в коде: `src/App.tsx:1577, 1770` и `src/components/DesktopSidebar.tsx:55`.
- Системная тактика починки: Условно монтировать `{isDesktop ? <DesktopSidebar ... paused={anyOverlayOpen} /> : null}` и `{!isDesktop ? <BottomDock ... /> : null}` через уже существующий хук `useIsDesktop()`.

#### PB-14. `ClientsView`: лишняя кнопка `Из книги` на Desktop Web и некорректный офлайн-баннер
- Экран: `Клиенты` (`ClientsView`).
- Воспроизведение: Открыть `Клиенты` на ПК (`1440x900`) и/или переключиться в офлайн.
- Наблюдаемый дефект:
  - Кнопка `Из книги` отображается на Desktop Web (в отличие от `QuickAddSheet` и `PartialPaySheet`, где она спрятана за `nativeAndroid`), открывая бесполезный дисклеймер `"В браузере вводите вручную"`.
  - В офлайне выводится строка `"Офлайн: Не удалось загрузить данные. Проверь соединение с сервером."` прямо над уже загруженным списком клиентов (и дублирует верхний чип `"Офлайн"`).
- Причина в коде: `src/components/ClientsView.tsx:433, 449, 884`.
- Системная тактика починки: Скрывать `Из книги` при `!isNativeAndroid()` (единое правило для всех экранов); завести отдельный спокойный ключ словаря `clientsOfflineHint` (`"Офлайн: создание и правка клиентов доступны при подключении к сети"`).

#### PB-15. Вложенная серая коробка и 5-строчный заголовок в мобильной карточке клиента
- Экран: `Клиенты` -> карточка клиента (Mobile `< 1024px`).
- Воспроизведение: Открыть клиента с длинным именем и заметкой на `390x844`.
- Наблюдаемый дефект: На мобильном `.client-info-summary` рендерится как вложенная серая коробка `rgba(255,255,255,0.045)` (нарушение `DESIGN.md`, на Desktop коробку уже убрали), а имя длиной 80 символов занимает `135px` (5 строк) в нескроллящейся шапке `client-detail-hero`.
- Причина в коде: `src/styles/app.css:5694-5701` (перебито на `transparent` только внутри `@media (min-width: 1024px)` на строке 6876) и отсутствие `line-clamp` / `overflow-wrap: anywhere` на `.client-detail-titles .sheet-title`.
- Системная тактика починки: Сделать `.client-info-summary` плоским на всех брейкпоинтах; ограничить заголовок шапки до 2 строк (с выводом полного имени в начале тела деталей при переполнении).

#### PB-16. `360px` + миллионные суммы + кросс-годовые даты без года
- Экран: `Главная` (`ExpensesCard`, `WaitingListCard`), `Клиенты`.
- Воспроизведение: Просмотреть экран `360x800` с суммами `1 327 400 ₽` / `23 919 801 ₽` и долгами из `2025-12-31` / `2027-01-05`.
- Наблюдаемый дефект: На `360px` заголовок `WAITING FOR PAYMENT` рвется на 2 строки, название в строке долга режется до `"Зарпл..."`, суммы `EXPENSES` не имеют `clamp()` (`27px`/`26px`), а `formatShortDate` скрывает год (`"с 31 дек"` и `"до 5 янв"` неотличимы между 2025, 2026 и 2027).
- Причина в коде: `src/styles/app.css:1436, 1480`; `src/lib/format.ts:36-43`.
- Системная тактика починки: Перевести `.expenses-total` и `.expenses-after-value` на `clamp(20px, 6.2vw, 27px)`; в `formatShortDate` автоматически добавлять год, если год даты отличается от текущего года.

---

### Подробный разбор: Полировка

- **PB-17 (Шторки Vaul + Настройки)**: Уходящий `Drawer.Overlay` ~500ms перехватывает тапы на Главной после закрытия шторки через нижний док (подтверждено на реальном S24), плюс в Настройках торчит техническое название библиотеки `"Фон Hero (React Bits)"` (`src/i18n/dictionary.ts:525, 926`). Тактика: `pointer-events: none` для `.vaul-overlay[data-state='closed']` и `.vaul-content[data-state='closed']`; переименовать в `"Анимация фона"`.
- **PB-18 (`TopToast` vs верхние модалки)**: `TopToast` имеет `z-index: 80` (`src/styles/app.css:2139`), а `.vaul-overlay.is-top-modal` - `z-index: 90` (`src/styles/app.css:5157`), из-за чего тост затеняется и не кликается при открытой модалке QR / DeleteAccount / Disclaimer. Тактика: единая шкала CSS-переменных `--z-*` с `--z-toast: 110`.
- **PB-19 (`ClientsView` при 0 клиентов)**: Поле поиска рендерится на пустом экране (`src/components/ClientsView.tsx:377`, подтверждено на S24), тогда как `HistoryView.tsx:101` скрывает поиск при `0` записей. Тактика: скрывать поиск при `clients.length === 0 && !query`.
- **PB-20 (`AuthScreen` + `BlurText`)**: В `src/components/AuthScreen.tsx:354, 419, 579` и `src/components/BlurText.tsx:22` остались GPU-затратные анимации `filter: blur(...)`. Тактика: заменить на `opacity` + `translateY`.
- **PB-21 (`SettingsSheet` layout shift + таймер)**: Условный рендер `passkeyError` (`:1025`), `telegramError` (`:1100`), `telegramNotifNote` (`:889`), `showAndroidDeniedHint` (`:1005`) дергает высоту секций; `window.setTimeout` в `copyText` (`:389`) не очищается при размонтировании. Тактика: зарезервированные слоты/аккуратная анимация + `useRef` с cleanup.
- **PB-22 (`ExpensesSheet` удаление в 1 тап)**: Кнопка корзины (`src/components/ExpensesSheet.tsx:354`) стоит вплотную (`38px`) к редактированию и удаляет расходник сразу; в офлайне (`src/App.tsx:1251`) `Undo` недоступен. Тактика: двухшаговое подтверждение (как в `ClientsView`) или локальный офлайн-Undo.

---

## Часть 2. Системный анализ: как убрать "туннельное зрение" у нейронок

### Почему агент чинит только то, что озвучил пользователь (4 реальные причины)

1. **"Режим хирурга"**: получая конкретную жалобу ("сломан `+ Income`"), агент открывает ровно один компонент, правит его и проверяет только этот сценарий. О том, что ту же механику используют еще 6 экранов (`ExpensesSheet`, `ClientsView`, `SettingsSheet`, `PartialPaySheet`...), он не вспоминает без внешнего триггера.
2. **Неявные кросс-слойные связки, которых нет в импортах**:
   - `MainActivity.java` (`ime.bottom`) <-> `index.html` (`resizes-content`) <-> `useKeyboardOpen.ts` <-> `Vaul` (`repositionInputs`) <-> `app.css` (`.is-keyboard-open`).
   - `DesktopSidebar` <-> `app.css` (`.top-toast-anchor { left: 240px }`) <-> `AuthScreen` (ломает тост там, где сайдбара нет!).
   - Три независимые копии парсера Telegram в `server/app.ts`, `ClientsView.tsx` и `PartialPaySheet.tsx` не связаны импортами - никакой AST-поиск их вместе не покажет.
3. **Монолитные файлы**: `src/styles/app.css` (7189 строк) и `server/app.ts` (5632 строки) не помещаются в одно чтение. Агент правит токен наверху `app.css` и физически не видит, что на строке 6937 для Desktop жестко прописан `#0e0e13` без `[data-theme='swiss']`.
4. **Отсутствие матричной автопроверки**: у IncomeCheck 2 вьюпорта (`360/390` + `1440`) x 2 темы (`Aura` + `Swiss`) x 3 языка (`hybrid` + `ru` + `en`) x 4 состояния данных (пустой, норма, стресс, офлайн). Руками в каждом чате это неизбежно сокращается до 1-2 скриншотов в `Aura Dark + RU`.

---

### Честное сравнение 3 вариантов

| Критерий | Вариант 1: `ROADMAP.md` (люди) + ручной `docs/AI_CODE_MAP.md` | Вариант 2: Кодовые указатели прямо в `ROADMAP.md` | Вариант 3: Автоиндекс / граф + матричный Playwright smoke + тонкий `docs/AI_CODE_MAP.md` |
|---|---|---|---|
| Читаемость `ROADMAP.md` для владельца | Высокая (трекер остается продуктовым) | Плохая (раздувается в 3-4 раза техдеталями) | Высокая (`ROADMAP.md` чистый) |
| Помощь агенту найти параллельные баги | Средняя (зависит от дисциплины агента) | Низкая (хронология релизов мешает видеть текущие связи) | **Высокая** (матрица дыма в карте + автопрогон ловит регрессии кодом) |
| Риск устаревания номеров строк | Высокий с номерами строк; низкий, если писать имена символов/селекторов | **Критический** (старые версии в Roadmap не обновляются, номера протухают за 2 коммита) | **Минимальный** (индекс перегенерируется скриптом; в карте только символы) |
| Покрытие невидимых связей (CSS, z-index, темы, Android IME) | Хорошее (описаны вручную в "хрупких парах") | Слабое (размазано по разным релизам) | **Максимальное** (тонкая карта хранит хрупкие пары, smoke проверяет их вживую) |
| Цена внедрения | Низкая (30-40 мин) | Низкая, но быстро превращается в техдолг | Средняя (2-3 часа один раз) |
| Цена поддержки на релиз | 5-10 мин (обновить карту вручную) | 15-20 мин + постоянный мусор в трекере | 5-10 мин (`npm run code:index` + поправить smoke при новых экранах) |

#### Честная оценка `graphify` для IncomeCheck
Для кодовой базы на 500+ файлов `graphify` полезен, но в IncomeCheck сейчас около **55 исходных файлов** (TS/TSX/CSS/Java). Запускать тяжелый Python-пайплайн с кластеризацией ради 55 файлов избыточно, и главное - **AST-граф `graphify` слеп к главным источникам наших параллельных багов**: CSS-каскадам (`app.css` 7189 строк), `z-index`, дублям регулярок между клиентом и сервером, теме `Warm Swiss Dark`, языку `EN` и связке `MainActivity.java <-> Vaul`.

Поэтому для IncomeCheck лучшая реализация Варианта 3 - **не тяжелый `graphify` (его стоит отложить до роста >150 файлов)**, а 3 легких инструмента на том же Node.js + Playwright, которые уже стоят в проекте:

---

### Рекомендуемая система (Вариант 3-Light для IncomeCheck)

1. **`ROADMAP.md` остается чисто человеческим** - версии, продуктовые цели, статус релизов. Ноль номеров строк и CSS-классов.
2. **Тонкий ручной `docs/AI_CODE_MAP.md` (~150-200 строк, без номеров строк!)** - архитектурная шпаргалка для любого агента на входе в задачу:
   - карта экранов и владельцев стейта;
   - список **"хрупких пар"** (кросс-слойных зависимостей, невидимых в импортах);
   - список **"классов-близнецов"** (где одна и та же логика/UI повторена в нескольких местах);
   - единая таблица `z-index` и общих CSS-токенов (`Aura` vs `Swiss`);
   - **"матрица побочного дыма"**: таблица "если правишь модуль X -> обязательно проверь Y, Z".
3. **Автогенерируемый индекс `docs/CODE_INDEX.generated.md` (1 команда `npm run code:index`)**:
   - Простой 100-строчный Node-скрипт `scripts/gen-code-index.mjs` за `<1 сек` без LLM сканирует `src/`, `server/`, `android/` и выгружает свежий индекс: все API-роуты `server/app.ts` с актуальными строками, все компоненты и их пропсы, все секции и `z-index` из `app.css`, все `Drawer.Root` и все места с `data-theme='swiss'`. Перегенерируется перед каждым релизом или по запросу - никогда не врет.
4. **Сквозной матричный Playwright smoke (`npm run test:ui-matrix`) на временной БД**:
   - Один скрипт (по образцу нашего QA-прогона выше), который за 25-35 секунд прогоняет:
     - `360x800` + `390x844` + `1440x900`;
     - `Aura Dark` + `Warm Swiss Dark`;
     - `RU/Hybrid` + `EN`;
     - пустой аккаунт (0 записей) + стресс-данные (`12 500 000 ₽`, `billingDay: 31` на феврале, отрицательный остаток, 80-симв. имя, неразрывная заметка, форматы Telegram/телефона, офлайн->онлайн).
   - Ассертит жесткие инварианты автоматически: 0 `console.error`/`pageerror`, 0 горизонтального overflow, 0 двойных оверлеев Vaul, 0 кириллицы в `EN`-DOM (кроме пользовательских данных), 0 Aura-зеленых `rgba(138, 185, 158...)` в `Warm Swiss Dark`, 0 `href="tel:"` / `href="tel:+"`, корректный центр `TopToast` на `AuthScreen`, кликабельность `OledDatePicker` внутри `Vaul`.
5. **Короткий "Протокол системного фикса" в `AGENTS.md` (после утверждения пользователем)**:
   - Перед правкой любого бага прочитать `docs/AI_CODE_MAP.md`.
   - Сначала найти все **"классы-близнецы"** и решить, выносится ли фикс в общий helper/токен вместо костыля в одном файле.
   - Перед закрытием прогнать `npm run test:ui-matrix` (плюс `as-defender` и `visual-acceptance-gate`).

---

### Готовый шаблон `docs/AI_CODE_MAP.md` под IncomeCheck

Ниже готовый каркас, который можно сразу положить в `docs/AI_CODE_MAP.md` после одобрения пользователя (намеренно без хрупких номеров строк - привязка только к файлам, символам и CSS-селекторам):

```markdown
# IncomeCheck - AI Code Map (карта связей для агентов)

> Правило: номера строк сюда НЕ писать (для актуальных строк запускай `npm run code:index` -> `docs/CODE_INDEX.generated.md`).
> Перед любой правкой бага проверь разделы "Классы-близнецы" и "Матрица побочного дыма".

## 1. Карта модулей и владельцы состояния
- Root Shell & State: `src/App.tsx` (`authUser`, `dashboard`, `selectedMonth`, `activeTab`, корневые шторки, `busyEntryIds`/`busyExpenseIds`, offline outbox).
- Навигация:
  - Mobile (`< 1024px`): `src/components/BottomDock.tsx` + `src/components/HeaderBar.tsx` + `src/components/TopMonthMenu.tsx`
  - Desktop (`>= 1024px`): `src/components/DesktopSidebar.tsx` + split-view в `HistoryView.tsx` и `ClientsView.tsx`
  - ВАЖНО: брейкпоинт `1024px` задан в двух местах: `src/lib/useIsDesktop.ts` и `@media (min-width: 1024px)` в `src/styles/app.css`.
- Экраны и шторки:
  - Главная: `HeroBalance`, `HeroAura`, `ExpensesCard`, `WaitingListCard`
  - История: `HistoryView` (локальные `query`, `selectedId`)
  - Клиенты: `ClientsView` (локальные `selectedClientId`, `formOpen`, `remoteEntries` - ОБЯЗАТЕЛЬНО синхронизировать закрытие с `App.tsx`)
  - Формы-шторки: `QuickAddSheet`, `PartialPaySheet`, `ExpensesSheet`, `CalendarSheet`, `SettingsSheet`, `DeleteAccountSheet`, `ContactPickerDisclaimerSheet`, `TelegramBotAuthModal`
  - Блокировка и вход: `AuthScreen`, `PinLockScreen`
- Клиентские слои: `src/lib/api.ts`, `offlineStore.ts`, `format.ts`, `localReminders.ts`, `nativeBridge.ts`, `androidBackStack.ts`, `pinCrypto.ts`, `useKeyboardOpen.ts`, `src/i18n/dictionary.ts`.
- Сервер: `server/app.ts` (все маршруты), `db.ts` (схема/миграции), `validation.ts` (Zod), `auth.ts`, `config.ts`, `publicPages.ts` (`/privacy`, `/delete-account`), `reconcile.ts`, `telegramBot.ts`.
- Android: `android/app/src/main/java/ru/incomecheck/app/MainActivity.java` (edge-to-edge + IME), `ContactPickerPlugin.java`, `ExternalBrowserPlugin.java`.

## 2. Хрупкие пары (связки, которых нет в импортах)
1. **Клавиатура Android (IME)**: `MainActivity.java` (`ime.bottom` padding + `incomecheck:ime`) <-> `index.html` (`interactive-widget=resizes-content`) <-> `useKeyboardOpen.ts` <-> все `Drawer.Root` (`repositionInputs={false}`) <-> `app.css` (`.is-keyboard-open` на `.is-velvet-sheet`, `.is-expenses-sheet`, `.is-contact-disclaimer-sheet`).
2. **Кнопка Назад (Android)**: `App.tsx` (`registerNativeBackHandler`) <-> `androidBackStack.ts` (`useAndroidBack`) <-> все вложенные модалки (`OledDatePicker`, `TelegramBotAuthModal`, `ClientsView` drawers, `SettingsSheet` time menu, `AuthScreen` lang menu).
3. **Наложение слоев (единая шкала `z-index` в `app.css`)**:
   - `desktop-sidebar`: `40`
   - `vaul-overlay` / `vaul-content`: `50` / `55`
   - `top-dropdown-layer` (`TopMonthMenu`): `65`
   - `persistent-bottom-nav` (5 иконок поверх шторок): `70`
   - `vaul-overlay.is-top-modal` / `is-contact-disclaimer-sheet` / `is-tg-bot-sheet`: `90` / `95`
   - `oled-date-portal-layer`: `98` (портал в `document.body`, требует `pointer-events: auto` и пропуск в `isPersistentNavTarget` у родительского Drawer!)
   - `top-toast-anchor`: должен быть ВЫШЕ `is-top-modal` (`>= 105`) и учитывать наличие `.desktop-sidebar`!
4. **Темы `Aura Dark` <-> `Warm Swiss Dark`**:
   - В `app.css` запрещены сырые цвета Aura (`#8ab99e`, `#0e0e13`, `rgba(138, 185, 158, ...)`) вне блоков `:root` / `[data-theme='aura']` и `[data-theme='swiss']`.
   - `ClickSpark` и `HeroAura` принимают цвета из JS -> проверять обе темы при любой правке.
5. **Время и часовые пояса**: `server/app.ts` (`getTodayYmd`, `/api/dashboard`, `nextExpense`) <-> `src/lib/format.ts` (`getTodayYmd`, `formatBillingDayShort`, `formatShortDate`) <-> `offlineStore.ts` <-> `localReminders.ts`.
6. **Офлайн-очередь <-> Бэкенд**: `src/lib/offlineStore.ts` (`applyOfflineOpToDashboard`) <-> `server/app.ts` (`/api/sync/batch`, `Idempotency-Key`, `sync_receipts`). Любое изменение формулы/полей записи требует синхронной правки обоих файлов!
7. **Сборки `direct` vs `play`**: `VITE_BUILD_FLAVOR` (`vite.config.ts`) <-> `src/lib/appUpdates.ts` (`IS_PLAY_FLAVOR`) <-> `SettingsSheet.tsx` + `App.tsx` (в `play` скрыты лицензии, апдейтер и внешние ссылки).

## 3. Классы-близнецы (где логика дублируется - чинить сразу везде!)
- **Шторки `Drawer.Root`**: `QuickAddSheet`, `PartialPaySheet`, `ExpensesSheet`, `CalendarSheet`, `SettingsSheet`, `ClientsView` (x2), `DeleteAccountSheet`, `ContactPickerDisclaimerSheet`, `TelegramBotAuthModal`.
- **Нормализация телефона и Telegram**: `server/app.ts` (`sanitizeTelegramHandle`, `sanitizePhone`), `ClientsView.tsx` (`cleanTelHref`, `cleanTgHandle`), `PartialPaySheet.tsx` (`cleanPhoneHref`, `cleanTelegramHandle`).
- **Отображаемое имя записи (`sender` vs `source`)**: `WaitingListCard.tsx`, `PartialPaySheet.tsx`, `HistoryView.tsx`, `ClientsView.tsx`, `App.tsx` (`entryToastLabel`), `localReminders.ts`.
- **Суммы и `<NumberFlow>` / `DotMatrixAmount`**: `HeroBalance`, `ExpensesCard`, `WaitingListCard`, `HistoryView`, `QuickAddSheet`, `PartialPaySheet`, `ExpensesSheet`.
- **Подтверждение удаления и `useRef`-блокировки сабмита**: `QuickAddSheet`, `PartialPaySheet`, `ExpensesSheet`, `ClientsView`, `HistoryView` (desktop), `SettingsSheet`, `DeleteAccountSheet`.
- **Кнопка `Из книги` (`isNativeAndroid`)**: `ClientsView`, `QuickAddSheet`, `PartialPaySheet`, `ContactPickerDisclaimerSheet`.

## 4. Матрица побочного дыма (что перепроверить после правки)

| Если правил... | Обязательно перепроверь рядом |
|---|---|
| `app.css` (цвета, фоны, тени, модалки) | `Warm Swiss Dark` + Desktop `1440x900` + `Mobile 360px` + `QR-модалка` + `OledDatePicker` |
| Любой `Drawer.Root` или `BottomDock` | `ClientsView` detail -> `Calendar`/`Settings` (нет двойной шторки), кнопка Back Android, `OledDatePicker` внутри Vaul |
| `MainActivity.java` / `useKeyboardOpen` | Клавиатура в `QuickAddSheet`, `PartialPaySheet`, `ExpensesSheet`, `DeleteAccountSheet`, `ClientsView` form |
| `format.ts` / даты / `/api/dashboard` | `30-31 дек -> 1 янв`, `billingDay=31` на феврале, прошлый/будущий месяц, `offlineStore.ts`, `localReminders.ts` |
| `dictionary.ts` или любые тексты UI | Переключение `RU <-> EN/RU <-> EN`, поиск длинных кнопок на `360px`, отсутствие русских fallback-ошибок в `EN` |
| `ClientsView` / `PartialPaySheet` / контакты | Форматы `@user`, `t.me/user`, `https://t.me/user/`, `telegram.me/user`, `t.me/+7...`, телефоны `---` / `+` / пустой |
| `AuthScreen` / `PinLockScreen` / `TopToast` | Desktop `1440x900` без сайдбара (`TopToast` по центру), `PinLockScreen` с офлайн-очередью, `DeleteAccountSheet` |
| Любой API-маршрут записи/расхода | `offlineStore.ts` (`applyOfflineOpToDashboard`) + `server/app.ts` (`/api/sync/batch`) + `Idempotency-Key` |
```

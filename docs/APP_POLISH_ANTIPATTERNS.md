# Антипаттерны полировки мобильных (Android / Capacitor / PWA) и десктопных веб-приложений

Практическая база системных, визуальных и инженерных огрехов, которые обычно проскакивают мимо базового тестирования и сразу выдают "сырой WebView" или шаблонную верстку. Документ состоит из трех частей:

1. Универсальный справочник проблем (WebView / браузер, интерактив и код, производительность и батарея).
2. Предметный аудит текущего кода IncomeCheck с точными файлами, строками и приоритетами.
3. Три варианта замены тонкой обводки активного поля ввода под стиль pure OLED `#000000` (Veri + Spotify DNA) с сохранением доступности и совместимости с `as-defender`.

---

## Часть 1. Практическая база проблем и антипаттернов

### 1.1. Утечки системного браузера и WebView

#### 1. Заливка автозаполнения `:-webkit-autofill` поверх темной темы
- **Симптом.** Когда Samsung Pass, Google Password Manager, Bitwarden или Chrome подставляют логин и пароль, поле на черном OLED `#000000` внезапно заливается светло-голубым (`rgb(232, 240, 254)`) или бледно-желтым прямоугольником с черным текстом (иногда белый текст становится вообще нечитаемым).
- **Почему происходит.** Движок Blink/WebKit применяет встроенное правило `input:-webkit-autofill` с флагом `!important` в user-agent stylesheet. Обычный `background-color` его не перебивает.
- **Как лечить.** Перекрыть внутренний фон широкой внутренней тенью, задать `-webkit-text-fill-color`, `caret-color` и длинный `transition-delay` на `background-color`:
  ```css
  input:-webkit-autofill,
  input:-webkit-autofill:hover,
  input:-webkit-autofill:focus {
    -webkit-text-fill-color: var(--ink-primary);
    caret-color: var(--cta-primary-bg);
    -webkit-box-shadow: 0 0 0 1000px #121215 inset;
    box-shadow: 0 0 0 1000px #121215 inset;
    transition: background-color 99999s ease-in-out 0s;
  }
  ```
  Для полупрозрачных полей поверх цветного градиента `inset`-заливка должна быть непрозрачной темной (например `#101613`), иначе проступит цвет автозаполнения.

#### 2. Тонкая 1px/2px обводка при тапе на поле ввода (`:focus-visible` ловушка)
- **Симптом.** Пользователь касается поля ввода пальцем на телефоне или кликает мышью на ПК - вокруг поля появляется резкая системная рамка `outline` (а иногда сразу две рамки: `outline` + `box-shadow: 0 0 0 2px`).
- **Почему происходит.** По спецификации Selectors Level 4 псевдокласс `:focus-visible` для текстовых `<input>` и `<textarea>` срабатывает **всегда**, даже при клике мышью и касании пальцем, а не только при нажатии `Tab`. Если в базовых стилях написано `input:focus-visible { outline: 2px solid ... }`, рамка будет гореть на каждом тапе.
- **Как лечить.** Разделять кнопки/ссылки (где `:focus-visible` действительно срабатывает только с клавиатуры) и текстовые поля. Для текстовых полей снимать системный `outline` и давать фирменный отклик без рамки, а внешний клавиатурный маркер включать только при реальной навигации через `Tab` (подробно в Части 3).

#### 3. Системные всплывашки валидации ("Please fill in this field.")
- **Симптом.** При отправке пустого `required`-поля браузер или Android WebView рисует системный пузырь с оранжевым восклицательным знаком и текстом на языке ОС (часто на английском поверх русского интерфейса).
- **Почему происходит.** Браузерная HTML5 Constraint Validation работает по умолчанию на любой `<form>` без атрибута `noValidate`.
- **Как лечить.** Ставить `noValidate` на каждую `<form>`, проверять поля в коде и выводить ошибки в заранее зарезервированный слот фиксированной минимальной высоты.

#### 4. Нативные `<input type="date">`, `<input type="time">`, `<select>`, `<input type="number">`
- **Симптом.**
  - `<input type="date">` на Android открывает системный OEM-календарь (Samsung OneUI / MIUI / Material 2 с чужими синими или светлыми кнопками), а на Windows рисует чужую системную иконку календаря (`::-webkit-calendar-picker-indicator`).
  - `<select>` открывает системный выпадающий список с белыми или серыми строками и чужой галочкой.
  - `<input type="number">` на ПК при наведении/фокусе показывает серые стрелки вверх/вниз (`::-webkit-inner-spin-button`) и прокручивает значение колесиком мыши при скролле страницы!
  - Нативный `<input type="checkbox">` без кастомизации и `accent-color` выглядит как чужой синий квадрат с дефолтной квадратной обводкой при фокусе.
- **Как лечить.** Заменять `<select>` и критичные пикеры даты/времени на собственные OLED-сетки/шторки; для числовых полей использовать `type="text" inputMode="decimal"` (или скрывать спиннеры `::-webkit-inner-spin-button { -webkit-appearance: none; }` + `appearance: textfield;` и глушить `wheel` на фокусе).

#### 5. Белый фон overscroll, Android stretch-эффект и случайный Pull-to-Refresh
- **Симптом.** При перетягивании списка на iOS/macOS проглядывает белый или серый фон окна; в Android Chrome PWA свайп вниз перезагружает всю страницу и стирает открытую форму; в Android 12+ WebView системный stretch-overscroll растягивает весь экран вместе с фиксированной нижней панелью.
- **Почему происходит.** На `html, body` не задан `overscroll-behavior: none`, а в Android `MainActivity` у `WebView` по умолчанию включен `OVER_SCROLL_ALWAYS`.
- **Как лечить.** В CSS прописать `html, body { overscroll-behavior: none; background-color: #000000; }`, а в `MainActivity.java` установить `webView.setOverScrollMode(View.OVER_SCROLL_NEVER);`.

#### 6. Скроллбары на Windows Desktop и "немые" скролл-списки
- **Симптом.** Две противоположные крайности:
  1. На Windows Chromium любой контейнер с `overflow: auto` без стилизации рисует светло-серый 17px скроллбар поверх черного интерфейса и сдвигает ширину верстки на 17px при появлении.
  2. Глобальное `scrollbar-width: none` полностью прячет полосу прокрутки на длинных списках на ПК (настройки, история, клиенты), а горизонтальные ряды чипов с `overflow-x: auto; scrollbar-width: none` вообще невозможно удобно крутить обычной мышкой без `Shift`.
- **Как лечить.** На тач-устройствах (`@media (pointer: coarse)`) скрывать скроллбары полностью. На ПК (`@media (hover: hover) and (pointer: fine)`) задавать единый тонкий полупрозрачный темный скроллбар (`scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.16) transparent;`), а горизонтальным чипам на ПК давать перенос (`flex-wrap: wrap`) или кнопки-стрелки/wheel-перевод.

#### 7. Случайное выделение текста, системное контекстное меню и 300ms задержка тапа
- **Симптом.** Долгое нажатие на кнопку-ссылку `<a>` ("Позвонить", "Telegram", "Политика"), заголовок карточки или QR-код в Android WebView выделяет случайное слово и поднимает системное меню ("Копировать адрес ссылки / Открыть в браузере / Поделиться").
- **Почему происходит.** `user-select: none` и `-webkit-touch-callout: none` часто вешают только на `<button>`, забывая про `<a>`, `<img>`, `<svg>` и декоративные заголовки. Также при отсутствии `touch-action: manipulation` на кликабельных элементах мобильный браузер может трактовать быстрый двойной тап как зум страницы.
- **Как лечить.** Инвертировать стратегию: для UI-оболочки (`body`, `a`, `button`, `svg`, `img`, заголовки, доки) задать `user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;` и `touch-action: manipulation;` на всех интерактивах, а `user-select: text` включать точечно на инпутах, суммах, заметках и кодах. Картинкам и QR добавлять `draggable={false}`.

#### 8. Автозум на iOS Safari при `font-size < 16px`
- **Симптом.** При тапе на поле ввода с `font-size: 14px` или `15px` iOS Safari / PWA принудительно увеличивает масштаб страницы и не возвращает его после закрытия клавиатуры - пользователь остается в "приближенном" интерфейсе.
- **Почему происходит.** Встроенная эвристика доступности WebKit срабатывает для любого `<input>`, `<textarea>`, `<select>` с вычисленным размером шрифта меньше `16px`.
- **Как лечить.** Ставить `font-size: 16px` на всех текстовых полях ввода на мобильных экранах (или как минимум `@media (max-width: 1023px)`). Отключать зум через `maximum-scale=1, user-scalable=no` плохо для доступности и в новых iOS все равно игнорируется.

#### 9. Синий/серый tap-highlight и залипающий `:hover` на тачскринах
- **Симптом.** При тапе по элементу мигает синий прямоугольник; после тапа на карточку, чип или клавишу PIN на телефоне состояние `:hover` остается "прилипшим" до следующего касания в другое место. На PIN-клавиатуре это дополнительно раскрывает последнюю нажатую цифру тому, кто смотрит со стороны.
- **Почему происходит.** Мобильные браузеры эмулируют `:hover` после `touchend` для совместимости со старыми сайтами.
- **Как лечить.** Задать `-webkit-tap-highlight-color: transparent;` глобально, а ВСЕ правила `:hover` оборачивать в `@media (hover: hover) and (pointer: fine) { ... }`. Для касаний использовать `:active` и собственный ripple/scale-отклик.

#### 10. Резкие обрывы краев прокрутки, чужой `caret-color` и `::selection`
- **Симптом.** Строки списка при скролле обрубаются "ножом" об край контейнера; курсор ввода и выделение текста выбиваются ярко-синим дефолтом браузера.
- **Как лечить.** Прокручиваемым спискам давать мягкую CSS-маску `mask-image: linear-gradient(...)`; на `:root` задавать `caret-color: var(--cta-primary-bg)` и стилизовать `::selection` под палитру темы.

---

### 1.2. Интерактивные и кодовые провалы

#### 1. Двойная отправка форм и дубли платежей
- **Симптом.** При плохом интернете или нервном двойном тапе / двойном нажатии `Enter` создаются две одинаковые записи дохода, два расхода или дважды засчитывается частичная оплата долга.
- **Почему происходит.**
  1. Блокировка через `useState(true)` срабатывает асинхронно (после следующего рендера React). Два события внутри одного кадра успевают оба пройти проверку, особенно если внутри `onSubmit` нет раннего `return`.
  2. Сетевой таймаут на клиенте (например 10 с) не означает, что сервер не выполнил запрос. Если при таймауте клиент кладет повторную операцию в офлайн-очередь без единого `Idempotency-Key`, сервер применит частичную оплату дважды.
  3. Один скалярный `busyId: string | null` для списка строк ломается при нажатии двух строк подряд: вторая строка перезаписывает `busyId` и разблокирует кнопку первой строки, пока ее запрос еще в пути.
- **Как лечить.** Ставить синхронный `useRef` lock в начале каждого submit-хендлера (`if (inFlightRef.current) return; inFlightRef.current = true;`), хранить `busyIds` в `Set<string>`, и передавать стабильный клиентский `Idempotency-Key` (или `clientOpId`) на каждый мутирующий запрос, который сервер кэширует и дедуплицирует.

#### 2. Кнопка "Назад" на Android закрывает приложение вместо шторки
- **Симптом.** Открыт диалог подтверждения, вложенная карточка клиента, меню выбора языка или окно Telegram-входа - пользователь делает свайп "Назад", и приложение вместо закрытия этого слоя сворачивается или перепрыгивает на другой экран.
- **Почему происходит.** Центральный обработчик `backButton` в корневом компоненте не знает о локальных стейтах оверлеев внутри дочерних экранов (`ClientsView`, `AuthScreen`, `SettingsSheet`).
- **Как лечить.** Держать стек закрытия оверлеев (LIFO-реестр `pushBackHandler(closeFn)` через контекст или хук `useAndroidBack(open, onClose)`), чтобы каждый открытый модал, меню или шторка сами регистрировались наверху стека и снимались при закрытии.

#### 3. Прыжки верстки при открытии клавиатуры и появлении ошибок
- **Симптом.** При тапе на поле ввода шторка дергается вверх-вниз (двойной прыжок) или кнопка отправки уезжает за нижний край без возможности прокрутить; при появлении текста ошибки кнопки под формой прыгают на 20-36px.
- **Почему происходит.** Одновременная работа двух механизмов компенсации клавиатуры: нативного `windowSoftInputMode="adjustResize"` + `WindowInsetsCompat.Type.ime()` (или `interactive-widget=resizes-content`) и встроенного в библиотеку шторки (`vaul`) `repositionInputs={true}`. Второй частый источник скачка - `autoFocus` внутри анимируемого `motion.form` и условный рендер `{error && <p>...</p>}` без зарезервированного слота.
- **Как лечить.** Выбрать ровно один источник сдвига под клавиатуру (в Capacitor/Android - нативные IME insets, а у всех `Drawer.Root` с полями жестко ставить `repositionInputs={false}`); в каждой шторке держать прокручиваемое тело (`min-height: 0; overflow-y: auto;`); ошибки всегда рендерить в слоты с `min-height`.

#### 4. Потеря несохраненного ввода при случайном свайпе шторки
- **Симптом.** Пользователь заполнил сумму, клиента, заметку и дату в нижней шторке, попытался прокрутить форму вверх, случайно зацепил drag-to-dismiss - шторка закрылась, данные пропали.
- **Почему происходит.** У библиотек нижних шторок (`vaul`) свайп закрытия включен по умолчанию (`dismissible={true}`), а при `scrollTop === 0` вертикальный жест перехватывается на закрытие без проверки `isDirty`.
- **Как лечить.** Если форма изменена (`isDirty`), либо сохранять черновик в состоянии/sessionStorage до явной отправки/сброса, либо при попытке свайпа/клика по фону просить короткое подтверждение (или отключать `dismissible` при активной клавиатуре и непустой форме, оставляя кнопку `X`).

#### 5. Мертвые пустые состояния, "пустой черный экран" и "ложные нули"
- **Симптом.** На первом холодном запуске с медленным интернетом пользователь 3-4 секунды видит полностью пустой черный экран (приложение кажется зависшим); сразу после входа на долю секунды вспыхивают `0 ₽` и `"Нет ожидаемых выплат"`, а потом прыгают реальные суммы; в офлайне часть кнопок просто неактивна без единого слова почему.
- **Как лечить.** Держать нативный splash (или минимальный брендовый логотип на `#000000`) до завершения первичной проверки сессии; разделять состояния `loading` (спокойный скелетон/заглушка), `empty` (реально пустой ответ сервера) и `error` (кнопка повтора); для офлайн-ограниченных кнопок показывать короткую подпись `"Доступно при подключении к сети"`.

#### 6. Жесткие обрывы и переполнения на `360px` и при системном шрифте Android `120-150%`
- **Симптом.** На бюджетных Android-экранах шириной `360px` или когда пользователь увеличил шрифт в настройках Android, текст ошибок обрезается в фиксированном `max-height`, 4-кнопочный сегментный переключатель с `white-space: nowrap` ломает ширину, а крупные суммы (`1 250 000 ₽`) наезжают друг на друга.
- **Почему происходит.** Android WebView масштабирует все CSS-размеры шрифтов в `px` через `WebSettings.textZoom` пропорционально системному шрифту. Жесткие `height` + `overflow: hidden` + `white-space: nowrap` без `clamp()` и `min-height` не выдерживают масштаб `1.3x`.
- **Как лечить.** Заменять `height` / `max-height` на `min-height` у текстовых слотов; для крупных сумм использовать `font-size: clamp(...)`; для плотных рядов из 3-4 кнопок разрешать адаптивное сжатие (`padding`, `font-size`, либо `flex-wrap` при `max-width: 380px`); в Android WebView осознанно ограничивать экстремальный `textZoom` (например `Math.min(120, defaultZoom)`) или полностью тестировать верстку на `textZoom = 130%`.

---

### 1.3. Производительность, GPU и батарея WebView

#### 1. Анимация `filter: blur(...)` и многопроходный `drop-shadow` поверх сложного SVG
- **Симптом.** Просадка до 20-30 FPS на переключении вкладок, месяцев и при подсчете суммы на средних Android-телефонах, повышенный нагрев.
- **Почему происходит.** CSS `filter: blur()` в transition/keyframes и двойной `drop-shadow(...)` на SVG из сотен `<circle>` заставляют Compositor/Skia заново растеризовать слой и прогонять два прохода Гауссова размытия на каждый кадр анимации.
- **Как лечить.** Переходы текста и форм строить на `opacity` + `transform: translateY(...)` без анимируемого `blur()`; статичное свечение SVG заменять одним легким проходом или предрендеренной радиальной подложкой (`--gradient-dot-halo`) и отключать `drop-shadow` во время быстрых покадровых пересчетов.

#### 2. Живой `backdrop-filter: blur(...)` поверх анимированного `<canvas>`
- **Симптом.** При появлении или свайпе полупрозрачного тоста/модалки поверх канваса с волнами на слабых мобильных GPU появляются микрофризы.
- **Почему происходит.** Каждый кадр `<canvas>` инвалидирует кэш размытия `backdrop-filter`, заставляя GPU делать readback буфера заново.
- **Как лечить.** Использовать плотную темную подложку (`rgba(12, 12, 15, 0.96)`) без `backdrop-filter` на мобильных (или оставлять `backdrop-filter` только над статичным контентом и на десктопе).

#### 3. Аллокации градиентов внутри игрового цикла `<canvas>`
- **Симптом.** Сборщик мусора (GC) периодически подтормаживает отрисовку, батарея тает быстрее в декоративных режимах фона.
- **Почему происходит.** Вызов `ctx.createRadialGradient(...)` внутри `draw()` создает новые объекты на каждый кадр (28-60 раз в секунду).
- **Как лечить.** Строить градиенты один раз при `resize` / смене темы (или рисовать предрендеренный offscreen-спрайт через `drawImage` с нужным `globalAlpha`).

#### 4. Холодные белые вспышки при старте и накладка Android SplashScreen
- **Симптом.** В браузере/PWA перед появлением черного экрана мелькает белый кадр (`#FFFFFF`); в Android APK при старте splash-картинка растягивается или обрывается слишком рано до готовности UI.
- **Почему происходит.**
  1. В `index.html` нет встроенного `<style>html,body{background:#000}</style>` - браузер красит viewport белым, пока качается внешний CSS-бандл.
  2. В `styles.xml` атрибут `android:background="@drawable/splash"` в теме запуска наследуется внутренними View вместо одного `android:windowBackground`.
  3. `SplashScreen.hide()` вызывается по фиксированному кадру раньше, чем приложение восстановит состояние авторизации.
- **Как лечить.** Вшивать критический черный фон inline прямо в `<head>` `index.html`; в `styles.xml` для темы запуска использовать `windowSplashScreenBackground` (API 31+) и `android:windowBackground` без `android:background`; скрывать нативный SplashScreen по готовности первого осмысленного экрана (`authReady`), с защитным таймаутом.

#### 5. Утечки слушателей и отложенных таймеров
- **Симптом.** После быстрого открытия/закрытия шторки фокус прыгает в закрытый элемент, срабатывают лишние вибрации или `setState` на размонтированном компоненте, а в Android `postDelayed` обращается к уже закрытой `Activity`.
- **Как лечить.** Каждый `setTimeout` / `setInterval` в React-компонентах хранить в `ref` и чистить в `useEffect` cleanup; в Android `MainActivity` снимать `Runnable` через `removeCallbacks` в `onDestroy()`.

---

## Часть 2. Аудит текущего кода IncomeCheck

Проверка проведена по живым файлам `src/`, `server/publicPages.ts`, `index.html`, `capacitor.config.ts` и `android/app/src/main/` (без изменения кода).

### Что уже сделано хорошо (не сломать)
- На всех `<form>` стоит `noValidate` - системные пузыри `"Please fill in this field."` исключены.
- Нативные `<select>` полностью убраны (в `SettingsSheet` используется собственная 3x3 OLED-сетка времени).
- В `app.css` и `publicPages.ts` прописаны `color-scheme: dark` и `-webkit-tap-highlight-color: transparent`.
- Внутренние скролл-списки (`.waiting-scroll`, `.history-list`, `.sheet-scroll-body`, `.clients-list`) имеют `overscroll-behavior: contain` и мягкие `mask-image`-края.
- В Android настроен честный edge-to-edge (`setDecorFitsSystemWindows(false)`, `windowBackground = #000000`, `webView.setBackgroundColor(BLACK)`).
- В `HeroAura.tsx` режимы `waves` и `silk` кэшируют градиенты, ограничены `28 FPS` и ставятся на паузу при скрытой вкладке, открытой шторке и `prefers-reduced-motion: reduce`.

---

### Критично (8 находок)

| # | Проблема | Где в коде (файл и строки) | Что ломается и как исправить |
|---|---|---|---|
| 1 | **Двойная тонкая обводка на фокусе полей ввода при каждом тапе и клике** | `src/styles/app.css:201, 357, 539-546, 1687-1689, 2271-2273, 2657-2659, 3145-3146, 3705-3707`; `server/publicPages.ts:306-312` | `input:focus-visible` (`app.css:542-546`) в Chromium/WebView срабатывает даже от касания пальцем и клика мышью, рисуя `outline: 2px solid var(--focus-ring)` с `outline-offset: 2px`. Одновременно `.auth-input:focus`, `.text-input:focus` и `.text-input.is-velvet-input:focus` вешают `box-shadow: var(--glow-input-focus)` (`0 0 0 2px ...`). В итоге вокруг поля две рамки сразу. На `.history-search-input:focus-visible` (`app.css:1709`) и `.velvet-amount-native-input:focus-visible` (`app.css:2547`) `outline` сбросили, а на `.auth-input` и `.text-input` - нет. На `/delete-account` (`publicPages.ts:309-312`) `.input:focus` тоже рисует жесткое 2px кольцо `0 0 0 2px`. Исправление - см. Часть 3. |
| 2 | **Нет темного переопределения `:-webkit-autofill` / `:autofill`** | `src/styles/app.css` (правило отсутствует); `server/publicPages.ts` (отсутствует); формы `src/components/AuthScreen.tsx:462, 486, 628, 652`, `src/components/DeleteAccountSheet.tsx:118`, `server/publicPages.ts:568, 583` | При подстановке логина/пароля из Samsung Pass, Google Password Manager, Chrome или Bitwarden поля заливаются светло-голубым/желтым поверх `#000000`. Добавить единый блок `:-webkit-autofill` / `:autofill` с `box-shadow: 0 0 0 1000px #121215 inset`, `-webkit-text-fill-color: var(--ink-primary)` и длинным `transition-delay` в `app.css` и `publicPages.ts`. |
| 3 | **Риск двойной отправки форм и дублей оплат/записей** | `src/components/QuickAddSheet.tsx:210-247`; `src/components/PartialPaySheet.tsx:222-241, 312-345`; `src/components/ExpensesSheet.tsx:101-133`; `src/components/ClientsView.tsx:247-284`; `src/App.tsx:793-832, 868-909, 996-1028, 1031-1061, 1139-1174`; `src/lib/api.ts:62` | 1) В `handleSubmit` / `handlePaySubmit` / `handleFormSubmit` нет синхронного `useRef`-замка и нет раннего `if (submitting) return;`. Быстрый двойной тап или двойной `Enter` до перерисовки отправляет 2 запроса с разными `generateClientUuid()`. 2) В `App.tsx:793, 996` один скалярный `busyEntryId` / `busyExpenseId`: тап по второй строке разблокирует первую, пока ее запрос еще не завершен. 3) При 10с таймауте (`api.ts:62`) частичной оплаты (`App.tsx:868`) клиент ставит повторный `mark_received` в офлайн-очередь без `Idempotency-Key` - при успехе первого запроса на сервере сумма зачтется дважды. Добавить `useRef`-замки, `Set<string>` для `busyIds` и `Idempotency-Key` на `/receive`. |
| 4 | **5 нативных `<input type="date">` в шторках** | `src/components/QuickAddSheet.tsx:652, 784`; `src/components/PartialPaySheet.tsx:602, 794, 980` | При выборе произвольной даты открывается системный OEM-календарь Android или десктопный попап с системной иконкой `::-webkit-calendar-picker-indicator`, выбивающийся из OLED-дизайна. Заменить на легкий переиспользуемый OLED-пикер даты (в духе `TopMonthMenu` 4x3 и сетки времени в `SettingsSheet`). |
| 5 | **Двойной сдвиг под клавиатуру (`repositionInputs`) и обрезка без скролла в модалках** | `src/components/SettingsSheet.tsx:725-734`; `src/components/ExpensesSheet.tsx:142-151`; `src/components/DeleteAccountSheet.tsx:76-86`; `src/components/ContactPickerDisclaimerSheet.tsx:26-34`; `src/components/TelegramBotAuthModal.tsx:266-274`; `src/styles/app.css:4949-4962, 5626-5643` | `SettingsSheet`, `ExpensesSheet` и `DeleteAccountSheet` не передают `repositionInputs={false}` в `Drawer.Root` - Vaul сдвигает шторку повторно поверх `ime.bottom` из `MainActivity.java:89` и `resizes-content`. `DeleteAccountSheet` также не получает `keyboardOpen` и не имеет `.sheet-scroll-body` внутри `vaul-content { overflow: hidden }` - при открытой клавиатуре или на низком экране кнопка удаления обрезается. Добавить `repositionInputs={false}` везде, передать `keyboardOpen` в `DeleteAccountSheet` и разрешить `overflow-y: auto` в теле компактных модалок. |
| 6 | **Кнопка "Назад" на Android пропускает шторки клиентов и модалки на `AuthScreen`** | `src/App.tsx:526-573`; `src/components/ClientsView.tsx:101, 111`; `src/components/AuthScreen.tsx:86, 88` | `registerNativeBackHandler` не закрывает внутренние шторки `ClientsView` (`selectedClient` и `formOpen`) - нажатие Back перебрасывает на вкладку `Главная`. На экране входа `AuthScreen` нажатие Back при открытом `TelegramBotAuthModal` или меню языка `langMenuOpen` возвращает `false` и сворачивает приложение. Перевести обработку Back на стек-реестр обработчиков. |
| 7 | **Нет `overscroll-behavior: none` на `html/body` и `OVER_SCROLL_NEVER` в Android WebView** | `src/styles/app.css:448-460`; `server/publicPages.ts:94-104`; `android/app/src/main/java/ru/incomecheck/app/MainActivity.java:41-76` | В Android 12+ WebView срабатывает системный stretch-overscroll, растягивающий весь экран вместе с фиксированным `BottomDock`. В мобильной PWA свайп вниз перезагружает приложение (Pull-to-Refresh). Добавить `overscroll-behavior: none;` на `html, body` и `webView.setOverScrollMode(View.OVER_SCROLL_NEVER)` в `MainActivity.java`. |
| 8 | **81 правило `:hover` без `@media (hover: hover)` - включая залипание клавиши PIN** | `src/styles/app.css:1276, 4110` (всего 81 вхождение `:hover`, 0 оберток `@media (hover: hover)`) | На Android WebView и iOS Safari `:hover` залипает после тапа. Критичный случай - `.pin-key:hover:not(:disabled)` (`app.css:4110`) оставляет серый круг на последней нажатой цифре PIN-кода (утечка подсматривания). Также `.expenses-card:hover` (`app.css:1276`) и `.aura-spotlight-card:hover::after` остаются приподнятыми после закрытия шторки. Обернуть все `:hover` в `@media (hover: hover) and (pointer: fine)`. |

---

### Важно (10 находок)

| # | Проблема | Где в коде (файл и строки) | Что ломается и как исправить |
|---|---|---|---|
| 9 | **`font-size < 16px` на полях ввода (автозум iOS Safari)** | `src/styles/app.css:1704` (`14.5px`), `2645` (`15px`), `2665` (`14px`), `3138` (`15.5px`), `3688` (`15.5px`); `server/publicPages.ts:305` (`15px`) | На iOS Safari и iPadOS PWA фокус в любом из этих полей приближает экран и не возвращает масштаб обратно. Поднять `font-size` до `16px` на мобильных (`max-width: 1023px`) или везде. |
| 10 | **Потеря ввода при случайном свайпе шторки вниз** | `src/components/QuickAddSheet.tsx:120-143, 295`; `src/components/PartialPaySheet.tsx:406`; `src/components/ExpensesSheet.tsx:58, 142`; `src/components/ClientsView.tsx:806` | Все формы используют `Drawer.Root` с `dismissible={true}` по умолчанию. Случайный свайп вниз или тап мимо шторки сразу закрывает форму, а `useEffect` при повторном открытии сбрасывает клиента, источник, заметку и поля редактирования. Добавить защиту от закрытия грязной формы или сохранение черновика. |
| 11 | **Системные стрелки `<input type="number">` на ПК** | `src/components/ExpensesSheet.tsx:227`; `src/components/QuickAddSheet.tsx:754, 766`; `src/styles/app.css` (нет сброса `spin-button`) | В Chrome/Edge/Firefox на Windows в темных полях `Часы`, `Ставка`, `День списания` торчат светло-серые системные стрелки вверх/вниз и меняется число от колесика мыши. Скрыть `::-webkit-inner-spin-button` / `::-webkit-outer-spin-button` и задать `appearance: textfield`, либо перевести на `type="text" inputMode="decimal"`. |
| 12 | **Скролл на Windows Desktop: недоступные горизонтальные чипы, обрезка сайдбара и скрытые полосы** | `src/styles/app.css:458, 2567-2590, 5802-5816, 6096` | 1) `.chip-wrap.is-velvet-chips` (`app.css:2567`) имеет `overflow-x: auto; scrollbar-width: none` - на ПК с мышью чипы за правым краем не прокрутить без Shift. На `@media (min-width: 1024px)` переводить чипы в `flex-wrap: wrap` (без горизонтального скролла). 2) `.desktop-sidebar` (`app.css:5802`) фиксирован без `overflow-y: auto` - на экранах `< 640px` по высоте (ноутбуки со 125-150% масштабом Windows) нижний CTA обрезается. 3) В длинных десктопных списках (`SettingsSheet`, `HistoryView`, `ClientsView`) вместо полного `scrollbar-width: none` лучше тонкий темный скроллбар под `@media (hover: hover) and (pointer: fine)`. |
| 13 | **Переполнение и обрезка на `360px` и при крупном системном шрифте Android** | `src/styles/app.css:1318-1365, 3062-3074, 3777-3784, 5344-5368`; `MainActivity.java` | 1) `.auth-error-slot` (`app.css:3777-3784`) имеет жесткие `height: 36px; max-height: 36px; overflow: hidden;` - при `textZoom >= 120%` вторая строка ошибки срезается. 2) `.segmented-row.is-compact-4` (`app.css:3062-3074`) и `.client-detail-quick-actions` (`app.css:5344-5368`) с `nowrap` выходят за край на `360px` при крупном шрифте. 3) `.expenses-total` (`27px`) и `.expenses-after-value` (`26px`) с `nowrap` сталкиваются на 7-значных суммах. Использовать `min-height`, `clamp()` и адаптивные брейкпоинты `max-width: 380px`. |
| 14 | **Белая вспышка на холодном старте Web/PWA, пустой экран до auth и "ложные нули"** | `index.html:1-29`; `src/App.tsx:1367-1373, 1553-1565`; `src/main.tsx:34`; `capacitor.config.ts:16-20`; `android/app/src/main/res/values/styles.xml:31` (и `values-v28`, `values-v29`) | 1) В `index.html` нет inline `<style>html,body{background:#000;color:#fff}</style>` - до загрузки CSS в браузере мелькает белый фон. 2) `main.tsx:34` прячет нативный SplashScreen на 2-м кадре, когда при первом запуске без кэша `App.tsx:1367` еще до 4 секунд держит пустой черный `<div aria-busy="true" />`. 3) Сразу после входа до ответа `/api/dashboard` (`App.tsx:1553`) рендерятся нули `0 ₽` и `"Нет ожидаемых выплат"`. 4) В `styles.xml:31` стоит лишний `android:background="@drawable/splash"` в теме запуска (достаточно `windowBackground` + `windowSplashScreenBackground`). |
| 15 | **Системное контекстное меню и выделение на `<a>`-кнопках и UI-хроме** | `src/styles/app.css:477-510`; `server/publicPages.ts:93-105`; `src/components/PartialPaySheet.tsx:625, 634`; `src/components/ClientsView.tsx:565, 572`; `src/components/TelegramBotAuthModal.tsx:346` | `user-select: none; -webkit-touch-callout: none` и `touch-action: manipulation` применены к `<button>`, но не к `<a>`-кнопкам (`Позвонить`, `Telegram`, `Открыть в Telegram`, ссылки политики), не к заголовкам шторок/карточек и не к QR-коду. На `publicPages.ts` нет `user-select: none` даже на `.btn` и `.pill-link`. |
| 16 | **Лишняя нагрузка на мобильный GPU (`blur`-переходы, `aurora`-градиенты, `drop-shadow`)** | `src/components/HeroAura.tsx:414-445`; `src/components/AuthScreen.tsx:379, 434, 600`; `src/components/BlurText.tsx:22-24`; `src/styles/app.css:210-211, 1135, 2022-2023` | 1) `drawAurora` (`HeroAura.tsx:437`) создает 3 новых `createRadialGradient` каждый кадр поверх `mask-image`. 2) `AuthScreen` и `BlurText` анимируют `filter: blur(7px)` на каждом переключении. 3) `.dot-matrix-svg` (`app.css:210, 1135`) держит двойной `drop-shadow` поверх ~200 `<circle>` во время RAF-счетчика и SMIL-блика. 4) `.top-toast-island` (`app.css:2022`) применяет `backdrop-filter: blur(10px)` при анимации поверх `<canvas>`. |
| 17 | **Тихий офлайн в `ClientsView` без подсказки** | `src/components/ClientsView.tsx:403, 416, 543, 705, 717, 926` | При пропадании сети кнопки добавления, импорта из книги, редактирования и удаления клиента просто тускнеют (`disabled={!isOnline}`), не объясняя причину. Добавить компактную строку статуса, когда `!isOnline`. |
| 18 | **Сдвиг верстки от ошибок в `SettingsSheet` и `autoFocus` в анимации `ExpensesSheet`** | `src/components/SettingsSheet.tsx:907, 1010, 1166, 1251`; `src/components/ExpensesSheet.tsx:208` | `passkeyError`, `telegramError`, `telegramNotifNote` и `showAndroidDeniedHint` выводятся вне фиксированного слота и дергают высоту секций. В `ExpensesSheet.tsx:208` `autoFocus` внутри `motion.form` конфликтует с анимацией появления и дергает скролл шторки. |

---

### Полировка (5 находок)

| # | Проблема | Где в коде (файл и строки) | Что улучшить |
|---|---|---|---|
| 19 | **Неполный список `:active` в `prefers-reduced-motion`** | `src/styles/app.css:6434-6498` | В ручном перечислении пропущены `.segment-btn:active`, `.choice-chip:active`, `.primary-submit-btn:active`, `.secondary-action-btn:active`, `.sheet-close-btn:active`, `.month-label-btn:active`, `.expense-delete-btn:active`, `.expenses-card:active`. |
| 20 | **Системный `caret-color` и `::selection`** | `src/styles/app.css`; `server/publicPages.ts` | Задать `caret-color: var(--cta-primary-bg)` для полей ввода и `::selection { background: rgba(138, 185, 158, 0.28); color: #ffffff; }` (в Swiss - оранжевый акцент). |
| 21 | **Почти невидимый клавиатурный фокус суммы в теме `Warm Swiss Dark`** | `src/styles/app.css:357, 2504-2553` | У `.velvet-amount-native-input:focus-visible` снят `outline`, а в `swiss` токен `--glow-hero-dots-focused: none` - при навигации `Tab` на ПК фокус на поле суммы виден только по `scale(1.02)`. Добавить тональный подъем или акцентную подсветку для `swiss`. |
| 22 | **Неочищаемые короткие таймеры при размонтировании** | `src/components/AuthScreen.tsx:126`; `src/components/QuickAddSheet.tsx:682`; `src/components/SettingsSheet.tsx:389`; `android/.../MainActivity.java:105-106` | Сохранять идентификаторы `setTimeout` и очищать их при `unmount`; в `MainActivity` хранить `Runnable` и вызывать `removeCallbacks` в `onDestroy()`. |
| 23 | **Мелочи на `/delete-account` и неиспользуемый `activity_main.xml`** | `server/publicPages.ts:203-209, 323-329, 660-686`; `android/app/src/main/res/layout/activity_main.xml` | На `/delete-account` добавить явный `inFlight`-флаг в `submit`, включить `#del-confirm:focus-visible` в общий фокусный стиль, а также убрать или привести в порядок неиспользуемый шаблон `activity_main.xml` (Capacitor `BridgeActivity` использует собственный layout). |

---

## Часть 3. Три варианта замены 1px/2px обводки активного поля ввода

### Общее обязательное основание для всех 3 вариантов

1. **Убрать `input`, `textarea` из глобального `outline: 2px solid var(--focus-ring)` (`app.css:539-546`)**, оставив это правило для кнопок, ссылок и `[role='button']`, где `:focus-visible` срабатывает только с клавиатуры.
2. **Убрать жесткий нулевой spread `0 0 0 2px ...` из `--glow-input-focus` (`app.css:201, 357`) и `server/publicPages.ts:311`.** Именно `0 0 0 2px` вместе с `outline` рисует ощущение "дешевой системной рамки".
3. **Разделить тач/мышь и клавиатуру на ПК через `html.is-kb-nav` (6 строк JS в `main.tsx`).** При нажатии `Tab` вешаем на `<html>` класс `is-kb-nav`, при `pointerdown` снимаем. Тогда на телефоне и при клике мышью на ПК поле использует чистый безрамочный OLED-отклик, а при навигации клавишей `Tab` на ПК получает гарантированно заметный, WCAG-совместимый фокусный маркер.
4. **Ограничения `as-defender` (`profile: "app"`) и `DESIGN.md`:**
   - Ноль `border: 1px` (`hairline-border-spam`) и ноль полноширинных `border-bottom: 1px` (`horizontal-divider-1px`).
   - Любой цветной `box-shadow` хранить только в именованном токене `--glow-*` (`glow-aurora-slop`).
   - В `transition` перечислять только конкретные свойства (`background-color`, `box-shadow`, `transform`, `opacity`), никогда `all`, с `var(--ease-out)` и поддержкой `prefers-reduced-motion: reduce` (`motion-deficit`, `transition-all-ban`).
   - В теме `Warm Swiss Dark` свечение (`glow`) отключено брендбуком - там работает контраст поверхности и сигнальный оранжевый `#FF5500`.

---

### Вариант 1 (Рекомендуемый). Тональный подъем поверхности + внутреннее бархатное дыхание

**Идея.** Ноль внешних контуров. Как в Spotify и нативных темных приложениях Apple/Veri, активное поле становится заметно светлее/глубже по фону, текст и иконка внутри выходят на 100% контраст, каретка загорается цветом акцента (`#8ab99e` / `#ff5500`), а изнутри поля мягко проступает рассеянное внутреннее свечение без четкой границы (в `Aura Dark`).

```css
/* Токены в :root / [data-theme='aura'] */
--surface-input-focus: rgba(255, 255, 255, 0.13);
--surface-velvet-input-focus: rgba(12, 22, 17, 0.68);
--glow-input-focus: inset 0 0 24px rgba(138, 185, 158, 0.15), 0 8px 22px rgba(0, 0, 0, 0.42);
--glow-input-kb: inset 0 0 0 2px rgba(138, 185, 158, 0.55), inset 0 0 24px rgba(138, 185, 158, 0.18);

/* В [data-theme='swiss'] (без свечения) */
--surface-input-focus: rgba(239, 236, 228, 0.16);
--surface-velvet-input-focus: rgba(239, 236, 228, 0.16);
--glow-input-focus: none;
--glow-input-kb: inset 0 0 0 2px #ff5500;

/* Поля ввода */
.auth-input,
.text-input {
  caret-color: var(--cta-primary-bg);
}

.auth-input:focus,
.text-input:focus {
  outline: none;
  background-color: var(--surface-input-focus);
  box-shadow: var(--glow-input-focus);
}

.text-input.is-velvet-input:focus {
  outline: none;
  background-color: var(--surface-velvet-input-focus);
  box-shadow: var(--glow-input-focus);
}

/* Только при навигации клавишей Tab на ПК */
html.is-kb-nav .auth-input:focus-visible,
html.is-kb-nav .text-input:focus-visible,
html.is-kb-nav .history-search-pill:focus-within {
  box-shadow: var(--glow-input-kb);
}
```

- Плюсы - попадает в Veri + Spotify DNA без правки JSX/HTML. Внутреннее свечение не режется `overflow: hidden` родителя и не залезает на соседние поля в `two-col-grid`; хорошо читается и на `#000000`, и на градиентах шторок `+ Income` и `Оплата долга`.
- Минусы - на ярком солнце сдвиг фона `0.065 -> 0.13` мягче, чем жесткая рамка (компенсируется цветной кареткой `caret-color` и приглушенным плейсхолдером).
- Телефон и ПК - на тачскрине и при клике мышью работает чистый безрамочный подъем, а при `Tab` на ПК включается четкий внутренний акцент `inset` без "оторванного" `outline-offset`.
- GPU и `as-defender` - нагрузка минимальная (одноразовый переход `220ms`, тень внутри границ элемента). Проходит `as-defender` со статусом `SHIP` (0 `border`, свечение через токен `--glow-*`, явный `transition`, в Playwright `.focus()` меняет `background-color` и `box-shadow`).

---

### Вариант 2. Фирменный световой маркер (центрированная пилюля-блик или точка `DotMatrix`)

**Идея.** Само поле не имеет рамок вообще. Внутри обертки поля при фокусе появляется фирменный элемент языка IncomeCheck - либо короткая светящаяся пилюля по центру нижней кромки (`width: 42%`, `height: 2.5px`, `border-radius: 999px`, раскрывается через `transform: scaleX(0 -> 1)`), либо светящаяся точка `6px` слева от текста (1:1 с точками в `BottomDock` и `TopMonthMenu`).

```css
/* Токен */
--glow-input-marker: 0 0 10px rgba(138, 185, 158, 0.75);

.input-shell {
  position: relative;
  border-radius: var(--radius-input);
  background-color: var(--surface-input);
  transition: background-color var(--dur-ui) var(--ease-out);
}

.input-shell::after {
  content: '';
  position: absolute;
  left: 29%;
  right: 29%;
  bottom: 0;
  height: 2.5px;
  border-radius: var(--radius-pill);
  background-color: var(--cta-primary-bg);
  box-shadow: var(--glow-input-marker);
  opacity: 0;
  transform: scaleX(0.25);
  pointer-events: none;
  transition:
    transform var(--dur-ui) var(--ease-out),
    opacity var(--dur-ui) var(--ease-out);
}

.input-shell:focus-within {
  background-color: rgba(255, 255, 255, 0.11);
}

.input-shell:focus-within::after {
  opacity: 1;
  transform: scaleX(1);
}
```

- Плюсы - активное поле сразу читается даже на ярком солнце и при сниженном зрении, потому что появляется новый контрастный элемент, а не только сдвиг фона. Форма перекликается с `DotMatrixText`, `.bare-tab-dot` и `.month-entry-dot`.
- Минусы - `<input>` в HTML не поддерживает `::before` и `::after`, поэтому каждое одиночное поле в `QuickAddSheet`, `PartialPaySheet`, `ExpensesSheet`, `ClientsView`, `SettingsSheet` и `DeleteAccountSheet` придется обернуть в `<div className="input-shell">`. Нижнюю пилюлю нельзя делать шире `45%`, иначе она начинает напоминать старый Material Design (альтернатива - левая точка `6px`).
- Телефон и ПК - работает одинаково четко на тачскрине и при `Tab` на ПК, закрывая WCAG 2.4.7 даже без `is-kb-nav`.
- GPU и `as-defender` - почти нулевая нагрузка (анимация только через `transform` и `opacity` без перерисовки `box-shadow`). Проходит `as-defender` со статусом `SHIP`, если полоса не использует `border-bottom: 1px` и не тянется на `100%` ширины (`horizontal-divider-1px`), а свечение вынесено в `--glow-input-marker`.

---

### Вариант 3. Мягкая диффузная аура без контура + приглушение соседних полей (Ambient Spotlight)

**Идея.** Из `--glow-input-focus` полностью убирается жесткое кольцо `0 0 0 2px`, остается только мягкий объемный ореол с отрицательным spread (`0 10px 28px -6px rgba(138, 185, 158, 0.30)`), поле чуть приподнимается на `-1px` и светлеет, а остальные поля в этой же форме мягко уходят на второй план (`opacity: 0.72`).

```css
--glow-input-aura: 0 10px 28px -6px rgba(138, 185, 158, 0.30);

.auth-fields-stack:focus-within .auth-input:not(:focus) {
  opacity: 0.72;
}

.auth-input {
  transition:
    background-color var(--dur-ui) var(--ease-out),
    box-shadow var(--dur-ui) var(--ease-out),
    opacity var(--dur-ui) var(--ease-out),
    transform var(--dur-ui) var(--ease-out);
}

.auth-input:focus {
  outline: none;
  background-color: rgba(255, 255, 255, 0.12);
  box-shadow: var(--glow-input-aura);
  transform: translateY(-1px);
}
```

- Плюсы - чистый CSS без правок JSX; хорошо смотрится на экране входа `AuthScreen` и одиночных формах на черном `#000000`, стягивая внимание на текущее поле.
- Минусы - внешняя тень `28px` обрезается по краям внутри контейнеров с узким padding и `overflow: hidden` и перехлестывается между соседними полями в `two-col-grid` (`gap: 10px`). На бархатной шторке `+ Income` эвкалиптовая аура сливается с зеленым градиентом фона (нужен отдельный теплый белый токен), а в `Warm Swiss Dark` свечение отключено - остается только сдвиг фона и приглушение соседей.
- Телефон и ПК - на телефоне на экране входа выглядит чисто, а на ПК при `Tab` все равно нужен маркер `html.is-kb-nav`.
- GPU и `as-defender` - средняя нагрузка во время перехода `220ms` из-за перерисовки широкого внешнего `box-shadow` (в покое нулевая). Проходит `as-defender` со статусом `SHIP`, если тень вынесена в токен `--glow-input-aura`, а под `prefers-reduced-motion: reduce` сбрасывается `transform: none`.

---

### Сравнительная таблица вариантов

| Критерий | Вариант 1: Surface Lift + Inset Glow | Вариант 2: Световой маркер (пилюля / точка) | Вариант 3: Диффузная аура + приглушение соседей |
|---|---|---|---|
| Попадание в Veri + Spotify OLED | Высокое (1:1 с эстетикой) | Высокое (рифма с `DotMatrix`) | Средне-высокое (лучше на `#000`, хуже на градиентах) |
| Поведение на телефоне (тач) | Мягкий подъем без рамок | Четкий маркер без рамок | Эффектно на `AuthScreen`, в тесных сетках режется |
| Поведение на ПК (`Tab` / WCAG) | Отличное в паре с `html.is-kb-nav` | Отличное само по себе | Нужен `html.is-kb-nav` |
| Читаемость на ярком солнце | Средняя (усиливается `caret-color`) | Высокая | Средняя |
| Нужны ли правки JSX/HTML | Нет (чистый CSS + 6 строк `is-kb-nav`) | Да (обертка `.input-shell` вокруг полей) | Нет (чистый CSS + `is-kb-nav`) |
| Работа в `two-col-grid` и шторках | Без артефактов и обрезки | Без артефактов | Тень может обрезаться и лезть на соседа |
| Тема `Warm Swiss Dark` | Чистый тональный шаг + `#ff5500` каретка | Оранжевая пилюля/точка | Только сдвиг фона и приглушение |
| Нагрузка на Android GPU | Минимальная | Минимальная (`transform`/`opacity`) | Средняя в момент перехода `box-shadow` |
| Совместимость с `as-defender` | `SHIP` | `SHIP` (без `border-bottom` на 100%) | `SHIP` (через токен `--glow-*`) |

Рекомендация для IncomeCheck - взять за основу **Вариант 1** (тональный подъем + мягкое внутреннее свечение `--glow-input-focus` без `0 0 0 2px` + `caret-color` + `html.is-kb-nav` для `Tab` на ПК). Он внедряется минимальным CSS-диффом во всех экранах и `server/publicPages.ts`, не конфликтует с цветными градиентами шторок и `two-col-grid`, не грузит GPU и уверенно проходит `as-defender` и `visual-acceptance-gate`. На поиске `HistoryView` и `ClientsView` (где обертка `.history-search-pill` уже есть) можно дополнительно окрашивать иконку лупы в `var(--cta-primary-bg)` при `:focus-within` - это даст наглядность уровня Варианта 2 без лишней разметки.

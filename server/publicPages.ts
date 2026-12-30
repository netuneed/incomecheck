import { APP_VERSION } from './version.js';

const DOT_STEP = 10;
const DOT_RADIUS = 3.9;
const DOT_CHAR_GAP = 14;
const DOT_GLYPH_ROWS = 7;

// Exact circular dot-matrix glyphs matching src/components/DotMatrixText.tsx
const BRAND_GLYPHS: Record<string, readonly string[]> = {
  I: ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  n: ['....', '....', '###.', '#..#', '#..#', '#..#', '#..#'],
  c: ['....', '....', '.###', '#...', '#...', '#...', '.###'],
  o: ['....', '....', '.##.', '#..#', '#..#', '#..#', '.##.'],
  m: ['.....', '.....', '##.##', '#.#.#', '#.#.#', '#...#', '#...#'],
  e: ['....', '....', '.##.', '#..#', '####', '#...', '.###'],
  h: ['#...', '#...', '###.', '#..#', '#..#', '#..#', '#..#'],
  k: ['#...', '#...', '#..#', '#.#.', '##..', '#.#.', '#..#']
};

function buildDotMatrixBrandSvg(text = 'IncomeCheck'): string {
  const circles: string[] = [];
  let cursorX = 4;
  const padY = 4;
  let hasGlyph = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const bitmap = BRAND_GLYPHS[ch];
    if (!bitmap) continue;
    if (hasGlyph) cursorX += DOT_CHAR_GAP;

    const cols = bitmap[0]?.length ?? 5;
    for (let row = 0; row < bitmap.length; row += 1) {
      const line = bitmap[row];
      for (let col = 0; col < line.length; col += 1) {
        if (line[col] === '#') {
          const cx = cursorX + col * DOT_STEP + DOT_STEP / 2;
          const cy = padY + row * DOT_STEP + DOT_STEP / 2;
          circles.push(`<circle cx="${cx}" cy="${cy}" r="${DOT_RADIUS}" />`);
        }
      }
    }
    cursorX += cols * DOT_STEP;
    hasGlyph = true;
  }

  const width = Math.max(10, cursorX + 4);
  const height = DOT_GLYPH_ROWS * DOT_STEP + padY * 2;
  const aspect = (width / height).toFixed(4);

  return `<span class="dot-matrix-brand"><span class="sr-only">${text}</span><svg class="dot-matrix-svg" viewBox="0 0 ${width} ${height}" style="aspect-ratio:${aspect}" fill="currentColor" aria-hidden="true">${circles.join('')}</svg></span>`;
}

const DOT_MATRIX_BRAND_HTML = buildDotMatrixBrandSvg('IncomeCheck');

const SHARED_OLED_STYLES = `
  :root {
    color-scheme: dark;
    --bg: #000000;
    --surface: rgba(255, 255, 255, 0.05);
    --surface-card: rgba(255, 255, 255, 0.042);
    --surface-hover: rgba(255, 255, 255, 0.1);
    --surface-input-focus: rgba(255, 255, 255, 0.13);
    --autofill-bg: #121215;
    --autofill-focus-bg: #1b1b21;
    --glow-input-focus: inset 0 0 24px rgba(138, 185, 158, 0.15), 0 8px 22px rgba(0, 0, 0, 0.42);
    --glow-input-kb: inset 0 0 0 2px rgba(138, 185, 158, 0.55), inset 0 0 24px rgba(138, 185, 158, 0.18);
    --selection-bg: rgba(138, 185, 158, 0.28);
    --ink: #ffffff;
    --ink-2: #a0a0aa;
    --ink-3: #787884;
    --accent: #8ab99e;
    --accent-hover: #9bc7ae;
    --accent-ink: #0a0a0b;
    --danger: #f08a84;
    --danger-bg: rgba(240, 138, 132, 0.15);
    --danger-hover: rgba(240, 138, 132, 0.25);
    --radius-card: 40px;
    --radius-input: 18px;
    --radius-pill: 999px;
    --ease: cubic-bezier(0.23, 1, 0.32, 1);
    --gradient-page-aura: radial-gradient(
      ellipse 46% 72% at 50% 0%,
      rgba(230, 215, 168, 0.22) 0%,
      rgba(138, 185, 158, 0.14) 38%,
      rgba(0, 0, 0, 0) 82%
    );
    --gradient-dot-halo: radial-gradient(
      ellipse 56% 52% at 50% 50%,
      rgba(255, 253, 246, 0.22) 0%,
      rgba(242, 232, 200, 0.1) 36%,
      rgba(255, 255, 255, 0.025) 58%,
      rgba(0, 0, 0, 0) 74%
    );
    --glow-matrix-logo: drop-shadow(0 0 6px rgba(255, 255, 255, 0.72))
      drop-shadow(0 0 18px rgba(255, 248, 228, 0.44));
  }
  *, *::before, *::after { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background: #000000;
    color: var(--ink);
    font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    -webkit-font-smoothing: antialiased;
    line-height: 1.56;
    overscroll-behavior: none;
    scrollbar-width: none;
  }
  ::selection {
    background: var(--selection-bg);
    color: #ffffff;
  }
  html::-webkit-scrollbar, body::-webkit-scrollbar { width: 0; height: 0; }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .aura-bg {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    width: 100%;
    height: 340px;
    pointer-events: none;
    background-image: var(--gradient-page-aura);
    z-index: 0;
  }
  .page {
    position: relative;
    z-index: 1;
    max-width: 720px;
    margin: 0 auto;
    padding: 40px 24px 72px;
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    padding-bottom: 6px;
  }
  .brand {
    color: var(--ink);
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    touch-action: manipulation;
    transition: opacity 200ms var(--ease), transform 140ms var(--ease);
  }
  .brand:active { transform: scale(0.98); }
  .dot-matrix-brand {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
  }
  .dot-matrix-brand::before {
    content: '';
    position: absolute;
    inset: -90% -18%;
    border-radius: var(--radius-pill);
    background-image: var(--gradient-dot-halo);
    pointer-events: none;
    z-index: 0;
  }
  .dot-matrix-svg {
    position: relative;
    z-index: 1;
    display: block;
    height: 22px;
    width: auto;
    max-width: min(210px, 60vw);
    overflow: visible;
    filter: var(--glow-matrix-logo);
  }
  .nav-pills {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .pill-link {
    min-height: 44px;
    padding: 0 18px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--ink);
    font-size: 14px;
    font-weight: 500;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    touch-action: manipulation;
    transition: background-color 200ms var(--ease), transform 140ms var(--ease);
  }
  .pill-link:active { transform: scale(0.97); }
  .pill-link:focus-visible,
  .brand:focus-visible,
  .btn:focus-visible,
  .inline-link:focus-visible,
  #del-confirm:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .hero {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 8px 4px 4px;
  }
  h1 {
    margin: 0;
    font-size: clamp(28px, 5.2vw, 38px);
    font-weight: 700;
    letter-spacing: -0.03em;
    line-height: 1.12;
  }
  .subtitle {
    margin: 0;
    font-size: 15.5px;
    color: var(--ink-2);
    font-weight: 300;
    max-width: 580px;
  }
  .card {
    background: var(--surface-card);
    border-radius: var(--radius-card);
    padding: 28px 28px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  h2 {
    margin: 0;
    font-size: 17.5px;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--ink);
  }
  p, li {
    margin: 0;
    font-size: 14.5px;
    font-weight: 400;
    color: #d6d6de;
  }
  ul {
    margin: 0;
    padding-left: 20px;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .accent-tag {
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    padding: 6px 14px;
    border-radius: var(--radius-pill);
    background: rgba(138, 185, 158, 0.14);
    color: var(--accent);
    font-size: 12.5px;
    font-weight: 600;
  }
  .danger-tag {
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    padding: 6px 14px;
    border-radius: var(--radius-pill);
    background: var(--danger-bg);
    color: var(--danger);
    font-size: 12.5px;
    font-weight: 600;
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 14px;
    margin-top: 4px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .field label {
    font-size: 13px;
    color: var(--ink-2);
    font-weight: 500;
  }
  .input {
    width: 100%;
    height: 50px;
    padding: 0 18px;
    border-radius: var(--radius-input);
    border: 0;
    background: rgba(255, 255, 255, 0.08);
    color: var(--ink);
    caret-color: var(--accent);
    font: inherit;
    font-size: 16px;
    outline: none;
    transition: background-color 200ms var(--ease), box-shadow 200ms var(--ease);
  }
  .input:focus,
  .input:focus-visible {
    outline: none;
    background: var(--surface-input-focus);
    box-shadow: var(--glow-input-focus);
  }
  html.is-kb-nav .input:focus-visible {
    box-shadow: var(--glow-input-kb);
  }
  .input:-webkit-autofill,
  .input:-webkit-autofill:hover,
  .input:autofill {
    -webkit-text-fill-color: var(--ink);
    caret-color: var(--accent);
    -webkit-box-shadow: 0 0 0 1000px var(--autofill-bg) inset;
    box-shadow: 0 0 0 1000px var(--autofill-bg) inset;
    transition: background-color 9999s ease-in-out 0s;
  }
  .input:-webkit-autofill:focus,
  .input:autofill:focus {
    -webkit-text-fill-color: var(--ink);
    caret-color: var(--accent);
    -webkit-box-shadow: 0 0 0 1000px var(--autofill-focus-bg) inset;
    box-shadow: 0 0 0 1000px var(--autofill-focus-bg) inset;
  }
  .check-row {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 16px;
    border-radius: var(--radius-input);
    background: rgba(255, 255, 255, 0.05);
    cursor: pointer;
    font-size: 14px;
    color: #e4e4ec;
  }
  .check-row input {
    width: 20px;
    height: 20px;
    margin-top: 1px;
    accent-color: var(--danger);
    flex-shrink: 0;
  }
  .btn {
    min-height: 54px;
    padding: 0 22px;
    border: 0;
    border-radius: var(--radius-pill);
    font: inherit;
    font-size: 15.5px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    text-decoration: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    touch-action: manipulation;
    transition: background-color 200ms var(--ease), transform 140ms var(--ease), opacity 200ms var(--ease);
  }
  .btn:active { transform: scale(0.97); }
  .btn:disabled { opacity: 0.48; cursor: not-allowed; }
  .btn-primary {
    background: var(--accent);
    color: var(--accent-ink);
  }
  .btn-danger {
    background: var(--danger-bg);
    color: var(--danger);
  }
  @media (hover: hover) and (pointer: fine) {
    .brand:hover { opacity: 0.9; }
    .pill-link:hover { background: var(--surface-hover); }
    .btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
    .btn-danger:hover:not(:disabled) { background: var(--danger-hover); }
  }
  .status-slot {
    min-height: 22px;
    font-size: 13.5px;
    font-weight: 600;
  }
  .status-slot.is-error { color: var(--danger); }
  .status-slot.is-ok { color: var(--accent); }
  .session-box {
    padding: 14px 18px;
    border-radius: 22px;
    background: rgba(138, 185, 158, 0.1);
    color: #e9f6ee;
    font-size: 14px;
  }
  .hidden { display: none !important; }
  .footer {
    text-align: center;
    color: var(--ink-3);
    font-size: 12.5px;
    padding-top: 10px;
  }
  a.inline-link {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  @media (max-width: 560px) {
    .page {
      padding: 28px 16px 56px;
      gap: 18px;
    }
    .card {
      border-radius: 38px;
      padding: 24px 20px;
    }
    .dot-matrix-svg {
      height: 19px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { transition-duration: 0.01ms !important; }
  }
`;

export function renderPrivacyPageHtml(): string {
  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#000000" />
    <meta name="robots" content="index,follow" />
    <title>Политика конфиденциальности - IncomeCheck</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <style>${SHARED_OLED_STYLES}</style>
  </head>
  <body>
    <div class="aura-bg" aria-hidden="true"></div>
    <main class="page">
      <header class="topbar">
        <a class="brand" href="/" aria-label="IncomeCheck">
          ${DOT_MATRIX_BRAND_HTML}
        </a>
        <nav class="nav-pills" aria-label="Навигация">
          <a class="pill-link" href="/delete-account">Удалить аккаунт</a>
          <a class="pill-link" href="/">Открыть приложение</a>
        </nav>
      </header>

      <section class="hero">
        <span class="accent-tag">152-ФЗ РФ / Data Safety / Без трекеров</span>
        <h1>Политика конфиденциальности</h1>
        <p class="subtitle">
          Просто и честно о том, какие данные хранит IncomeCheck, зачем они нужны и как их полностью удалить.
        </p>
      </section>

      <section class="card">
        <h2>1. Принцип минимума данных</h2>
        <p>
          IncomeCheck - приватный сервис для личного учета доходов, ожидаемых выплат, регулярных расходников и контактов клиентов.
        </p>
        <ul>
          <li>Мы <strong>не используем</strong> Google OAuth, Firebase, рекламные SDK, пиксели ретаргетинга и сторонние трекеры аналитики.</li>
          <li>Мы не продаем, не передаем и не раскрываем пользовательские записи третьим лицам и рекламным сетям.</li>
          <li>При самостоятельном развертывании (self-hosted) все данные хранятся исключительно на сервере пользователя.</li>
        </ul>
      </section>

      <section class="card">
        <h2>2. Какие данные обрабатываются</h2>
        <ul>
          <li><strong>Аккаунт:</strong> логин, отображаемое имя, криптографический хэш пароля (scrypt), ключи Passkey (публичная часть), активные сессии.</li>
          <li><strong>Финансовые записи:</strong> суммы доходов и долгов, источники, даты, комментарии, регулярные расходники и отметки их оплаты.</li>
          <li><strong>Клиенты:</strong> имя, телефон, ник Telegram и заметка, которые вы добавляете сами.</li>
          <li><strong>Telegram (только по вашему желанию):</strong> Telegram ID, имя, идентификатор чата с ботом и флаг напоминаний, если вы сами привязали аккаунт или вошли через бота.</li>
          <li><strong>Локальный PIN-код:</strong> хранится только в локальном хранилище устройства (PBKDF2) и не отправляется на сервер.</li>
        </ul>
      </section>

      <section class="card">
        <h2>3. Доступ к контактам на Android</h2>
        <p>
          В Android-приложении кнопка "Из книги" открывает системный выбор одного контакта (Android Contact Picker, <code>ACTION_PICK</code>) без широкого разрешения <code>READ_CONTACTS</code>.
          Приложение получает только имя и номер выбранного вами человека; вся телефонная книга никогда не читается и не отправляется на сервер.
        </p>
      </section>

      <section class="card">
        <h2>4. Анонимные счетчики и отключение</h2>
        <p>
          Для понимания работоспособности версий сервер ведет только агрегированные дневные счетчики базовых событий (версия приложения, платформа, факт открытия экрана) без IP-адресов, имен, идентификаторов устройства, рекламных ID и финансовых сумм.
          Эти счетчики можно полностью отключить в любой момент в разделе <strong>Настройки -&gt; Данные и приватность</strong>.
        </p>
      </section>

      <section class="card">
        <h2>5. Изоляция, хранение, экспорт и удаление (152-ФЗ РФ)</h2>
        <ul>
          <li>Все данные каждого пользователя логически изолированы на сервере по идентификатору аккаунта и защищены проверкой сессии на каждом запросе.</li>
          <li>Передача данных выполняется по защищенному соединению HTTPS (TLS).</li>
          <li>Вы можете в любой момент скачать копию всех своих данных в форматах <strong>JSON</strong> и <strong>CSV</strong> в разделе <strong>Настройки -&gt; Данные и приватность</strong>.</li>
          <li>Вы можете полностью и безвозвратно удалить аккаунт и все связанные записи (сессии, доходы, долги, расходники, клиентов, токены и настройки) прямо в приложении (<strong>Настройки -&gt; Удалить аккаунт</strong>) или из браузера на странице <a class="inline-link" href="/delete-account">/delete-account</a>.</li>
        </ul>
      </section>

      <section class="card">
        <h2>6. Права пользователя и обратная связь</h2>
        <p>
          Обработка данных осуществляется на основании вашего согласия при создании аккаунта и для исполнения функциональности сервиса в соответствии с Федеральным законом РФ N 152-ФЗ "О персональных данных".
          Вопросы по обработке данных можно направить через раздел Issues открытого репозитория IncomeCheck или администратору вашего сервера.
        </p>
      </section>

      <footer class="footer">
        IncomeCheck v${APP_VERSION}
      </footer>
    </main>
  </body>
</html>`;
}

export function renderDeleteAccountPageHtml(): string {
  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#000000" />
    <meta name="robots" content="index,follow" />
    <title>Удаление аккаунта - IncomeCheck</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <style>${SHARED_OLED_STYLES}</style>
  </head>
  <body>
    <div class="aura-bg" aria-hidden="true"></div>
    <main class="page">
      <header class="topbar">
        <a class="brand" href="/" aria-label="IncomeCheck">
          ${DOT_MATRIX_BRAND_HTML}
        </a>
        <nav class="nav-pills" aria-label="Навигация">
          <a class="pill-link" href="/privacy">Политика</a>
          <a class="pill-link" href="/">Открыть приложение</a>
        </nav>
      </header>

      <section class="hero">
        <span class="danger-tag">Необратимое удаление данных</span>
        <h1>Удаление аккаунта IncomeCheck</h1>
        <p class="subtitle">
          Вы можете удалить свой аккаунт и все связанные данные без установки приложения прямо с этой страницы.
        </p>
      </section>

      <section class="card">
        <h2>Что именно будет удалено сразу и навсегда</h2>
        <ul>
          <li>Учетная запись пользователя, пароль, ключи Passkey и привязка Telegram.</li>
          <li>Все активные и прошлые сессии, API-ключи CLI/AI и приглашения.</li>
          <li>Все записи доходов, долгов, частичных оплат, регулярные расходники и их отметки.</li>
          <li>База клиентов, правила отправителей, журнал действий и настройки уведомлений.</li>
        </ul>
        <p>
          Перед удалением при желании скачайте резервную копию в формате JSON или CSV в разделе <strong>Настройки -&gt; Данные и приватность</strong>.
        </p>
      </section>

      <section class="card">
        <h2>Способ 1. В приложении</h2>
        <p>
          Откройте IncomeCheck -&gt; раздел <strong>Настройки</strong> -&gt; прокрутите вниз до блока <strong>Аккаунт</strong> -&gt; нажмите <strong>Удалить аккаунт</strong> и подтвердите действие.
        </p>
      </section>

      <section class="card" id="delete-card">
        <h2>Способ 2. Удаление прямо в браузере</h2>

        <div id="session-banner" class="session-box hidden"></div>

        <form id="delete-form" class="form" novalidate>
          <div id="creds-fields">
            <div class="field">
              <label for="del-username">Логин аккаунта</label>
              <input
                id="del-username"
                name="username"
                type="text"
                class="input"
                autocomplete="username"
                autocapitalize="none"
                spellcheck="false"
                placeholder="Введите логин"
              />
            </div>
          </div>

          <div class="field" id="password-field">
            <label for="del-password">Пароль для подтверждения</label>
            <input
              id="del-password"
              name="password"
              type="password"
              class="input"
              autocomplete="current-password"
              placeholder="Введите пароль"
            />
          </div>

          <div class="field hidden" id="phrase-field">
            <label for="del-phrase">Или введите слово УДАЛИТЬ (если вход был через Telegram / Passkey)</label>
            <input
              id="del-phrase"
              name="confirmText"
              type="text"
              class="input"
              autocomplete="off"
              placeholder="УДАЛИТЬ"
            />
          </div>

          <label class="check-row">
            <input id="del-confirm" type="checkbox" />
            <span>Я понимаю, что аккаунт и все финансовые записи будут удалены без возможности восстановления.</span>
          </label>

          <div id="status-slot" class="status-slot" role="alert" aria-live="polite"></div>

          <button id="delete-submit" type="submit" class="btn btn-danger">
            Удалить аккаунт и все данные
          </button>
        </form>

        <div id="deleted-done" class="hidden">
          <div class="session-box">
            Аккаунт и все связанные данные полностью удалены с сервера.
          </div>
          <div style="margin-top: 14px;">
            <a href="/" class="btn btn-primary" style="width: 100%;">Перейти на главную</a>
          </div>
        </div>
      </section>

      <footer class="footer">
        IncomeCheck v${APP_VERSION} - <a class="inline-link" href="/privacy">Политика конфиденциальности</a>
      </footer>
    </main>

    <script>
      (function () {
        var root = document.documentElement;
        window.addEventListener('keydown', function (e) {
          if (e.key === 'Tab') root.classList.add('is-kb-nav');
        });
        window.addEventListener('pointerdown', function () {
          root.classList.remove('is-kb-nav');
        }, { passive: true });
      })();
      (function () {
        var sessionUser = null;
        var inFlight = false;
        var form = document.getElementById('delete-form');
        var credsFields = document.getElementById('creds-fields');
        var phraseField = document.getElementById('phrase-field');
        var sessionBanner = document.getElementById('session-banner');
        var usernameInput = document.getElementById('del-username');
        var passwordInput = document.getElementById('del-password');
        var phraseInput = document.getElementById('del-phrase');
        var confirmBox = document.getElementById('del-confirm');
        var statusSlot = document.getElementById('status-slot');
        var submitBtn = document.getElementById('delete-submit');
        var deletedDone = document.getElementById('deleted-done');

        function setStatus(msg, isOk) {
          statusSlot.textContent = msg || '';
          statusSlot.className = 'status-slot' + (msg ? (isOk ? ' is-ok' : ' is-error') : '');
        }

        fetch('/api/auth/status', { credentials: 'include' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            if (data && data.authenticated && data.user) {
              sessionUser = data.user;
              sessionBanner.textContent = 'Вы вошли как ' + data.user.displayName + ' (@' + data.user.username + ').';
              sessionBanner.classList.remove('hidden');
              credsFields.classList.add('hidden');
              phraseField.classList.remove('hidden');
            }
          })
          .catch(function () {});

        form.addEventListener('submit', function (e) {
          e.preventDefault();
          if (inFlight) return;
          setStatus('');

          if (!confirmBox.checked) {
            setStatus('Подтвердите галочкой необратимость удаления.');
            return;
          }

          var username = (usernameInput.value || '').trim();
          var password = passwordInput.value || '';
          var confirmText = (phraseInput.value || '').trim();

          if (!sessionUser) {
            if (!username) {
              setStatus('Введите логин аккаунта.');
              return;
            }
            if (!password) {
              setStatus('Введите пароль для подтверждения.');
              return;
            }
          } else if (!password && confirmText.toUpperCase() !== 'УДАЛИТЬ' && confirmText.toUpperCase() !== 'DELETE') {
            setStatus('Введите пароль или слово УДАЛИТЬ.');
            return;
          }

          inFlight = true;
          submitBtn.disabled = true;
          setStatus('Удаляем аккаунт...', true);

          var ensureSession = sessionUser
            ? Promise.resolve()
            : fetch('/api/auth/login', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: username, password: password })
              }).then(function (res) {
                if (!res.ok) {
                  return res.json().catch(function () { return {}; }).then(function (body) {
                    throw new Error(body.error || 'Неверный логин или пароль');
                  });
                }
              });

          ensureSession
            .then(function () {
              var payload = password
                ? { password: password }
                : { confirmText: confirmText || 'УДАЛИТЬ' };
              return fetch('/api/account', {
                method: 'DELETE',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
              });
            })
            .then(function (res) {
              if (!res.ok) {
                return res.json().catch(function () { return {}; }).then(function (body) {
                  throw new Error(body.error || 'Не удалось удалить аккаунт');
                });
              }
              return res.json();
            })
            .then(function () {
              form.classList.add('hidden');
              sessionBanner.classList.add('hidden');
              deletedDone.classList.remove('hidden');
            })
            .catch(function (err) {
              inFlight = false;
              setStatus(err && err.message ? err.message : 'Ошибка удаления аккаунта');
              submitBtn.disabled = false;
            });
        });
      })();
    </script>
  </body>
</html>`;
}

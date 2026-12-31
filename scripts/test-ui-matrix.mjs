#!/usr/bin/env node
/**
 * Automated Playwright UI Matrix Verification for IncomeCheck (v0.9.7+).
 *
 * Matrix:
 *   Viewports: 360x800, 390x844, 1440x900
 *   Themes:    Aura Multi, Aura Classic, Aura Mono (Cobalt & Rose), White, Warm Swiss Dark
 *   Languages: RU, EN, RU+EN
 *   States:    Auth (Dark & White), Empty (0 records), Populated + Stress (tags, overdue, long names, negative net)
 *
 * Always runs against an isolated temporary SQLite database in os.tmpdir()
 * and NEVER reads or touches the local data/incomecheck.db.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);

function findPlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_MODULE_PATH) {
    candidates.push(process.env.PLAYWRIGHT_MODULE_PATH);
  }
  candidates.push('playwright', 'playwright-core');

  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const npxRoot = path.join(localAppData, 'npm-cache', '_npx');
    if (fs.existsSync(npxRoot)) {
      for (const entry of fs.readdirSync(npxRoot)) {
        const pwPath = path.join(npxRoot, entry, 'node_modules', 'playwright');
        if (fs.existsSync(path.join(pwPath, 'index.js'))) {
          candidates.push(pwPath);
        }
      }
    }
  }

  for (const candidate of candidates) {
    try {
      const mod = require(candidate);
      if (mod && mod.chromium) return mod;
    } catch {
      // try next
    }
  }
  throw new Error(
    'Playwright package not found. Install playwright or set PLAYWRIGHT_MODULE_PATH.'
  );
}

function findBrowserExecutable() {
  if (process.env.PLAYWRIGHT_CHROME_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROME_PATH)) {
    return process.env.PLAYWRIGHT_CHROME_PATH;
  }
  const winPaths = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  for (const p of winPaths) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

function ymdOffset(daysDelta) {
  const d = new Date();
  d.setDate(d.getDate() + daysDelta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function registerAndSeed(baseUrl, username, password, populated) {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  assert.equal(regRes.status, 201, `Register failed for ${username}: ${regRes.status}`);
  const cookieHeader = (regRes.headers.get('set-cookie') ?? '').split(';')[0];
  assert.ok(cookieHeader.startsWith('ic_session='), 'Expected ic_session cookie');

  if (!populated) {
    return cookieHeader;
  }

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d1 = `${y}-${m}-05`;
  const d2 = `${y}-${m}-10`;
  const overdueYmd = ymdOffset(-5);
  const futureYmd = ymdOffset(4);

  const clientsToCreate = [
    {
      name: 'Студия Север Дизайн',
      phone: '+7 (999) 111-22-33',
      telegram: 'https://t.me/sever_studio/?start=1',
      note: 'Ретейнер по продуктовому дизайну и сопровождению спринтов',
      tags: ['Постоянный', 'VIP']
    },
    {
      name: 'Артём Соколов',
      phone: '+7 999 444 55 66',
      telegram: '@artem_dev',
      note: 'Фронтенд консультации',
      tags: ['Дизайн']
    },
    {
      name: 'Очень Длинное Название Клиента Для Проверки Бегущей Строки 60+',
      phone: '',
      telegram: 't.me/long_client_handle',
      note: 'Длинная заметка с множеством деталей чтобы проверить корректный перенос без горизонтального скролла',
      tags: ['Разовый', 'Срочный']
    }
  ];

  const createdClients = [];
  for (const payload of clientsToCreate) {
    const res = await fetch(`${baseUrl}/api/clients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify(payload)
    });
    assert.equal(res.status, 201);
    const json = await res.json();
    createdClients.push(json.client ?? json);
  }

  const todayDay = String(Math.min(now.getDate(), 28)).padStart(2, '0');
  const expenses = [
    { name: 'Аренда квартиры', amount: 11000, billingDay: 31, kind: 'recurring' },
    { name: 'Нейронки и хостинг', amount: 2000, billingDay: 15, kind: 'recurring' },
    { name: 'Бензин на смену', amount: 1400, kind: 'one_time', expenseDate: `${y}-${m}-${todayDay}` }
  ];
  for (const exp of expenses) {
    const res = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify(exp)
    });
    assert.equal(res.status, 201);
  }

  const entries = [
    {
      clientId: createdClients[0].id,
      amount: 102924,
      status: 'received',
      sender: createdClients[0].name,
      note: 'Этап 1: прототип и дизайн-система',
      createdAt: d1
    },
    {
      clientId: createdClients[2].id,
      amount: 18500,
      status: 'pending',
      sender: createdClients[2].name,
      note: 'Финальный релизный пакет с длинным описанием клиента',
      createdAt: d2,
      expectedAt: overdueYmd
    },
    {
      clientId: createdClients[0].id,
      amount: 14000,
      status: 'pending',
      sender: createdClients[0].name,
      note: 'Доплата за верстку',
      createdAt: d2,
      expectedAt: futureYmd
    },
    {
      clientId: createdClients[1].id,
      amount: 6500,
      status: 'pending',
      sender: createdClients[1].name,
      createdAt: d2,
      expectedAt: null
    }
  ];

  for (const entry of entries) {
    const res = await fetch(`${baseUrl}/api/entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify(entry)
    });
    assert.equal(res.status, 201);
  }

  return cookieHeader;
}

async function waitForSheetSettled(page, selector = '.vaul-content[data-state="open"]', timeoutMs = 2400) {
  await page.waitForSelector(selector, { timeout: 6000 });
  const start = Date.now();
  let lastBottom = null;
  let stableCount = 0;
  while (Date.now() - start < timeoutMs) {
    const info = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return { bottom: Math.round(rect.bottom), vh: window.innerHeight };
    }, selector);
    if (info && info.bottom <= info.vh + 2 && info.bottom === lastBottom) {
      stableCount += 1;
      if (stableCount >= 2) return;
    } else {
      stableCount = 0;
      lastBottom = info ? info.bottom : null;
    }
    await page.waitForTimeout(80);
  }
}

async function checkLayoutInvariants(page, label, { theme, language, expectSheet = false }) {
  const result = await page.evaluate(({ theme, language, expectSheet }) => {
    const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const bodyOverflow = document.body.scrollWidth - window.innerWidth;
    const visibleText = (document.body.innerText || '').trim();
    const hasCyrillic = /[А-Яа-яЁё]/.test(visibleText);

    const openOverlays = Array.from(document.querySelectorAll('.vaul-overlay')).filter((el) => {
      const state = el.getAttribute('data-state');
      const style = window.getComputedStyle(el);
      return state !== 'closed' && style.display !== 'none' && Number(style.opacity) > 0.05;
    });

    const openSheets = Array.from(document.querySelectorAll('.vaul-content')).filter((el) => {
      const state = el.getAttribute('data-state');
      const style = window.getComputedStyle(el);
      return state !== 'closed' && style.display !== 'none' && style.visibility !== 'hidden';
    });

    const clippedSheets = openSheets
      .map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          className: el.className,
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          vh: window.innerHeight,
          vw: window.innerWidth
        };
      })
      .filter(
        (r) =>
          r.top < -2 ||
          r.bottom > r.vh + 3 ||
          r.left < -2 ||
          r.right > r.vw + 2
      );

    let swissMintLeak = null;
    if (theme === 'swiss') {
      const checkEls = document.querySelectorAll(
        '.dock-add-btn, .sheet-cta-btn, .primary-submit-btn, .auth-submit-btn, .desktop-nav-item.is-active, .bare-tab-btn.is-active'
      );
      for (const el of checkEls) {
        const cs = window.getComputedStyle(el);
        const combo = `${cs.backgroundColor} ${cs.color} ${cs.boxShadow}`;
        if (combo.includes('138, 185, 158') || combo.includes('143, 184, 160')) {
          swissMintLeak = `${el.className}: ${combo}`;
          break;
        }
      }
    }

    let whiteBgMismatch = null;
    if (theme === 'white') {
      const bodyBg = window.getComputedStyle(document.body).backgroundColor;
      if (bodyBg !== 'rgb(246, 246, 243)') {
        whiteBgMismatch = bodyBg;
      }
    }

    return {
      docOverflow,
      bodyOverflow,
      hasCyrillic: language === 'en' ? hasCyrillic : false,
      cyrillicSample:
        language === 'en' && hasCyrillic
          ? (visibleText.match(/[А-Яа-яЁё][А-Яа-яЁё0-9\s-]{0,32}/g) ?? []).slice(0, 5)
          : [],
      overlayCount: openOverlays.length,
      sheetCount: openSheets.length,
      clippedSheets,
      swissMintLeak,
      whiteBgMismatch,
      expectSheetMismatch: expectSheet && openSheets.length === 0
    };
  }, { theme, language, expectSheet });

  assert.ok(
    result.docOverflow <= 1 && result.bodyOverflow <= 1,
    `[${label}] Horizontal overflow detected: doc=${result.docOverflow}, body=${result.bodyOverflow}`
  );
  assert.ok(
    result.overlayCount <= 1,
    `[${label}] Multiple Vaul overlays open simultaneously: ${result.overlayCount}`
  );
  assert.equal(
    result.clippedSheets.length,
    0,
    `[${label}] Clipped sheet detected: ${JSON.stringify(result.clippedSheets)}`
  );
  assert.equal(
    result.swissMintLeak,
    null,
    `[${label}] Aura mint color leaked in Warm Swiss Dark: ${result.swissMintLeak}`
  );
  assert.equal(
    result.whiteBgMismatch,
    null,
    `[${label}] White theme background mismatch: ${result.whiteBgMismatch}`
  );
  if (expectSheet) {
    assert.equal(result.expectSheetMismatch, false, `[${label}] Expected sheet to be open`);
  }
  return result;
}

async function main() {
  const distServerEntry = path.join(ROOT, 'dist-server', 'index.js');
  const distWebIndex = path.join(ROOT, 'dist', 'index.html');
  const screenshotDir = process.env.UI_MATRIX_SCREENSHOT_DIR?.trim() || '';
  if (screenshotDir) {
    fs.mkdirSync(screenshotDir, { recursive: true });
  }
  const snap = async (page, filename) => {
    if (!screenshotDir) return;
    await page.screenshot({ path: path.join(screenshotDir, filename), animations: 'allow' });
  };
  assert.ok(fs.existsSync(distServerEntry), 'Run npm.cmd run build:server before test:ui-matrix');
  assert.ok(fs.existsSync(distWebIndex), 'Run npm.cmd run build before test:ui-matrix');

  const pw = findPlaywright();
  const executablePath = findBrowserExecutable();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-ui-matrix-'));
  const dbPath = path.join(tmpDir, 'matrix.db');

  const serverProc = spawn(process.execPath, [distServerEntry], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      INCOMECHECK_DB_PATH: dbPath,
      REGISTRATION_MODE: 'open',
      COOKIE_SECURE: 'false',
      NODE_ENV: 'production',
      API_RATE_LIMIT_PER_MIN_IP: '3000',
      API_RATE_LIMIT_PER_MIN_USER: '3000',
      HEAVY_RATE_LIMIT_PER_MIN_USER: '500',
      HEALTH_RATE_LIMIT_PER_MIN_IP: '500',
      TELEMETRY_RATE_LIMIT_PER_MIN_IP: '500'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let serverLogs = '';
  serverProc.stdout.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });
  serverProc.stderr.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });

  let browser = null;
  try {
    const health = await waitForHealth(baseUrl);
    assert.equal(health.ok, true);
    assert.equal(health.version, '0.9.8');

    const emptyCookie = await registerAndSeed(baseUrl, 'matrix_empty_u', 'MatrixPass123!', false);
    const fullCookie = await registerAndSeed(baseUrl, 'matrix_full_u', 'MatrixPass123!', true);

    browser = await pw.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {})
    });

    const consoleErrors = [];
    const pageErrors = [];

    // 1. Verify Auth screen in Dark Aura & White theme (Desktop + Mobile)
    for (const authCase of [
      { id: 'auth-dark-1440', vp: { width: 1440, height: 900 }, theme: 'aura', file: '' },
      { id: 'auth-white-390', vp: { width: 390, height: 844 }, theme: 'white', file: '19_mobile_auth_white.png' }
    ]) {
      const ctx = await browser.newContext({
        viewport: authCase.vp,
        serviceWorkers: 'block'
      });
      const page = await ctx.newPage();
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(`[${authCase.id}] ${m.text()}`);
      });
      page.on('pageerror', (e) => pageErrors.push(`[${authCase.id}] ${e.message}`));
      await page.addInitScript(
        ({ theme }) => {
          localStorage.setItem(
            'incomecheck_prefs_v1',
            JSON.stringify({
              lang: 'ru',
              theme,
              auraPalette: 'multi',
              monoAccent: 'cobalt',
              corners: 'squircle',
              currency: 'RUB',
              haptics: 'strong'
            })
          );
        },
        { theme: authCase.theme }
      );
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.auth-frame', { timeout: 10000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      await checkLayoutInvariants(page, authCase.id, { theme: authCase.theme, language: 'ru' });
      if (authCase.file) {
        await snap(page, authCase.file);
      }
      await ctx.close();
    }

    const themeCombos = [
      { id: 'aura-multi', theme: 'aura', auraPalette: 'multi', monoAccent: 'cobalt', corners: 'squircle', currency: 'RUB' },
      { id: 'aura-classic', theme: 'aura', auraPalette: 'classic', monoAccent: 'cobalt', corners: 'squircle', currency: 'RUB' },
      { id: 'aura-mono-cobalt', theme: 'aura', auraPalette: 'mono', monoAccent: 'cobalt', corners: 'squircle', currency: 'RUB' },
      { id: 'aura-mono-rose', theme: 'aura', auraPalette: 'mono', monoAccent: 'rose', corners: 'squircle', currency: 'RUB' },
      { id: 'white', theme: 'white', auraPalette: 'multi', monoAccent: 'cobalt', corners: 'squircle', currency: 'RUB' },
      { id: 'swiss', theme: 'swiss', auraPalette: 'multi', monoAccent: 'cobalt', corners: 'round', currency: 'RUB' }
    ];

    const matrixCases = [];
    // Narrow 360x800 checks on key themes
    for (const tc of themeCombos.filter((t) => ['aura-multi', 'white', 'swiss'].includes(t.id))) {
      for (const lang of ['ru', 'en']) {
        matrixCases.push({
          vp: { name: '360x800', width: 360, height: 800 },
          tc,
          lang,
          st: { id: 'populated', cookie: fullCookie }
        });
      }
    }
    // Canonical 390x844 and 1440x900 across ALL 6 themes (empty + populated)
    for (const vp of [
      { name: '390x844', width: 390, height: 844 },
      { name: '1440x900', width: 1440, height: 900 }
    ]) {
      for (const tc of themeCombos) {
        matrixCases.push({ vp, tc, lang: 'ru', st: { id: 'populated', cookie: fullCookie } });
        if (tc.id === 'aura-multi' || tc.id === 'white') {
          matrixCases.push({ vp, tc, lang: 'en', st: { id: 'empty', cookie: emptyCookie } });
        }
        if (tc.id === 'aura-multi' && vp.name === '390x844') {
          matrixCases.push({ vp, tc, lang: 'ru-en', st: { id: 'populated', cookie: fullCookie } });
        }
      }
    }

    let cellsChecked = 0;
    for (const { vp, tc, lang, st } of matrixCases) {
      const label = `${vp.name}/${tc.id}/${lang}/${st.id}`;
      const ctx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        serviceWorkers: 'block'
      });
      const [cookieName, cookieVal] = st.cookie.split('=');
      await ctx.addCookies([
        {
          name: cookieName,
          value: cookieVal,
          domain: '127.0.0.1',
          path: '/'
        }
      ]);

      const page = await ctx.newPage();
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(`[${label}] ${m.text()}`);
      });
      page.on('pageerror', (e) => pageErrors.push(`[${label}] ${e.message}`));

      await page.addInitScript(
        ({ theme, auraPalette, monoAccent, corners, lang, currency }) => {
          localStorage.setItem(
            'incomecheck_prefs_v1',
            JSON.stringify({
              lang,
              theme,
              auraPalette,
              monoAccent,
              corners,
              currency,
              haptics: 'strong'
            })
          );
        },
        {
          theme: tc.theme,
          auraPalette: tc.auraPalette,
          monoAccent: tc.monoAccent,
          corners: tc.corners,
          lang,
          currency: lang === 'en' ? 'USD' : tc.currency
        }
      );

      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.hero-zone', { timeout: 10000 });
      await page.evaluate(() => document.fonts.ready);

      const homeRes = await checkLayoutInvariants(page, `${label}:home`, {
        theme: tc.theme,
        language: lang
      });

      if (lang === 'en' && st.id === 'empty') {
        assert.equal(
          homeRes.hasCyrillic,
          false,
          `[${label}:home] Cyrillic found in EN empty UI: ${JSON.stringify(homeRes.cyrillicSample)}`
        );
      }

      // Verify compact vertically-centered EXPENSES card & WAITING header layout + CTA rim light on populated home
      if (st.id === 'populated' && lang === 'ru') {
        const homeCardCheck = await page.evaluate(() => {
          const card = document.querySelector('.expenses-card');
          const sumEl = card?.querySelector('.expenses-sum-line');
          const leftStack = card?.querySelector('.expenses-left-stack');
          const waitTitle = document.querySelector('.waiting-header-left .card-title-label');
          const waitSummary = document.querySelector('.waiting-header-left .waiting-summary');
          const ctaBtn = document.querySelector('.dock-add-btn, .desktop-sidebar-cta');
          if (!card || !sumEl || !leftStack || !waitTitle || !waitSummary) return null;
          const rCard = card.getBoundingClientRect();
          const rSum = sumEl.getBoundingClientRect();
          const rLeft = leftStack.getBoundingClientRect();
          const rWaitTitle = waitTitle.getBoundingClientRect();
          const rWaitSummary = waitSummary.getBoundingClientRect();
          const cardMidY = rCard.top + rCard.height / 2;
          const sumMidY = rSum.top + rSum.height / 2;
          const leftMidY = rLeft.top + rLeft.height / 2;
          const ctaShadow = ctaBtn ? window.getComputedStyle(ctaBtn).boxShadow : '';
          return {
            height: Math.round(rCard.height),
            hasNext: Boolean(card.querySelector('.expenses-card-next')),
            sumCenterDelta: Math.abs(sumMidY - cardMidY),
            leftCenterDelta: Math.abs(leftMidY - cardMidY),
            summaryBelowTitle: rWaitSummary.top >= rWaitTitle.bottom - 2,
            ctaHasInsetRim: ctaShadow.includes('inset')
          };
        });
        assert.ok(homeCardCheck, `[${label}] Missing EXPENSES / WAITING card structure`);
        assert.equal(homeCardCheck.hasNext, false, `[${label}] .expenses-card-next must be removed`);
        assert.ok(
          homeCardCheck.height >= 80 && homeCardCheck.height <= 122,
          `[${label}] Compact EXPENSES card height out of range: ${homeCardCheck.height}px`
        );
        assert.ok(
          homeCardCheck.sumCenterDelta <= 6 && homeCardCheck.leftCenterDelta <= 6,
          `[${label}] EXPENSES left/right must be vertically centered (sumDelta=${homeCardCheck.sumCenterDelta}, leftDelta=${homeCardCheck.leftCenterDelta})`
        );
        assert.equal(
          homeCardCheck.summaryBelowTitle,
          true,
          `[${label}] WAITING summary must sit directly below title`
        );
        assert.equal(
          homeCardCheck.ctaHasInsetRim,
          true,
          `[${label}] Primary CTA must have inset rim light shadow`
        );
      }

      // Verify RU+EN mode uses Russian chrome + English card titles
      if (lang === 'ru-en' && st.id === 'populated') {
        const titles = await page.evaluate(() => ({
          exp: document.querySelector('.expenses-compact-title')?.textContent?.trim(),
          wait: document.querySelector('.waiting-card .card-title-label')?.textContent?.trim(),
          cta: document.querySelector('.dock-add-btn')?.textContent?.trim()
        }));
        assert.equal(titles.exp, 'EXPENSES');
        assert.equal(titles.wait, 'WAITING FOR PAYMENT');
        assert.ok(titles.cta?.includes('Income'));
      }

      // Deep interaction + screenshot suite on canonical 390x844 & 1440x900 populated RU
      if (st.id === 'populated' && lang === 'ru' && (vp.name === '390x844' || vp.name === '1440x900')) {
        await page.waitForTimeout(950);

        if (vp.name === '390x844') {
          if (tc.id === 'aura-multi') await snap(page, '01_mobile_home_aura_multi.png');
          else if (tc.id === 'aura-classic') await snap(page, '02_mobile_home_aura_classic.png');
          else if (tc.id === 'aura-mono-cobalt') await snap(page, '03_mobile_home_mono_cobalt.png');
          else if (tc.id === 'aura-mono-rose') await snap(page, '04_mobile_home_mono_rose.png');
          else if (tc.id === 'white') await snap(page, '05_mobile_home_white.png');
          else if (tc.id === 'swiss') await snap(page, '06_mobile_home_swiss.png');
        } else if (vp.name === '1440x900') {
          if (tc.id === 'aura-multi') await snap(page, '20_desktop_home_aura_multi.png');
          else if (tc.id === 'white') await snap(page, '21_desktop_home_white.png');
          else if (tc.id === 'aura-mono-cobalt') await snap(page, '22_desktop_home_mono_cobalt.png');
          else if (tc.id === 'swiss') await snap(page, '23_desktop_home_swiss.png');
        }

        // Exercise full sheet flow on aura-multi (390 & 1440) and white (390)
        const runFullSheets =
          tc.id === 'aura-multi' ||
          (tc.id === 'white' && vp.name === '390x844') ||
          (tc.id === 'aura-mono-cobalt' && vp.name === '390x844');

        if (runFullSheets) {
          // A. Open WaitingSheet from WAITING FOR PAYMENT header button (Variant A)
          await page.locator('.waiting-header-btn').click();
          await waitForSheetSettled(page, '.vaul-content.is-waiting-sheet');
          await checkLayoutInvariants(page, `${label}:waiting-sheet`, {
            theme: tc.theme,
            language: lang,
            expectSheet: true
          });
          const waitingRowsAll = await page.locator('.waiting-sheet-row').count();
          assert.ok(waitingRowsAll >= 3, `[${label}:waiting-sheet] Expected >=3 rows, got ${waitingRowsAll}`);
          if (tc.id === 'aura-multi' && vp.name === '390x844') {
            await snap(page, '07_mobile_waiting_sheet.png');
          } else if (tc.id === 'aura-multi' && vp.name === '1440x900') {
            await snap(page, '24_desktop_waiting_sheet.png');
          } else if (tc.id === 'white' && vp.name === '390x844') {
            await snap(page, '17_mobile_waiting_sheet_white.png');
          }
          // Filter by Overdue
          await page.locator('.waiting-filter-pills button').nth(1).click();
          await page.waitForFunction(
            () => document.querySelectorAll('.waiting-sheet-row').length === 1,
            { timeout: 2500 }
          );
          const overdueCount = await page.locator('.waiting-sheet-row').count();
          assert.equal(overdueCount, 1, `[${label}:waiting-sheet] Expected 1 overdue row, got ${overdueCount}`);
          // Reset to All & close WaitingSheet
          await page.locator('.waiting-filter-pills button').first().click();
          await page.waitForTimeout(260);
          await page.locator('.vaul-content.is-waiting-sheet .sheet-close-btn').click();
          await page.waitForTimeout(420);

          // B. Open + Income (QuickAddSheet)
          const addBtn = page.locator('.dock-add-btn, .desktop-sidebar-cta').first();
          await addBtn.click();
          await waitForSheetSettled(page, '.vaul-content.is-velvet-sheet');
          await checkLayoutInvariants(page, `${label}:quick-add`, {
            theme: tc.theme,
            language: lang,
            expectSheet: true
          });

          // Verify 100% opaque CTA even when disabled (amount = 0) and green sheet invariant across status toggle
          const qaCheck = await page.evaluate(() => {
            const bgLayer = document.querySelector('.vaul-content.is-velvet-sheet .velvet-bg-layer.is-visible');
            const cta =
              document.querySelector('.dock-add-btn') ||
              document.querySelector('.velvet-sheet-cta-footer .sheet-cta-btn');
            return {
              sheetBg: bgLayer ? window.getComputedStyle(bgLayer).backgroundImage : '',
              ctaOpacity: cta ? window.getComputedStyle(cta).opacity : ''
            };
          });
          assert.equal(
            qaCheck.ctaOpacity,
            '1',
            `[${label}:quick-add] Disabled CTA must have opacity: 1 (got ${qaCheck.ctaOpacity})`
          );

          // Switch to Pending tab (0) vs Received tab (1) -> sheet background MUST remain identical (always green!)
          await page.locator('.vaul-content.is-velvet-sheet .is-velvet-segment .segment-btn').first().click();
          await page.waitForTimeout(150);
          const qaBgPending = await page.evaluate(() => {
            const bgLayer = document.querySelector('.vaul-content.is-velvet-sheet .velvet-bg-layer.is-visible');
            return bgLayer ? window.getComputedStyle(bgLayer).backgroundImage : '';
          });
          assert.equal(
            qaBgPending,
            qaCheck.sheetBg,
            `[${label}:quick-add] Switching Pending <-> Received must NOT change sheet gradient`
          );

          // Switch back to Received & verify stepper + smooth details toggle
          await page.locator('.vaul-content.is-velvet-sheet .is-velvet-segment .segment-btn').nth(1).click();
          const amountInput = page.locator('.velvet-amount-native-input').first();
          await amountInput.fill('5000');
          await page.locator('.amount-stepper-circle').first().click();
          assert.equal(await amountInput.inputValue(), '4500');
          await page.locator('.amount-stepper-circle').nth(1).click();
          assert.equal(await amountInput.inputValue(), '5000');
          await page.locator('.amount-stepper-circle').nth(1).click();
          assert.equal(await amountInput.inputValue(), '6000');
          await page.waitForTimeout(160);
          if (tc.id === 'aura-multi' && vp.name === '390x844') {
            await snap(page, '08_mobile_quickadd_green.png');
          } else if (tc.id === 'aura-multi' && vp.name === '1440x900') {
            await snap(page, '25_desktop_quickadd_green.png');
          } else if (tc.id === 'white' && vp.name === '390x844') {
            await snap(page, '18_mobile_quickadd_white.png');
          }

          await page.locator('.quick-details-toggle').click();
          await page.waitForTimeout(360);
          await checkLayoutInvariants(page, `${label}:quick-add-details`, {
            theme: tc.theme,
            language: lang,
            expectSheet: true
          });
          if (tc.id === 'aura-multi' && vp.name === '390x844') {
            await snap(page, '09_mobile_quickadd_details.png');
          }
          await page.locator('.vaul-content.is-velvet-sheet .sheet-close-btn').first().click();
          await page.waitForTimeout(420);

          // C. Open PartialPay (Оплата) on the LONG-NAME client row to test 1-row header, smart marquee & equal buttons
          await page.locator('.waiting-row-info-btn').first().click();
          await waitForSheetSettled(page, '.vaul-content.is-velvet-sheet');
          await page.waitForSelector('.pay-minimal-head', { timeout: 6000 });
          await checkLayoutInvariants(page, `${label}:partial-pay`, {
            theme: tc.theme,
            language: lang,
            expectSheet: true
          });

          const payHeadCheck = await page.evaluate(() => {
            const nameBtn = document.querySelector('.pay-client-name-btn');
            const dateBtn = document.querySelector('.pay-minimal-head .oled-date-pill-trigger');
            const headBtns = document.querySelectorAll('.pay-minimal-head-right .is-pay-head-btn');
            const delBtn = headBtns[0];
            const closeBtn = headBtns[1];
            const marquee = document.querySelector('.pay-marquee-viewport');
            if (!nameBtn || !dateBtn || !delBtn || !closeBtn) return null;
            const rName = nameBtn.getBoundingClientRect();
            const rDate = dateBtn.getBoundingClientRect();
            const rDel = delBtn.getBoundingClientRect();
            const rClose = closeBtn.getBoundingClientRect();
            const cy = (r) => r.top + r.height / 2;
            const csDel = window.getComputedStyle(delBtn);
            const csClose = window.getComputedStyle(closeBtn);
            return {
              maxRowDelta: Math.max(
                Math.abs(cy(rName) - cy(rDate)),
                Math.abs(cy(rDel) - cy(rClose)),
                Math.abs(cy(rName) - cy(rClose))
              ),
              delOpacity: csDel.opacity,
              closeOpacity: csClose.opacity,
              delBg: csDel.backgroundColor,
              closeBg: csClose.backgroundColor,
              marqueeOverflow: marquee ? marquee.classList.contains('is-overflowing') : false
            };
          });
          assert.ok(payHeadCheck, `[${label}:partial-pay] Missing single-row header elements`);
          assert.ok(
            payHeadCheck.maxRowDelta <= 10,
            `[${label}:partial-pay] Header elements not aligned in 1 row (delta=${payHeadCheck.maxRowDelta})`
          );
          assert.equal(payHeadCheck.delOpacity, '1', `[${label}:partial-pay] Delete button must be opacity 1`);
          assert.equal(payHeadCheck.closeOpacity, '1', `[${label}:partial-pay] Close button must be opacity 1`);
          assert.equal(
            payHeadCheck.delBg,
            payHeadCheck.closeBg,
            `[${label}:partial-pay] Delete (${payHeadCheck.delBg}) and Close (${payHeadCheck.closeBg}) bg must match`
          );
          if (vp.name === '390x844') {
            assert.equal(
              payHeadCheck.marqueeOverflow,
              true,
              `[${label}:partial-pay] Long client name should activate smart marquee overflow on 390px`
            );
          }

          if (tc.id === 'aura-multi' && vp.name === '390x844') {
            await snap(page, '10_mobile_partialpay_header_marquee.png');
          } else if (tc.id === 'aura-multi' && vp.name === '1440x900') {
            await snap(page, '26_desktop_partialpay.png');
          }

          await page.locator('.partial-accordion-trigger').click();
          await page.waitForTimeout(350);
          await checkLayoutInvariants(page, `${label}:partial-pay-expanded`, {
            theme: tc.theme,
            language: lang,
            expectSheet: true
          });
          if (tc.id === 'aura-multi' && vp.name === '390x844') {
            await snap(page, '11_mobile_partialpay_expanded.png');
          }
          await page.locator('.pay-minimal-head-right .is-pay-head-btn').last().click();
          await page.waitForTimeout(420);

          // D. Open SettingsSheet and verify 4 sections, zero Semantic, zero Hero bg switcher
          const settingsBtn =
            vp.width >= 960
              ? page.locator('.desktop-nav-item').nth(4)
              : page.locator('.bare-tab-btn').nth(4);
          await settingsBtn.click();
          await waitForSheetSettled(page, '.vaul-content.is-settings-sheet');
          await checkLayoutInvariants(page, `${label}:settings`, {
            theme: tc.theme,
            language: lang,
            expectSheet: true
          });
          const settingsCheck = await page.evaluate(() => {
            const groups = document.querySelectorAll('.vaul-content.is-settings-sheet .settings-section-group.is-major-section').length;
            const text = document.querySelector('.vaul-content.is-settings-sheet')?.textContent ?? '';
            const hasPaletteRow = document.querySelectorAll('.segmented-row.is-palette-row').length > 0;
            const monoCollapse = document.querySelector('.vaul-content.is-settings-sheet .css-grid-collapse');
            const hasMonoRow = monoCollapse ? monoCollapse.getAttribute('data-open') === 'true' : false;
            const hasCurrencyGrid = document.querySelectorAll('.currency-grid-6').length > 0;
            return {
              groups,
              hasSemanticText: /семантика|semantic/i.test(text),
              hasPaletteRow,
              hasMonoRow,
              hasCurrencyGrid
            };
          });
          assert.equal(settingsCheck.groups, 4, `[${label}:settings] Must have 4 sections, got ${settingsCheck.groups}`);
          assert.equal(settingsCheck.hasSemanticText, false, `[${label}:settings] Must not contain Semantic option`);
          assert.equal(settingsCheck.hasPaletteRow, tc.theme !== 'swiss', `[${label}:settings] Palette row mismatch`);
          assert.equal(settingsCheck.hasMonoRow, tc.auraPalette === 'mono' && tc.theme !== 'swiss');
          assert.equal(settingsCheck.hasCurrencyGrid, true);

          if (tc.id === 'aura-multi' && vp.name === '390x844') {
            await snap(page, '12_mobile_settings_4sections.png');
            await page.evaluate(() => {
              const scroller = document.querySelector('.vaul-content.is-settings-sheet .settings-scroll-body');
              if (scroller) scroller.scrollTop = scroller.scrollHeight * 0.48;
            });
            await page.waitForTimeout(180);
            await snap(page, '12b_mobile_settings_sections_2_3.png');
            await page.evaluate(() => {
              const scroller = document.querySelector('.vaul-content.is-settings-sheet .settings-scroll-body');
              if (scroller) scroller.scrollTop = scroller.scrollHeight;
            });
            await page.waitForTimeout(180);
            await snap(page, '12c_mobile_settings_section_4.png');
          } else if (tc.id === 'aura-multi' && vp.name === '1440x900') {
            await snap(page, '27_desktop_settings_4sections.png');
            await page.evaluate(() => {
              const scroller = document.querySelector('.vaul-content.is-settings-sheet .settings-scroll-body');
              if (scroller) scroller.scrollTop = scroller.scrollHeight * 0.52;
            });
            await page.waitForTimeout(180);
            await snap(page, '27b_desktop_settings_sections_2_4.png');
          } else if (tc.id === 'white' && vp.name === '390x844') {
            await snap(page, '13_mobile_settings_white.png');
            await page.evaluate(() => {
              const scroller = document.querySelector('.vaul-content.is-settings-sheet .settings-scroll-body');
              if (scroller) scroller.scrollTop = scroller.scrollHeight * 0.5;
            });
            await page.waitForTimeout(180);
            await snap(page, '13b_mobile_settings_white_2_4.png');
          } else if (tc.id === 'aura-mono-cobalt' && vp.name === '390x844') {
            await snap(page, '14_mobile_settings_mono.png');
          }
          await page.locator('.settings-hero-close').click();
          await page.waitForTimeout(300);

          // E. Check ExpensesSheet (one-time + recurring + add form), History & UpdateSheet on aura-multi 390x844
          if (tc.id === 'aura-multi' && vp.name === '390x844') {
            await page.locator('.expenses-card').click();
            await waitForSheetSettled(page, '.vaul-content.is-expenses-sheet');
            await checkLayoutInvariants(page, `${label}:expenses-sheet`, {
              theme: tc.theme,
              language: lang,
              expectSheet: true
            });
            const hasOneTimeBadge = await page.locator('.expense-kind-badge').count();
            assert.ok(hasOneTimeBadge >= 1, `[${label}:expenses-sheet] Expected one-time expense badge`);
            await snap(page, '15_mobile_expenses_sheet.png');

            // Open Add Expense form (Разовый | Ежемесячный toggle + OledDatePicker)
            await page.locator('.dock-add-btn').click();
            await page.waitForTimeout(340);
            await checkLayoutInvariants(page, `${label}:expenses-add-form`, {
              theme: tc.theme,
              language: lang,
              expectSheet: true
            });
            await snap(page, '15b_mobile_expenses_add_onetime.png');
            await page.locator('.vaul-content.is-expenses-sheet .sheet-close-btn').click();
            await page.waitForTimeout(360);

            await page.locator('.bare-tab-btn').nth(1).click();
            await page.waitForSelector('.history-section', { timeout: 6000 });
            await page.waitForTimeout(260);
            await checkLayoutInvariants(page, `${label}:history`, { theme: tc.theme, language: lang });
            await snap(page, '16_mobile_history_aura_multi.png');

            // F. Exercise OLED UpdateSheet via mocked newer version response + push event
            await page.route('**/api/app/version', async (route) => {
              await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                  latestVersion: '0.9.9',
                  currentServerVersion: '0.9.8',
                  downloadUrl: 'https://github.com/netuneed/incomecheck/releases/latest',
                  releaseNotes: '- Разовые расходы в EXPENSES\n- Обновленная Светлая тема и пуш обновлений'
                })
              });
            });
            await page.evaluate(() => {
              window.dispatchEvent(new CustomEvent('incomecheck:open-update-sheet'));
            });
            await waitForSheetSettled(page, '.vaul-content.is-update-sheet');
            await checkLayoutInvariants(page, `${label}:update-sheet`, {
              theme: tc.theme,
              language: lang,
              expectSheet: true
            });
            await snap(page, '28_mobile_update_sheet.png');
            await page.locator('.vaul-content.is-update-sheet .secondary-action-btn').click();
            await page.waitForTimeout(320);
            await page.unroute('**/api/app/version');
          }
        }
      }

      await ctx.close();
      cellsChecked += 1;
    }

    assert.equal(consoleErrors.length, 0, `Console errors:\n${consoleErrors.join('\n')}`);
    assert.equal(pageErrors.length, 0, `Page errors:\n${pageErrors.join('\n')}`);
    console.log(
      `UI matrix PASS: ${cellsChecked} viewport/theme/lang/state cells verified, 0 console/page errors, 0 overflow, 0 clipped sheets.`
    );
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    serverProc.kill('SIGTERM');
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        serverProc.kill('SIGKILL');
        resolve();
      }, 3000);
      serverProc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (process.exitCode && process.exitCode !== 0 && serverLogs) {
      console.error('Server logs:\n', serverLogs);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

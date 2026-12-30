#!/usr/bin/env node
/**
 * Automated Playwright UI Matrix Verification for IncomeCheck (v0.9.6+).
 *
 * Matrix:
 *   Viewports: 360x800, 390x844, 1440x900
 *   Themes:    Aura Original, Aura Semantic, Warm Swiss Dark
 *   Languages: RU, EN
 *   States:    Auth, Empty (0 records), Populated + Stress (tags, long names, negative afterExpenses)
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
      name: 'Очень Длинное Название Клиента Для Проверки Обрезки И Переноса Строк 60+',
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

  // Expenses large enough to test negative afterExpenses stress + billingDay 31
  const expenses = [
    { name: 'Аренда квартиры', amount: 45000, billingDay: 31 },
    { name: 'Интернет и связь', amount: 2500, billingDay: 15 }
  ];
  for (const exp of expenses) {
    const res = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify(exp)
    });
    assert.equal(res.status, 201);
  }

  // Entries: received + pending (so waiting card, history, partial pay & clients all populated)
  const entries = [
    {
      clientId: createdClients[0].id,
      amount: 32000,
      status: 'received',
      sender: createdClients[0].name,
      note: 'Этап 1: прототип и дизайн-система',
      createdAt: d1
    },
    {
      clientId: createdClients[0].id,
      amount: 18500,
      status: 'pending',
      sender: createdClients[0].name,
      note: 'Финальный релизный пакет',
      createdAt: d2,
      expectedAt: null
    },
    {
      clientId: createdClients[1].id,
      amount: 6500,
      status: 'pending',
      sender: createdClients[1].name,
      createdAt: d2,
      expectedAt: null
    },
    {
      clientId: createdClients[2].id,
      amount: 4200,
      status: 'pending',
      sender: createdClients[2].name,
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

async function waitForSheetSettled(page, selector = '.vaul-content[data-state="open"]', timeoutMs = 2000) {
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

    // Check Swiss theme does not leak Aura mint rgb(138, 185, 158) on CTA / primary elements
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
      API_RATE_LIMIT_PER_MIN_IP: '2000',
      API_RATE_LIMIT_PER_MIN_USER: '2000',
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

    const emptyCookie = await registerAndSeed(baseUrl, 'matrix_empty_u', 'MatrixPass123!', false);
    const fullCookie = await registerAndSeed(baseUrl, 'matrix_full_u', 'MatrixPass123!', true);

    browser = await pw.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {})
    });

    const consoleErrors = [];
    const pageErrors = [];

    const viewports = [
      { name: '360x800', width: 360, height: 800 },
      { name: '390x844', width: 390, height: 844 },
      { name: '1440x900', width: 1440, height: 900 }
    ];

    const themeCombos = [
      { id: 'aura-original', theme: 'aura', auraPalette: 'original' },
      { id: 'aura-semantic', theme: 'aura', auraPalette: 'semantic' },
      { id: 'swiss', theme: 'swiss', auraPalette: 'original' }
    ];

    const languages = ['ru', 'en'];
    const states = [
      { id: 'empty', cookie: emptyCookie },
      { id: 'populated', cookie: fullCookie }
    ];

    // 1. Verify Desktop Auth screen + TopToast centering (PB-07)
    {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        serviceWorkers: 'block'
      });
      const page = await ctx.newPage();
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(`[auth] ${m.text()}`);
      });
      page.on('pageerror', (e) => pageErrors.push(`[auth] ${e.message}`));
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.auth-frame', { timeout: 10000 });
      await page.evaluate(() => document.fonts.ready);
      await checkLayoutInvariants(page, 'auth-1440x900', { theme: 'aura', language: 'ru' });
      const toastLeft = await page.evaluate(() => {
        const el = document.querySelector('.top-toast-anchor');
        if (!el) return null;
        return {
          hasSidebar: el.classList.contains('has-sidebar'),
          left: window.getComputedStyle(el).left
        };
      });
      assert.ok(toastLeft && !toastLeft.hasSidebar, 'Auth screen TopToast must NOT have .has-sidebar');
      await ctx.close();
    }

    // 2. Full Matrix: 3 viewports x 3 themes x 2 languages x 2 states = 36 cells
    let cellsChecked = 0;
    for (const vp of viewports) {
      for (const tc of themeCombos) {
        for (const lang of languages) {
          for (const st of states) {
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
              ({ theme, auraPalette, lang }) => {
                localStorage.setItem(
                  'incomecheck_prefs_v1',
                  JSON.stringify({
                    lang,
                    theme,
                    auraPalette,
                    heroAnimation: 'waves'
                  })
                );
              },
              { theme: tc.theme, auraPalette: tc.auraPalette, lang }
            );

            await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
            await page.waitForSelector('.hero-zone', { timeout: 10000 });
            await page.evaluate(() => document.fonts.ready);

            const homeRes = await checkLayoutInvariants(page, `${label}:home`, {
              theme: tc.theme,
              language: lang
            });

            // Only empty state has zero user Russian client names, so EN Cyrillic check is strict there
            if (lang === 'en' && st.id === 'empty') {
              assert.equal(
                homeRes.hasCyrillic,
                false,
                `[${label}:home] Cyrillic found in EN empty UI: ${JSON.stringify(homeRes.cyrillicSample)}`
              );
            }

            // On canonical mobile (390x844) & desktop (1440x900) populated, exercise all primary sheets & tabs
            if (st.id === 'populated' && (vp.name === '390x844' || vp.name === '1440x900')) {
              if (lang === 'ru') {
                // Wait for NumberFlow spin (420ms) + layout hydration to settle completely before snapping
                await page.waitForTimeout(1050);
                if (vp.name === '390x844' && tc.id === 'aura-original') {
                  await snap(page, '01_mobile_home_aura_original.png');
                } else if (vp.name === '390x844' && tc.id === 'aura-semantic') {
                  await snap(page, '02_mobile_home_aura_semantic.png');
                } else if (vp.name === '390x844' && tc.id === 'swiss') {
                  await snap(page, '03_mobile_home_swiss.png');
                } else if (vp.name === '1440x900' && tc.id === 'aura-original') {
                  await snap(page, '10_desktop_home_aura_original.png');
                } else if (vp.name === '1440x900' && tc.id === 'aura-semantic') {
                  await snap(page, '11_desktop_home_aura_semantic.png');
                } else if (vp.name === '1440x900' && tc.id === 'swiss') {
                  await snap(page, '12_desktop_home_swiss.png');
                }
              }

              // Open + Income sheet
              const addBtn = page.locator('.dock-add-btn, .desktop-sidebar-cta').first();
              await addBtn.click();
              await waitForSheetSettled(page, '.vaul-content.is-velvet-sheet');
              await checkLayoutInvariants(page, `${label}:quick-add`, {
                theme: tc.theme,
                language: lang,
                expectSheet: true
              });

              // On aura-original RU 390x844, verify adaptive stepper & "More details" CSS Grid
              if (vp.name === '390x844' && tc.id === 'aura-original' && lang === 'ru') {
                const amountInput = page.locator('.velvet-amount-native-input').first();
                await amountInput.fill('5000');
                await page.locator('.amount-stepper-circle').first().click(); // - from 5000 -> 4500
                assert.equal(await amountInput.inputValue(), '4500');
                await page.locator('.amount-stepper-circle').nth(1).click(); // + from 4500 -> 5000
                assert.equal(await amountInput.inputValue(), '5000');
                await page.waitForTimeout(160);
                await snap(page, '04_mobile_quickadd_1d.png');

                await page.locator('.amount-stepper-circle').nth(1).click(); // + from 5000 -> 6000
                assert.equal(await amountInput.inputValue(), '6000');

                await page.locator('.quick-details-toggle').click();
                await page.waitForTimeout(350);
                await checkLayoutInvariants(page, `${label}:quick-add-details`, {
                  theme: tc.theme,
                  language: lang,
                  expectSheet: true
                });
                await snap(page, '05_mobile_quickadd_details_open.png');
              } else if (vp.name === '1440x900' && tc.id === 'aura-original' && lang === 'ru') {
                const amountInput = page.locator('.velvet-amount-native-input').first();
                await amountInput.fill('7500');
                await page.waitForTimeout(180);
                await snap(page, '13_desktop_quickadd_1d.png');
              }

              // Close + Income
              await page.locator('.vaul-content .sheet-close-btn').first().click();
              await page.waitForTimeout(420);

              // Open PartialPay (Оплата) from first waiting row
              await page.locator('.waiting-row-info-btn').first().click();
              await waitForSheetSettled(page, '.vaul-content.is-velvet-sheet');
              await page.waitForSelector('.pay-minimal-head', { timeout: 6000 });
              await checkLayoutInvariants(page, `${label}:partial-pay`, {
                theme: tc.theme,
                language: lang,
                expectSheet: true
              });
              if (vp.name === '390x844' && tc.id === 'aura-original' && lang === 'ru') {
                await snap(page, '06_mobile_partialpay_collapsed.png');
              }

              // Expand collapsible "Partial payment" accordion
              await page.locator('.partial-accordion-trigger').click();
              await page.waitForTimeout(350);
              await checkLayoutInvariants(page, `${label}:partial-pay-expanded`, {
                theme: tc.theme,
                language: lang,
                expectSheet: true
              });
              if (tc.id === 'aura-original' && lang === 'ru') {
                const partInput = page.locator('.partial-amount-input').first();
                await partInput.fill('5000');
                await page.waitForTimeout(160);
                if (vp.name === '390x844') {
                  await snap(page, '07_mobile_partialpay_expanded.png');
                } else if (vp.name === '1440x900') {
                  await snap(page, '14_desktop_partialpay_expanded.png');
                }
              }
              await page.locator('.pay-minimal-head-right .sheet-close-btn').last().click();
              await page.waitForTimeout(420);

              // Open Settings sheet (verify Aura Palette switcher visible in Aura, hidden in Swiss)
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
              const paletteVisible = await page.locator('.segmented-row.is-palette-row').count();
              assert.equal(
                paletteVisible > 0,
                tc.theme === 'aura',
                `[${label}:settings] Aura palette switcher visibility mismatch`
              );
              if (tc.id === 'aura-original' && lang === 'ru') {
                if (vp.name === '390x844') {
                  await snap(page, '09_mobile_settings_palette.png');
                } else if (vp.name === '1440x900') {
                  await snap(page, '16_desktop_settings_palette.png');
                }
              }
              await page.locator('.settings-hero-close').click();
              await page.waitForTimeout(240);

              // Switch to Clients view & check tags filter
              const clientsBtn =
                vp.width >= 960
                  ? page.locator('.desktop-nav-item').nth(2)
                  : page.locator('.bare-tab-btn').nth(2);
              await clientsBtn.click();
              await page.waitForSelector('.clients-section', { timeout: 6000 });
              await page.waitForTimeout(220);
              await checkLayoutInvariants(page, `${label}:clients`, {
                theme: tc.theme,
                language: lang
              });
              const tagFilterCount = await page.locator('.clients-tag-filter-row .choice-chip').count();
              assert.ok(tagFilterCount >= 3, `[${label}:clients] Expected tag filter chips`);
              if (tc.id === 'aura-original' && lang === 'ru') {
                if (vp.name === '390x844') {
                  await snap(page, '08_mobile_clients_tags.png');
                } else if (vp.name === '1440x900') {
                  await snap(page, '15_desktop_clients_tags.png');
                }
              }
            }

            await ctx.close();
            cellsChecked += 1;
          }
        }
      }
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

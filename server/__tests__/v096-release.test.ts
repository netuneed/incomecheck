import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../app.js';
import {
  buildTelHref,
  clampBillingDay,
  normalizeClientKey,
  normalizeClientTags,
  normalizeTelegramContact,
  resolveEffectiveTodayYmd,
  sanitizePhone
} from '../contacts.js';
import { createDatabase } from '../db.js';
import { getAdaptiveStep, stepAmount } from '../../src/lib/amountStepper.js';
import {
  findMatchingClientByName,
  getEntryDisplayTitle,
  normalizeClientTags as normalizeClientTagsUi
} from '../../src/lib/contacts.js';
import {
  mapDisplayIndexToRawIndex,
  mapRawCaretToDisplayIndex
} from '../../src/lib/caretMap.js';
import type { ClientItem } from '../../src/types/finance.js';

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/ic_session=([^;]+)/);
  assert.ok(match && match[1], `Expected ic_session cookie, got: ${setCookie}`);
  return `ic_session=${match[1]}`;
}

test('v0.9.6 adaptive stepper (- / +) follows exact 500/1000 boundary rules', () => {
  assert.equal(getAdaptiveStep(0, 'up'), 500);
  assert.equal(getAdaptiveStep(4500, 'up'), 500);
  assert.equal(getAdaptiveStep(5000, 'up'), 1000);
  assert.equal(getAdaptiveStep(5000, 'down'), 500);
  assert.equal(getAdaptiveStep(5500, 'down'), 1000);
  assert.equal(getAdaptiveStep(4500, 'down'), 500);

  // Critical edge transitions specified in v0.9.6 brief
  assert.equal(stepAmount(0, 'up'), 500);
  assert.equal(stepAmount(4500, 'up'), 5000);
  assert.equal(stepAmount(5000, 'up'), 6000);
  assert.equal(stepAmount(5000, 'down'), 4500);
  assert.equal(stepAmount(6000, 'down'), 5000);
  assert.equal(stepAmount(300, 'down'), 0);
  assert.equal(stepAmount(0, 'down'), 0);
});

test('v0.9.6 contact sanitizer normalizes Telegram handles, URLs, phones and tel: hrefs (PB-02)', () => {
  assert.equal(normalizeTelegramContact('@ivan_dev'), 'ivan_dev');
  assert.equal(normalizeTelegramContact('ivan_dev'), 'ivan_dev');
  assert.equal(normalizeTelegramContact('t.me/ivan_dev'), 'ivan_dev');
  assert.equal(normalizeTelegramContact('https://t.me/ivan_dev/?start=123'), 'ivan_dev');
  assert.equal(normalizeTelegramContact('http://telegram.me/ivan_dev?ref=x'), 'ivan_dev');
  assert.equal(normalizeTelegramContact('https://t.me/+79991112233'), '+79991112233');
  assert.equal(normalizeTelegramContact('   '), null);

  assert.equal(sanitizePhone('+7 (999) 111-22-33'), '+7 (999) 111-22-33');
  assert.equal(sanitizePhone('---'), null);
  assert.equal(sanitizePhone('+'), null);
  assert.equal(sanitizePhone('12'), null);
  assert.equal(buildTelHref('+7 (999) 111-22-33'), 'tel:+79991112233');
  assert.equal(buildTelHref('---'), null);
});

test('v0.9.6 client deduplication normalizes trim, case, whitespace and ё->е', () => {
  assert.equal(normalizeClientKey('  Артём   Иванов '), 'артем иванов');
  assert.equal(normalizeClientKey('АРТЕМ иванов'), 'артем иванов');

  const existing: ClientItem[] = [
    {
      id: 'c1',
      name: 'Артём Иванов',
      phone: null,
      telegram: null,
      note: null,
      tags: ['дизайн'],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ];
  const matched = findMatchingClientByName(existing, '  артем  иванов ');
  assert.equal(matched?.id, 'c1');
  assert.equal(findMatchingClientByName(existing, 'Новый Клиент'), null);
});

test('v0.9.6 clampBillingDay & resolveEffectiveTodayYmd handle short months & timezone window (PB-03)', () => {
  assert.equal(clampBillingDay(31, '2026-02'), 28);
  assert.equal(clampBillingDay(31, '2024-02'), 29);
  assert.equal(clampBillingDay(31, '2026-04'), 30);
  assert.equal(clampBillingDay(15, '2026-02'), 15);
  assert.equal(clampBillingDay(0, '2026-02'), 1);

  const serverToday = '2026-05-10';
  assert.equal(resolveEffectiveTodayYmd('2026-05-11', serverToday), '2026-05-11');
  assert.equal(resolveEffectiveTodayYmd('2026-05-09', serverToday), '2026-05-09');
  // Out of ±1 day window falls back to server UTC date
  assert.equal(resolveEffectiveTodayYmd('2026-05-20', serverToday), '2026-05-10');
  assert.equal(resolveEffectiveTodayYmd('bad-date', serverToday), '2026-05-10');
});

test('v0.9.6 DotMatrixText caret mapping and getEntryDisplayTitle work cleanly (BUG-03, BUG-08)', () => {
  // "12500" -> formatted "12 500"
  assert.equal(mapRawCaretToDisplayIndex('12500', 0, '12 500'), 0);
  assert.equal(mapRawCaretToDisplayIndex('12500', 2, '12 500'), 2);
  assert.equal(mapRawCaretToDisplayIndex('12500', 3, '12 500'), 4);
  assert.equal(mapRawCaretToDisplayIndex('12500', 5, '12 500'), 6);
  assert.equal(mapDisplayIndexToRawIndex('12500', 3, '12 500'), 2);
  assert.equal(mapDisplayIndexToRawIndex('12500', 4, '12 500'), 3);

  assert.equal(
    getEntryDisplayTitle({ sender: 'Студия Север', source: 'Подработка' }, 'Поступление'),
    'Студия Север'
  );
  assert.equal(
    getEntryDisplayTitle({ sender: null, source: 'Зарплата' }, 'Поступление'),
    'Зарплата'
  );
  assert.equal(
    getEntryDisplayTitle({ sender: '', source: '' }, 'Поступление'),
    'Поступление'
  );
});

test('v0.9.6 client tags migration, CRUD, filtering, export, optional source & dashboard ?today= (API)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v096-'));
  const dbPath = path.join(tmpDir, 'v096-legacy.db');

  // Step 1: Simulate a pre-v0.9.6 database WITHOUT clients.tags_json
  const seedDb = createDatabase(dbPath, { seedDemoData: false });
  seedDb.close();
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    DROP TABLE clients;
    CREATE TABLE clients (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      telegram TEXT,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  legacyDb.close();

  // Step 2: Re-open via createDatabase -> additive migration must add tags_json safely
  const db = createDatabase(dbPath, { seedDemoData: false });

  t.after(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const cols = db.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>;
  assert.ok(cols.some((c) => c.name === 'tags_json'), 'clients.tags_json must be added by migration');

  const app = createApp(db, {
    staticDir: null,
    config: {
      registrationMode: 'open',
      cookieSecure: 'false'
    }
  });

  const reg = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'v096_tester', password: 'StrongPassword96!' })
  });
  assert.equal(reg.status, 201);
  const cookie = extractSessionCookie(reg);

  // Tag normalizer deduplicates case/ё->е
  assert.deepEqual(normalizeClientTags(['Постоянный', 'постоянный', 'Дизайн']), ['Постоянный', 'Дизайн']);
  assert.deepEqual(normalizeClientTagsUi(['Ёлка', 'елка', 'VIP']), ['Ёлка', 'VIP']);

  // Create client with tags + messy Telegram URL
  const createClientRes = await app.request('/api/clients', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      name: 'Артём Соколов',
      phone: '+7 (999) 555-44-33',
      telegram: 'https://t.me/artem_design/?start=1',
      tags: ['Постоянный', 'VIP', 'постоянный']
    })
  });
  assert.equal(createClientRes.status, 201);
  const createdClient = ((await createClientRes.json()) as {
    client: {
      id: string;
      telegram: string | null;
      tags: string[];
    };
  }).client;
  assert.equal(createdClient.telegram, 'artem_design');
  assert.deepEqual(createdClient.tags, ['Постоянный', 'VIP']);

  // Create second client with different tag
  const createClient2 = await app.request('/api/clients', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      name: 'Мария К.',
      tags: ['Разовый']
    })
  });
  assert.equal(createClient2.status, 201);

  // Filter clients by ?tag= and ?q= (ё->е tolerant)
  const byTagRes = await app.request('/api/clients?tag=vip', { headers: { Cookie: cookie } });
  assert.equal(byTagRes.status, 200);
  const byTag = (await byTagRes.json()) as { clients: Array<{ id: string; tags: string[] }> };
  assert.equal(byTag.clients.length, 1);
  assert.equal(byTag.clients[0].id, createdClient.id);

  const byQueryRes = await app.request('/api/clients?q=' + encodeURIComponent('артем'), {
    headers: { Cookie: cookie }
  });
  assert.equal(byQueryRes.status, 200);
  const byQuery = (await byQueryRes.json()) as { clients: Array<{ id: string }> };
  assert.equal(byQuery.clients.length, 1);
  assert.equal(byQuery.clients[0].id, createdClient.id);

  // PATCH tags on client
  const patchClient = await app.request(`/api/clients/${createdClient.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ tags: ['VIP', 'Ретейнер'] })
  });
  assert.equal(patchClient.status, 200);
  const patched = ((await patchClient.json()) as { client: { tags: string[] } }).client;
  assert.deepEqual(patched.tags, ['VIP', 'Ретейнер']);

  // Reject > 10 tags via Zod
  const tooManyTags = await app.request(`/api/clients/${createdClient.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      tags: ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11']
    })
  });
  assert.equal(tooManyTags.status, 400);

  // Create entry WITHOUT explicit `source` (BUG-08 optional source fallback to sender)
  const addEntry = await app.request('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      clientId: createdClient.id,
      amount: 7500,
      status: 'pending',
      sender: 'Артём Соколов',
      createdAt: '2026-02-10'
    })
  });
  assert.equal(addEntry.status, 201);
  const addedEntry = ((await addEntry.json()) as { entry: { source: string; sender: string | null } }).entry;
  assert.equal(addedEntry.sender, 'Артём Соколов');
  assert.equal(addedEntry.source, 'Артём Соколов');

  // Add recurring expense on billingDay 31 and check February 2026 clamping (PB-03)
  const addExp = await app.request('/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'Аренда', amount: 30000, billingDay: 31 })
  });
  assert.equal(addExp.status, 201);

  const febDashRes = await app.request('/api/dashboard?month=2026-02&today=2026-02-10', {
    headers: { Cookie: cookie }
  });
  assert.equal(febDashRes.status, 200);
  const febDash = (await febDashRes.json()) as {
    nextExpense: { name: string; billingDay: number; effectiveDay?: number } | null;
    monthsWithEntries: string[];
  };
  assert.ok(febDash.nextExpense, 'nextExpense must be populated for non-current month');
  assert.equal(febDash.nextExpense?.name, 'Аренда');
  assert.equal(febDash.nextExpense?.billingDay, 31);
  // Pending-only month must NOT appear in monthsWithEntries (PB-11)
  assert.deepEqual(febDash.monthsWithEntries, []);

  // Verify JSON & CSV export include client tags
  const jsonExportRes = await app.request('/api/export?format=json', { headers: { Cookie: cookie } });
  assert.equal(jsonExportRes.status, 200);
  const exportedJson = (await jsonExportRes.json()) as {
    appVersion: string;
    clients: Array<{ id: string; tags: string[] }>;
  };
  assert.equal(exportedJson.appVersion, '0.9.7');
  const expClient = exportedJson.clients.find((c) => c.id === createdClient.id);
  assert.deepEqual(expClient?.tags, ['VIP', 'Ретейнер']);

  const csvExportRes = await app.request('/api/export?format=csv', { headers: { Cookie: cookie } });
  assert.equal(csvExportRes.status, 200);
  const csvText = await csvExportRes.text();
  assert.ok(csvText.includes('Ретейнер'), 'CSV export must include client tags');
});

test('v0.9.6 static anti-regression checks on Vaul drawers & Bounded fonts', () => {
  const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.equal(
    appTsx.includes('vaul-drawer-wrapper'),
    false,
    'BUG-01: vaul-drawer-wrapper must be removed from App.tsx'
  );

  const compDir = path.resolve(process.cwd(), 'src/components');
  for (const file of fs.readdirSync(compDir).filter((f) => f.endsWith('.tsx'))) {
    const content = fs.readFileSync(path.join(compDir, file), 'utf8');
    assert.equal(
      content.includes('shouldScaleBackground'),
      false,
      `BUG-01: ${file} must not use shouldScaleBackground`
    );
  }

  assert.ok(
    fs.existsSync(path.resolve(process.cwd(), 'public/fonts/Bounded-SemiBold.otf')),
    'public/fonts/Bounded-SemiBold.otf must be bundled'
  );
  assert.ok(
    fs.existsSync(path.resolve(process.cwd(), 'public/fonts/Bounded-Bold.otf')),
    'public/fonts/Bounded-Bold.otf must be bundled'
  );
});

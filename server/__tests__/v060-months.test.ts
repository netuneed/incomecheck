import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDatabase } from '../db.js';
import { createApp } from '../app.js';

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/ic_session=([^;]+)/);
  assert.ok(match && match[1], `Expected ic_session cookie, got: ${setCookie}`);
  return `ic_session=${match[1]}`;
}

test('v0.6.0 dashboard monthsWithEntries returns only months with real entries', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v060-'));
  const dbPath = path.join(tmpDir, 'months.db');
  const db = createDatabase(dbPath, { seedDemoData: false });

  t.after(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const app = createApp(db, {
    staticDir: null,
    config: {
      registrationMode: 'open',
      cookieSecure: 'false'
    }
  });

  const regRes = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'months_user', password: 'MonthsPassword123!' })
  });
  assert.equal(regRes.status, 201);
  const cookie = extractSessionCookie(regRes);

  // Clean account has 0 monthsWithEntries even though availableMonths has current month
  const emptyDashRes = await app.request('/api/dashboard?month=2026-12', {
    headers: { Cookie: cookie }
  });
  assert.equal(emptyDashRes.status, 200);
  const emptyDash = (await emptyDashRes.json()) as {
    availableMonths: string[];
    monthsWithEntries: string[];
  };
  assert.deepEqual(emptyDash.monthsWithEntries, []);
  assert.ok(emptyDash.availableMonths.includes('2026-12'));

  // Add entries in 2026-10 and 2026-12
  const add1 = await app.request('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      amount: 12500,
      status: 'received',
      source: 'Зарплата',
      createdAt: '2026-10-15'
    })
  });
  assert.equal(add1.status, 201);

  const add2 = await app.request('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      amount: 5000,
      status: 'pending',
      source: 'Долг',
      sender: 'Клиент Б',
      createdAt: '2026-12-02'
    })
  });
  assert.equal(add2.status, 201);

  // Querying an empty month (2026-11) lists only months with received entries (PB-11: pending-only 2026-12 excluded)
  const dashRes = await app.request('/api/dashboard?month=2026-11', {
    headers: { Cookie: cookie }
  });
  assert.equal(dashRes.status, 200);
  const dash = (await dashRes.json()) as {
    availableMonths: string[];
    monthsWithEntries: string[];
  };
  assert.deepEqual(dash.monthsWithEntries, ['2026-10']);
  assert.ok(dash.availableMonths.includes('2026-11'));
});

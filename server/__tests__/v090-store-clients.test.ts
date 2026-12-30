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

test('v0.9.0: /privacy & /delete-account 200 OK, GET /api/export JSON/CSV, client entries, DELETE /api/account with negative tenant tests', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v090-'));
  const dbPath = path.join(tmpDir, 'v090.db');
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
      cookieSecure: 'false',
      selfHostedFullAccess: true,
      heavyRateLimitMaxPerUser: 20
    }
  });

  // 1. Public store pages (/privacy and /delete-account) work without auth even when staticDir is null
  await t.test('GET /privacy and GET /delete-account return 200 OK HTML without auth', async () => {
    const privacyRes = await app.request('/privacy');
    assert.equal(privacyRes.status, 200);
    assert.ok((privacyRes.headers.get('content-type') ?? '').includes('text/html'));
    assert.equal(privacyRes.headers.get('x-frame-options'), 'DENY');
    const privacyHtml = await privacyRes.text();
    assert.ok(privacyHtml.includes('152-ФЗ'));
    assert.ok(privacyHtml.includes('READ_CONTACTS'));
    assert.ok(privacyHtml.includes('/delete-account'));

    const delPageRes = await app.request('/delete-account');
    assert.equal(delPageRes.status, 200);
    assert.ok((delPageRes.headers.get('content-type') ?? '').includes('text/html'));
    const delHtml = await delPageRes.text();
    assert.ok(delHtml.includes('/api/account'));
    assert.ok(delHtml.includes('novalidate'));
  });

  // Setup User A (owner) and User B (victim / tenant isolation check)
  const regA = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.90' },
    body: JSON.stringify({ username: 'user_alpha_v090', password: 'AlphaPassword123!' })
  });
  assert.equal(regA.status, 201);
  const userA = ((await regA.json()) as { user: { id: string } }).user;
  const cookieA = extractSessionCookie(regA);

  const regB = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.91' },
    body: JSON.stringify({ username: 'user_beta_v090', password: 'BetaPassword123!' })
  });
  assert.equal(regB.status, 201);
  const userB = ((await regB.json()) as { user: { id: string } }).user;
  const cookieB = extractSessionCookie(regB);

  // Seed User A and User B with clients, entries, expenses, tokens, notification prefs
  const clientARes = await app.request('/api/clients', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({
      name: '=FormulaClient',
      phone: '+7 999 100-00-01',
      telegram: '@alpha_client',
      note: 'Test note, with comma'
    })
  });
  assert.equal(clientARes.status, 201);
  const clientA = ((await clientARes.json()) as { client: { id: string } }).client;

  const entryAPending = await app.request('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({
      clientId: clientA.id,
      amount: 12000,
      status: 'pending',
      source: 'Долг',
      note: '+SUM(A1:A2)'
    })
  });
  assert.equal(entryAPending.status, 201);

  const entryAReceived = await app.request('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({
      clientId: clientA.id,
      amount: 8500,
      status: 'received',
      source: 'Проект',
      createdAt: '2026-10-15'
    })
  });
  assert.equal(entryAReceived.status, 201);

  const expARes = await app.request('/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({ name: 'VPS', amount: 1200, billingDay: 15 })
  });
  assert.equal(expARes.status, 201);

  const tokARes = await app.request('/api/auth/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({ label: 'CLI Alpha' })
  });
  assert.equal(tokARes.status, 201);
  const tokenA = ((await tokARes.json()) as { token: string }).token;

  await app.request('/api/notifications/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({ channel: 'app', reminderTime: '10:00' })
  });

  // User B data (must stay completely isolated from export & account deletion!)
  const clientBRes = await app.request('/api/clients', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieB },
    body: JSON.stringify({ name: 'Beta Secret Client', phone: '+7 999 222-33-44' })
  });
  assert.equal(clientBRes.status, 201);
  const clientB = ((await clientBRes.json()) as { client: { id: string } }).client;

  await app.request('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieB },
    body: JSON.stringify({
      clientId: clientB.id,
      amount: 77777,
      status: 'received',
      source: 'Beta Secret Income'
    })
  });

  // 2. GET /api/clients/:id/entries returns cross-month history and enforces isolation
  await t.test('GET /api/clients/:id/entries returns all client entries and blocks cross-tenant access', async () => {
    const crossRes = await app.request(`/api/clients/${clientA.id}/entries`, {
      headers: { Cookie: cookieB }
    });
    assert.equal(crossRes.status, 404);

    const ownRes = await app.request(`/api/clients/${clientA.id}/entries`, {
      headers: { Cookie: cookieA }
    });
    assert.equal(ownRes.status, 200);
    const data = (await ownRes.json()) as {
      pendingEntries: Array<{ amount: number }>;
      receivedEntries: Array<{ amount: number }>;
    };
    assert.equal(data.pendingEntries.length, 1);
    assert.equal(data.pendingEntries[0].amount, 12000);
    assert.equal(data.receivedEntries.length, 1);
    assert.equal(data.receivedEntries[0].amount, 8500);
  });

  // 3. GET /api/export JSON & CSV (auth, format validation, tenant isolation, CSV formula protection)
  await t.test('GET /api/export exports JSON and formula-safe CSV strictly isolated to current user', async () => {
    assert.equal((await app.request('/api/export?format=json')).status, 401);

    const badFmt = await app.request('/api/export?format=xml', { headers: { Cookie: cookieA } });
    assert.equal(badFmt.status, 400);

    const jsonRes = await app.request('/api/export?format=json', { headers: { Cookie: cookieA } });
    assert.equal(jsonRes.status, 200);
    assert.ok((jsonRes.headers.get('content-disposition') ?? '').includes('.json'));
    const jsonText = await jsonRes.text();
    assert.equal(jsonText.includes('Beta Secret'), false, 'Export must never leak another user data');
    assert.equal(jsonText.includes('password_hash'), false, 'Export must never leak password hashes');
    const exported = JSON.parse(jsonText) as {
      appVersion: string;
      account: { username: string };
      clients: unknown[];
      entries: unknown[];
      expenses: unknown[];
    };
    assert.equal(exported.appVersion, '0.9.4');
    assert.equal(exported.account.username, 'user_alpha_v090');
    assert.equal(exported.clients.length, 1);
    assert.equal(exported.entries.length, 2);
    assert.equal(exported.expenses.length, 1);

    const csvRes = await app.request('/api/export?format=csv', { headers: { Cookie: cookieA } });
    assert.equal(csvRes.status, 200);
    assert.ok((csvRes.headers.get('content-type') ?? '').includes('text/csv'));
    assert.ok((csvRes.headers.get('content-disposition') ?? '').includes('.csv'));
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    assert.equal(csvBytes[0], 0xef, 'CSV bytes must start with UTF-8 BOM (0xEF)');
    assert.equal(csvBytes[1], 0xbb, 'CSV bytes must start with UTF-8 BOM (0xBB)');
    assert.equal(csvBytes[2], 0xbf, 'CSV bytes must start with UTF-8 BOM (0xBF)');
    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    assert.ok(csvText.startsWith('record_type,id,'), 'CSV must start with expected header');
    assert.equal(csvText.includes('Beta Secret'), false, 'CSV export must never leak another user data');
    assert.ok(csvText.includes("'=FormulaClient"), 'CSV must neutralize leading = formula injection');
    assert.ok(csvText.includes("'+SUM(A1:A2)"), 'CSV must neutralize leading + formula injection');
  });

  // 4. DELETE /api/account security negative tests + atomic full deletion
  await t.test('DELETE /api/account rejects unauth, CLI token, wrong password, ignores forged userId, and wipes all user tables atomically', async () => {
    // Unauthenticated -> 401
    const unauth = await app.request('/api/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'AlphaPassword123!' })
    });
    assert.equal(unauth.status, 401);

    // CLI API token cannot delete account -> 403
    const viaToken = await app.request('/api/account', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`
      },
      body: JSON.stringify({ password: 'AlphaPassword123!' })
    });
    assert.equal(viaToken.status, 403);

    // Wrong password (even if forged userId of User B is passed!) -> 403 and BOTH users survive
    const wrongPw = await app.request('/api/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ userId: userB.id, password: 'WrongPassword999!' })
    });
    assert.equal(wrongPw.status, 403);

    // Missing confirmation -> 400
    const noConfirm = await app.request('/api/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ userId: userB.id })
    });
    assert.equal(noConfirm.status, 400);

    // Valid deletion by User A (even attempting to pass User B's id in body -> MUST only delete User A!)
    const delA = await app.request('/api/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ userId: userB.id, password: 'AlphaPassword123!' })
    });
    assert.equal(delA.status, 200);
    const delBody = (await delA.json()) as { deleted: boolean };
    assert.equal(delBody.deleted, true);

    // Verify User A's session is dead & zero rows remain in any table for User A
    const afterA = await app.request('/api/auth/me', { headers: { Cookie: cookieA } });
    assert.equal(afterA.status, 401);

    const tablesToCheck = [
      ['users', 'id'],
      ['sessions', 'user_id'],
      ['entries', 'user_id'],
      ['expenses', 'user_id'],
      ['clients', 'user_id'],
      ['api_tokens', 'user_id'],
      ['user_notification_preferences', 'user_id'],
      ['action_log', 'user_id']
    ] as const;

    for (const [table, col] of tablesToCheck) {
      const row = db
        .prepare(`SELECT COUNT(*) as c FROM ${table} WHERE ${col} = ?`)
        .get(userA.id) as { c: number };
      assert.equal(Number(row.c), 0, `Expected 0 rows for deleted user in ${table}`);
    }

    // CRITICAL NEGATIVE CHECK: User B and all their data MUST remain 100% untouched!
    const meB = await app.request('/api/auth/me', { headers: { Cookie: cookieB } });
    assert.equal(meB.status, 200);
    const dashBRes = await app.request('/api/dashboard', { headers: { Cookie: cookieB } });
    assert.equal(dashBRes.status, 200);
    const dashB = (await dashBRes.json()) as {
      clients: Array<{ id: string }>;
      receivedTotal: number;
    };
    assert.equal(dashB.clients.length, 1);
    assert.equal(dashB.receivedTotal, 77777);
  });
});

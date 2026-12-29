import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase, DEFAULT_USER_ID } from '../db.js';
import { createApp } from '../app.js';
import { runDatabaseBackup } from '../backup.js';
import { computeTelegramAuthHash } from '../telegramAuth.js';

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/ic_session=([^;]+)/);
  assert.ok(match && match[1], `Expected ic_session cookie, got: ${setCookie}`);
  return `ic_session=${match[1]}`;
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Auth, Owner Bootstrap migration, Multi-user isolation, Passkeys, Sync idempotency, and Backup', async (t) => {
  const tmpDir = makeTempDir('incomecheck-test-');
  const dbPath = path.join(tmpDir, 'test.db');
  const db = createDatabase(dbPath, { seedDemoData: true });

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
      registrationMode: 'invite',
      cookieSecure: 'false',
      registerRateLimitMaxPerIp: 25,
      rateLimitMaxPerIp: 25,
      rateLimitMaxPerPair: 4,
      rateLimitWindowMs: 60_000
    }
  });

  // 1. Deny-by-default: unauthenticated access to protected endpoints -> 401
  await t.test('Deny-by-default returns 401 without session', async () => {
    const protectedRequests = [
      ['GET', '/api/dashboard'],
      ['GET', '/api/entries'],
      ['POST', '/api/entries'],
      ['GET', '/api/expenses'],
      ['POST', '/api/sync/batch'],
      ['POST', '/api/reconcile/preview'],
      ['GET', '/api/auth/me'],
      ['GET', '/api/auth/invites'],
      ['GET', '/api/auth/tokens'],
      ['GET', '/api/auth/passkeys']
    ] as const;

    for (const [method, url] of protectedRequests) {
      const res = await app.request(url, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? '{}' : undefined
      });
      assert.equal(res.status, 401, `Expected 401 for ${method} ${url}, got ${res.status}`);
    }
  });

  // 2. Owner Bootstrap migrates all default_user rows without losing a ruble
  let ownerCookie = '';
  let ownerEntryId = '';
  let ownerPendingId = '';
  let ownerExpenseId = '';

  await t.test('Owner bootstrap migrates existing default_user data atomically', async () => {
    const statusBefore = await app.request('/api/auth/status');
    assert.equal(statusBefore.status, 200);
    const beforeJson = (await statusBefore.json()) as { needsOwnerSetup: boolean; authenticated: boolean };
    assert.equal(beforeJson.needsOwnerSetup, true);
    assert.equal(beforeJson.authenticated, false);

    const regRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'owner_main',
        displayName: 'Владелец',
        password: 'StrongPassword123!'
      })
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as {
      user: { id: string; role: string; username: string };
      migratedRecords: number;
    };
    assert.equal(regJson.user.role, 'owner');
    assert.ok(regJson.migratedRecords > 0, 'Expected migratedRecords > 0');
    ownerCookie = extractSessionCookie(regRes);

    // Zero rows should remain under default_user
    const leftoverEntries = db
      .prepare('SELECT COUNT(*) as c FROM entries WHERE user_id = ?')
      .get(DEFAULT_USER_ID) as { c: number };
    const leftoverExpenses = db
      .prepare('SELECT COUNT(*) as c FROM expenses WHERE user_id = ?')
      .get(DEFAULT_USER_ID) as { c: number };
    assert.equal(leftoverEntries.c, 0);
    assert.equal(leftoverExpenses.c, 0);

    // Verify migrated dashboard totals match v6 demo dataset
    const dashRes = await app.request('/api/dashboard', {
      headers: { Cookie: ownerCookie }
    });
    assert.equal(dashRes.status, 200);
    const dash = (await dashRes.json()) as {
      receivedTotal: number;
      pendingTotal: number;
      expensesTotal: number;
      pendingEntries: Array<{ id: string }>;
      receivedEntries: Array<{ id: string }>;
      expenses: Array<{ id: string }>;
    };
    assert.equal(dash.receivedTotal, 102924);
    assert.equal(dash.pendingTotal, 17000);
    assert.equal(dash.expensesTotal, 13000);
    ownerPendingId = dash.pendingEntries[0].id;
    ownerEntryId = dash.receivedEntries[0].id;
    ownerExpenseId = dash.expenses[0].id;
  });

  // 3. Session rotation, logout revocation, forged cookie, CSRF check, and rate limit
  await t.test('Session rotation, logout revocation, forged cookie, CSRF, and rate limiting', async () => {
    const oldCookie = ownerCookie;

    // Login rotates session token and revokes old session
    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: oldCookie },
      body: JSON.stringify({ username: 'owner_main', password: 'StrongPassword123!' })
    });
    assert.equal(loginRes.status, 200);
    const rotatedCookie = extractSessionCookie(loginRes);
    assert.notEqual(rotatedCookie, oldCookie);

    const oldCheck = await app.request('/api/auth/me', { headers: { Cookie: oldCookie } });
    assert.equal(oldCheck.status, 401, 'Old rotated session should be revoked');

    // Forged session -> 401
    const forgedCheck = await app.request('/api/dashboard', {
      headers: { Cookie: 'ic_session=forged_invalid_token_value_1234567890' }
    });
    assert.equal(forgedCheck.status, 401);

    // Cross-site CSRF attempt -> 403
    const csrfRes = await app.request('/api/entries', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: rotatedCookie,
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site'
      },
      body: JSON.stringify({ amount: 500, status: 'pending', source: 'Проект' })
    });
    assert.equal(csrfRes.status, 403);

    // Logout revokes active session
    const logoutRes = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: rotatedCookie }
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await app.request('/api/dashboard', { headers: { Cookie: rotatedCookie } });
    assert.equal(afterLogout.status, 401, 'Logged-out session must return 401');

    // Rate limit on wrong passwords from a distinct IP
    for (let i = 0; i < 4; i += 1) {
      const bad = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.10' },
        body: JSON.stringify({ username: 'owner_main', password: 'WrongPassword!' })
      });
      assert.equal(bad.status, 401);
    }
    const limited = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.10' },
      body: JSON.stringify({ username: 'owner_main', password: 'WrongPassword!' })
    });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after'));

    // Re-authenticate owner cleanly from primary test IP
    const relogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '203.0.113.1' },
      body: JSON.stringify({ username: 'owner_main', password: 'StrongPassword123!' })
    });
    assert.equal(relogin.status, 200);
    ownerCookie = extractSessionCookie(relogin);
  });

  // 4. WebAuthn Passkey routes smoke + invalid challenge rejection
  await t.test('WebAuthn passkey options & invalid challenge validation', async () => {
    const regOptRes = await app.request('/api/auth/passkey/register/options', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        Origin: 'http://localhost:5173'
      },
      body: '{}'
    });
    assert.equal(regOptRes.status, 200);
    const regOpt = (await regOptRes.json()) as {
      challengeId: string;
      options: { challenge: string; rp: { id: string }; authenticatorSelection: { residentKey: string } };
    };
    assert.ok(regOpt.challengeId);
    assert.ok(regOpt.options.challenge);
    assert.equal(regOpt.options.rp.id, 'localhost');
    assert.equal(regOpt.options.authenticatorSelection.residentKey, 'required');

    // Invalid challengeId -> 400
    const badVerify = await app.request('/api/auth/passkey/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ challengeId: 'non-existent-challenge', response: {} })
    });
    assert.equal(badVerify.status, 400);

    // Valid challengeId with malformed attestation -> 400 and challenge consumed
    const badAttest = await app.request('/api/auth/passkey/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ challengeId: regOpt.challengeId, response: { id: 'fake' } })
    });
    assert.equal(badAttest.status, 400);

    // Login options (public)
    const loginOptRes = await app.request('/api/auth/passkey/login/options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: '{}'
    });
    assert.equal(loginOptRes.status, 200);
    const loginOpt = (await loginOptRes.json()) as { challengeId: string; options: { challenge: string } };
    assert.ok(loginOpt.challengeId);

    const badLoginVerify = await app.request('/api/auth/passkey/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId: loginOpt.challengeId, response: { id: 'unknown-cred' } })
    });
    assert.equal(badLoginVerify.status, 401);
  });

  // 5. Invites & Multi-user isolation negative tests
  let userBCookie = '';

  await t.test('Invites lifecycle and strict multi-user isolation', async () => {
    // Registration without invite code fails in invite mode
    const noInviteRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'stranger', password: 'Password1234!' })
    });
    assert.equal(noInviteRes.status, 400);

    // Owner creates 1-use invite and a second invite to revoke
    const inv1Res = await app.request('/api/auth/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ label: 'Коллега', maxUses: 1, expiresInDays: 7 })
    });
    assert.equal(inv1Res.status, 201);
    const inv1 = (await inv1Res.json()) as { code: string; invite: { id: string } };

    const inv2Res = await app.request('/api/auth/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ label: 'Отозванный', maxUses: 1, expiresInDays: 7 })
    });
    assert.equal(inv2Res.status, 201);
    const inv2 = (await inv2Res.json()) as { code: string; invite: { id: string } };

    // Revoke inv2
    const delInv2 = await app.request(`/api/auth/invites/${inv2.invite.id}`, {
      method: 'DELETE',
      headers: { Cookie: ownerCookie }
    });
    assert.equal(delInv2.status, 200);

    // Revoked invite fails
    const regRevoked = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'user_revoked', password: 'Password1234!', inviteCode: inv2.code })
    });
    assert.equal(regRevoked.status, 403);

    // Register User B with valid 1-use invite
    const regB = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'user_beta',
        displayName: 'Второй Пользователь',
        password: 'BetaPassword123!',
        inviteCode: inv1.code
      })
    });
    assert.equal(regB.status, 201);
    const regBJson = (await regB.json()) as { user: { role: string }; migratedRecords: number };
    assert.equal(regBJson.user.role, 'user');
    assert.equal(regBJson.migratedRecords, 0);
    userBCookie = extractSessionCookie(regB);

    // Exhausted invite cannot be reused
    const regReuse = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'user_gamma', password: 'GammaPassword123!', inviteCode: inv1.code })
    });
    assert.equal(regReuse.status, 403);

    // User B gets completely clean dashboard (0 RUB, no owner data)
    const dashBRes = await app.request('/api/dashboard', { headers: { Cookie: userBCookie } });
    assert.equal(dashBRes.status, 200);
    const dashB = (await dashBRes.json()) as {
      receivedTotal: number;
      pendingTotal: number;
      expensesTotal: number;
      pendingEntries: unknown[];
      expenses: unknown[];
    };
    assert.equal(dashB.receivedTotal, 0);
    assert.equal(dashB.pendingTotal, 0);
    assert.equal(dashB.expensesTotal, 0);
    assert.equal(dashB.pendingEntries.length, 0);
    assert.equal(dashB.expenses.length, 0);

    // Regular user cannot read/create/delete invites -> 403
    assert.equal((await app.request('/api/auth/invites', { headers: { Cookie: userBCookie } })).status, 403);
    assert.equal(
      (
        await app.request('/api/auth/invites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: userBCookie },
          body: JSON.stringify({ label: 'Hack' })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await app.request(`/api/auth/invites/${inv1.invite.id}`, {
          method: 'DELETE',
          headers: { Cookie: userBCookie }
        })
      ).status,
      403
    );

    // User B cannot read/modify/delete/receive/reopen Owner's entries or expenses -> 404 & 0 DB mutation
    const crossAttacks = [
      await app.request(`/api/entries/${ownerPendingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: userBCookie },
        body: JSON.stringify({ amount: 1 })
      }),
      await app.request(`/api/entries/${ownerPendingId}`, {
        method: 'DELETE',
        headers: { Cookie: userBCookie }
      }),
      await app.request(`/api/entries/${ownerPendingId}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userBCookie },
        body: '{}'
      }),
      await app.request(`/api/entries/${ownerEntryId}/reopen`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userBCookie },
        body: '{}'
      }),
      await app.request(`/api/expenses/${ownerExpenseId}`, {
        method: 'DELETE',
        headers: { Cookie: userBCookie }
      }),
      await app.request(`/api/expenses/${ownerExpenseId}/toggle-paid`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userBCookie },
        body: JSON.stringify({ month: '2026-12' })
      })
    ];

    for (const resp of crossAttacks) {
      assert.equal(resp.status, 404, `Expected 404 on cross-user access, got ${resp.status}`);
    }

    // Confirm Owner's totals remain untouched
    const dashOwnerAfter = (await (
      await app.request('/api/dashboard', { headers: { Cookie: ownerCookie } })
    ).json()) as { receivedTotal: number; pendingTotal: number; expensesTotal: number };
    assert.equal(dashOwnerAfter.receivedTotal, 102924);
    assert.equal(dashOwnerAfter.pendingTotal, 17000);
    assert.equal(dashOwnerAfter.expensesTotal, 13000);
  });

  // 6. Personal API token (Bearer auth for CLI/AI)
  await t.test('Personal API token works for business routes and cannot manage auth', async () => {
    const tokRes = await app.request('/api/auth/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ label: 'Test CLI' })
    });
    assert.equal(tokRes.status, 201);
    const { token, tokenMeta } = (await tokRes.json()) as { token: string; tokenMeta: { id: string } };
    assert.ok(token.startsWith('ic_'));

    const bearerDash = await app.request('/api/dashboard', {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(bearerDash.status, 200);

    // Token cannot mint invites or other tokens
    const tokInv = await app.request('/api/auth/invites', {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(tokInv.status, 403);

    // Revoke token -> 401
    const revokeRes = await app.request(`/api/auth/tokens/${tokenMeta.id}`, {
      method: 'DELETE',
      headers: { Cookie: ownerCookie }
    });
    assert.equal(revokeRes.status, 200);

    const afterRevoke = await app.request('/api/dashboard', {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(afterRevoke.status, 401);
  });

  // 7. Offline sync batch idempotency & cross-user isolation
  await t.test('POST /api/sync/batch is idempotent by clientOpId and isolated per user', async () => {
    const clientEntryId = crypto.randomUUID();
    const clientExpId = crypto.randomUUID();
    const ops = [
      {
        clientOpId: 'op-add-entry-1',
        kind: 'add_entry',
        payload: {
          id: clientEntryId,
          amount: 4200,
          status: 'pending',
          source: 'Проект',
          sender: 'Офлайн тест'
        }
      },
      {
        clientOpId: 'op-mark-recv-1',
        kind: 'mark_received',
        payload: {
          entryId: clientEntryId
        }
      },
      {
        clientOpId: 'op-create-exp-1',
        kind: 'create_expense',
        payload: {
          id: clientExpId,
          name: 'Облако',
          amount: 750,
          billingDay: 10
        }
      }
    ];

    const first = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userBCookie },
      body: JSON.stringify({ operations: ops })
    });
    assert.equal(first.status, 200);
    const firstJson = (await first.json()) as { syncedCount: number; replayedCount: number };
    assert.equal(firstJson.syncedCount, 3);
    assert.equal(firstJson.replayedCount, 0);

    // Replay the exact same batch -> zero duplicates
    const replay = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userBCookie },
      body: JSON.stringify({ operations: ops })
    });
    assert.equal(replay.status, 200);
    const replayJson = (await replay.json()) as { syncedCount: number; replayedCount: number };
    assert.equal(replayJson.syncedCount, 0);
    assert.equal(replayJson.replayedCount, 3);

    const dashB = (await (
      await app.request('/api/dashboard', { headers: { Cookie: userBCookie } })
    ).json()) as { receivedTotal: number; expensesTotal: number; receivedEntries: unknown[] };
    assert.equal(dashB.receivedTotal, 4200);
    assert.equal(dashB.expensesTotal, 750);
    assert.equal(dashB.receivedEntries.length, 1);

    // Cross-user sync attack: User B tries to receive Owner's pending entry via sync batch
    const crossSync = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userBCookie },
      body: JSON.stringify({
        operations: [
          {
            clientOpId: 'op-cross-attack-1',
            kind: 'mark_received',
            payload: { entryId: ownerPendingId }
          }
        ]
      })
    });
    assert.equal(crossSync.status, 200);
    const crossJson = (await crossSync.json()) as { results: Array<{ status: string }> };
    assert.equal(crossJson.results[0].status, 'skipped');
  });

  // 8. Backup script creates valid gzip SQLite archive and rotates to keep 7
  await t.test('Database backup produces restorable .sqlite.gz and rotates last 7 archives', async () => {
    const backupDir = path.join(tmpDir, 'backups');
    let latestArchive = '';
    for (let i = 0; i < 9; i += 1) {
      const res = await runDatabaseBackup({ dbPath, backupDir, keep: 7 });
      latestArchive = res.archivePath;
      assert.ok(fs.existsSync(res.archivePath));
      assert.ok(res.bytes > 100);
    }

    const archives = fs.readdirSync(backupDir).filter((f) => f.endsWith('.sqlite.gz'));
    assert.equal(archives.length, 7, `Expected 7 rotated backups, found ${archives.length}`);

    // Decompress latest archive and verify SQLite integrity + rows
    const restoredPath = path.join(tmpDir, 'restored.sqlite');
    const gzBytes = fs.readFileSync(latestArchive);
    fs.writeFileSync(restoredPath, zlib.gunzipSync(gzBytes));

    const restoredDb = new DatabaseSync(restoredPath);
    try {
      const userCount = restoredDb.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
      const entryCount = restoredDb.prepare('SELECT COUNT(*) as c FROM entries').get() as { c: number };
      assert.equal(userCount.c, 2);
      assert.ok(entryCount.c >= 10);
    } finally {
      restoredDb.close();
    }
  });
});

test('Telegram Auth HMAC verification, replay protection, owner bootstrap, invites, and account linking', async (t) => {
  const TEST_BOT_TOKEN = '123456789:TEST_TELEGRAM_BOT_SECRET_TOKEN_XYZ';
  const TEST_BOT_USERNAME = 'incomecheck_test_bot';

  const makeSignedPayload = (overrides: {
    id: string;
    first_name: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
    auth_date?: number;
  }) => {
    const base = {
      auth_date: Math.floor(Date.now() / 1000),
      ...overrides
    };
    const hash = computeTelegramAuthHash(base, TEST_BOT_TOKEN);
    return { ...base, hash };
  };

  // Scenario A: Telegram disabled locally when env vars missing
  await t.test('Reports telegram.enabled=false when bot env vars are unset', async () => {
    const tmpDir = makeTempDir('incomecheck-tg-disabled-');
    const db = createDatabase(path.join(tmpDir, 'test.db'), { seedDemoData: false });
    try {
      const app = createApp(db, {
        staticDir: null,
        config: { telegramBotToken: null, telegramBotUsername: null, cookieSecure: 'false' }
      });
      const statusRes = await app.request('/api/auth/status');
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as {
        telegram: { enabled: boolean; botUsername: string | null };
      };
      assert.equal(statusJson.telegram.enabled, false);
      assert.equal(statusJson.telegram.botUsername, null);

      const loginRes = await app.request('/api/auth/telegram/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makeSignedPayload({ id: '10001', first_name: 'Ivan' }))
      });
      assert.equal(loginRes.status, 503);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // Scenario B: Full Telegram security matrix on invite-mode server with seeded default_user
  const tmpDir = makeTempDir('incomecheck-tg-sec-');
  const dbPath = path.join(tmpDir, 'tg-test.db');
  const db = createDatabase(dbPath, { seedDemoData: true });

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
      registrationMode: 'invite',
      cookieSecure: 'false',
      telegramBotToken: TEST_BOT_TOKEN,
      telegramBotUsername: TEST_BOT_USERNAME,
      rateLimitMaxPerIp: 50
    }
  });

  let ownerCookie = '';
  const ownerFirstPayload = makeSignedPayload({
    id: '7001001',
    first_name: 'Демо',
    username: 'demo_owner'
  });

  await t.test('Status reports telegram.enabled=true and botUsername without leaking bot token', async () => {
    const res = await app.request('/api/auth/status');
    assert.equal(res.status, 200);
    const rawText = await res.text();
    assert.ok(!rawText.includes(TEST_BOT_TOKEN), 'Bot token must never leak in /api/auth/status');
    const json = JSON.parse(rawText) as {
      needsOwnerSetup: boolean;
      telegram: { enabled: boolean; botUsername: string | null };
    };
    assert.equal(json.needsOwnerSetup, true);
    assert.equal(json.telegram.enabled, true);
    assert.equal(json.telegram.botUsername, TEST_BOT_USERNAME);
  });

  await t.test('Rejects forged hash, stale auth_date (>300s), and future auth_date (>60s) with 401', async () => {
    // Forged hash
    const forged = { ...ownerFirstPayload, hash: 'a'.repeat(64) };
    const forgedRes = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(forged)
    });
    assert.equal(forgedRes.status, 401);

    // Tampered field with original valid hash
    const tampered = { ...ownerFirstPayload, first_name: 'Hacker' };
    const tamperedRes = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tampered)
    });
    assert.equal(tamperedRes.status, 401);

    // Stale auth_date (> 300s old)
    const stale = makeSignedPayload({
      id: '7001001',
      first_name: 'Демо',
      auth_date: Math.floor(Date.now() / 1000) - 305
    });
    const staleRes = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stale)
    });
    assert.equal(staleRes.status, 401);

    // Future auth_date (> 60s ahead)
    const future = makeSignedPayload({
      id: '7001001',
      first_name: 'Демо',
      auth_date: Math.floor(Date.now() / 1000) + 120
    });
    const futureRes = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(future)
    });
    assert.equal(futureRes.status, 401);
  });

  await t.test('Owner bootstrap via valid Telegram payload migrates default_user and blocks replay', async () => {
    const res = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ownerFirstPayload)
    });
    assert.equal(res.status, 201);
    const json = (await res.json()) as {
      user: { role: string; username: string };
      migratedRecords: number;
      telegramLink: { telegramId: string; username: string | null; notificationsEnabled: boolean };
    };
    assert.equal(json.user.role, 'owner');
    assert.equal(json.user.username, 'demo_owner');
    assert.ok(json.migratedRecords > 0);
    assert.equal(json.telegramLink.telegramId, '7001001');
    assert.equal(json.telegramLink.username, 'demo_owner');
    assert.equal(json.telegramLink.notificationsEnabled, true);
    ownerCookie = extractSessionCookie(res);

    // Replay of the EXACT same valid signed payload must be rejected -> 401
    const replayRes = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ownerFirstPayload)
    });
    assert.equal(replayRes.status, 401);

    // Subsequent fresh valid login by same linked Telegram ID -> 200 and session rotation
    const freshLoginPayload = makeSignedPayload({
      id: '7001001',
      first_name: 'Демо',
      username: 'demo_owner',
      auth_date: Math.floor(Date.now() / 1000) - 2
    });
    const freshRes = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify(freshLoginPayload)
    });
    assert.equal(freshRes.status, 200);
    const rotated = extractSessionCookie(freshRes);
    assert.notEqual(rotated, ownerCookie);
    ownerCookie = rotated;
  });

  await t.test('Invite mode rejects new Telegram user without invite (403) and accepts valid invite (201)', async () => {
    // New Telegram user without invite -> 403
    const noInvitePayload = makeSignedPayload({
      id: '7002002',
      first_name: 'Алексей',
      username: 'alex_new'
    });
    const noInvRes = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(noInvitePayload)
    });
    assert.equal(noInvRes.status, 403);

    // Owner creates 1-use invite
    const invRes = await app.request('/api/auth/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ label: 'Telegram Друг', maxUses: 1, expiresInDays: 7 })
    });
    assert.equal(invRes.status, 201);
    const { code } = (await invRes.json()) as { code: string };

    // New Telegram user with valid invite -> 201 isolated user
    const withInvitePayload = makeSignedPayload({
      id: '7002002',
      first_name: 'Алексей',
      username: 'alex_new',
      auth_date: Math.floor(Date.now() / 1000) - 3
    });
    const okRes = await app.request('/api/auth/telegram/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...withInvitePayload, inviteCode: code })
    });
    assert.equal(okRes.status, 201);
    const okJson = (await okRes.json()) as { user: { role: string }; migratedRecords: number };
    assert.equal(okJson.user.role, 'user');
    assert.equal(okJson.migratedRecords, 0);
  });

  await t.test('Authenticated user can link, toggle notifications, unlink, and duplicate telegram_id returns 409', async () => {
    // Create a password-based user via invite
    const invRes = await app.request('/api/auth/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ label: 'PassUser', maxUses: 1 })
    });
    const { code } = (await invRes.json()) as { code: string };

    const regRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'pass_member',
        password: 'StrongPassword999!',
        inviteCode: code
      })
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as { user: { username: string; displayName: string } };
    assert.equal(regJson.user.displayName, 'pass_member');
    const memberCookie = extractSessionCookie(regRes);

    // Attempt to link Owner's already-linked telegram_id (7001001) to pass_member -> 409
    const dupPayload = makeSignedPayload({
      id: '7001001',
      first_name: 'Демо',
      username: 'demo_owner',
      auth_date: Math.floor(Date.now() / 1000) - 4
    });
    const dupRes = await app.request('/api/auth/telegram/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
      body: JSON.stringify(dupPayload)
    });
    assert.equal(dupRes.status, 409);

    // Link a fresh telegram_id to pass_member -> 201
    const linkPayload = makeSignedPayload({
      id: '7003003',
      first_name: 'Мария',
      username: 'maria_tg'
    });
    const linkRes = await app.request('/api/auth/telegram/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
      body: JSON.stringify(linkPayload)
    });
    assert.equal(linkRes.status, 201);
    const linkJson = (await linkRes.json()) as {
      telegramLink: { telegramId: string; username: string | null; notificationsEnabled: boolean };
    };
    assert.equal(linkJson.telegramLink.telegramId, '7003003');
    assert.equal(linkJson.telegramLink.username, 'maria_tg');
    assert.equal(linkJson.telegramLink.notificationsEnabled, true);

    // Toggle notifications off
    const notifRes = await app.request('/api/auth/telegram/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
      body: JSON.stringify({ enabled: false })
    });
    assert.equal(notifRes.status, 200);
    const notifJson = (await notifRes.json()) as { telegramLink: { notificationsEnabled: boolean } };
    assert.equal(notifJson.telegramLink.notificationsEnabled, false);

    // Unlink Telegram -> 200
    const unlinkRes = await app.request('/api/auth/telegram/link', {
      method: 'DELETE',
      headers: { Cookie: memberCookie }
    });
    assert.equal(unlinkRes.status, 200);

    // Notifications PATCH after unlink -> 404
    const notifAfterUnlink = await app.request('/api/auth/telegram/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
      body: JSON.stringify({ enabled: true })
    });
    assert.equal(notifAfterUnlink.status, 404);
  });
});

test('Mobile Bearer session transport, ALLOWED_ORIGINS strict CORS, revocation, and multi-user isolation', async (t) => {
  const tmpDir = makeTempDir('incomecheck-bearer-');
  const dbPath = path.join(tmpDir, 'bearer-test.db');
  const db = createDatabase(dbPath, { seedDemoData: true });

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
      isProduction: true,
      publicOrigin: 'https://incomecheck.example',
      allowedOrigins: ['https://localhost', '*', 'javascript:alert(1)'],
      registrationMode: 'invite',
      cookieSecure: 'false',
      rateLimitMaxPerIp: 50,
      rateLimitMaxPerPair: 20
    }
  });

  let ownerBearer = '';
  let ownerEntryId = '';
  let userBBearer = '';

  await t.test('Web registration WITHOUT X-Auth-Transport: bearer does NOT leak sessionToken in JSON', async () => {
    const regRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://incomecheck.example'
      },
      body: JSON.stringify({
        username: 'mobile_owner',
        displayName: 'Владелец',
        password: 'StrongPassword123!'
      })
    });
    assert.equal(regRes.status, 201);
    const json = (await regRes.json()) as Record<string, unknown>;
    assert.equal('sessionToken' in json, false, 'Web JSON must never contain sessionToken');

    // Web login without X-Auth-Transport header also must NOT expose sessionToken
    const webLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://incomecheck.example'
      },
      body: JSON.stringify({
        username: 'mobile_owner',
        password: 'StrongPassword123!'
      })
    });
    assert.equal(webLogin.status, 200);
    const webLoginJson = (await webLogin.json()) as Record<string, unknown>;
    assert.equal('sessionToken' in webLoginJson, false, 'Web login must not leak sessionToken');
  });

  await t.test('CORS allowlist allows explicit ALLOWED_ORIGINS and rejects arbitrary origins and wildcards', async () => {
    const okCors = await app.request('/api/health', {
      headers: { Origin: 'https://localhost' }
    });
    assert.equal(okCors.status, 200);
    assert.equal(okCors.headers.get('access-control-allow-origin'), 'https://localhost');

    const okPreflight = await app.request('/api/auth/login', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://localhost',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, X-Auth-Transport, Authorization'
      }
    });
    assert.equal(okPreflight.headers.get('access-control-allow-origin'), 'https://localhost');
    const allowHeaders = (okPreflight.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    assert.ok(allowHeaders.includes('x-auth-transport'), 'CORS must allow X-Auth-Transport header');
    assert.ok(allowHeaders.includes('authorization'), 'CORS must allow Authorization header');

    const evilCors = await app.request('/api/health', {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(evilCors.status, 200);
    assert.equal(
      evilCors.headers.get('access-control-allow-origin'),
      null,
      'Disallowed origin must not receive Access-Control-Allow-Origin'
    );

    const evilLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
        'X-Auth-Transport': 'bearer'
      },
      body: JSON.stringify({
        username: 'mobile_owner',
        password: 'StrongPassword123!'
      })
    });
    assert.equal(evilLogin.status, 403, 'Disallowed origin must be blocked even with X-Auth-Transport: bearer');
  });

  await t.test('Bearer session login works across API, interactive owner routes, and is revoked by /api/auth/logout', async () => {
    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        'Sec-Fetch-Site': 'cross-site',
        'X-Auth-Transport': 'bearer'
      },
      body: JSON.stringify({
        username: 'mobile_owner',
        password: 'StrongPassword123!'
      })
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.headers.get('access-control-allow-origin'), 'https://localhost');
    const loginJson = (await loginRes.json()) as {
      user: { role: string };
      sessionToken?: string;
    };
    assert.equal(loginJson.user.role, 'owner');
    assert.ok(loginJson.sessionToken && loginJson.sessionToken.length >= 32, 'Expected bearer sessionToken');
    ownerBearer = loginJson.sessionToken;

    // Dashboard & entries work via Authorization: Bearer without cookies
    const dashRes = await app.request('/api/dashboard', {
      headers: {
        Origin: 'https://localhost',
        Authorization: `Bearer ${ownerBearer}`
      }
    });
    assert.equal(dashRes.status, 200);
    const dashJson = (await dashRes.json()) as {
      receivedTotal: number;
      pendingEntries: Array<{ id: string }>;
    };
    assert.equal(dashJson.receivedTotal, 102924);
    ownerEntryId = dashJson.pendingEntries[0].id;

    // Creating an entry from https://localhost (cross-site Sec-Fetch-Site) works with Bearer session
    const addRes = await app.request('/api/entries', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        'Sec-Fetch-Site': 'cross-site',
        Authorization: `Bearer ${ownerBearer}`
      },
      body: JSON.stringify({
        amount: 3500,
        status: 'pending',
        source: 'Проект',
        sender: 'APK Тест'
      })
    });
    assert.equal(addRes.status, 201);

    // Bearer session has full interactive session privileges (can create invites and API tokens)
    const invRes = await app.request('/api/auth/invites', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        'Sec-Fetch-Site': 'cross-site',
        Authorization: `Bearer ${ownerBearer}`
      },
      body: JSON.stringify({ label: 'Mobile Friend', maxUses: 1 })
    });
    assert.equal(invRes.status, 201);
    const { code: inviteCode } = (await invRes.json()) as { code: string };

    // Personal API token minted from Bearer session still CANNOT access /api/auth/invites or /api/auth/tokens
    const apiTokRes = await app.request('/api/auth/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        Authorization: `Bearer ${ownerBearer}`
      },
      body: JSON.stringify({ label: 'Scoped CLI' })
    });
    assert.equal(apiTokRes.status, 201);
    const { token: apiToken } = (await apiTokRes.json()) as { token: string };
    assert.equal(
      (await app.request('/api/auth/invites', { headers: { Authorization: `Bearer ${apiToken}` } })).status,
      403
    );
    assert.equal(
      (await app.request('/api/auth/tokens', { headers: { Authorization: `Bearer ${apiToken}` } })).status,
      403
    );

    // Register User B via mobile Bearer transport
    const regB = await app.request('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        'Sec-Fetch-Site': 'cross-site',
        'X-Auth-Transport': 'bearer'
      },
      body: JSON.stringify({
        username: 'mobile_user_b',
        displayName: 'Юзер Б',
        password: 'StrongPassword987!',
        inviteCode
      })
    });
    assert.equal(regB.status, 201);
    const regBJson = (await regB.json()) as { user: { role: string }; sessionToken?: string };
    assert.equal(regBJson.user.role, 'user');
    assert.ok(regBJson.sessionToken);
    userBBearer = regBJson.sessionToken;

    // Multi-user isolation with Bearer session: User B cannot view/modify Owner's entries or create invites
    const dashBRes = await app.request('/api/dashboard', {
      headers: { Origin: 'https://localhost', Authorization: `Bearer ${userBBearer}` }
    });
    assert.equal(dashBRes.status, 200);
    const dashB = (await dashBRes.json()) as { receivedTotal: number; pendingEntries: unknown[] };
    assert.equal(dashB.receivedTotal, 0);
    assert.equal(dashB.pendingEntries.length, 0);

    const crossPatch = await app.request(`/api/entries/${ownerEntryId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        Authorization: `Bearer ${userBBearer}`
      },
      body: JSON.stringify({ amount: 1 })
    });
    assert.equal(crossPatch.status, 404);

    const crossInvite = await app.request('/api/auth/invites', {
      headers: { Origin: 'https://localhost', Authorization: `Bearer ${userBBearer}` }
    });
    assert.equal(crossInvite.status, 403);

    // Forged Bearer token -> 401
    const forgedRes = await app.request('/api/dashboard', {
      headers: { Authorization: 'Bearer forged_token_value_that_does_not_exist_123456' }
    });
    assert.equal(forgedRes.status, 401);

    // Logout revokes the exact Bearer session in SQLite
    const logoutRes = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://localhost',
        'Sec-Fetch-Site': 'cross-site',
        Authorization: `Bearer ${ownerBearer}`
      }
    });
    assert.equal(logoutRes.status, 200);

    // Revoked Bearer session -> 401 immediately
    const afterLogout = await app.request('/api/dashboard', {
      headers: { Authorization: `Bearer ${ownerBearer}` }
    });
    assert.equal(afterLogout.status, 401, 'Revoked Bearer session must return 401');

    // User B's Bearer session remains active after Owner logs out
    const userBStillActive = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${userBBearer}` }
    });
    assert.equal(userBStillActive.status, 200);
  });
});

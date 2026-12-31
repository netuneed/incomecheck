import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SlidingWindowRateLimiter } from '../auth.js';
import { createDatabase } from '../db.js';
import { createApp } from '../app.js';
import { hasProAccess } from '../entitlements.js';

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/ic_session=([^;]+)/);
  assert.ok(match && match[1], `Expected ic_session cookie, got: ${setCookie}`);
  return `ic_session=${match[1]}`;
}

test('v0.8.0: Clients CRUD, bodyLimit, rate-limiter maxKeys & 429, honeypot, Open-Core license_keys, telemetry & app/version', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v080-'));
  const dbPath = path.join(tmpDir, 'v080.db');
  const db = createDatabase(dbPath, { seedDemoData: false });

  t.after(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. SlidingWindowRateLimiter memory cap & eviction
  await t.test('SlidingWindowRateLimiter enforces maxKeys ceiling under distinct-key flood', () => {
    const limiter = new SlidingWindowRateLimiter(50);
    for (let i = 0; i < 200; i += 1) {
      const res = limiter.check(`flood:${i}`, 5, 60_000);
      assert.equal(res.allowed, true);
    }
    assert.ok(limiter.size <= 50, `Expected limiter.size <= 50, got ${limiter.size}`);
  });

  // 2. hasProAccess matrix
  await t.test('hasProAccess respects owner, owner_lifetime, pro expiry, selfHosted & beta flags', () => {
    const strictFlags = { selfHostedFullAccess: false, betaProUnlocked: false };
    assert.equal(hasProAccess({ role: 'owner', plan: 'free' }, strictFlags), true);
    assert.equal(hasProAccess({ role: 'user', plan: 'owner_lifetime' }, strictFlags), true);
    assert.equal(hasProAccess({ role: 'user', plan: 'free' }, strictFlags), false);
    assert.equal(
      hasProAccess({ role: 'user', plan: 'free' }, { selfHostedFullAccess: true, betaProUnlocked: false }),
      true
    );
    assert.equal(
      hasProAccess({ role: 'user', plan: 'free' }, { selfHostedFullAccess: false, betaProUnlocked: true }),
      true
    );

    const futureIso = new Date(Date.now() + 86_400_000).toISOString();
    const pastIso = new Date(Date.now() - 86_400_000).toISOString();
    assert.equal(hasProAccess({ role: 'user', plan: 'pro', planExpiresAt: futureIso }, strictFlags), true);
    assert.equal(hasProAccess({ role: 'user', plan: 'pro', planExpiresAt: pastIso }, strictFlags), false);
    assert.equal(hasProAccess({ role: 'user', plan: 'pro', planExpiresAt: null }, strictFlags), true);
  });

  const app = createApp(db, {
    staticDir: null,
    config: {
      registrationMode: 'open',
      cookieSecure: 'false',
      selfHostedFullAccess: false,
      betaProUnlocked: false,
      latestAppVersion: '0.9.7',
      latestAppDownloadUrl: 'https://github.com/example/incomecheck/releases/latest',
      healthRateLimitMaxPerIp: 5,
      heavyRateLimitMaxPerUser: 3,
      apiRateLimitMaxPerIp: 80,
      apiRateLimitMaxPerUser: 120
    }
  });

  // 3. Honeypot & short password & register 3/hour/IP rate limit
  await t.test('Registration blocks honeypot bots, passwords < 8 chars, and >3 attempts/hour per IP', async () => {
    const botRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.1' },
      body: JSON.stringify({
        username: 'spam_bot_1',
        password: 'ValidPassword123!',
        website: 'https://spam.example'
      })
    });
    assert.equal(botRes.status, 400);

    const shortPw = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.2' },
      body: JSON.stringify({
        username: 'short_pw_user',
        password: '1234567'
      })
    });
    assert.equal(shortPw.status, 400);

    // Default registerRateLimitMaxPerIp = 3/hour on IP 198.51.100.3
    for (let i = 1; i <= 3; i += 1) {
      const r = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.3' },
        body: JSON.stringify({
          username: `reg_limit_user_${i}`,
          password: 'ValidPassword123!'
        })
      });
      assert.equal(r.status, 201);
    }

    const fourth = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.3' },
      body: JSON.stringify({
        username: 'reg_limit_user_4',
        password: 'ValidPassword123!'
      })
    });
    assert.equal(fourth.status, 429);
    assert.ok(fourth.headers.get('retry-after'));
  });

  // Setup clean owner + free member from distinct test IPs
  const ownerLogin = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '203.0.113.10' },
    body: JSON.stringify({ username: 'reg_limit_user_1', password: 'ValidPassword123!' })
  });
  assert.equal(ownerLogin.status, 200);
  const ownerJson = (await ownerLogin.json()) as {
    user: { role: string; plan: string; hasPro: boolean };
  };
  assert.equal(ownerJson.user.role, 'owner');
  assert.equal(ownerJson.user.plan, 'owner_lifetime');
  assert.equal(ownerJson.user.hasPro, true);
  const ownerCookie = extractSessionCookie(ownerLogin);

  const memberLogin1 = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '203.0.113.11' },
    body: JSON.stringify({ username: 'reg_limit_user_2', password: 'ValidPassword123!' })
  });
  assert.equal(memberLogin1.status, 200);
  const memberJson1 = (await memberLogin1.json()) as {
    user: { role: string; plan: string; hasPro: boolean };
  };
  assert.equal(memberJson1.user.role, 'user');
  assert.equal(memberJson1.user.plan, 'free');
  assert.equal(memberJson1.user.hasPro, false);
  const memberCookie1 = extractSessionCookie(memberLogin1);

  // 4. Free maxDevices = 1 revokes older device session on new login
  await t.test('Free plan enforces maxDevices = 1 by revoking older session on new login', async () => {
    const memberLogin2 = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '203.0.113.12' },
      body: JSON.stringify({ username: 'reg_limit_user_2', password: 'ValidPassword123!' })
    });
    assert.equal(memberLogin2.status, 200);
    const memberCookie2 = extractSessionCookie(memberLogin2);

    const oldDeviceCheck = await app.request('/api/auth/me', {
      headers: { Cookie: memberCookie1, 'x-test-client-ip': '203.0.113.12' }
    });
    assert.equal(oldDeviceCheck.status, 401);

    const newDeviceCheck = await app.request('/api/auth/me', {
      headers: { Cookie: memberCookie2, 'x-test-client-ip': '203.0.113.12' }
    });
    assert.equal(newDeviceCheck.status, 200);
  });

  // Re-login member for remaining tests
  const memberLoginFinal = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '203.0.113.13' },
    body: JSON.stringify({ username: 'reg_limit_user_2', password: 'ValidPassword123!' })
  });
  const memberCookie = extractSessionCookie(memberLoginFinal);

  // 5. Clients CRUD, Entry binding, multi-user isolation & Reconcile phone/telegram
  await t.test('Clients CRUD, entry binding, tenant isolation & reconcile contact upsert', async () => {
    const unauthClients = await app.request('/api/clients', {
      headers: { 'x-test-client-ip': '203.0.113.20' }
    });
    assert.equal(unauthClients.status, 401);

    const createClientRes = await app.request('/api/clients', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.20'
      },
      body: JSON.stringify({
        name: 'Студия Омега',
        phone: '+7 999 111-22-33',
        telegram: 'https://t.me/studio_omega',
        note: 'Ежемесячный ретейнер'
      })
    });
    assert.equal(createClientRes.status, 201);
    const { client } = (await createClientRes.json()) as {
      client: { id: string; name: string; phone: string; telegram: string };
    };
    assert.equal(client.telegram, 'studio_omega');

    // Member cannot edit/delete Owner's client or bind entry to it
    const crossPatch = await app.request(`/api/clients/${client.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.20'
      },
      body: JSON.stringify({ name: 'Hacked' })
    });
    assert.equal(crossPatch.status, 404);

    const crossBind = await app.request('/api/entries', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.20'
      },
      body: JSON.stringify({
        amount: 3000,
        status: 'pending',
        source: 'Долг',
        clientId: client.id
      })
    });
    assert.equal(crossBind.status, 404);

    // Owner binds entry to client -> dashboard includes both client and entry.clientId
    const entryRes = await app.request('/api/entries', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.20'
      },
      body: JSON.stringify({
        amount: 15000,
        status: 'pending',
        source: 'Проект',
        clientId: client.id
      })
    });
    assert.equal(entryRes.status, 201);
    const { entry } = (await entryRes.json()) as { entry: { id: string; clientId: string; sender: string } };
    assert.equal(entry.clientId, client.id);
    assert.equal(entry.sender, 'Студия Омега');

    const dashRes = await app.request('/api/dashboard', {
      headers: { Cookie: ownerCookie, 'x-test-client-ip': '203.0.113.20' }
    });
    const dash = (await dashRes.json()) as {
      clients: Array<{ id: string }>;
      pendingEntries: Array<{ id: string; clientId: string | null }>;
    };
    assert.ok(dash.clients.some((c) => c.id === client.id));
    assert.equal(dash.pendingEntries.find((e) => e.id === entry.id)?.clientId, client.id);

    // Deleting client detaches clientId on entries without deleting the entry
    const delClient = await app.request(`/api/clients/${client.id}`, {
      method: 'DELETE',
      headers: { Cookie: ownerCookie, 'x-test-client-ip': '203.0.113.20' }
    });
    assert.equal(delClient.status, 200);

    const dashAfterDel = (await (
      await app.request('/api/dashboard', {
        headers: { Cookie: ownerCookie, 'x-test-client-ip': '203.0.113.20' }
      })
    ).json()) as { pendingEntries: Array<{ id: string; clientId: string | null }> };
    const stillThere = dashAfterDel.pendingEntries.find((e) => e.id === entry.id);
    assert.ok(stillThere);
    assert.equal(stillThere.clientId, null);

    // Reconcile preview + apply with phone & telegram creates client and attaches clientId
    const prevRes = await app.request('/api/reconcile/preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.20'
      },
      body: JSON.stringify({
        month: '2026-12',
        operations: [
          {
            date: '2026-12-20',
            amount: 9500,
            direction: 'in',
            title: 'Новый Клиент',
            phone: '+7 999 444-55-66',
            telegram: '@new_client_tg'
          }
        ]
      })
    });
    assert.equal(prevRes.status, 200);
    const prevJson = (await prevRes.json()) as {
      proposalId: string;
      items: Array<{ itemId: string; phone: string | null; telegram: string | null }>;
    };
    assert.equal(prevJson.items[0].phone, '+7 999 444-55-66');
    assert.equal(prevJson.items[0].telegram, 'new_client_tg');

    const applyRes = await app.request('/api/reconcile/apply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.20'
      },
      body: JSON.stringify({
        proposalId: prevJson.proposalId,
        approvedItemIds: [prevJson.items[0].itemId]
      })
    });
    assert.equal(applyRes.status, 200);

    const clientsAfter = (await (
      await app.request('/api/clients?q=Новый', {
        headers: { Cookie: ownerCookie, 'x-test-client-ip': '203.0.113.20' }
      })
    ).json()) as { clients: Array<{ name: string; phone: string; telegram: string }> };
    assert.equal(clientsAfter.clients.length, 1);
    assert.equal(clientsAfter.clients[0].telegram, 'new_client_tg');
  });

  // 6. Hono bodyLimit (256KB default, 1MB for sync/batch & reconcile/preview)
  await t.test('bodyLimit rejects >256KB on regular /api/* and >1MB on /api/sync/batch', async () => {
    const pad300k = 'x'.repeat(300 * 1024);
    const tooBigRegular = await app.request('/api/clients', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.30'
      },
      body: JSON.stringify({ name: 'Big', note: pad300k })
    });
    assert.equal(tooBigRegular.status, 413);

    // 300KB payload on /api/sync/batch passes 1MB bodyLimit (reaches validation -> 400, NOT 413)
    const mediumSync = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.30'
      },
      body: JSON.stringify({ operations: [], extra: pad300k })
    });
    assert.equal(mediumSync.status, 400);

    // >1MB payload on /api/sync/batch -> 413
    const pad1100k = 'y'.repeat(1100 * 1024);
    const hugeSync = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.30'
      },
      body: JSON.stringify({ operations: [], extra: pad1100k })
    });
    assert.equal(hugeSync.status, 413);
  });

  // 7. Heavy route & /api/health rate limits
  await t.test('Health and heavy routes enforce 429 with Retry-After', async () => {
    for (let i = 0; i < 5; i += 1) {
      const ok = await app.request('/api/health', {
        headers: { 'x-test-client-ip': '203.0.113.40' }
      });
      assert.equal(ok.status, 200);
    }
    const health429 = await app.request('/api/health', {
      headers: { 'x-test-client-ip': '203.0.113.40' }
    });
    assert.equal(health429.status, 429);
    assert.ok(health429.headers.get('retry-after'));

    // Heavy route cap is 3/min per user on this test app; owner already called preview + apply (2),
    // so 1 more succeeds and next returns 429.
    const heavy3 = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.41'
      },
      body: JSON.stringify({ operations: [] })
    });
    assert.equal(heavy3.status, 400);

    const heavy4 = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.41'
      },
      body: JSON.stringify({ operations: [] })
    });
    assert.equal(heavy4.status, 429);
    assert.ok(heavy4.headers.get('retry-after'));
  });

  // 8. Open-Core license keys + API token quota
  await t.test('License keys: owner-only generation, user redemption unlocks Pro API tokens, replay blocked', async () => {
    // Free member cannot mint API token (quota.apiTokens = 0)
    const freeTok = await app.request('/api/auth/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.50'
      },
      body: JSON.stringify({ label: 'Blocked CLI' })
    });
    assert.equal(freeTok.status, 403);

    // Non-owner cannot list or create license keys -> 403
    assert.equal(
      (
        await app.request('/api/license-keys', {
          headers: { Cookie: memberCookie, 'x-test-client-ip': '203.0.113.50' }
        })
      ).status,
      403
    );

    // Owner generates 30-day Pro key
    const genRes = await app.request('/api/license-keys', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.50'
      },
      body: JSON.stringify({ label: 'Gift Tester', durationDays: 30, source: 'manual_gift' })
    });
    assert.equal(genRes.status, 201);
    const { code } = (await genRes.json()) as { code: string };
    assert.ok(code.startsWith('ICPRO-'));

    // Owner cannot waste a key on themselves -> 409
    const ownerRedeem = await app.request('/api/license-keys/redeem', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '203.0.113.50'
      },
      body: JSON.stringify({ code })
    });
    assert.equal(ownerRedeem.status, 409);

    // Member redeems key -> upgraded to Pro
    const redeemRes = await app.request('/api/license-keys/redeem', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.50'
      },
      body: JSON.stringify({ code })
    });
    assert.equal(redeemRes.status, 200);
    const redeemJson = (await redeemRes.json()) as {
      redeemed: boolean;
      user: { plan: string; hasPro: boolean; planExpiresAt: string | null };
    };
    assert.equal(redeemJson.redeemed, true);
    assert.equal(redeemJson.user.plan, 'pro');
    assert.equal(redeemJson.user.hasPro, true);
    assert.ok(redeemJson.user.planExpiresAt);

    // Replay of already redeemed key -> 403
    const replayRes = await app.request('/api/license-keys/redeem', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.50'
      },
      body: JSON.stringify({ code })
    });
    assert.equal(replayRes.status, 403);

    // Pro member can now create API tokens
    const proTok = await app.request('/api/auth/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.50'
      },
      body: JSON.stringify({ label: 'Pro CLI' })
    });
    assert.equal(proTok.status, 201);
  });

  // 9. Anonymous telemetry & owner-only metrics & /api/app/version
  await t.test('Telemetry allowlist stores zero PII, admin metrics owner-only, /api/app/version works', async () => {
    const badTel = await app.request('/api/telemetry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: memberCookie,
        'x-test-client-ip': '203.0.113.60'
      },
      body: JSON.stringify({ event: 'secret_amount_5000', platform: 'web' })
    });
    assert.equal(badTel.status, 400);

    for (let i = 0; i < 2; i += 1) {
      const okTel = await app.request('/api/telemetry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: memberCookie,
          'x-test-client-ip': '203.0.113.60'
        },
        body: JSON.stringify({ event: 'app_open', appVersion: '0.8.0', platform: 'android_direct' })
      });
      assert.equal(okTel.status, 202);
    }

    // Non-owner forbidden from /api/admin/metrics
    const memberMetrics = await app.request('/api/admin/metrics', {
      headers: { Cookie: memberCookie, 'x-test-client-ip': '203.0.113.60' }
    });
    assert.equal(memberMetrics.status, 403);

    // Owner gets aggregate counts without PII
    const ownerMetricsRes = await app.request('/api/admin/metrics', {
      headers: { Cookie: ownerCookie, 'x-test-client-ip': '203.0.113.60' }
    });
    assert.equal(ownerMetricsRes.status, 200);
    const metrics = (await ownerMetricsRes.json()) as {
      totalUsers: number;
      proUsers: number;
      eventsToday: number;
      byEvent: Record<string, number>;
      byPlatform: Record<string, number>;
    };
    assert.equal(metrics.totalUsers, 3);
    assert.equal(metrics.proUsers, 2);
    assert.equal(metrics.eventsToday, 2);
    assert.equal(metrics.byEvent.app_open, 2);
    assert.equal(metrics.byPlatform.android_direct, 2);

    // /api/app/version returns configured update metadata
    const verRes = await app.request('/api/app/version', {
      headers: { 'x-test-client-ip': '203.0.113.61' }
    });
    assert.equal(verRes.status, 200);
    const verJson = (await verRes.json()) as {
      latestVersion: string;
      currentServerVersion: string;
      downloadUrl: string | null;
    };
    assert.equal(verJson.latestVersion, '0.9.7');
    assert.equal(verJson.currentServerVersion, '0.9.7');
    assert.equal(verJson.downloadUrl, 'https://github.com/example/incomecheck/releases/latest');
  });
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createApp, processTelegramBotUpdate } from '../app.js';
import { loadServerConfig } from '../config.js';
import { createDatabase } from '../db.js';
import { createTelegramBotApiClient } from '../telegramBot.js';

function tempDbPath(label: string): string {
  return path.join(os.tmpdir(), `incomecheck-${label}-${crypto.randomUUID()}.db`);
}

function cleanupDbFiles(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore Windows handle release race
      }
    }
  }
}

function extractSessionCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/ic_session=[^;]+/);
  assert.ok(match, `Expected ic_session cookie, got: ${raw}`);
  return match[0];
}

test('v0.9.4 polish: Idempotency-Key deduplication, Telegram relay client/worker, and OLED /delete-account focus/autofill', async (t) => {
  const dbPath = tempDbPath('v094');
  const db = createDatabase(dbPath, { seedDemoData: false });

  const app = createApp(db, {
    staticDir: null,
    config: {
      registrationMode: 'open',
      cookieSecure: 'false',
      publicOrigin: 'https://income.example.test',
      allowedOrigins: ['https://income.example.test', 'https://localhost'],
      telegramBotToken: '123456:TEST_BOT_TOKEN_V094_ABCDEFGHIJKLMNOP',
      telegramBotUsername: 'IncomeCheckAppBot',
      telegramWebhookSecret: 'wh-secret-v094-test',
      telegramApiBaseUrl: 'https://relay.example.test',
      telegramRelaySecret: 'relay-secret-v094-xyz',
      telegramBotMode: 'poll',
      apiRateLimitMaxPerIp: 200,
      apiRateLimitMaxPerUser: 200
    }
  });

  t.after(() => {
    db.close();
    cleanupDbFiles(dbPath);
  });

  // Register two isolated users
  const regA = await app.request('/api/auth/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://income.example.test',
      'x-test-client-ip': '198.51.100.10'
    },
    body: JSON.stringify({ username: 'user_a_v094', password: 'StrongPassword1!' })
  });
  assert.equal(regA.status, 201);
  const cookieA = extractSessionCookie(regA);

  const regB = await app.request('/api/auth/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://income.example.test',
      'x-test-client-ip': '198.51.100.11'
    },
    body: JSON.stringify({ username: 'user_b_v094', password: 'StrongPassword2!' })
  });
  assert.equal(regB.status, 201);
  const cookieB = extractSessionCookie(regB);

  await t.test('POST /api/entries deduplicates duplicate taps and sync/batch replay via Idempotency-Key', async () => {
    const idemKey = `entry-op-${crypto.randomUUID()}`;
    const entryId = crypto.randomUUID();
    const payload = {
      id: entryId,
      amount: 12000,
      status: 'pending',
      source: 'Проект',
      sender: 'Клиент Тест'
    };

    const first = await app.request('/api/entries', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        Origin: 'https://income.example.test',
        'Idempotency-Key': idemKey
      },
      body: JSON.stringify(payload)
    });
    assert.equal(first.status, 201);
    const firstJson = (await first.json()) as { entry: { id: string; amount: number }; actionId: string };
    assert.equal(firstJson.entry.id, entryId);

    // Second request with identical Idempotency-Key returns replay without creating a duplicate or 409
    const second = await app.request('/api/entries', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        Origin: 'https://income.example.test',
        'Idempotency-Key': idemKey
      },
      body: JSON.stringify(payload)
    });
    assert.equal(second.status, 200);
    assert.equal(second.headers.get('x-idempotent-replay'), '1');
    const secondJson = (await second.json()) as { entry: { id: string }; actionId: string };
    assert.equal(secondJson.entry.id, firstJson.entry.id);
    assert.equal(secondJson.actionId, firstJson.actionId);

    // Offline sync/batch with the exact same clientOpId also replays cleanly (post-timeout safety)
    const syncRes = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        Origin: 'https://income.example.test'
      },
      body: JSON.stringify({
        operations: [
          {
            clientOpId: idemKey,
            kind: 'add_entry',
            payload
          }
        ]
      })
    });
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as {
      replayedCount: number;
      syncedCount: number;
      results: Array<{ status: string }>;
    };
    assert.equal(syncJson.replayedCount, 1);
    assert.equal(syncJson.syncedCount, 0);
    assert.equal(syncJson.results[0]?.status, 'replayed');

    // Tenant isolation: User B sending the same Idempotency-Key must NOT see User A's receipt
    const otherUserRes = await app.request('/api/entries', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieB,
        Origin: 'https://income.example.test',
        'Idempotency-Key': idemKey
      },
      body: JSON.stringify({
        amount: 3500,
        status: 'received',
        source: 'Подработка'
      })
    });
    assert.equal(otherUserRes.status, 201);
    assert.equal(otherUserRes.headers.get('x-idempotent-replay'), null);
    const otherUserJson = (await otherUserRes.json()) as { entry: { id: string; amount: number } };
    assert.notEqual(otherUserJson.entry.id, firstJson.entry.id);
    assert.equal(otherUserJson.entry.amount, 3500);

    // Confirm User A still has only 1 entry in DB
    const listA = await app.request('/api/entries', { headers: { Cookie: cookieA } });
    const listAJson = (await listA.json()) as { entries: Array<{ id: string }> };
    assert.equal(listAJson.entries.length, 1);
  });

  await t.test('POST /api/entries/:id/receive prevents double partial payment and full-pay timeout duplicates', async () => {
    const listRes = await app.request('/api/entries', { headers: { Cookie: cookieA } });
    const { entries } = (await listRes.json()) as { entries: Array<{ id: string; amount: number }> };
    const pendingId = entries[0].id;

    // Partial payment of 4000 twice with the SAME Idempotency-Key
    const partialKey = `pay-op-${crypto.randomUUID()}`;
    const p1 = await app.request(`/api/entries/${pendingId}/receive`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        Origin: 'https://income.example.test',
        'Idempotency-Key': partialKey
      },
      body: JSON.stringify({ paidAmount: 4000 })
    });
    assert.equal(p1.status, 200);
    const p1Json = (await p1.json()) as { entry: { paidAmount: number; remainingAmount: number } };
    assert.equal(p1Json.entry.paidAmount, 4000);
    assert.equal(p1Json.entry.remainingAmount, 8000);

    // Duplicate retry with same Idempotency-Key -> replay, paidAmount stays 4000 (NOT 8000!)
    const p2 = await app.request(`/api/entries/${pendingId}/receive`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        Origin: 'https://income.example.test',
        'Idempotency-Key': partialKey
      },
      body: JSON.stringify({ paidAmount: 4000 })
    });
    assert.equal(p2.status, 200);
    assert.equal(p2.headers.get('x-idempotent-replay'), '1');
    const p2Json = (await p2.json()) as { entry: { paidAmount: number; remainingAmount: number } };
    assert.equal(p2Json.entry.paidAmount, 4000);
    assert.equal(p2Json.entry.remainingAmount, 8000);

    // Sync batch with the same clientOpId after a simulated 10s timeout -> replayed, zero extra charge
    const syncDup = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        Origin: 'https://income.example.test'
      },
      body: JSON.stringify({
        operations: [
          {
            clientOpId: partialKey,
            kind: 'mark_received',
            payload: { entryId: pendingId, paidAmount: 4000 }
          }
        ]
      })
    });
    assert.equal(syncDup.status, 200);
    const syncDupJson = (await syncDup.json()) as { replayedCount: number };
    assert.equal(syncDupJson.replayedCount, 1);

    // Full settlement of remaining 8000 twice with the SAME Idempotency-Key -> second returns 200 replay, not 409
    const fullKey = `full-op-${crypto.randomUUID()}`;
    const f1 = await app.request(`/api/entries/${pendingId}/receive`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        Origin: 'https://income.example.test',
        'Idempotency-Key': fullKey
      },
      body: JSON.stringify({ paidAmount: 8000 })
    });
    assert.equal(f1.status, 200);

    const f2 = await app.request(`/api/entries/${pendingId}/receive`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        Origin: 'https://income.example.test',
        'Idempotency-Key': fullKey
      },
      body: JSON.stringify({ paidAmount: 8000 })
    });
    assert.equal(f2.status, 200);
    assert.equal(f2.headers.get('x-idempotent-replay'), '1');

    // Total received entries for User A should equal exactly 4000 + 8000 = 12000
    const afterAll = await app.request('/api/entries', { headers: { Cookie: cookieA } });
    const afterJson = (await afterAll.json()) as {
      entries: Array<{ amount: number; status: string }>;
    };
    const receivedSum = afterJson.entries
      .filter((e) => e.status === 'received')
      .reduce((acc, e) => acc + e.amount, 0);
    assert.equal(receivedSum, 12000);
  });

  await t.test('Telegram bot API client routes through TELEGRAM_API_BASE_URL with X-Relay-Secret and supports poll mode', async () => {
    const capturedCalls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      capturedCalls.push({ url, headers, body });

      if (url.endsWith('/getUpdates')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: [
              {
                update_id: 777,
                message: {
                  chat: { id: 9001, type: 'private' },
                  from: { id: 9001, first_name: 'Tester' },
                  text: '/start'
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    };

    const cfg = loadServerConfig({
      telegramApiBaseUrl: 'https://relay.workers.dev/',
      telegramRelaySecret: 'super-secret-relay-key',
      telegramBotMode: 'poll',
      publicOrigin: 'https://income.example.test'
    });
    assert.equal(cfg.telegramApiBaseUrl, 'https://relay.workers.dev');
    assert.equal(cfg.telegramRelaySecret, 'super-secret-relay-key');
    assert.equal(cfg.telegramBotMode, 'poll');

    const botClient = createTelegramBotApiClient('123456:MOCK_TOKEN_ABCDEF1234567890', {
      apiBaseUrl: cfg.telegramApiBaseUrl,
      relaySecret: cfg.telegramRelaySecret,
      fetchImpl: mockFetch
    });

    const updates = await botClient.getUpdates(100, 5);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].update_id, 777);
    assert.equal(
      capturedCalls[0].url,
      'https://relay.workers.dev/bot123456:MOCK_TOKEN_ABCDEF1234567890/getUpdates'
    );
    assert.equal(capturedCalls[0].headers['X-Relay-Secret'], 'super-secret-relay-key');

    await processTelegramBotUpdate(db, cfg, updates[0], botClient);
    assert.equal(capturedCalls.length, 2);
    assert.equal(
      capturedCalls[1].url,
      'https://relay.workers.dev/bot123456:MOCK_TOKEN_ABCDEF1234567890/sendMessage'
    );
    assert.equal(capturedCalls[1].headers['X-Relay-Secret'], 'super-secret-relay-key');
  });

  await t.test('relay/telegram-relay-worker.js enforces X-Relay-Secret, method allowlist, and buffer mode', async () => {
    const workerUrl = pathToFileURL(
      path.resolve(process.cwd(), 'relay', 'telegram-relay-worker.js')
    ).href;
    const mod = (await import(workerUrl)) as {
      default: { fetch: (req: Request, env: Record<string, string>) => Promise<Response> };
    };
    const worker = mod.default;
    const env = {
      RELAY_SECRET: 'worker-secret-12345',
      TELEGRAM_WEBHOOK_SECRET: 'tg-wh-secret-999',
      RELAY_BUFFER_MODE: 'true'
    };

    // 1. Missing X-Relay-Secret -> 401
    const unauth = await worker.fetch(
      new Request('https://relay.example/bot123456:AAAAAAAAAAAAAAAAAAAAAAAA/getUpdates', {
        method: 'POST',
        body: '{}'
      }),
      env
    );
    assert.equal(unauth.status, 401);

    // 2. Disallowed Telegram method -> 403
    const forbiddenMethod = await worker.fetch(
      new Request('https://relay.example/bot123456:AAAAAAAAAAAAAAAAAAAAAAAA/logOut', {
        method: 'POST',
        headers: { 'X-Relay-Secret': env.RELAY_SECRET },
        body: '{}'
      }),
      env
    );
    assert.equal(forbiddenMethod.status, 403);

    // 3. /webhook with bad secret -> 403
    const badWh = await worker.fetch(
      new Request('https://relay.example/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'wrong' },
        body: JSON.stringify({ update_id: 501 })
      }),
      env
    );
    assert.equal(badWh.status, 403);

    // 4. /webhook in buffer mode stores update & /bot.../getUpdates retrieves it
    const okWh = await worker.fetch(
      new Request('https://relay.example/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': env.TELEGRAM_WEBHOOK_SECRET },
        body: JSON.stringify({ update_id: 501, message: { text: '/start' } })
      }),
      env
    );
    assert.equal(okWh.status, 200);

    const polled = await worker.fetch(
      new Request('https://relay.example/bot123456:AAAAAAAAAAAAAAAAAAAAAAAA/getUpdates', {
        method: 'POST',
        headers: { 'X-Relay-Secret': env.RELAY_SECRET, 'Content-Type': 'application/json' },
        body: JSON.stringify({ offset: 500 })
      }),
      env
    );
    assert.equal(polled.status, 200);
    const polledJson = (await polled.json()) as { ok: boolean; result: Array<{ update_id: number }> };
    assert.equal(polledJson.ok, true);
    assert.equal(polledJson.result.length, 1);
    assert.equal(polledJson.result[0].update_id, 501);
  });

  await t.test('/delete-account uses Variant 1 borderless focus, dark :-webkit-autofill, overscroll-behavior: none, and double-submit lock', async () => {
    const res = await app.request('/delete-account');
    assert.equal(res.status, 200);
    const html = await res.text();

    assert.equal(
      html.includes('box-shadow: 0 0 0 2px'),
      false,
      '/delete-account must not render hard 2px box-shadow focus outline'
    );
    assert.ok(html.includes('--glow-input-focus:'), '/delete-account must define --glow-input-focus token');
    assert.ok(html.includes(':-webkit-autofill'), '/delete-account must style dark :-webkit-autofill');
    assert.ok(html.includes('overscroll-behavior: none'), '/delete-account must prevent overscroll bounce');
    assert.ok(html.includes('is-kb-nav'), '/delete-account must track keyboard navigation separately');
    assert.ok(html.includes('inFlight'), '/delete-account form must guard against double submit');
    assert.ok(html.includes('font-size: 16px'), '/delete-account inputs must use >= 16px font-size');
    assert.ok(html.includes('v0.9.7'), '/delete-account footer must show v0.9.7');
  });
});

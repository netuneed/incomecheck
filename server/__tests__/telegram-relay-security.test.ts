import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createApp, processTelegramBotUpdate } from '../app.js';
import { loadServerConfig, normalizeTelegramApiBaseUrl } from '../config.js';
import { createDatabase } from '../db.js';
import { createTelegramBotApiClient, startTelegramBotPoller } from '../telegramBot.js';

const TEST_BOT_TOKEN = '123456789:TEST_RELAY_TOKEN_ABCDEFGHIJKLMNOPQRST';
const TEST_RELAY_SECRET = 'relay-super-secret-0123456789abcdef';
const TEST_WEBHOOK_SECRET = 'webhook-super-secret-fedcba9876543210';
const TEST_VPS_URL = 'https://vps.incomecheck.example/api/telegram/webhook';

type WorkerModule = {
  default: {
    fetch: (request: Request, env?: Record<string, string>) => Promise<Response>;
  };
};

async function loadRelayWorker(): Promise<WorkerModule['default']> {
  const workerUrl = pathToFileURL(
    path.resolve(process.cwd(), 'relay', 'telegram-relay-worker.js')
  ).href;
  const mod = (await import(workerUrl)) as WorkerModule;
  return mod.default;
}

async function withMockGlobalFetch<T>(
  mockFn: typeof fetch,
  run: () => Promise<T>
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = mockFn;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

test('Cloudflare Worker relay: authentication, SSRF, DoS limits, query sanitization, and error handling', async (t) => {
  const worker = await loadRelayWorker();

  await t.test('POST /webhook fails closed (403) when TELEGRAM_WEBHOOK_SECRET is unset or mismatched', async () => {
    let fetchCalls = 0;
    await withMockGlobalFetch(
      async () => {
        fetchCalls += 1;
        return new Response('{"ok":true}', { status: 200 });
      },
      async () => {
        // Secret unset on Worker -> MUST fail closed 403 (never forward or buffer!)
        const noEnvSecret = await worker.fetch(
          new Request('https://relay.workers.dev/webhook', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ update_id: 1, message: { text: '/start' } })
          }),
          {
            RELAY_SECRET: TEST_RELAY_SECRET,
            VPS_WEBHOOK_URL: TEST_VPS_URL
          }
        );
        assert.equal(noEnvSecret.status, 403);
        assert.equal(fetchCalls, 0);

        // Even with RELAY_BUFFER_MODE=true, unset TELEGRAM_WEBHOOK_SECRET must still return 403
        const noSecretBufferMode = await worker.fetch(
          new Request('https://relay.workers.dev/webhook', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ update_id: 2 })
          }),
          {
            RELAY_SECRET: TEST_RELAY_SECRET,
            RELAY_BUFFER_MODE: 'true'
          }
        );
        assert.equal(noSecretBufferMode.status, 403);

        // Wrong secret with different length and same length -> 403
        for (const wrong of ['', 'short', 'x'.repeat(TEST_WEBHOOK_SECRET.length)]) {
          const res = await worker.fetch(
            new Request('https://relay.workers.dev/webhook', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Telegram-Bot-Api-Secret-Token': wrong
              },
              body: JSON.stringify({ update_id: 3 })
            }),
            {
              RELAY_SECRET: TEST_RELAY_SECRET,
              TELEGRAM_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
              VPS_WEBHOOK_URL: TEST_VPS_URL
            }
          );
          assert.equal(res.status, 403);
        }
        assert.equal(fetchCalls, 0);
      }
    );
  });

  await t.test('POST /webhook blocks unsafe VPS_WEBHOOK_URL (SSRF/HTTP/credentials) and never silently buffers on failure', async () => {
    let fetchCalls = 0;
    const unsafeUrls = [
      '',
      'http://vps.incomecheck.example/api/telegram/webhook',
      'https://127.0.0.1/api/telegram/webhook',
      'https://localhost/api/telegram/webhook',
      'https://169.254.169.254/latest/meta-data/',
      'https://192.168.1.5/api/telegram/webhook',
      'https://10.0.0.2/api/telegram/webhook',
      'https://[::1]/api/telegram/webhook',
      'https://user:pass@vps.incomecheck.example/api/telegram/webhook'
    ];

    await withMockGlobalFetch(
      async () => {
        fetchCalls += 1;
        return new Response('{"ok":true}', { status: 200 });
      },
      async () => {
        for (const badUrl of unsafeUrls) {
          const res = await worker.fetch(
            new Request('https://relay.workers.dev/webhook', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
              },
              body: JSON.stringify({ update_id: 10 })
            }),
            {
              RELAY_SECRET: TEST_RELAY_SECRET,
              TELEGRAM_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
              VPS_WEBHOOK_URL: badUrl
            }
          );
          assert.equal(res.status, 503, `Expected 503 for unsafe VPS_WEBHOOK_URL: ${badUrl}`);
        }
        assert.equal(fetchCalls, 0);
      }
    );
  });

  await t.test('POST /webhook forwards Telegram inline JSON replies cleanly and returns 502/504 (not 200) on VPS failure', async () => {
    const env = {
      RELAY_SECRET: TEST_RELAY_SECRET,
      TELEGRAM_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      VPS_WEBHOOK_URL: TEST_VPS_URL
    };

    // 1. Happy path: inline sendMessage JSON forwarded verbatim with redirect: 'manual'
    let capturedInit: RequestInit | undefined;
    let capturedUrl = '';
    await withMockGlobalFetch(
      async (input, init) => {
        capturedUrl = String(input);
        capturedInit = init;
        return new Response(
          JSON.stringify({
            method: 'sendMessage',
            chat_id: '555001',
            text: 'Подтвердите вход',
            disable_web_page_preview: true
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=UTF-8' }
          }
        );
      },
      async () => {
        const res = await worker.fetch(
          new Request('https://relay.workers.dev/webhook', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
            },
            body: JSON.stringify({ update_id: 101, message: { chat: { id: 555001 }, text: '/start' } })
          }),
          env
        );
        assert.equal(res.status, 200);
        assert.equal(capturedUrl, TEST_VPS_URL);
        assert.equal(capturedInit?.redirect, 'manual');
        const forwardedHeaders = new Headers(capturedInit?.headers);
        assert.equal(forwardedHeaders.get('x-telegram-bot-api-secret-token'), TEST_WEBHOOK_SECRET);
        const body = (await res.json()) as { method: string; chat_id: string; text: string };
        assert.equal(body.method, 'sendMessage');
        assert.equal(body.chat_id, '555001');
        assert.equal(body.text, 'Подтвердите вход');
      }
    );

    // 2. Redirect from VPS -> 502 (not followed)
    await withMockGlobalFetch(
      async () => new Response(null, { status: 307, headers: { Location: 'https://evil.example/' } }),
      async () => {
        const res = await worker.fetch(
          new Request('https://relay.workers.dev/webhook', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
            },
            body: JSON.stringify({ update_id: 102 })
          }),
          env
        );
        assert.equal(res.status, 502);
      }
    );

    // 3. Network error from VPS -> 502 (so Telegram retries; must NOT return 200 buffered!)
    await withMockGlobalFetch(
      async () => {
        throw new TypeError('fetch failed');
      },
      async () => {
        const res = await worker.fetch(
          new Request('https://relay.workers.dev/webhook', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
            },
            body: JSON.stringify({ update_id: 103 })
          }),
          env
        );
        assert.equal(res.status, 502);
      }
    );

    // 4. Timeout from VPS -> 504
    await withMockGlobalFetch(
      async () => {
        const err = new Error('Timed out');
        err.name = 'TimeoutError';
        throw err;
      },
      async () => {
        const res = await worker.fetch(
          new Request('https://relay.workers.dev/webhook', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
            },
            body: JSON.stringify({ update_id: 104 })
          }),
          env
        );
        assert.equal(res.status, 504);
      }
    );

    // 5. Non-object JSON body -> 400
    for (const badBody of ['null', '[]', '"hello"', '123']) {
      const res = await worker.fetch(
        new Request('https://relay.workers.dev/webhook', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
          },
          body: badBody
        }),
        env
      );
      assert.equal(res.status, 400);
    }
  });

  await t.test('Body size limits enforce UTF-8 bytes and reject huge Content-Length / streams early with 413', async () => {
    const env = {
      RELAY_SECRET: TEST_RELAY_SECRET,
      TELEGRAM_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      VPS_WEBHOOK_URL: TEST_VPS_URL
    };

    // 1. Declared 50MB Content-Length rejected immediately before reading stream
    let pulls = 0;
    const hugeStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          controller.enqueue(new Uint8Array(64 * 1024));
        }
      },
      { highWaterMark: 0 }
    );
    const cl50mbReq = new Request('https://relay.workers.dev/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(50 * 1024 * 1024),
        'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
      },
      body: hugeStream,
      duplex: 'half'
    } as RequestInit);
    const clRes = await worker.fetch(cl50mbReq, env);
    assert.equal(clRes.status, 413);
    assert.equal(pulls, 0, 'Oversized Content-Length must reject without pulling stream chunks');

    // 2. Chunked stream without Content-Length stops reading as soon as 256KB is exceeded
    let streamedChunks = 0;
    const chunkedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        streamedChunks += 1;
        if (streamedChunks > 100) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(64 * 1024).fill(0x61));
      }
    });
    const chunkedReq = new Request('https://relay.workers.dev/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
      },
      body: chunkedStream,
      duplex: 'half'
    } as RequestInit);
    const chunkedRes = await worker.fetch(chunkedReq, env);
    assert.equal(chunkedRes.status, 413);
    assert.ok(streamedChunks <= 6, `Expected early stream cancel, got ${streamedChunks} chunks`);

    // 3. Cyrillic UTF-8 payload: 150,000 chars (< 262,144 UTF-16 length) = 300,000 UTF-8 bytes (> 256KB) -> 413
    const cyrillicJson = JSON.stringify({ update_id: 999, message: { text: 'Я'.repeat(150_000) } });
    assert.ok(cyrillicJson.length < 256 * 1024, 'Sanity: UTF-16 length is below 256K');
    assert.ok(Buffer.byteLength(cyrillicJson, 'utf8') > 256 * 1024, 'Sanity: UTF-8 bytes exceed 256KB');

    const utf8WebhookRes = await worker.fetch(
      new Request('https://relay.workers.dev/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
        },
        body: cyrillicJson
      }),
      env
    );
    assert.equal(utf8WebhookRes.status, 413);

    const utf8BotRes = await worker.fetch(
      new Request(`https://relay.workers.dev/bot${TEST_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Relay-Secret': TEST_RELAY_SECRET
        },
        body: cyrillicJson
      }),
      env
    );
    assert.equal(utf8BotRes.status, 413);
  });

  await t.test('/bot... blocks open proxy, query smuggling, unclamped timeout, and handles upstream failures without token leak', async () => {
    const env = {
      RELAY_SECRET: TEST_RELAY_SECRET,
      TELEGRAM_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      VPS_WEBHOOK_URL: TEST_VPS_URL
    };

    // 1. Fail closed when RELAY_SECRET is unset
    const unsetSecret = await worker.fetch(
      new Request(`https://relay.workers.dev/bot${TEST_BOT_TOKEN}/getMe`, { method: 'GET' }),
      {}
    );
    assert.equal(unsetSecret.status, 401);

    // 2. GET blocked on mutating methods
    const getSetWebhook = await worker.fetch(
      new Request(`https://relay.workers.dev/bot${TEST_BOT_TOKEN}/setWebhook?url=https://evil.example`, {
        method: 'GET',
        headers: { 'X-Relay-Secret': TEST_RELAY_SECRET }
      }),
      env
    );
    assert.equal(getSetWebhook.status, 405);

    // 3. Query string rejected on POST (blocks query-vs-body smuggling)
    const postWithQuery = await worker.fetch(
      new Request(`https://relay.workers.dev/bot${TEST_BOT_TOKEN}/getUpdates?timeout=999999`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Relay-Secret': TEST_RELAY_SECRET
        },
        body: JSON.stringify({ offset: 1, timeout: 10 })
      }),
      env
    );
    assert.equal(postWithQuery.status, 400);

    // 4. GET getUpdates clamps timeout=999999 -> 25 and limit=500 -> 100, and rejects unknown query params
    const badQueryKey = await worker.fetch(
      new Request(`https://relay.workers.dev/bot${TEST_BOT_TOKEN}/getUpdates?evil=1`, {
        method: 'GET',
        headers: { 'X-Relay-Secret': TEST_RELAY_SECRET }
      }),
      env
    );
    assert.equal(badQueryKey.status, 400);

    let lastUpstreamUrl = '';
    let lastUpstreamBody = '';
    await withMockGlobalFetch(
      async (input, init) => {
        lastUpstreamUrl = String(input);
        lastUpstreamBody = typeof init?.body === 'string' ? init.body : '';
        assert.equal(init?.redirect, 'manual');
        return new Response(JSON.stringify({ ok: true, result: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      },
      async () => {
        const clampedGet = await worker.fetch(
          new Request(
            `https://relay.workers.dev/bot${TEST_BOT_TOKEN}/getUpdates?offset=42&limit=500&timeout=999999`,
            {
              method: 'GET',
              headers: { 'X-Relay-Secret': TEST_RELAY_SECRET }
            }
          ),
          env
        );
        assert.equal(clampedGet.status, 200);
        const parsedUpstream = new URL(lastUpstreamUrl);
        assert.equal(parsedUpstream.origin, 'https://api.telegram.org');
        assert.equal(parsedUpstream.pathname, `/bot${TEST_BOT_TOKEN}/getUpdates`);
        assert.equal(parsedUpstream.searchParams.get('offset'), '42');
        assert.equal(parsedUpstream.searchParams.get('limit'), '100');
        assert.equal(parsedUpstream.searchParams.get('timeout'), '25');

        // POST getUpdates clamps timeout & limit in JSON body
        const clampedPost = await worker.fetch(
          new Request(`https://relay.workers.dev/bot${TEST_BOT_TOKEN}/getUpdates`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Relay-Secret': TEST_RELAY_SECRET
            },
            body: JSON.stringify({ offset: 77, limit: 999, timeout: 999999 })
          }),
          env
        );
        assert.equal(clampedPost.status, 200);
        const forwardedJson = JSON.parse(lastUpstreamBody) as {
          offset: number;
          limit: number;
          timeout: number;
        };
        assert.equal(forwardedJson.offset, 77);
        assert.equal(forwardedJson.limit, 100);
        assert.equal(forwardedJson.timeout, 25);
      }
    );

    // 5. Upstream Telegram API network failure -> clean 502 JSON without leaking botToken
    await withMockGlobalFetch(
      async () => {
        throw new Error(`network fail for https://api.telegram.org/bot${TEST_BOT_TOKEN}/getMe`);
      },
      async () => {
        const res = await worker.fetch(
          new Request(`https://relay.workers.dev/bot${TEST_BOT_TOKEN}/getMe`, {
            method: 'GET',
            headers: { 'X-Relay-Secret': TEST_RELAY_SECRET }
          }),
          env
        );
        assert.equal(res.status, 502);
        const text = await res.text();
        assert.equal(text.includes(TEST_BOT_TOKEN), false, 'Error response must never leak botToken');
        const json = JSON.parse(text) as { ok: boolean };
        assert.equal(json.ok, false);
      }
    );

    // 6. Upstream Telegram API timeout -> clean 504 JSON without leaking botToken
    await withMockGlobalFetch(
      async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      },
      async () => {
        const res = await worker.fetch(
          new Request(`https://relay.workers.dev/bot${TEST_BOT_TOKEN}/getUpdates`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Relay-Secret': TEST_RELAY_SECRET
            },
            body: JSON.stringify({ timeout: 20 })
          }),
          env
        );
        assert.equal(res.status, 504);
        const text = await res.text();
        assert.equal(text.includes(TEST_BOT_TOKEN), false);
      }
    );

    // 7. /health returns clean status without leaking internal buffer count
    const healthRes = await worker.fetch(new Request('https://relay.workers.dev/health'), env);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.mode, 'webhook_proxy');
    assert.equal('bufferedCount' in healthJson, false);
  });
});

test('Server Telegram integration: X-Relay-Secret isolation, poller backoff, and malformed webhook hardening', async (t) => {
  await t.test('X-Relay-Secret is sent ONLY to custom HTTPS relay, NEVER to api.telegram.org or rejected HTTP URLs', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; redirect?: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        redirect: init?.redirect
      });
      return new Response(JSON.stringify({ ok: true, result: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    };

    // Default api.telegram.org -> X-Relay-Secret MUST NOT be attached
    const directClient = createTelegramBotApiClient(TEST_BOT_TOKEN, {
      apiBaseUrl: 'https://api.telegram.org',
      relaySecret: TEST_RELAY_SECRET,
      fetchImpl: mockFetch
    });
    await directClient.getUpdates(1, 5);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `https://api.telegram.org/bot${TEST_BOT_TOKEN}/getUpdates`);
    assert.equal(calls[0].headers['X-Relay-Secret'], undefined);
    assert.equal(calls[0].redirect, 'manual');

    // Rejected non-HTTPS remote URL falls back to api.telegram.org -> X-Relay-Secret MUST NOT be sent
    const badHttpClient = createTelegramBotApiClient(TEST_BOT_TOKEN, {
      apiBaseUrl: 'http://evil.example',
      relaySecret: TEST_RELAY_SECRET,
      fetchImpl: mockFetch
    });
    await badHttpClient.sendMessage('123', 'hi');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, `https://api.telegram.org/bot${TEST_BOT_TOKEN}/sendMessage`);
    assert.equal(calls[1].headers['X-Relay-Secret'], undefined);

    // Query/hash in TELEGRAM_API_BASE_URL rejected cleanly
    assert.equal(
      normalizeTelegramApiBaseUrl('https://relay.workers.dev/?injected=1'),
      'https://api.telegram.org'
    );

    // Valid custom HTTPS relay -> X-Relay-Secret IS attached
    const relayClient = createTelegramBotApiClient(TEST_BOT_TOKEN, {
      apiBaseUrl: 'https://relay.example.workers.dev/',
      relaySecret: TEST_RELAY_SECRET,
      fetchImpl: mockFetch
    });
    await relayClient.sendMessage('123', 'hello');
    assert.equal(calls.length, 3);
    assert.equal(
      calls[2].url,
      `https://relay.example.workers.dev/bot${TEST_BOT_TOKEN}/sendMessage`
    );
    assert.equal(calls[2].headers['X-Relay-Secret'], TEST_RELAY_SECRET);
    assert.equal(calls[2].redirect, 'manual');
  });

  await t.test('startTelegramBotPoller applies exponential backoff on HTTP 401/409 failures instead of fast looping', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });

    const client = createTelegramBotApiClient(TEST_BOT_TOKEN, {
      apiBaseUrl: 'https://relay.example.workers.dev',
      relaySecret: 'wrong-secret',
      fetchImpl: mockFetch
    });

    const res = await client.getUpdatesResult(undefined, 1);
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);

    const errors: Array<{ status?: number; consecutiveFailures: number; nextDelayMs: number }> = [];
    const poller = startTelegramBotPoller({
      botApi: client,
      pollIntervalMs: 500,
      maxBackoffMs: 5000,
      pollTimeoutSeconds: 1,
      onUpdate: async () => {},
      onPollError: (info) => {
        errors.push(info);
        if (errors.length >= 2) {
          poller.stop();
        }
      }
    });

    await new Promise<void>((resolve) => {
      const deadline = setTimeout(() => {
        poller.stop();
        resolve();
      }, 3000);
      const check = setInterval(() => {
        if (errors.length >= 2) {
          clearTimeout(deadline);
          clearInterval(check);
          resolve();
        }
      }, 50);
    });

    assert.ok(errors.length >= 2, `Expected >=2 backoff events, got ${errors.length}`);
    assert.equal(errors[0].status, 401);
    assert.equal(errors[0].consecutiveFailures, 1);
    assert.equal(errors[0].nextDelayMs, 1000);
    assert.equal(errors[1].consecutiveFailures, 2);
    assert.equal(errors[1].nextDelayMs, 2000);
  });

  await t.test('POST /api/telegram/webhook safely handles malformed JSON shapes, non-private callbacks, and callback replay', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-relay-sec-'));
    const dbPath = path.join(tmpDir, 'test.db');
    const db = createDatabase(dbPath, { seedDemoData: false });
    const config = loadServerConfig({
      telegramBotToken: TEST_BOT_TOKEN,
      telegramBotUsername: 'IncomeCheckAppBot',
      telegramWebhookSecret: TEST_WEBHOOK_SECRET
    });
    const app = createApp(db, { staticDir: null, config });

    try {
      // Non-object JSON -> 400 (no 500 TypeError)
      for (const badBody of ['null', '[]', '"text"', '42']) {
        const res = await app.request('/api/telegram/webhook', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
          },
          body: badBody
        });
        assert.equal(res.status, 400);
      }

      // Malformed nested field types -> 200 { ok: true } (no 500 TypeError)
      const weirdPayloads = [
        { message: { chat: { id: 12345, type: 'private' }, text: 98765 } },
        { message: { chat: { id: { nested: true }, type: 'private' }, text: '/start' } },
        { callback_query: { id: 'cb1', data: 12345, from: { id: 12345, username: 123, first_name: {} } } },
        {
          callback_query: {
            id: 'cb2',
            data: 'approve:0123456789abcdef0123456789abcdef',
            from: { id: 12345 },
            message: { message_id: 1, chat: { id: -100123456, type: 'supergroup' } }
          }
        }
      ];
      for (const payload of weirdPayloads) {
        const res = await app.request('/api/telegram/webhook', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
          },
          body: JSON.stringify(payload)
        });
        assert.equal(res.status, 200);
      }

      // Replay protection: start challenge, approve twice -> second callback cannot overwrite tg_user_id
      const verifier = crypto.randomBytes(32).toString('hex');
      const challengeHash = crypto.createHash('sha256').update(verifier).digest('hex');
      const startRes = await app.request('/api/auth/telegram/bot/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.99' },
        body: JSON.stringify({ pkceChallenge: challengeHash, mode: 'login' })
      });
      assert.equal(startRes.status, 201);
      const { stateToken } = (await startRes.json()) as { stateToken: string };

      const firstApprove = await processTelegramBotUpdate(db, config, {
        update_id: 1,
        callback_query: {
          id: 'cb_first',
          data: `approve:${stateToken}`,
          from: { id: 111222, username: 'legit_user', first_name: 'Legit' },
          message: { message_id: 10, chat: { id: 111222, type: 'private' } }
        }
      });
      assert.equal(firstApprove.method, 'editMessageText');

      const replayApprove = await processTelegramBotUpdate(db, config, {
        update_id: 2,
        callback_query: {
          id: 'cb_replay',
          data: `approve:${stateToken}`,
          from: { id: 999888, username: 'attacker', first_name: 'Attacker' },
          message: { message_id: 10, chat: { id: 999888, type: 'private' } }
        }
      });
      assert.match(String(replayApprove.text), /устарел или уже обработан/);

      const row = db
        .prepare('SELECT status, tg_user_id FROM telegram_bot_auth_challenges WHERE state_token = ?')
        .get(stateToken) as { status: string; tg_user_id: string };
      assert.equal(row.status, 'confirmed');
      assert.equal(row.tg_user_id, '111222');
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

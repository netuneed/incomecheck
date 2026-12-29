import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { createDatabase } from '../db.js';
import type { TelegramBotApiClient, TelegramInlineKeyboardMarkup } from '../telegramBot.js';

const TEST_BOT_TOKEN = '123456789:TEST_TELEGRAM_BOT_TOKEN_V092';
const TEST_BOT_USERNAME = 'IncomeCheckAppBot';
const TEST_WEBHOOK_SECRET = 'test_webhook_secret_token_v092_only';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/ic_session=([^;]+)/);
  assert.ok(match && match[1], `Expected ic_session cookie, got: ${setCookie}`);
  return `ic_session=${match[1]}`;
}

interface MockBotCalls {
  sendMessage: Array<{ chatId: string; text: string; replyMarkup?: TelegramInlineKeyboardMarkup }>;
  answerCallbackQuery: Array<{ callbackQueryId: string; text?: string }>;
  editMessageText: Array<{
    chatId: string;
    messageId: number;
    text: string;
    replyMarkup?: TelegramInlineKeyboardMarkup;
  }>;
}

function createMockBotApi(): { client: TelegramBotApiClient; calls: MockBotCalls } {
  const calls: MockBotCalls = {
    sendMessage: [],
    answerCallbackQuery: [],
    editMessageText: []
  };

  const client: TelegramBotApiClient = {
    async sendMessage(chatId, text, options) {
      calls.sendMessage.push({ chatId, text, replyMarkup: options?.replyMarkup });
      return true;
    },
    async answerCallbackQuery(callbackQueryId, text) {
      calls.answerCallbackQuery.push({ callbackQueryId, text });
      return true;
    },
    async editMessageText(chatId, messageId, text, options) {
      calls.editMessageText.push({ chatId, messageId, text, replyMarkup: options?.replyMarkup });
      return true;
    }
  };

  return { client, calls };
}

test('v0.9.2: Telegram Bot Deep-Link + PKCE Auth, Webhook Security, and clean /privacy + /delete-account SVG branding', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v092-'));
  const dbPath = path.join(tmpDir, 'v092.db');
  const db = createDatabase(dbPath, { seedDemoData: false });
  const mockBot = createMockBotApi();

  const app = createApp(db, {
    staticDir: null,
    telegramBotApi: mockBot.client,
    config: {
      publicOrigin: 'https://app.example.com',
      allowedOrigins: ['https://localhost', 'https://app.example.com'],
      registrationMode: 'invite',
      cookieSecure: 'false',
      telegramBotToken: TEST_BOT_TOKEN,
      telegramBotUsername: TEST_BOT_USERNAME,
      telegramWebhookSecret: TEST_WEBHOOK_SECRET,
      telegramBotStartRateLimitMaxPerIp: 20
    }
  });

  t.after(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await t.test('Native Capacitor cross-site bot/start allows https://localhost and blocks untrusted origins + cookie CSRF', async () => {
    const allowedWithBearer = await app.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        'Sec-Fetch-Site': 'cross-site',
        'X-Auth-Transport': 'bearer',
        'x-test-client-ip': '198.51.100.210'
      },
      body: JSON.stringify({
        pkceChallenge: sha256Hex(crypto.randomBytes(32).toString('hex')),
        mode: 'login',
        deviceLabel: 'Android · IncomeCheck APK'
      })
    });
    assert.equal(allowedWithBearer.status, 201);

    const allowedLegacyNative = await app.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        'Sec-Fetch-Site': 'cross-site',
        'x-test-client-ip': '198.51.100.211'
      },
      body: JSON.stringify({
        pkceChallenge: sha256Hex(crypto.randomBytes(32).toString('hex')),
        mode: 'login'
      })
    });
    assert.equal(allowedLegacyNative.status, 201);

    const blockedEvilOrigin = await app.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
        'X-Auth-Transport': 'bearer',
        'x-test-client-ip': '198.51.100.212'
      },
      body: JSON.stringify({
        pkceChallenge: sha256Hex(crypto.randomBytes(32).toString('hex')),
        mode: 'login'
      })
    });
    assert.equal(blockedEvilOrigin.status, 403);

    const blockedCookieCsrf = await app.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        'Sec-Fetch-Site': 'cross-site',
        Cookie: 'ic_session=dummy_cookie_value_1234567890',
        'x-test-client-ip': '198.51.100.213'
      },
      body: JSON.stringify({
        pkceChallenge: sha256Hex(crypto.randomBytes(32).toString('hex')),
        mode: 'link'
      })
    });
    assert.equal(blockedCookieCsrf.status, 403);
  });

  await t.test('Legacy /auth/telegram/app redirects cleanly to /', async () => {
    const res = await app.request('/auth/telegram/app?mode=login');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/');
  });

  await t.test('/privacy and /delete-account have ZERO green dot and include dot-matrix SVG brand logo', async () => {
    for (const urlPath of ['/privacy', '/delete-account']) {
      const res = await app.request(urlPath);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.equal(html.includes('brand-dot'), false, `${urlPath} must not contain .brand-dot`);
      assert.equal(html.includes('●'), false, `${urlPath} must not contain Unicode green dot ●`);
      assert.match(html, /class="dot-matrix-brand"/, `${urlPath} must contain .dot-matrix-brand wrapper`);
      assert.match(html, /<svg[^>]*class="dot-matrix-svg"/, `${urlPath} must render inline dot-matrix SVG`);
      assert.match(html, /<circle cx="/, `${urlPath} dot-matrix SVG must render circular dots`);
      assert.ok(html.includes('v0.9.3'), `${urlPath} footer must reflect version 0.9.3`);
    }
  });

  await t.test('POST /api/telegram/webhook rejects missing or wrong secret token with 403', async () => {
    const noHeader = await app.request('/api/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ update_id: 1 })
    });
    assert.equal(noHeader.status, 403);

    const wrongHeader = await app.request('/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': 'wrong_secret_value'
      },
      body: JSON.stringify({ update_id: 2 })
    });
    assert.equal(wrongHeader.status, 403);
  });

  await t.test('Webhook handles /start, /login, /help with friendly reply and app button', async () => {
    for (const cmd of ['/start', '/login', '/help']) {
      const res = await app.request('/api/telegram/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 10,
          message: {
            chat: { id: 555001, type: 'private' },
            from: { id: 555001, first_name: 'Alex', username: 'alex_demo' },
            text: cmd
          }
        })
      });
      assert.equal(res.status, 200);
    }
    assert.equal(mockBot.calls.sendMessage.length, 3);
    assert.equal(
      mockBot.calls.sendMessage[0].replyMarkup?.inline_keyboard[0][0].url,
      'https://app.example.com'
    );
  });

  let ownerCookie = '';

  await t.test('Full bot login flow: start -> poll(pending) -> /start auth_ -> approve -> poll(confirmed) -> PKCE mismatch 400 -> exchange 201 -> replay 400', async () => {
    const verifier = crypto.randomBytes(32).toString('hex');
    const pkceChallenge = sha256Hex(verifier);

    const startRes = await app.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.200' },
      body: JSON.stringify({
        pkceChallenge,
        mode: 'login',
        deviceLabel: 'Windows · Chrome'
      })
    });
    assert.equal(startRes.status, 201);
    const startJson = (await startRes.json()) as {
      stateToken: string;
      deepLink: string;
      botUsername: string;
      expiresAt: string;
    };
    assert.match(startJson.stateToken, /^[a-f0-9]{32}$/);
    assert.equal(
      startJson.deepLink,
      `https://t.me/${TEST_BOT_USERNAME}?start=auth_${startJson.stateToken}`
    );
    assert.ok(startJson.expiresAt);

    // Poll before confirmation returns pending and leaks zero tokens/user info
    const pollPendingRes = await app.request(
      `/api/auth/telegram/bot/poll?state=${startJson.stateToken}`
    );
    assert.equal(pollPendingRes.status, 200);
    const pollPendingText = await pollPendingRes.text();
    assert.equal(pollPendingText.includes('sessionToken'), false);
    const pollPending = JSON.parse(pollPendingText) as { status: string };
    assert.equal(pollPending.status, 'pending');

    // Exchange before confirmation must fail 400
    const earlyExchange = await app.request('/api/auth/telegram/bot/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.200' },
      body: JSON.stringify({ stateToken: startJson.stateToken, pkceVerifier: verifier })
    });
    assert.equal(earlyExchange.status, 400);

    // Webhook receives /start auth_<stateToken>
    mockBot.calls.sendMessage.length = 0;
    const startCmdRes = await app.request('/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
      },
      body: JSON.stringify({
        update_id: 21,
        message: {
          chat: { id: 900112233, type: 'private' },
          from: { id: 900112233, first_name: 'Owner', username: 'owner_bot' },
          text: `/start auth_${startJson.stateToken}`
        }
      })
    });
    assert.equal(startCmdRes.status, 200);
    const startWebhookJson = (await startCmdRes.json()) as {
      method?: string;
      chat_id?: string;
      text?: string;
      reply_markup?: TelegramInlineKeyboardMarkup;
    };
    assert.equal(startWebhookJson.method, 'sendMessage');
    assert.equal(startWebhookJson.chat_id, '900112233');
    assert.ok(startWebhookJson.text?.includes('Windows · Chrome'));
    assert.equal(startWebhookJson.reply_markup?.inline_keyboard[0][0].callback_data, `approve:${startJson.stateToken}`);
    assert.equal(startWebhookJson.reply_markup?.inline_keyboard[1][0].callback_data, `deny:${startJson.stateToken}`);
    assert.equal(mockBot.calls.sendMessage.length, 1);
    const sentPrompt = mockBot.calls.sendMessage[0];
    assert.ok(sentPrompt.text.includes('Windows · Chrome'));
    const kb = sentPrompt.replyMarkup?.inline_keyboard ?? [];
    assert.equal(kb[0][0].text, 'Да, войти в IncomeCheck');
    assert.equal(kb[0][0].callback_data, `approve:${startJson.stateToken}`);
    assert.equal(kb[1][0].text, 'Нет, это не я');
    assert.equal(kb[1][0].callback_data, `deny:${startJson.stateToken}`);

    // Webhook receives callback_query approve:<stateToken>
    const cbRes = await app.request('/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
      },
      body: JSON.stringify({
        update_id: 22,
        callback_query: {
          id: 'cbq_approve_1',
          data: `approve:${startJson.stateToken}`,
          from: { id: 900112233, first_name: 'Owner', username: 'owner_bot' },
          message: { message_id: 777, chat: { id: 900112233, type: 'private' } }
        }
      })
    });
    assert.equal(cbRes.status, 200);
    const cbWebhookJson = (await cbRes.json()) as {
      method?: string;
      message_id?: number;
      text?: string;
      reply_markup?: TelegramInlineKeyboardMarkup;
    };
    assert.equal(cbWebhookJson.method, 'editMessageText');
    assert.equal(cbWebhookJson.message_id, 777);
    assert.ok(cbWebhookJson.text?.includes('Вход подтвержден. Вернитесь в IncomeCheck.'));
    assert.equal(cbWebhookJson.reply_markup?.inline_keyboard[0][0].url, 'https://app.example.com');
    assert.equal(mockBot.calls.answerCallbackQuery.at(-1)?.callbackQueryId, 'cbq_approve_1');
    assert.ok(
      mockBot.calls.editMessageText
        .at(-1)
        ?.text.includes('Вход подтвержден. Вернитесь в IncomeCheck.')
    );

    // Poll now returns confirmed (still without leaking any token)
    const pollConfirmedRes = await app.request(
      `/api/auth/telegram/bot/poll?state=${startJson.stateToken}`
    );
    assert.equal(pollConfirmedRes.status, 200);
    const pollConfirmed = (await pollConfirmedRes.json()) as { status: string };
    assert.equal(pollConfirmed.status, 'confirmed');

    // Negative: PKCE verifier mismatch -> 400
    const badPkce = await app.request('/api/auth/telegram/bot/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.200' },
      body: JSON.stringify({
        stateToken: startJson.stateToken,
        pkceVerifier: crypto.randomBytes(32).toString('hex')
      })
    });
    assert.equal(badPkce.status, 400);

    // Positive: valid PKCE verifier exchanges for session + saves tg_chat_id
    const exchangeRes = await app.request('/api/auth/telegram/bot/exchange', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://localhost',
        'X-Auth-Transport': 'bearer',
        'x-test-client-ip': '198.51.100.200'
      },
      body: JSON.stringify({
        stateToken: startJson.stateToken,
        pkceVerifier: verifier
      })
    });
    assert.equal(exchangeRes.status, 201);
    const exJson = (await exchangeRes.json()) as {
      user: { role: string; username: string };
      sessionToken?: string;
      telegramLink: { telegramId: string; username: string | null };
    };
    assert.equal(exJson.user.role, 'owner');
    assert.equal(exJson.telegramLink.telegramId, '900112233');
    assert.ok(exJson.sessionToken && exJson.sessionToken.length >= 20);
    ownerCookie = extractSessionCookie(exchangeRes);

    // Verify tg_chat_id persisted in telegram_identities for future reminders
    const idRow = db
      .prepare('SELECT tg_chat_id FROM telegram_identities WHERE telegram_id = ?')
      .get('900112233') as { tg_chat_id: string | null } | undefined;
    assert.equal(idRow?.tg_chat_id, '900112233');

    // Negative: Replay of already consumed stateToken -> 400
    const replayRes = await app.request('/api/auth/telegram/bot/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.200' },
      body: JSON.stringify({
        stateToken: startJson.stateToken,
        pkceVerifier: verifier
      })
    });
    assert.equal(replayRes.status, 400);

    // Poll after consumption returns expired
    const pollConsumed = (await (
      await app.request(`/api/auth/telegram/bot/poll?state=${startJson.stateToken}`)
    ).json()) as { status: string };
    assert.equal(pollConsumed.status, 'expired');
  });

  await t.test('Deny callback marks challenge cancelled, edits message, and blocks exchange with 400', async () => {
    const verifier = crypto.randomBytes(32).toString('hex');
    const startRes = await app.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.201' },
      body: JSON.stringify({ pkceChallenge: sha256Hex(verifier), mode: 'login' })
    });
    assert.equal(startRes.status, 201);
    const { stateToken } = (await startRes.json()) as { stateToken: string };

    const denyRes = await app.request('/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
      },
      body: JSON.stringify({
        update_id: 30,
        callback_query: {
          id: 'cbq_deny_1',
          data: `deny:${stateToken}`,
          from: { id: 900112233, first_name: 'Owner', username: 'owner_bot' },
          message: { message_id: 778, chat: { id: 900112233, type: 'private' } }
        }
      })
    });
    assert.equal(denyRes.status, 200);
    const denyWebhookJson = (await denyRes.json()) as { method?: string; text?: string };
    assert.equal(denyWebhookJson.method, 'editMessageText');
    assert.equal(denyWebhookJson.text, 'Вход отменен.');
    assert.equal(mockBot.calls.editMessageText.at(-1)?.text, 'Вход отменен.');

    const pollJson = (await (
      await app.request(`/api/auth/telegram/bot/poll?state=${stateToken}`)
    ).json()) as { status: string };
    assert.equal(pollJson.status, 'cancelled');

    const exRes = await app.request('/api/auth/telegram/bot/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.201' },
      body: JSON.stringify({ stateToken, pkceVerifier: verifier })
    });
    assert.equal(exRes.status, 400);
  });

  await t.test('Link mode enforces auth, tenant isolation, saves tg_chat_id, and rate limits bot/start', async () => {
    // Unauthenticated link start -> 401
    const unauthLinkStart = await app.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.202' },
      body: JSON.stringify({
        pkceChallenge: sha256Hex(crypto.randomBytes(32).toString('hex')),
        mode: 'link'
      })
    });
    assert.equal(unauthLinkStart.status, 401);

    // Owner creates invite and registers User B via password
    const invRes = await app.request('/api/auth/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ label: 'Link Test', maxUses: 1 })
    });
    const { code } = (await invRes.json()) as { code: string };

    const regB = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.203' },
      body: JSON.stringify({
        username: 'link_user_b',
        password: 'StrongPasswordB1!',
        inviteCode: code
      })
    });
    assert.equal(regB.status, 201);
    const cookieB = extractSessionCookie(regB);

    // User B starts bot link challenge
    const verifierB = crypto.randomBytes(32).toString('hex');
    const linkStartRes = await app.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieB,
        'x-test-client-ip': '198.51.100.203'
      },
      body: JSON.stringify({
        pkceChallenge: sha256Hex(verifierB),
        mode: 'link',
        deviceLabel: 'Android · IncomeCheck APK'
      })
    });
    assert.equal(linkStartRes.status, 201);
    const { stateToken: linkState } = (await linkStartRes.json()) as { stateToken: string };

    // Approve in webhook with distinct Telegram ID 888777666 and chat_id 888777666
    const approveLink = await app.request('/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET
      },
      body: JSON.stringify({
        update_id: 40,
        callback_query: {
          id: 'cbq_link_1',
          data: `approve:${linkState}`,
          from: { id: 888777666, first_name: 'Member', username: 'member_tg' },
          message: { message_id: 800, chat: { id: 888777666, type: 'private' } }
        }
      })
    });
    assert.equal(approveLink.status, 200);

    // Negative: Owner cannot steal User B's link challenge -> 403
    const crossExchange = await app.request('/api/auth/telegram/bot/exchange', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerCookie,
        'x-test-client-ip': '198.51.100.203'
      },
      body: JSON.stringify({ stateToken: linkState, pkceVerifier: verifierB })
    });
    assert.equal(crossExchange.status, 403);

    // Positive: User B completes link -> 201 and tg_chat_id stored
    const okLink = await app.request('/api/auth/telegram/bot/exchange', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieB,
        'x-test-client-ip': '198.51.100.203'
      },
      body: JSON.stringify({ stateToken: linkState, pkceVerifier: verifierB })
    });
    assert.equal(okLink.status, 201);
    const linkJson = (await okLink.json()) as {
      telegramLink: { telegramId: string; username: string | null };
    };
    assert.equal(linkJson.telegramLink.telegramId, '888777666');
    assert.equal(linkJson.telegramLink.username, 'member_tg');

    const linkedRow = db
      .prepare('SELECT tg_chat_id FROM telegram_identities WHERE telegram_id = ?')
      .get('888777666') as { tg_chat_id: string | null } | undefined;
    assert.equal(linkedRow?.tg_chat_id, '888777666');

    // Strict rate limit check on bot/start from dedicated test IP
    const strictApp = createApp(db, {
      staticDir: null,
      telegramBotApi: mockBot.client,
      config: {
        telegramBotToken: TEST_BOT_TOKEN,
        telegramBotUsername: TEST_BOT_USERNAME,
        telegramWebhookSecret: TEST_WEBHOOK_SECRET,
        telegramBotStartRateLimitMaxPerIp: 2
      }
    });
    for (let i = 0; i < 2; i += 1) {
      const r = await strictApp.request('/api/auth/telegram/bot/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.250' },
        body: JSON.stringify({
          pkceChallenge: sha256Hex(crypto.randomBytes(32).toString('hex')),
          mode: 'login'
        })
      });
      assert.equal(r.status, 201);
    }
    const r429 = await strictApp.request('/api/auth/telegram/bot/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-client-ip': '198.51.100.250' },
      body: JSON.stringify({
        pkceChallenge: sha256Hex(crypto.randomBytes(32).toString('hex')),
        mode: 'login'
      })
    });
    assert.equal(r429.status, 429);
    assert.ok(r429.headers.get('retry-after'));
  });
});

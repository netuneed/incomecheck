/**
 * IncomeCheck Telegram Bot Relay (Zero-dependency Web Standards Worker)
 *
 * Compatible with:
 * - Cloudflare Workers (`export default { fetch }`)
 * - Deno Deploy (auto-starts `Deno.serve` when `Deno` global is present)
 *
 * Environment variables:
 * - RELAY_SECRET            (required) Shared secret checked via X-Relay-Secret on /bot... calls
 * - VPS_WEBHOOK_URL         (optional) Target webhook URL on your server, e.g. https://your-domain.example/api/telegram/webhook
 * - TELEGRAM_WEBHOOK_SECRET (optional) If set, /webhook validates X-Telegram-Bot-Api-Secret-Token before forwarding/buffering
 * - RELAY_BUFFER_MODE       (optional) "true" to buffer incoming /webhook updates in memory so VPS can poll them via /bot<token>/getUpdates
 *                                      (also used as automatic fallback if VPS_WEBHOOK_URL is unset or unreachable)
 */

const ALLOWED_BOT_METHODS = new Set([
  'sendMessage',
  'answerCallbackQuery',
  'editMessageText',
  'getUpdates',
  'setWebhook',
  'deleteWebhook',
  'getWebhookInfo',
  'getMe'
]);

const MAX_BUFFER_UPDATES = 200;
const MAX_BODY_BYTES = 256 * 1024;
const FORWARD_TIMEOUT_MS = 8000;

/** @type {Array<{ update_id: number, raw: Record<string, unknown>, receivedAt: number }>} */
const bufferedUpdates = [];

function getEnv(envObj, key) {
  if (envObj && typeof envObj[key] === 'string') {
    return envObj[key].trim();
  }
  if (typeof Deno !== 'undefined' && Deno.env && typeof Deno.env.get === 'function') {
    const val = Deno.env.get(key);
    return typeof val === 'string' ? val.trim() : '';
  }
  return '';
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length === 0 || ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function pushBufferedUpdate(updateObj) {
  const updateId =
    typeof updateObj?.update_id === 'number' && Number.isFinite(updateObj.update_id)
      ? Math.floor(updateObj.update_id)
      : Date.now();
  if (bufferedUpdates.some((item) => item.update_id === updateId)) {
    return;
  }
  bufferedUpdates.push({
    update_id: updateId,
    raw: updateObj,
    receivedAt: Date.now()
  });
  if (bufferedUpdates.length > MAX_BUFFER_UPDATES) {
    bufferedUpdates.splice(0, bufferedUpdates.length - MAX_BUFFER_UPDATES);
  }
}

function readBufferedUpdates(offset, limit) {
  if (typeof offset === 'number' && Number.isFinite(offset)) {
    while (bufferedUpdates.length > 0 && bufferedUpdates[0].update_id < offset) {
      bufferedUpdates.shift();
    }
  }
  const safeLimit = Math.min(100, Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 50));
  return bufferedUpdates.slice(0, safeLimit).map((item) => item.raw);
}

async function handleWebhook(request, env) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const expectedWebhookSecret = getEnv(env, 'TELEGRAM_WEBHOOK_SECRET');
  const providedWebhookSecret = request.headers.get('x-telegram-bot-api-secret-token') || '';
  if (expectedWebhookSecret && !timingSafeEqualStr(expectedWebhookSecret, providedWebhookSecret)) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  const rawText = await request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload too large' }, 413);
  }

  let parsedUpdate = null;
  try {
    parsedUpdate = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const bufferOnly = getEnv(env, 'RELAY_BUFFER_MODE').toLowerCase() === 'true';
  const vpsWebhookUrl = getEnv(env, 'VPS_WEBHOOK_URL');

  if (bufferOnly || !vpsWebhookUrl) {
    pushBufferedUpdate(parsedUpdate);
    return jsonResponse({ ok: true, buffered: true });
  }

  const forwardHeaders = new Headers({
    'Content-Type': 'application/json'
  });
  if (providedWebhookSecret) {
    forwardHeaders.set('X-Telegram-Bot-Api-Secret-Token', providedWebhookSecret);
  }

  try {
    const upstream = await fetch(vpsWebhookUrl, {
      method: 'POST',
      headers: forwardHeaders,
      body: rawText,
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS)
    });

    const respText = await upstream.text();
    const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
    return new Response(respText, {
      status: upstream.status,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'no-store'
      }
    });
  } catch {
    // Fallback to memory buffer when direct HTTPS to VPS is temporarily blocked/unreachable
    pushBufferedUpdate(parsedUpdate);
    return jsonResponse({ ok: true, buffered: true });
  }
}

async function handleBotApiProxy(request, url, env) {
  if (request.method !== 'POST' && request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const expectedRelaySecret = getEnv(env, 'RELAY_SECRET');
  const providedRelaySecret = request.headers.get('x-relay-secret') || '';
  if (!expectedRelaySecret || !timingSafeEqualStr(expectedRelaySecret, providedRelaySecret)) {
    return jsonResponse({ error: 'Unauthorized relay caller' }, 401);
  }

  const match = url.pathname.match(/^\/bot([0-9]+:[A-Za-z0-9_-]{20,})\/([A-Za-z0-9_]+)$/);
  if (!match) {
    return jsonResponse({ error: 'Invalid Telegram Bot API path' }, 400);
  }

  const [, botToken, method] = match;
  if (!ALLOWED_BOT_METHODS.has(method)) {
    return jsonResponse({ error: 'Telegram method not allowed by relay' }, 403);
  }

  const bufferMode = getEnv(env, 'RELAY_BUFFER_MODE').toLowerCase() === 'true';
  if (method === 'getUpdates' && (bufferMode || bufferedUpdates.length > 0)) {
    let offset;
    let limit = 50;
    if (request.method === 'POST') {
      try {
        const body = await request.json();
        if (typeof body?.offset === 'number') offset = body.offset;
        if (typeof body?.limit === 'number') limit = body.limit;
      } catch {
        // ignore empty body
      }
    } else {
      const qOffset = Number(url.searchParams.get('offset'));
      if (Number.isFinite(qOffset)) offset = qOffset;
    }
    const items = readBufferedUpdates(offset, limit);
    return jsonResponse({ ok: true, result: items });
  }

  const upstreamUrl = `https://api.telegram.org/bot${botToken}/${method}${url.search}`;
  const init = {
    method: request.method,
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(method === 'getUpdates' ? 30_000 : 10_000)
  };
  if (request.method === 'POST') {
    const bodyText = await request.text();
    if (bodyText.length > MAX_BODY_BYTES) {
      return jsonResponse({ error: 'Payload too large' }, 413);
    }
    init.body = bodyText;
  }

  const upstream = await fetch(upstreamUrl, init);
  const respText = await upstream.text();
  return new Response(respText, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function handleRequest(request, env = {}) {
  const url = new URL(request.url);

  if (url.pathname === '/health' && request.method === 'GET') {
    const bufferMode = getEnv(env, 'RELAY_BUFFER_MODE').toLowerCase() === 'true';
    return jsonResponse({
      ok: true,
      mode: bufferMode ? 'buffer' : 'webhook_proxy',
      bufferedCount: bufferedUpdates.length
    });
  }

  if (url.pathname === '/webhook') {
    return handleWebhook(request, env);
  }

  if (url.pathname.startsWith('/bot')) {
    return handleBotApiProxy(request, url, env);
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  }
};

// Automatic Deno Deploy entry point (zero extra wrapper needed)
if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((request) => handleRequest(request, {}));
}

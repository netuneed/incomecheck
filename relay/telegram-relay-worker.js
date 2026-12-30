/**
 * IncomeCheck Telegram Bot Relay (Zero-dependency Web Standards Worker)
 *
 * Compatible with:
 * - Cloudflare Workers (`export default { fetch }`)
 * - Deno Deploy (auto-starts `Deno.serve` when `Deno` global is present)
 *
 * Environment variables (Cloudflare Worker Settings -> Variables and Secrets):
 * - RELAY_SECRET            (required) Shared secret checked via X-Relay-Secret on /bot... calls
 * - TELEGRAM_WEBHOOK_SECRET (required for /webhook) Must match VPS TELEGRAM_WEBHOOK_SECRET and Telegram setWebhook secret_token.
 *                                                   If unset, POST /webhook fails closed with 403.
 * - VPS_WEBHOOK_URL         (required for webhook mode) Public HTTPS target on VPS, e.g. https://your-domain.example/api/telegram/webhook
 * - RELAY_BUFFER_MODE       (optional, local/single-instance testing ONLY) "true" to buffer /webhook updates in memory.
 *                                                   DO NOT enable on Cloudflare Workers (stateless multi-isolate runtime).
 *                                                   For poll mode on Cloudflare Workers, leave RELAY_BUFFER_MODE unset,
 *                                                   call deleteWebhook once, and let VPS proxy getUpdates directly to api.telegram.org.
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

const READ_ONLY_BOT_METHODS = new Set(['getUpdates', 'getWebhookInfo', 'getMe']);
const ALLOWED_GET_UPDATES_QUERY_KEYS = new Set(['offset', 'limit', 'timeout', 'allowed_updates']);

const MAX_BUFFER_UPDATES = 200;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_UPSTREAM_RESPONSE_BYTES = 1024 * 1024;
const FORWARD_TIMEOUT_MS = 8000;
const BOT_API_TIMEOUT_MS = 10_000;
const GET_UPDATES_API_TIMEOUT_MS = 30_000;
const MAX_GET_UPDATES_TIMEOUT_SEC = 25;

const BOT_PATH_RE = /^\/bot([0-9]{5,16}:[A-Za-z0-9_-]{20,128})\/([A-Za-z0-9_]{1,64})$/;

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

async function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) {
    return false;
  }
  const enc = new TextEncoder();
  const [haBuf, hbBuf] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b))
  ]);
  const ha = new Uint8Array(haBuf);
  const hb = new Uint8Array(hbBuf);
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(ha, hb);
  }
  let diff = 0;
  for (let i = 0; i < ha.length; i += 1) {
    diff |= ha[i] ^ hb[i];
  }
  return diff === 0;
}

function createTimeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return {
      signal: AbortSignal.timeout(ms),
      cleanup() {}
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const err = new Error('Upstream request timed out');
    err.name = 'TimeoutError';
    controller.abort(err);
  }, ms);
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
    }
  };
}

function isTimeoutError(err) {
  if (!err || typeof err !== 'object') return false;
  return err.name === 'TimeoutError' || err.name === 'AbortError';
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

function isBlockedIpv4(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isBlockedHost(rawHostname) {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv4 literal (WHATWG URL normalizes decimal/hex/octal IPv4 into dotted-quad)
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    return isBlockedIpv4(octets[0], octets[1]);
  }

  // IPv6 literal
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true;
    if (/^(fc|fd)[0-9a-f]{2}:/.test(host)) return true; // ULA fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(host)) return true; // link-local fe80::/10
    if (/^ff[0-9a-f]{2}:/.test(host)) return true; // multicast ff00::/8
    // IPv4-mapped IPv6 (::ffff:a.b.c.d or normalized ::ffff:AABB:CCDD)
    const mappedHex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      return isBlockedIpv4((hi >> 8) & 0xff, hi & 0xff);
    }
    const mappedV4 = host.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (mappedV4) {
      return isBlockedIpv4(Number(mappedV4[1]), Number(mappedV4[2]));
    }
  }

  return false;
}

function parseSafeWebhookUrl(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.hash) return null;
    if (isBlockedHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function readStreamWithLimit(body, maxBytes) {
  if (!body) {
    return { ok: true, text: '', bytes: 0 };
  }
  const reader = body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore stream cancel error
        }
        return { ok: false, status: 413, error: 'Payload too large' };
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder('utf-8').decode(merged);
  return { ok: true, text, bytes: totalBytes };
}

async function readRequestBodyWithLimit(request, maxBytes) {
  const clHeader = request.headers.get('content-length');
  if (clHeader !== null) {
    const trimmed = clHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      try {
        await request.body?.cancel();
      } catch {
        // ignore
      }
      return { ok: false, status: 400, error: 'Invalid Content-Length header' };
    }
    const declaredBytes = Number(trimmed);
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes > maxBytes) {
      try {
        await request.body?.cancel();
      } catch {
        // ignore
      }
      return { ok: false, status: 413, error: 'Payload too large' };
    }
  }
  return readStreamWithLimit(request.body, maxBytes);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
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

function sanitizeGetUpdatesBody(body) {
  const next = { ...body };
  let parsedOffset;
  let parsedLimit = 50;

  if (next.offset !== undefined) {
    if (typeof next.offset !== 'number' || !Number.isFinite(next.offset)) {
      return { ok: false, error: 'Invalid offset parameter' };
    }
    parsedOffset = Math.floor(next.offset);
    next.offset = parsedOffset;
  }

  if (next.limit !== undefined) {
    if (typeof next.limit !== 'number' || !Number.isFinite(next.limit) || next.limit < 1) {
      return { ok: false, error: 'Invalid limit parameter' };
    }
    parsedLimit = Math.min(100, Math.max(1, Math.floor(next.limit)));
    next.limit = parsedLimit;
  }

  if (next.timeout !== undefined) {
    if (typeof next.timeout !== 'number' || !Number.isFinite(next.timeout) || next.timeout < 0) {
      return { ok: false, error: 'Invalid timeout parameter' };
    }
    next.timeout = Math.min(MAX_GET_UPDATES_TIMEOUT_SEC, Math.floor(next.timeout));
  }

  return { ok: true, body: next, offset: parsedOffset, limit: parsedLimit };
}

function sanitizeGetUpdatesQuery(searchParams) {
  const clean = new URLSearchParams();
  let parsedOffset;
  let parsedLimit = 50;

  for (const key of searchParams.keys()) {
    if (!ALLOWED_GET_UPDATES_QUERY_KEYS.has(key)) {
      return { ok: false, error: 'Unsupported query parameter' };
    }
  }

  const rawOffset = searchParams.get('offset');
  if (rawOffset !== null && rawOffset !== '') {
    const n = Number(rawOffset);
    if (!Number.isFinite(n)) {
      return { ok: false, error: 'Invalid offset parameter' };
    }
    parsedOffset = Math.floor(n);
    clean.set('offset', String(parsedOffset));
  }

  const rawLimit = searchParams.get('limit');
  if (rawLimit !== null && rawLimit !== '') {
    const n = Number(rawLimit);
    if (!Number.isFinite(n) || n < 1) {
      return { ok: false, error: 'Invalid limit parameter' };
    }
    parsedLimit = Math.min(100, Math.max(1, Math.floor(n)));
    clean.set('limit', String(parsedLimit));
  }

  const rawTimeout = searchParams.get('timeout');
  if (rawTimeout !== null && rawTimeout !== '') {
    const n = Number(rawTimeout);
    if (!Number.isFinite(n) || n < 0) {
      return { ok: false, error: 'Invalid timeout parameter' };
    }
    clean.set('timeout', String(Math.min(MAX_GET_UPDATES_TIMEOUT_SEC, Math.floor(n))));
  }

  const rawAllowed = searchParams.get('allowed_updates');
  if (rawAllowed !== null && rawAllowed !== '') {
    try {
      const parsedAllowed = JSON.parse(rawAllowed);
      if (!Array.isArray(parsedAllowed) || parsedAllowed.some((item) => typeof item !== 'string')) {
        return { ok: false, error: 'Invalid allowed_updates parameter' };
      }
      clean.set('allowed_updates', JSON.stringify(parsedAllowed));
    } catch {
      return { ok: false, error: 'Invalid allowed_updates parameter' };
    }
  }

  const query = clean.toString();
  return { ok: true, search: query ? `?${query}` : '', offset: parsedOffset, limit: parsedLimit };
}

async function handleWebhook(request, env) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  // Fail closed: /webhook MUST validate TELEGRAM_WEBHOOK_SECRET on the Worker itself.
  const expectedWebhookSecret = getEnv(env, 'TELEGRAM_WEBHOOK_SECRET');
  const providedWebhookSecret = request.headers.get('x-telegram-bot-api-secret-token') || '';
  if (!expectedWebhookSecret || !(await timingSafeEqualStr(expectedWebhookSecret, providedWebhookSecret))) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  const bodyResult = await readRequestBodyWithLimit(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse({ error: bodyResult.error }, bodyResult.status);
  }

  let parsedUpdate = null;
  try {
    parsedUpdate = JSON.parse(bodyResult.text);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }
  if (!isPlainObject(parsedUpdate)) {
    return jsonResponse({ error: 'Invalid Telegram update object' }, 400);
  }

  const bufferOnly = getEnv(env, 'RELAY_BUFFER_MODE').toLowerCase() === 'true';
  if (bufferOnly) {
    pushBufferedUpdate(parsedUpdate);
    return jsonResponse({ ok: true, buffered: true });
  }

  const vpsWebhookUrl = parseSafeWebhookUrl(getEnv(env, 'VPS_WEBHOOK_URL'));
  if (!vpsWebhookUrl) {
    return jsonResponse({ ok: false, error: 'Webhook target not configured' }, 503);
  }

  const forwardHeaders = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'X-Telegram-Bot-Api-Secret-Token': expectedWebhookSecret
  });

  const timeout = createTimeoutSignal(FORWARD_TIMEOUT_MS);
  try {
    const upstream = await fetch(vpsWebhookUrl, {
      method: 'POST',
      headers: forwardHeaders,
      body: bodyResult.text,
      redirect: 'manual',
      signal: timeout.signal
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      return jsonResponse({ ok: false, error: 'Upstream webhook redirected' }, 502);
    }

    const upstreamBody = await readStreamWithLimit(upstream.body, MAX_UPSTREAM_RESPONSE_BYTES);
    if (!upstreamBody.ok) {
      return jsonResponse({ ok: false, error: 'Upstream response too large' }, 502);
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      return new Response(upstreamBody.text, {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      });
    }

    if (upstream.status >= 200 && upstream.status < 300) {
      // Preserve inline JSON replies even if an upstream proxy omitted Content-Type
      try {
        const parsedResp = JSON.parse(upstreamBody.text);
        if (isPlainObject(parsedResp)) {
          return jsonResponse(parsedResp, upstream.status);
        }
      } catch {
        // non-JSON 2xx from upstream webhook
      }
      return jsonResponse({ ok: true }, upstream.status);
    }

    return jsonResponse(
      { ok: false, error: 'Upstream webhook error' },
      upstream.status >= 500 ? 502 : upstream.status
    );
  } catch (err) {
    // Do NOT silently swallow into isolate memory and return 200: let Telegram retry cleanly.
    if (isTimeoutError(err)) {
      return jsonResponse({ ok: false, error: 'Upstream webhook timeout' }, 504);
    }
    return jsonResponse({ ok: false, error: 'Upstream webhook unreachable' }, 502);
  } finally {
    timeout.cleanup();
  }
}

async function handleBotApiProxy(request, url, env) {
  if (request.method !== 'POST' && request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const expectedRelaySecret = getEnv(env, 'RELAY_SECRET');
  const providedRelaySecret = request.headers.get('x-relay-secret') || '';
  if (!expectedRelaySecret || !(await timingSafeEqualStr(expectedRelaySecret, providedRelaySecret))) {
    return jsonResponse({ error: 'Unauthorized relay caller' }, 401);
  }

  const match = url.pathname.match(BOT_PATH_RE);
  if (!match) {
    return jsonResponse({ error: 'Invalid Telegram Bot API path' }, 400);
  }

  const [, botToken, method] = match;
  if (!ALLOWED_BOT_METHODS.has(method)) {
    return jsonResponse({ error: 'Telegram method not allowed by relay' }, 403);
  }

  if (request.method === 'GET' && !READ_ONLY_BOT_METHODS.has(method)) {
    return jsonResponse({ error: 'POST required for this Telegram method' }, 405);
  }

  const bufferMode = getEnv(env, 'RELAY_BUFFER_MODE').toLowerCase() === 'true';
  let sanitizedSearch = '';
  let outboundBody;
  let bufferOffset;
  let bufferLimit = 50;

  if (request.method === 'POST') {
    if (url.search) {
      return jsonResponse({ error: 'Query parameters are not allowed on POST requests' }, 400);
    }

    const bodyResult = await readRequestBodyWithLimit(request, MAX_BODY_BYTES);
    if (!bodyResult.ok) {
      return jsonResponse({ error: bodyResult.error }, bodyResult.status);
    }

    let parsedBody = {};
    if (bodyResult.text.trim().length > 0) {
      try {
        parsedBody = JSON.parse(bodyResult.text);
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
      }
      if (!isPlainObject(parsedBody)) {
        return jsonResponse({ error: 'Request body must be a JSON object' }, 400);
      }
    }

    if (method === 'getUpdates') {
      const checked = sanitizeGetUpdatesBody(parsedBody);
      if (!checked.ok) {
        return jsonResponse({ error: checked.error }, 400);
      }
      bufferOffset = checked.offset;
      bufferLimit = checked.limit;
      outboundBody = JSON.stringify(checked.body);
    } else {
      outboundBody = JSON.stringify(parsedBody);
    }
  } else {
    // GET request on read-only method
    if (method === 'getUpdates') {
      const checked = sanitizeGetUpdatesQuery(url.searchParams);
      if (!checked.ok) {
        return jsonResponse({ error: checked.error }, 400);
      }
      sanitizedSearch = checked.search;
      bufferOffset = checked.offset;
      bufferLimit = checked.limit;
    } else if (url.search) {
      return jsonResponse({ error: 'Query parameters are not allowed for this method' }, 400);
    }
  }

  if (method === 'getUpdates' && bufferMode) {
    const items = readBufferedUpdates(bufferOffset, bufferLimit);
    return jsonResponse({ ok: true, result: items });
  }

  const upstreamUrl = `https://api.telegram.org/bot${botToken}/${method}${sanitizedSearch}`;
  const timeout = createTimeoutSignal(
    method === 'getUpdates' ? GET_UPDATES_API_TIMEOUT_MS : BOT_API_TIMEOUT_MS
  );
  const init = {
    method: request.method,
    redirect: 'manual',
    signal: timeout.signal
  };
  if (request.method === 'POST') {
    init.headers = { 'Content-Type': 'application/json; charset=utf-8' };
    init.body = outboundBody;
  }

  try {
    const upstream = await fetch(upstreamUrl, init);
    if (upstream.status >= 300 && upstream.status < 400) {
      return jsonResponse({ ok: false, error: 'Unexpected redirect from Telegram API' }, 502);
    }

    const upstreamBody = await readStreamWithLimit(upstream.body, MAX_UPSTREAM_RESPONSE_BYTES);
    if (!upstreamBody.ok) {
      return jsonResponse({ ok: false, error: 'Upstream response too large' }, 502);
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      return new Response(upstreamBody.text, {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      });
    }

    return jsonResponse(
      { ok: false, error: 'Unexpected non-JSON response from Telegram API' },
      upstream.status >= 500 ? 502 : upstream.status
    );
  } catch (err) {
    if (isTimeoutError(err)) {
      return jsonResponse({ ok: false, error: 'Upstream Telegram API timeout' }, 504);
    }
    return jsonResponse({ ok: false, error: 'Upstream Telegram API unreachable' }, 502);
  } finally {
    timeout.cleanup();
  }
}

async function handleRequest(request, env = {}) {
  const url = new URL(request.url);

  if (url.pathname === '/health' && request.method === 'GET') {
    const bufferMode = getEnv(env, 'RELAY_BUFFER_MODE').toLowerCase() === 'true';
    return jsonResponse({
      ok: true,
      mode: bufferMode ? 'buffer' : 'webhook_proxy'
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
    try {
      return await handleRequest(request, env);
    } catch {
      return jsonResponse({ error: 'Internal relay error' }, 500);
    }
  }
};

// Automatic Deno Deploy entry point (zero extra wrapper needed)
if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((request) =>
    handleRequest(request, {}).catch(() => jsonResponse({ error: 'Internal relay error' }, 500))
  );
}

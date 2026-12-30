import { normalizeTelegramApiBaseUrl } from './config.js';

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export interface TelegramBotUpdate {
  update_id?: number;
  message?: {
    chat?: { id?: number | string; type?: string };
    from?: { id?: number | string; username?: string; first_name?: string };
    text?: string;
  };
  callback_query?: {
    id?: string;
    data?: string;
    from?: { id?: number | string; username?: string; first_name?: string };
    message?: { message_id?: number; chat?: { id?: number | string; type?: string } };
  };
}

export interface TelegramBotApiClientOptions {
  apiBaseUrl?: string;
  relaySecret?: string | null;
  fetchImpl?: typeof fetch;
}

export interface TelegramGetUpdatesResult {
  ok: boolean;
  status?: number;
  updates: TelegramBotUpdate[];
}

export interface TelegramBotApiClient {
  sendMessage(
    chatId: string,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboardMarkup }
  ): Promise<boolean>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<boolean>;
  editMessageText(
    chatId: string,
    messageId: number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboardMarkup }
  ): Promise<boolean>;
  getUpdates?(offset?: number, timeoutSeconds?: number): Promise<TelegramBotUpdate[]>;
  getUpdatesResult?(offset?: number, timeoutSeconds?: number): Promise<TelegramGetUpdatesResult>;
}

function isCustomRelayBaseUrl(normalizedBaseUrl: string): boolean {
  try {
    const parsed = new URL(normalizedBaseUrl);
    return parsed.hostname.toLowerCase() !== 'api.telegram.org';
  } catch {
    return false;
  }
}

export function createTelegramBotApiClient(
  botToken: string,
  options: TelegramBotApiClientOptions = {}
): Required<TelegramBotApiClient> {
  const cleanToken = botToken.trim();
  const hasValidToken = cleanToken.length > 0 && !/[\s/?#]/.test(cleanToken);
  const baseUrl = normalizeTelegramApiBaseUrl(options.apiBaseUrl);
  // Never leak X-Relay-Secret to api.telegram.org or rejected non-HTTPS URLs
  const relaySecret = isCustomRelayBaseUrl(baseUrl) ? options.relaySecret?.trim() || null : null;
  const fetchFn = options.fetchImpl ?? fetch;

  const buildHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (relaySecret) {
      headers['X-Relay-Secret'] = relaySecret;
    }
    return headers;
  };

  const callApi = async <T = unknown>(
    method: string,
    payload: Record<string, unknown>,
    timeoutMs = 8000
  ): Promise<{ ok: boolean; status?: number; result?: T }> => {
    if (!hasValidToken) {
      return { ok: false };
    }
    try {
      const res = await fetchFn(`${baseUrl}/bot${cleanToken}/${method}`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify(payload),
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (res.status >= 300 || !res.ok) {
        return { ok: false, status: res.status };
      }
      const body = (await res.json().catch(() => null)) as { ok?: boolean; result?: T } | null;
      return { ok: Boolean(body?.ok), status: res.status, result: body?.result };
    } catch {
      return { ok: false };
    }
  };

  const getUpdatesResult = async (
    offset?: number,
    timeoutSeconds = 20
  ): Promise<TelegramGetUpdatesResult> => {
    const clampedTimeout = Math.max(0, Math.min(25, Math.floor(timeoutSeconds)));
    const res = await callApi<TelegramBotUpdate[]>(
      'getUpdates',
      {
        ...(offset !== undefined ? { offset } : {}),
        timeout: clampedTimeout,
        allowed_updates: ['message', 'callback_query']
      },
      (clampedTimeout + 8) * 1000
    );
    if (!res.ok || !Array.isArray(res.result)) {
      return { ok: false, status: res.status, updates: [] };
    }
    return { ok: true, status: res.status, updates: res.result };
  };

  return {
    async sendMessage(chatId, text, opts) {
      const res = await callApi('sendMessage', {
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
        ...(opts?.replyMarkup ? { reply_markup: opts.replyMarkup } : {})
      });
      return res.ok;
    },
    async answerCallbackQuery(callbackQueryId, text) {
      const res = await callApi('answerCallbackQuery', {
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {})
      });
      return res.ok;
    },
    async editMessageText(chatId, messageId, text, opts) {
      const res = await callApi('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        disable_web_page_preview: true,
        reply_markup: opts?.replyMarkup ?? { inline_keyboard: [] }
      });
      return res.ok;
    },
    getUpdatesResult,
    async getUpdates(offset, timeoutSeconds = 20) {
      const res = await getUpdatesResult(offset, timeoutSeconds);
      return res.updates;
    }
  };
}

export interface TelegramBotPollerHandle {
  stop(): void;
}

export function startTelegramBotPoller(options: {
  botApi: TelegramBotApiClient;
  onUpdate: (update: TelegramBotUpdate) => Promise<void>;
  pollIntervalMs?: number;
  pollTimeoutSeconds?: number;
  maxBackoffMs?: number;
  onPollError?: (info: { status?: number; consecutiveFailures: number; nextDelayMs: number }) => void;
}): TelegramBotPollerHandle {
  let stopped = false;
  let offset: number | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let consecutiveFailures = 0;
  let lastLoggedErrorKey: string | null = null;
  const baseInterval = Math.max(500, options.pollIntervalMs ?? 2500);
  const maxBackoffMs = Math.max(baseInterval, options.maxBackoffMs ?? 60_000);
  const pollTimeoutSeconds = options.pollTimeoutSeconds ?? 15;

  const scheduleNext = (delayMs: number) => {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick();
    }, delayMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  };

  const handleFailure = (status?: number) => {
    consecutiveFailures += 1;
    const exponent = Math.min(consecutiveFailures, 5);
    const nextDelayMs = Math.min(maxBackoffMs, baseInterval * Math.pow(2, exponent));
    if (options.onPollError) {
      options.onPollError({ status, consecutiveFailures, nextDelayMs });
    } else {
      const key = status ? `HTTP ${status}` : 'network';
      if (key !== lastLoggedErrorKey) {
        lastLoggedErrorKey = key;
        console.warn(`Telegram bot poll failed (${key}); backing off ${nextDelayMs}ms`);
      }
    }
    scheduleNext(nextDelayMs);
  };

  const tick = async () => {
    if (stopped) return;
    try {
      let updates: TelegramBotUpdate[];
      if (options.botApi.getUpdatesResult) {
        const res = await options.botApi.getUpdatesResult(offset, pollTimeoutSeconds);
        if (!res.ok) {
          handleFailure(res.status);
          return;
        }
        updates = res.updates;
      } else if (options.botApi.getUpdates) {
        updates = await options.botApi.getUpdates(offset, pollTimeoutSeconds);
      } else {
        updates = [];
      }

      consecutiveFailures = 0;
      lastLoggedErrorKey = null;

      for (const update of updates) {
        if (!update || typeof update !== 'object') continue;
        if (
          typeof update.update_id === 'number' &&
          Number.isFinite(update.update_id) &&
          update.update_id >= 0
        ) {
          offset = Math.max(offset ?? 0, Math.floor(update.update_id) + 1);
        }
        try {
          await options.onUpdate(update);
        } catch {
          // isolate single update error so polling continues
        }
      }
      scheduleNext(updates.length > 0 ? 350 : baseInterval);
    } catch {
      handleFailure();
    }
  };

  scheduleNext(500);

  return {
    stop() {
      stopped = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    }
  };
}

export function formatBotTimestamp(now = new Date()): string {
  try {
    const formatted = new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    }).format(now);
    return `${formatted} МСК`;
  } catch {
    return now.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

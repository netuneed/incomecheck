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
}

export function createTelegramBotApiClient(
  botToken: string,
  options: TelegramBotApiClientOptions = {}
): Required<TelegramBotApiClient> {
  const baseUrl = (options.apiBaseUrl ?? 'https://api.telegram.org').replace(/\/+$/, '');
  const relaySecret = options.relaySecret?.trim() || null;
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
  ): Promise<{ ok: boolean; result?: T }> => {
    try {
      const res = await fetchFn(`${baseUrl}/bot${botToken}/${method}`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!res.ok) return { ok: false };
      const body = (await res.json().catch(() => null)) as { ok?: boolean; result?: T } | null;
      return { ok: Boolean(body?.ok), result: body?.result };
    } catch {
      return { ok: false };
    }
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
    async getUpdates(offset, timeoutSeconds = 20) {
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
      return res.ok && Array.isArray(res.result) ? res.result : [];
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
}): TelegramBotPollerHandle {
  let stopped = false;
  let offset: number | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const baseInterval = Math.max(500, options.pollIntervalMs ?? 2500);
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

  const tick = async () => {
    if (stopped) return;
    try {
      const updates = options.botApi.getUpdates
        ? await options.botApi.getUpdates(offset, pollTimeoutSeconds)
        : [];
      for (const update of updates) {
        if (typeof update.update_id === 'number' && Number.isFinite(update.update_id)) {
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
      scheduleNext(Math.min(15_000, baseInterval * 3));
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

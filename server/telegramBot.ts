export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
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
}

export function createTelegramBotApiClient(botToken: string): TelegramBotApiClient {
  const callApi = async (method: string, payload: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(6000)
      });
      if (!res.ok) return false;
      const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      return Boolean(body?.ok);
    } catch {
      return false;
    }
  };

  return {
    sendMessage(chatId, text, options) {
      return callApi('sendMessage', {
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
        ...(options?.replyMarkup ? { reply_markup: options.replyMarkup } : {})
      });
    },
    answerCallbackQuery(callbackQueryId, text) {
      return callApi('answerCallbackQuery', {
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {})
      });
    },
    editMessageText(chatId, messageId, text, options) {
      return callApi('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        disable_web_page_preview: true,
        reply_markup: options?.replyMarkup ?? { inline_keyboard: [] }
      });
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

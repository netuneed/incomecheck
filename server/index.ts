import { serve } from '@hono/node-server';
import { loadServerConfig } from './config.js';
import { cleanupExpiredAuthData, createDatabase } from './db.js';
import { createApp, processTelegramBotUpdate } from './app.js';
import { createTelegramBotApiClient, startTelegramBotPoller } from './telegramBot.js';

const config = loadServerConfig();
const db = createDatabase(config.dbPath);
const app = createApp(db, { config });

// Periodic lightweight DB housekeeping (sessions, challenges, >30d sync receipts)
const cleanupTimer = setInterval(() => {
  try {
    cleanupExpiredAuthData(db);
  } catch {
    // ignore transient busy errors
  }
}, 6 * 60 * 60 * 1000);
cleanupTimer.unref();

// Optional Telegram long-polling fallback (when TELEGRAM_BOT_MODE=poll)
let pollerHandle: { stop(): void } | null = null;
if (config.telegramBotMode === 'poll' && config.telegramBotToken) {
  const botApi = createTelegramBotApiClient(config.telegramBotToken, {
    apiBaseUrl: config.telegramApiBaseUrl,
    relaySecret: config.telegramRelaySecret
  });
  pollerHandle = startTelegramBotPoller({
    botApi,
    pollIntervalMs: config.telegramPollIntervalMs,
    onUpdate: async (update) => {
      await processTelegramBotUpdate(db, config, update, botApi);
    }
  });
  console.log('Telegram bot poller active (mode=poll)');
}

const server = serve(
  {
    fetch: app.fetch,
    hostname: config.host,
    port: config.port
  },
  (info) => {
    console.log(`IncomeCheck API listening on http://${info.address}:${info.port}`);
  }
);

let shuttingDown = false;
const shutdown = (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`IncomeCheck API shutting down (${signal})...`);

  pollerHandle?.stop();
  clearInterval(cleanupTimer);

  const finalize = (code: number) => {
    try {
      db.close();
    } catch {
      // ignore already-closed DB
    }
    process.exit(code);
  };

  const forceTimer = setTimeout(() => {
    finalize(0);
  }, 2500);
  forceTimer.unref();

  try {
    server.close(() => {
      clearTimeout(forceTimer);
      finalize(0);
    });
    const closable = server as unknown as {
      closeIdleConnections?: () => void;
      closeAllConnections?: () => void;
    };
    if (typeof closable.closeIdleConnections === 'function') {
      closable.closeIdleConnections();
    }
    if (typeof closable.closeAllConnections === 'function') {
      closable.closeAllConnections();
    }
  } catch {
    clearTimeout(forceTimer);
    finalize(0);
  }
};

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

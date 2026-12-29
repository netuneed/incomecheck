import { serve } from '@hono/node-server';
import { loadServerConfig } from './config.js';
import { cleanupExpiredAuthData, createDatabase } from './db.js';
import { createApp } from './app.js';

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

serve(
  {
    fetch: app.fetch,
    hostname: config.host,
    port: config.port
  },
  (info) => {
    console.log(`IncomeCheck API listening on http://${info.address}:${info.port}`);
  }
);

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../app.js';
import { createDatabase } from '../db.js';
import {
  isNewerVersion,
  shouldPromptForVersion,
  type UpdateVersionCandidate
} from '../../src/lib/updateVersion.js';
import {
  applyExpenseCreateToMonthList,
  applyExpenseUpdateToMonthList,
  filterExpensesForMonth,
  selectExpensesForReminders
} from '../../src/lib/expenseRules.js';
import type { ExpenseItem } from '../../src/types/finance.js';

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/ic_session=([^;]+)/);
  assert.ok(match && match[1], `Expected ic_session cookie, got: ${setCookie}`);
  return `ic_session=${match[1]}`;
}

test('v0.9.8 additive SQLite migration preserves pre-v0.9.8 recurring expenses without data loss', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v098-mig-'));
  const dbPath = path.join(tmpDir, 'legacy.db');
  t.after(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 });
    } catch {
      // ignore transient Windows file lock on temp dir
    }
  });
  // Simulate a legacy pre-v0.9.8 database where expenses has no kind/month/expense_date columns
  const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );
      CREATE TABLE telegram_identities (
        telegram_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        telegram_username TEXT,
        first_name TEXT,
        linked_at TEXT NOT NULL,
        notifications_enabled INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE clients (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        phone TEXT,
        telegram TEXT,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        amount REAL NOT NULL,
        paid_amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        source TEXT NOT NULL,
        sender TEXT,
        hours REAL,
        hourly_rate REAL,
        note TEXT,
        created_at TEXT NOT NULL,
        received_at TEXT,
        expected_at TEXT
      );
      CREATE TABLE expenses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        amount REAL NOT NULL,
        billing_day INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
      );
      INSERT INTO expenses (id, user_id, name, amount, billing_day, active)
      VALUES ('exp-legacy-1', 'u-1', 'Интернет', 900, 12, 1);
    `);
    legacy.close();

    const migrated = createDatabase(dbPath, { seedDemoData: false });
    try {
      const row = migrated
        .prepare('SELECT id, name, amount, billing_day, kind, month, expense_date, active FROM expenses WHERE id = ?')
        .get('exp-legacy-1') as
        | {
            id: string;
            name: string;
            amount: number;
            billing_day: number;
            kind: string;
            month: string | null;
            expense_date: string | null;
            active: number;
          }
        | undefined;
      assert.ok(row, 'Legacy expense row must survive migration');
      assert.equal(row.name, 'Интернет');
      assert.equal(row.amount, 900);
      assert.equal(row.billing_day, 12);
      assert.equal(row.kind, 'recurring');
      assert.equal(row.month, null);
      assert.equal(row.expense_date, null);
      assert.equal(row.active, 1);

      const idx = migrated
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_expenses_user_kind_month'")
        .get() as { name: string } | undefined;
      assert.equal(idx?.name, 'idx_expenses_user_kind_month');
    } finally {
      migrated.close();
    }
});

test('v0.9.8 one-time expenses API: month binding, auto-paid, net balance, kind switching, sync/batch, export & reminders', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v098-api-'));
  const dbPath = path.join(tmpDir, 'v098.db');
  const db = createDatabase(dbPath, { seedDemoData: false });

  t.after(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const app = createApp(db, {
    staticDir: null,
    config: {
      registrationMode: 'open',
      cookieSecure: 'false',
      allowedOrigins: ['https://localhost']
    }
  });

  const reg = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'v098_tester', password: 'StrongPassword098!' })
  });
  assert.equal(reg.status, 201);
  const cookie = extractSessionCookie(reg);

  // Add received income in 2026-12 so we can verify afterExpenses ("Чистыми")
  const incRes = await app.request('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      amount: 50000,
      status: 'received',
      sender: 'Клиент',
      createdAt: '2026-12-05'
    })
  });
  assert.equal(incRes.status, 201);

  // Add monthly recurring expense (10 000)
  const recRes = await app.request('/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      name: 'Аренда',
      amount: 10000,
      billingDay: 15
    })
  });
  assert.equal(recRes.status, 201);
  const recJson = (await recRes.json()) as { expense: ExpenseItem };
  assert.equal(recJson.expense.kind, 'recurring');
  assert.equal(recJson.expense.month, null);
  assert.equal(recJson.expense.expenseDate, null);
  assert.equal(recJson.expense.paid, false);

  // Add one-time expense in 2026-12 (1 500) -> auto-paid & derives month + billingDay
  const oneRes = await app.request('/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      name: 'Бензин на смену',
      amount: 1500,
      kind: 'one_time',
      expenseDate: '2026-12-19'
    })
  });
  assert.equal(oneRes.status, 201);
  const oneJson = (await oneRes.json()) as { expense: ExpenseItem; actionId: string };
  assert.equal(oneJson.expense.kind, 'one_time');
  assert.equal(oneJson.expense.month, '2026-12');
  assert.equal(oneJson.expense.expenseDate, '2026-12-19');
  assert.equal(oneJson.expense.billingDay, 19);
  assert.equal(oneJson.expense.paid, true, 'One-time expense must be auto-marked paid');
  assert.equal(oneJson.expense.paidAt, '2026-12-19');

  // Verify dashboard in 2026-12 includes BOTH recurring and one-time in expensesTotal and afterExpenses
  const dashDecRes = await app.request('/api/dashboard?month=2026-12', {
    headers: { Cookie: cookie }
  });
  assert.equal(dashDecRes.status, 200);
  const dashDec = (await dashDecRes.json()) as {
    expensesTotal: number;
    expensesPaidTotal: number;
    afterExpenses: number;
    expenses: ExpenseItem[];
  };
  assert.equal(dashDec.expenses.length, 2);
  assert.equal(dashDec.expensesTotal, 11500);
  assert.equal(dashDec.expensesPaidTotal, 1500);
  assert.equal(dashDec.afterExpenses, 38500);

  // Verify local reminder filter excludes one-time expenses (even if manually unmarked unpaid!)
  const fakeUnpaidOneTime: ExpenseItem = { ...oneJson.expense, paid: false, paidAt: null };
  const reminderCandidates = selectExpensesForReminders([recJson.expense, fakeUnpaidOneTime]);
  assert.deepEqual(
    reminderCandidates.map((e) => e.id),
    [recJson.expense.id],
    'Reminders must only include recurring expenses'
  );

  // Verify dashboard in 2027-01 does NOT carry over one-time expense from 2026-12
  const dashJanRes = await app.request('/api/dashboard?month=2027-01', {
    headers: { Cookie: cookie }
  });
  assert.equal(dashJanRes.status, 200);
  const dashJan = (await dashJanRes.json()) as {
    expensesTotal: number;
    afterExpenses: number;
    expenses: ExpenseItem[];
  };
  assert.equal(dashJan.expenses.length, 1);
  assert.equal(dashJan.expenses[0].id, recJson.expense.id);
  assert.equal(dashJan.expensesTotal, 10000);
  assert.equal(dashJan.afterExpenses, -10000);

  // Switch one-time -> recurring via PATCH -> now appears in 2027-01 too
  const toRecRes = await app.request(`/api/expenses/${oneJson.expense.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ kind: 'recurring', billingDay: 20 })
  });
  assert.equal(toRecRes.status, 200);
  const toRecJson = (await toRecRes.json()) as { expense: ExpenseItem; actionId: string };
  assert.equal(toRecJson.expense.kind, 'recurring');
  assert.equal(toRecJson.expense.month, null);
  assert.equal(toRecJson.expense.expenseDate, null);
  assert.equal(toRecJson.expense.billingDay, 20);

  const dashJanAfterSwitch = (await (
    await app.request('/api/dashboard?month=2027-01', { headers: { Cookie: cookie } })
  ).json()) as { expenses: ExpenseItem[]; expensesTotal: number };
  assert.equal(dashJanAfterSwitch.expenses.length, 2);
  assert.equal(dashJanAfterSwitch.expensesTotal, 11500);

  // Undo restores back to one_time in 2026-12
  const undoRes = await app.request('/api/undo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ actionId: toRecJson.actionId })
  });
  assert.equal(undoRes.status, 200);

  const dashJanAfterUndo = (await (
    await app.request('/api/dashboard?month=2027-01', { headers: { Cookie: cookie } })
  ).json()) as { expenses: ExpenseItem[] };
  assert.equal(dashJanAfterUndo.expenses.length, 1);

  // Move one-time expense to 2027-01 via PATCH -> moves payment & disappears from 2026-12
  const moveRes = await app.request(`/api/expenses/${oneJson.expense.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ kind: 'one_time', expenseDate: '2027-01-08' })
  });
  assert.equal(moveRes.status, 200);
  const dashJanMoved = (await (
    await app.request('/api/dashboard?month=2027-01', { headers: { Cookie: cookie } })
  ).json()) as { expenses: ExpenseItem[] };
  const movedItem = dashJanMoved.expenses.find((e) => e.id === oneJson.expense.id);
  assert.ok(movedItem);
  assert.equal(movedItem.month, '2027-01');
  assert.equal(movedItem.expenseDate, '2027-01-08');
  assert.equal(movedItem.paid, true, 'Moved one-time expense retains paid status in new month');

  // Offline sync/batch supports one_time create_expense with auto-paid
  const syncId = '11111111-2222-4333-8444-555555555555';
  const syncRes = await app.request('/api/sync/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      operations: [
        {
          clientOpId: 'op-onetime-sync-1',
          kind: 'create_expense',
          payload: {
            id: syncId,
            name: 'Перекус на смене',
            amount: 450,
            kind: 'one_time',
            expenseDate: '2026-12-22'
          }
        }
      ]
    })
  });
  assert.equal(syncRes.status, 200);
  const syncJson = (await syncRes.json()) as {
    results: Array<{ status: string; result?: { expense?: ExpenseItem } }>;
  };
  assert.equal(syncJson.results[0].status, 'ok');
  assert.equal(syncJson.results[0].result?.expense?.kind, 'one_time');
  assert.equal(syncJson.results[0].result?.expense?.paid, true);

  // Verify pure offline expense reducer & month filter match server semantics
  const nextDecList = applyExpenseCreateToMonthList(
    [],
    {
      id: 'off-1',
      name: 'Кофе',
      amount: 350,
      kind: 'one_time',
      expenseDate: '2026-12-22'
    },
    '2026-12'
  );
  assert.equal(nextDecList.length, 1);
  assert.equal(nextDecList[0].paid, true);
  assert.equal(nextDecList[0].amount, 350);

  // One-time expense for another month is ignored in selectedMonth offline list
  const ignoredOtherMonth = applyExpenseCreateToMonthList(
    nextDecList,
    {
      id: 'off-2',
      name: 'Январский бензин',
      amount: 900,
      kind: 'one_time',
      expenseDate: '2027-01-05'
    },
    '2026-12'
  );
  assert.equal(ignoredOtherMonth.length, 1);
  assert.equal(filterExpensesForMonth(nextDecList, '2027-01').length, 0);

  // Offline update switching one_time -> recurring keeps item across months
  const switchedOffline = applyExpenseUpdateToMonthList(
    nextDecList,
    { expenseId: 'off-1', kind: 'recurring', billingDay: 10 },
    '2026-12'
  );
  assert.equal(switchedOffline[0].kind, 'recurring');
  assert.equal(switchedOffline[0].month, null);
  assert.equal(filterExpensesForMonth(switchedOffline, '2027-01').length, 1);

  // Verify JSON and CSV export include kind, month & expenseDate
  const expJsonRes = await app.request('/api/export?format=json', { headers: { Cookie: cookie } });
  assert.equal(expJsonRes.status, 200);
  const expJson = (await expJsonRes.json()) as {
    appVersion: string;
    expenses: Array<{ id: string; kind: string; month: string | null; expenseDate: string | null }>;
  };
  assert.equal(expJson.appVersion, '0.9.8');
  const exportedOneTime = expJson.expenses.find((e) => e.id === syncId);
  assert.ok(exportedOneTime);
  assert.equal(exportedOneTime.kind, 'one_time');
  assert.equal(exportedOneTime.month, '2026-12');
  assert.equal(exportedOneTime.expenseDate, '2026-12-22');

  const expCsvRes = await app.request('/api/export?format=csv', { headers: { Cookie: cookie } });
  assert.equal(expCsvRes.status, 200);
  const expCsv = await expCsvRes.text();
  assert.ok(expCsv.includes('one_time'), 'CSV export must include one_time expense kind');
  assert.ok(expCsv.includes('2026-12-22'), 'CSV export must include one_time expense date');
});

test('v0.9.8 update semver comparison and UpdateSheet deduplication rules', () => {
  assert.equal(isNewerVersion('0.9.8', '0.9.7'), true);
  assert.equal(isNewerVersion('v0.9.9', '0.9.8'), true);
  assert.equal(isNewerVersion('1.0.0', '0.9.8'), true);
  assert.equal(isNewerVersion('0.9.8', '0.9.8'), false);
  assert.equal(isNewerVersion('0.9.7', '0.9.8'), false);

  const info099: UpdateVersionCandidate = {
    latestVersion: '0.9.9',
    currentVersion: '0.9.8',
    hasUpdate: true,
    downloadUrl: 'https://github.com/example/incomecheck/releases/tag/v0.9.9',
    releaseNotes: 'Улучшения и фиксы'
  };

  // Fresh prompt when never dismissed
  assert.equal(shouldPromptForVersion(info099, null), true);
  // Deduplicated after user taps "Позже" on 0.9.9
  assert.equal(shouldPromptForVersion(info099, '0.9.9'), false);
  assert.equal(shouldPromptForVersion(info099, 'v0.9.9'), false);
  // Force-open (from push tap or Settings button) overrides dismissal
  assert.equal(shouldPromptForVersion(info099, '0.9.9', true), true);
  // Newer version (0.9.10) prompts again even if 0.9.9 was dismissed
  assert.equal(
    shouldPromptForVersion({ ...info099, latestVersion: '0.9.10' }, '0.9.9'),
    true
  );
  // No downloadUrl or no update -> never prompt
  assert.equal(shouldPromptForVersion({ ...info099, downloadUrl: null }, null, true), false);
  assert.equal(shouldPromptForVersion({ ...info099, hasUpdate: false }, null, true), false);
});

test('v0.9.8 static invariants: flavor isolation, zero hardcoded IPs, rim light, White theme & card layout', () => {
  const buildGradle = fs.readFileSync(path.resolve(process.cwd(), 'android/app/build.gradle'), 'utf8');
  const directWorker = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/direct/java/ru/incomecheck/app/UpdateCheckWorker.java'),
    'utf8'
  );
  const directScheduler = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/direct/java/ru/incomecheck/app/UpdateScheduler.java'),
    'utf8'
  );
  const playScheduler = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/play/java/ru/incomecheck/app/UpdateScheduler.java'),
    'utf8'
  );
  const appCss = fs.readFileSync(path.resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
  const expensesCardTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ExpensesCard.tsx'),
    'utf8'
  );
  const waitingCardTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WaitingListCard.tsx'),
    'utf8'
  );
  const updateSheetTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/UpdateSheet.tsx'),
    'utf8'
  );

  // Version sync & direct-only WorkManager
  assert.ok(buildGradle.includes('versionCode 17'));
  assert.ok(buildGradle.includes('versionName "0.9.8"'));
  assert.ok(buildGradle.includes('directImplementation "androidx.work:work-runtime:'));
  assert.equal(
    /^\s*implementation\s+["']androidx\.work:work-runtime/m.test(buildGradle),
    false,
    'work-runtime must be directImplementation only, never global implementation'
  );

  // Play flavor stub has zero WorkManager or update endpoint references
  assert.equal(playScheduler.includes('androidx.work'), false);
  assert.equal(playScheduler.includes('/api/app/version'), false);
  assert.equal(playScheduler.includes('UpdateCheckWorker'), false);

  // Direct worker has zero hardcoded IP addresses and checks POST_NOTIFICATIONS
  assert.equal(/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(directWorker), false, 'No hardcoded IP in UpdateCheckWorker');
  assert.equal(/\b\d{1,3}-\d{1,3}-\d{1,3}-\d{1,3}\b/.test(directWorker), false, 'No sslip IP in UpdateCheckWorker');
  assert.ok(directWorker.includes('POST_NOTIFICATIONS'));
  assert.ok(directWorker.includes('R.drawable.ic_stat_plus'));
  assert.ok(directScheduler.includes('ExistingPeriodicWorkPolicy.KEEP'));
  assert.ok(directScheduler.includes('NetworkType.CONNECTED'));

  // UpdateSheet guarded by IS_PLAY_FLAVOR and no shouldScaleBackground
  assert.ok(updateSheetTsx.includes('IS_PLAY_FLAVOR'));
  assert.equal(updateSheetTsx.includes('shouldScaleBackground'), false);

  // Rim light combined box-shadow on dock & sheet CTAs
  assert.ok(appCss.includes('box-shadow: var(--glow-cta), var(--glow-rim-cta);'));
  assert.ok(appCss.includes('--wave-rgb-a: 32, 12, 24;'));
  assert.ok(appCss.includes('--receive-btn-bg: #bee0cc;'));

  // ExpensesCard horizontal flex stack + WaitingListCard stacked summary under title
  assert.ok(expensesCardTsx.includes('expenses-left-stack'));
  assert.ok(waitingCardTsx.includes('waiting-header-left'));
});

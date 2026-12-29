import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDatabase } from '../db.js';
import { createApp } from '../app.js';

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/ic_session=([^;]+)/);
  assert.ok(match && match[1], `Expected ic_session cookie, got: ${setCookie}`);
  return `ic_session=${match[1]}`;
}

test('v0.5.0 hygiene: zero hardcoded personal sources/senders in UI components, defaults & clean accounts', async (t) => {
  // Encoded fragments so this test file itself contains zero plaintext personal names or private IPs
  const forbiddenPatterns = [
    Buffer.from('SGl0cw==', 'base64').toString('utf8'),
    Buffer.from('0J/QvtCz0YDRg9C30LrQsA==', 'base64').toString('utf8'),
    Buffer.from('0JTQsNGA0YzRjyDQnC4=', 'base64').toString('utf8'),
    Buffer.from('NDUuOS4xMy4yMg==', 'base64').toString('utf8')
  ];
  const clientFilesToCheck = [
    'src/App.tsx',
    'src/components/QuickAddSheet.tsx',
    'src/components/PartialPaySheet.tsx',
    'src/components/SettingsSheet.tsx',
    'src/lib/offlineStore.ts',
    'src/i18n/dictionary.ts',
    'server/db.ts',
    'server/reconcile.ts'
  ];

  await t.test('Tracked client & server files contain zero hardcoded personal names or private IPs', () => {
    for (const relPath of clientFilesToCheck) {
      const fullPath = path.resolve(process.cwd(), relPath);
      const source = fs.readFileSync(fullPath, 'utf8');
      for (const forbidden of forbiddenPatterns) {
        assert.equal(
          source.includes(forbidden),
          false,
          `${relPath} must not contain personal string or private IP`
        );
      }
    }
  });

  await t.test('Clean user dashboard returns empty lastHourlyRates and zero personal presets', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v050-'));
    const dbPath = path.join(tmpDir, 'clean.db');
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
        cookieSecure: 'false'
      }
    });

    const regRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'clean_user_v050', password: 'CleanPassword123!' })
    });
    assert.equal(regRes.status, 201);
    const cookie = extractSessionCookie(regRes);

    const dashRes = await app.request('/api/dashboard', { headers: { Cookie: cookie } });
    assert.equal(dashRes.status, 200);
    const dash = (await dashRes.json()) as {
      lastHourlyRates: Record<string, number>;
      pendingEntries: unknown[];
      receivedEntries: unknown[];
      expenses: unknown[];
    };

    assert.deepEqual(dash.lastHourlyRates, {}, 'Clean user must get empty lastHourlyRates');
    assert.equal(dash.pendingEntries.length, 0);
    assert.equal(dash.receivedEntries.length, 0);
    assert.equal(dash.expenses.length, 0);
  });
});

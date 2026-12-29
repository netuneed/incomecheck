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

test('v0.7.0 unified version, notification preferences API, validation & multi-user isolation', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-v070-'));
  const dbPath = path.join(tmpDir, 'v070.db');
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

  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
  ) as { version: string };

  await t.test('/api/health version matches package.json (0.8.0)', async () => {
    assert.equal(pkg.version, '0.8.0');
    const healthRes = await app.request('/api/health');
    assert.equal(healthRes.status, 200);
    const body = (await healthRes.json()) as { ok: boolean; version: string };
    assert.equal(body.ok, true);
    assert.equal(body.version, pkg.version);
  });

  await t.test('CORS preflight permits PUT for mobile Capacitor origin', async () => {
    const preflight = await app.request('/api/notifications/preferences', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://localhost',
        'Access-Control-Request-Method': 'PUT'
      }
    });
    const allowMethods = preflight.headers.get('access-control-allow-methods') ?? '';
    assert.ok(allowMethods.includes('PUT'), `Expected PUT in Allow-Methods, got: ${allowMethods}`);
  });

  await t.test('Unauthenticated GET/PUT /api/notifications/preferences returns 401', async () => {
    const getRes = await app.request('/api/notifications/preferences');
    assert.equal(getRes.status, 401);

    const putRes = await app.request('/api/notifications/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'off' })
    });
    assert.equal(putRes.status, 401);
  });

  await t.test('User defaults, PUT persistence, strict validation, API token guard & user isolation', async () => {
    const regA = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'notif_user_a', password: 'StrongPasswordA1!' })
    });
    assert.equal(regA.status, 201);
    const cookieA = extractSessionCookie(regA);

    const regB = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'notif_user_b', password: 'StrongPasswordB1!' })
    });
    assert.equal(regB.status, 201);
    const cookieB = extractSessionCookie(regB);

    // Defaults for fresh user A
    const defRes = await app.request('/api/notifications/preferences', {
      headers: { Cookie: cookieA }
    });
    assert.equal(defRes.status, 200);
    const defBody = (await defRes.json()) as {
      preferences: {
        channel: string;
        reminderTime: string;
        debtorsEnabled: boolean;
        expensesEnabled: boolean;
        updatedAt: string | null;
      };
    };
    assert.deepEqual(defBody.preferences, {
      channel: 'app',
      reminderTime: '09:00',
      debtorsEnabled: true,
      expensesEnabled: true,
      updatedAt: null
    });

    // Update user A preferences
    const putRes = await app.request('/api/notifications/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        channel: 'both',
        reminderTime: '10:30',
        debtorsEnabled: true,
        expensesEnabled: false
      })
    });
    assert.equal(putRes.status, 200);
    const putBody = (await putRes.json()) as {
      preferences: {
        channel: string;
        reminderTime: string;
        debtorsEnabled: boolean;
        expensesEnabled: boolean;
        updatedAt: string | null;
      };
    };
    assert.equal(putBody.preferences.channel, 'both');
    assert.equal(putBody.preferences.reminderTime, '10:30');
    assert.equal(putBody.preferences.debtorsEnabled, true);
    assert.equal(putBody.preferences.expensesEnabled, false);
    assert.ok(putBody.preferences.updatedAt);

    // User A reload reflects saved values
    const reloadA = await app.request('/api/notifications/preferences', {
      headers: { Cookie: cookieA }
    });
    const reloadBodyA = (await reloadA.json()) as typeof putBody;
    assert.equal(reloadBodyA.preferences.channel, 'both');
    assert.equal(reloadBodyA.preferences.reminderTime, '10:30');
    assert.equal(reloadBodyA.preferences.expensesEnabled, false);

    // User B stays isolated on defaults
    const getB = await app.request('/api/notifications/preferences', {
      headers: { Cookie: cookieB }
    });
    const bodyB = (await getB.json()) as typeof putBody;
    assert.equal(bodyB.preferences.channel, 'app');
    assert.equal(bodyB.preferences.reminderTime, '09:00');
    assert.equal(bodyB.preferences.expensesEnabled, true);

    // Invalid channel & invalid reminderTime rejected with 400
    const badChannel = await app.request('/api/notifications/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ channel: 'sms' })
    });
    assert.equal(badChannel.status, 400);

    const badTime = await app.request('/api/notifications/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ reminderTime: '25:99' })
    });
    assert.equal(badTime.status, 400);

    // CLI API token cannot mutate notification preferences (403)
    const tokRes = await app.request('/api/auth/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ label: 'CLI test' })
    });
    assert.equal(tokRes.status, 201);
    const { token } = (await tokRes.json()) as { token: string };

    const tokenPut = await app.request('/api/notifications/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ channel: 'off' })
    });
    assert.equal(tokenPut.status, 403);
  });

  await t.test('No raw <select>, no raw UI symbol glyphs, and all <form> elements in src/ use noValidate', () => {
    const srcComponentsDir = path.resolve(process.cwd(), 'src', 'components');
    const files = fs.readdirSync(srcComponentsDir).filter((f) => f.endsWith('.tsx'));
    const rawIconGlyphRe = /[\u00D7\u2713\u2714\u2039\u203A\u2192\u2197\u2726\u25C6\u25B8\u2022\u00B7\u2605]/;
    for (const file of files) {
      const raw = fs.readFileSync(path.join(srcComponentsDir, file), 'utf8');
      const content = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      assert.equal(/<select[\s>]/i.test(content), false, `${file} must not contain native <select>`);
      assert.equal(rawIconGlyphRe.test(content), false, `${file} must not contain raw UI symbol glyphs`);
      const formOpenTags = content.match(/<(?:motion\.)?form\b[^>]*>/gs) ?? [];
      for (const tag of formOpenTags) {
        assert.ok(
          /\bnoValidate\b/.test(tag),
          `${file} has a <form> without noValidate: ${tag.slice(0, 120)}`
        );
      }
    }
  });
});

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

test('Stage 4 QA scenarios: partial-pay accounting, entry/expense editing, reopen, offline sync & multi-user isolation', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'incomecheck-qa4-'));
  const dbPath = path.join(tmpDir, 'qa4.db');
  const db = createDatabase(dbPath, { seedDemoData: true });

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
      registrationMode: 'invite',
      cookieSecure: 'false'
    }
  });

  // Bootstrap owner
  const ownerReg = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'owner_qa4', password: 'OwnerPassword123!' })
  });
  assert.equal(ownerReg.status, 201);
  const ownerCookie = extractSessionCookie(ownerReg);

  // Create invite & register isolated friend
  const inviteRes = await app.request('/api/auth/invites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
    body: JSON.stringify({ label: 'Friend QA4', maxUses: 1 })
  });
  assert.equal(inviteRes.status, 201);
  const { code: inviteCode } = (await inviteRes.json()) as { code: string };

  const friendReg = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'friend_qa4',
      password: 'FriendPassword123!',
      inviteCode
    })
  });
  assert.equal(friendReg.status, 201);
  const friendCookie = extractSessionCookie(friendReg);

  // 1. Critical financial bug regression: partial payment + final remaining payment MUST NOT double-count!
  await t.test('Partial payment + remaining payment totals exactly original debt and supports Undo', async () => {
    const dashBeforeRes = await app.request('/api/dashboard', { headers: { Cookie: ownerCookie } });
    const dashBefore = (await dashBeforeRes.json()) as {
      month: string;
      receivedTotal: number;
      pendingEntries: Array<{ id: string; amount: number; sender: string | null }>;
    };
    const debtor = dashBefore.pendingEntries.find((e) => e.sender === 'Клиент Б');
    assert.ok(debtor, 'Expected demo debtor pending entry');
    assert.equal(debtor.amount, 5000);
    const baselineReceived = dashBefore.receivedTotal;

    // Step A: partial payment 2 000 ₽
    const p1 = await app.request(`/api/entries/${debtor.id}/receive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ paidAmount: 2000 })
    });
    assert.equal(p1.status, 200);

    // Editing amount <= already paid (2 000) must fail with 400
    const badPatch = await app.request(`/api/entries/${debtor.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ amount: 2000 })
    });
    assert.equal(badPatch.status, 400);

    // Step B: final remaining payment (3 000 ₽)
    const p2 = await app.request(`/api/entries/${debtor.id}/receive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: '{}'
    });
    assert.equal(p2.status, 200);
    const p2Json = (await p2.json()) as { entry: { amount: number; status: string }; actionId: string };
    assert.equal(p2Json.entry.status, 'received');
    assert.equal(p2Json.entry.amount, 3000, 'Final settled entry must carry only remaining 3 000 ₽, not 5 000 ₽');

    const dashAfterRes = await app.request('/api/dashboard', { headers: { Cookie: ownerCookie } });
    const dashAfter = (await dashAfterRes.json()) as { receivedTotal: number };
    assert.equal(
      dashAfter.receivedTotal,
      baselineReceived + 5000,
      'Total received must increase by exactly 5 000 ₽ (2 000 + 3 000), never 7 000 ₽'
    );

    // Undo final settlement -> restores pending debtor with remaining 3 000 ₽
    const undoRes = await app.request('/api/undo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ actionId: p2Json.actionId })
    });
    assert.equal(undoRes.status, 200);

    const dashAfterUndoRes = await app.request('/api/dashboard', { headers: { Cookie: ownerCookie } });
    const dashAfterUndo = (await dashAfterUndoRes.json()) as {
      receivedTotal: number;
      pendingEntries: Array<{ id: string; amount: number; paidAmount: number; remainingAmount: number }>;
    };
    assert.equal(dashAfterUndo.receivedTotal, baselineReceived + 2000);
    const debtorRestored = dashAfterUndo.pendingEntries.find((e) => e.id === debtor.id);
    assert.ok(debtorRestored);
    assert.equal(debtorRestored.amount, 5000);
    assert.equal(debtorRestored.paidAmount, 2000);
    assert.equal(debtorRestored.remainingAmount, 3000);
  });

  // 2. Edit received entry date (move across months), reopen with Undo, delete with Undo
  await t.test('Edit receivedAt moves entry across months, reopen & delete support Undo', async () => {
    const createRes = await app.request('/api/entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        amount: 250000,
        status: 'received',
        source: 'Фриланс',
        sender: 'Клиент А',
        createdAt: '2026-12-20'
      })
    });
    assert.equal(createRes.status, 201);
    const { entry } = (await createRes.json()) as { entry: { id: string } };

    // Fix typo 250000 -> 25000 and move receivedAt to previous month 2026-11-28
    const patchRes = await app.request(`/api/entries/${entry.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ amount: 25000, receivedAt: '2026-11-28', note: 'Исправлена опечатка' })
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as {
      entry: { amount: number; receivedAt: string; note: string };
    };
    assert.equal(patched.entry.amount, 25000);
    assert.equal(patched.entry.receivedAt, '2026-11-28');

    const novDashRes = await app.request('/api/dashboard?month=2026-11', {
      headers: { Cookie: ownerCookie }
    });
    const novDash = (await novDashRes.json()) as { receivedEntries: Array<{ id: string; amount: number }> };
    assert.ok(novDash.receivedEntries.some((e) => e.id === entry.id && e.amount === 25000));

    // Reopen entry back to pending -> returns actionId; second reopen -> 409
    const reopenRes = await app.request(`/api/entries/${entry.id}/reopen`, {
      method: 'POST',
      headers: { Cookie: ownerCookie }
    });
    assert.equal(reopenRes.status, 200);
    const reopened = (await reopenRes.json()) as { entry: { status: string }; actionId: string };
    assert.equal(reopened.entry.status, 'pending');
    assert.ok(reopened.actionId);

    const reopenAgain = await app.request(`/api/entries/${entry.id}/reopen`, {
      method: 'POST',
      headers: { Cookie: ownerCookie }
    });
    assert.equal(reopenAgain.status, 409);

    // Undo reopen -> back to received in 2026-11
    const undoReopen = await app.request('/api/undo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ actionId: reopened.actionId })
    });
    assert.equal(undoReopen.status, 200);

    // Delete & Undo
    const delRes = await app.request(`/api/entries/${entry.id}`, {
      method: 'DELETE',
      headers: { Cookie: ownerCookie }
    });
    assert.equal(delRes.status, 200);
    const delJson = (await delRes.json()) as { actionId: string };
    assert.ok(delJson.actionId);

    const undoDel = await app.request('/api/undo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ actionId: delJson.actionId })
    });
    assert.equal(undoDel.status, 200);
  });

  // 3. Edit expense keeps monthly payment status intact
  await t.test('PATCH /api/expenses/:id updates price and day without losing paid status', async () => {
    const listRes = await app.request('/api/expenses?month=2026-12', {
      headers: { Cookie: ownerCookie }
    });
    const listJson = (await listRes.json()) as {
      expenses: Array<{ id: string; name: string; paid: boolean; amount: number; billingDay: number }>;
    };
    const telecom = listJson.expenses.find((e) => e.name === 'Связь');
    assert.ok(telecom);
    assert.equal(telecom.paid, true);

    const updRes = await app.request(`/api/expenses/${telecom.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ amount: 720, billingDay: 21 })
    });
    assert.equal(updRes.status, 200);

    const afterRes = await app.request('/api/expenses?month=2026-12', {
      headers: { Cookie: ownerCookie }
    });
    const afterJson = (await afterRes.json()) as {
      expenses: Array<{ id: string; amount: number; billingDay: number; paid: boolean }>;
    };
    const telecomAfter = afterJson.expenses.find((e) => e.id === telecom.id);
    assert.ok(telecomAfter);
    assert.equal(telecomAfter.amount, 720);
    assert.equal(telecomAfter.billingDay, 21);
    assert.equal(telecomAfter.paid, true, 'Paid status for current month must be preserved');
  });

  // 4. Offline batch sync supports update_entry, reopen_entry, delete_entry, update_expense + idempotency + no double-count
  await t.test('POST /api/sync/batch handles new offline operations idempotently and without double-count', async () => {
    const pendingId = '11111111-1111-4111-8111-111111111111';
    const expenseId = '22222222-2222-4222-8222-222222222222';

    const batchPayload = {
      operations: [
        {
          clientOpId: 'qa4-op-add-entry',
          kind: 'add_entry',
          payload: {
            id: pendingId,
            amount: 4000,
            status: 'pending',
            source: 'Подработка',
            sender: 'Студия',
            expectedAt: null
          }
        },
        {
          clientOpId: 'qa4-op-update-entry',
          kind: 'update_entry',
          payload: {
            entryId: pendingId,
            amount: 5000,
            expectedAt: '2026-12-30',
            note: 'Добавил 1000'
          }
        },
        {
          clientOpId: 'qa4-op-partial',
          kind: 'mark_received',
          payload: {
            entryId: pendingId,
            paidAmount: 1500,
            receivedAt: '2026-12-29'
          }
        },
        {
          clientOpId: 'qa4-op-finish',
          kind: 'mark_received',
          payload: {
            entryId: pendingId,
            receivedAt: '2026-12-29'
          }
        },
        {
          clientOpId: 'qa4-op-add-exp',
          kind: 'create_expense',
          payload: {
            id: expenseId,
            name: 'Аренда',
            amount: 30000,
            billingDay: 1
          }
        },
        {
          clientOpId: 'qa4-op-upd-exp',
          kind: 'update_expense',
          payload: {
            expenseId,
            amount: 35000,
            billingDay: 5
          }
        }
      ]
    };

    const syncRes = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: friendCookie },
      body: JSON.stringify(batchPayload)
    });
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as { syncedCount: number; replayedCount: number };
    assert.equal(syncJson.syncedCount, 6);
    assert.equal(syncJson.replayedCount, 0);

    // Replay same batch -> all 6 replayed, zero duplicates
    const replayRes = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: friendCookie },
      body: JSON.stringify(batchPayload)
    });
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as { syncedCount: number; replayedCount: number };
    assert.equal(replayJson.syncedCount, 0);
    assert.equal(replayJson.replayedCount, 6);

    const friendDashRes = await app.request('/api/dashboard?month=2026-12', {
      headers: { Cookie: friendCookie }
    });
    const friendDash = (await friendDashRes.json()) as {
      receivedTotal: number;
      expensesTotal: number;
      expenses: Array<{ id: string; amount: number; billingDay: number }>;
    };
    assert.equal(friendDash.receivedTotal, 5000, 'Friend received total must be exact 1500 + 3500 = 5000');
    assert.equal(friendDash.expensesTotal, 35000);
    assert.equal(friendDash.expenses[0].billingDay, 5);

    // Offline reopen & delete
    const batch2 = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: friendCookie },
      body: JSON.stringify({
        operations: [
          { clientOpId: 'qa4-op-reopen', kind: 'reopen_entry', payload: { entryId: pendingId } },
          { clientOpId: 'qa4-op-delete', kind: 'delete_entry', payload: { entryId: pendingId } }
        ]
      })
    });
    assert.equal(batch2.status, 200);
    const batch2Json = (await batch2.json()) as { syncedCount: number };
    assert.equal(batch2Json.syncedCount, 2);
  });

  // 5. Security negative tests: cross-tenant isolation & unauthenticated access
  await t.test('Security negative tests: cross-user PATCH/DELETE/reopen/sync are strictly blocked', async () => {
    const ownerDashRes = await app.request('/api/dashboard', { headers: { Cookie: ownerCookie } });
    const ownerDash = (await ownerDashRes.json()) as {
      receivedEntries: Array<{ id: string; amount: number }>;
      expenses: Array<{ id: string; amount: number }>;
    };
    const ownerEntry = ownerDash.receivedEntries[0];
    const ownerExpense = ownerDash.expenses[0];
    assert.ok(ownerEntry && ownerExpense);

    // Unauthenticated -> 401
    const unauthPatch = await app.request(`/api/entries/${ownerEntry.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 1 })
    });
    assert.equal(unauthPatch.status, 401);

    const unauthReopen = await app.request(`/api/entries/${ownerEntry.id}/reopen`, {
      method: 'POST'
    });
    assert.equal(unauthReopen.status, 401);

    // Friend trying to modify/delete/reopen owner's rows -> 404
    const crossPatchEntry = await app.request(`/api/entries/${ownerEntry.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: friendCookie },
      body: JSON.stringify({ amount: 1 })
    });
    assert.equal(crossPatchEntry.status, 404);

    const crossReopen = await app.request(`/api/entries/${ownerEntry.id}/reopen`, {
      method: 'POST',
      headers: { Cookie: friendCookie }
    });
    assert.equal(crossReopen.status, 404);

    const crossDel = await app.request(`/api/entries/${ownerEntry.id}`, {
      method: 'DELETE',
      headers: { Cookie: friendCookie }
    });
    assert.equal(crossDel.status, 404);

    const crossExp = await app.request(`/api/expenses/${ownerExpense.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: friendCookie },
      body: JSON.stringify({ amount: 1 })
    });
    assert.equal(crossExp.status, 404);

    // Friend trying via /api/sync/batch -> all skipped, owner's rows intact
    const crossSync = await app.request('/api/sync/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: friendCookie },
      body: JSON.stringify({
        operations: [
          { clientOpId: 'evil-upd-entry', kind: 'update_entry', payload: { entryId: ownerEntry.id, amount: 1 } },
          { clientOpId: 'evil-reopen', kind: 'reopen_entry', payload: { entryId: ownerEntry.id } },
          { clientOpId: 'evil-del-entry', kind: 'delete_entry', payload: { entryId: ownerEntry.id } },
          { clientOpId: 'evil-upd-exp', kind: 'update_expense', payload: { expenseId: ownerExpense.id, amount: 1 } }
        ]
      })
    });
    assert.equal(crossSync.status, 200);
    const crossSyncJson = (await crossSync.json()) as {
      syncedCount: number;
      results: Array<{ status: string }>;
    };
    assert.equal(crossSyncJson.syncedCount, 0);
    assert.ok(crossSyncJson.results.every((r) => r.status === 'skipped'));

    // Invalid validation inputs -> 400
    const badDate = await app.request(`/api/entries/${ownerEntry.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ receivedAt: '29-12-2026' })
    });
    assert.equal(badDate.status, 400);

    const badBillingDay = await app.request(`/api/expenses/${ownerExpense.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ billingDay: 35 })
    });
    assert.equal(badBillingDay.status, 400);
  });
});

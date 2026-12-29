import crypto from 'node:crypto';
import type { ClientRow, EntryRow, ExpenseRow, SenderRuleRow } from './db.js';

export interface ReconcileOperationInput {
  id?: string;
  date: string;
  amount: number;
  direction?: 'in' | 'out';
  title: string;
  subtitle?: string | null;
  description?: string | null;
  message?: string | null;
  category?: string | null;
  phone?: string | null;
  telegram?: string | null;
}

export type ReconcileClassification =
  | 'SELF_TRANSFER'
  | 'SPLIT_PASSTHROUGH'
  | 'SPLIT_PASSTHROUGH_OUT'
  | 'WORK_INCOME'
  | 'PERSONAL'
  | 'EXPENSE_PAYMENT'
  | 'UNKNOWN';

export type ReconcileProposedAction =
  | 'ignore'
  | 'mark_received'
  | 'partial_pay'
  | 'add_received'
  | 'mark_expense_paid'
  | 'review';

export interface ReconcilePreviewItem {
  itemId: string;
  operationId: string;
  date: string;
  direction: 'in' | 'out';
  title: string;
  subtitle: string | null;
  message: string | null;
  grossAmount: number;
  netAmount: number;
  classification: ReconcileClassification;
  proposedAction: ReconcileProposedAction;
  matchedEntryId: string | null;
  matchedExpenseId: string | null;
  matchedClientId: string | null;
  source: string | null;
  sender: string | null;
  phone: string | null;
  telegram: string | null;
  note: string | null;
  month: string;
  passthroughDeductions: Array<{ title: string; amount: number; date: string }>;
  reason: string;
}

export interface ReconcilePreviewSummary {
  totalOperations: number;
  actionableCount: number;
  ignoredCount: number;
  reviewCount: number;
  totalNetIncomeToApply: number;
  totalExpensesToMarkPaid: number;
  splitPassthroughCount: number;
}

const SELF_TRANSFER_PATTERNS = [
  'себе в другой банк',
  'себе из другого банка',
  'между своими счетами',
  'перевод между счетами',
  'пополнение с карты другого банка',
  'перевод себе',
  'свой счет',
  'свои счета',
  'внутрибанковский перевод себе',
  'сбп себе',
  'ozon банк',
  'озон банк',
  'wb банк',
  'вайлдберриз банк',
  'wildberries банк'
];

const EXPENSE_ALIASES: Array<{ needle: string; keywords: string[] }> = [
  { needle: 'рабочие сервисы', keywords: ['openai', 'chatgpt', 'anthropic', 'claude', 'cursor', 'github'] },
  { needle: 'хостинг', keywords: ['hosting', 'vps', 'server', 'hetzner', 'selectel', 'timeweb', 'reg.ru'] },
  { needle: 'облако', keywords: ['yandex', 'яндекс', 'icloud', 'google one', 'dropbox', 'облако'] },
  { needle: 'связь', keywords: ['мтс', 'mts', 'билайн', 'beeline', 'мегафон', 'megafon', 'tele2', 'теле2', 'мобайл'] },
  { needle: 'мессенджер', keywords: ['telegram', 'телеграм'] },
  { needle: 'интернет', keywords: ['ростелеком', 'дом.ру', 'интернет', 'isp', 'wi-fi'] },
  { needle: 'подписка', keywords: ['подписка', 'pro', 'plus', 'premium', 'boosty'] },
  { needle: 'доставка', keywords: ['пятёрочка', 'пятерочка', 'перекресток', 'самокат', 'лавка', 'доставка'] }
];

function norm(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normPhone(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

function normTelegram(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .replace(/^https?:\/\/(www\.)?t\.me\//i, '')
    .replace(/^@/, '')
    .toLowerCase();
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function daysBetween(ymdA: string, ymdB: string): number {
  const a = new Date(`${ymdA}T00:00:00Z`).getTime();
  const b = new Date(`${ymdB}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.abs(Math.round((a - b) / 86_400_000));
}

function combinedText(op: ReconcileOperationInput): string {
  return norm([op.title, op.subtitle, op.description, op.message, op.category].filter(Boolean).join(' '));
}

function findSenderRule(op: ReconcileOperationInput, rules: SenderRuleRow[]): SenderRuleRow | null {
  const haystack = combinedText(op);
  const titleNorm = norm(op.title);
  for (const rule of rules) {
    const ruleNorm = norm(rule.sender_name);
    if (!ruleNorm) continue;
    if (titleNorm === ruleNorm || titleNorm.includes(ruleNorm) || haystack.includes(ruleNorm)) {
      return rule;
    }
  }
  return null;
}

function findMatchingClient(op: ReconcileOperationInput, clients: ClientRow[]): ClientRow | null {
  if (clients.length === 0) return null;
  const opPhone = normPhone(op.phone);
  const opTg = normTelegram(op.telegram);
  const titleNorm = norm(op.title);

  for (const client of clients) {
    if (opPhone && opPhone.length >= 7 && normPhone(client.phone).endsWith(opPhone.slice(-10))) {
      return client;
    }
    if (opTg && normTelegram(client.telegram) === opTg) {
      return client;
    }
    const cName = norm(client.name);
    if (cName && (titleNorm === cName || titleNorm.includes(cName) || cName.includes(titleNorm))) {
      return client;
    }
  }
  return null;
}

function isSelfTransfer(op: ReconcileOperationInput, rule: SenderRuleRow | null): boolean {
  if (rule?.role === 'ignore') return true;
  const hay = combinedText(op);
  return SELF_TRANSFER_PATTERNS.some((p) => hay.includes(p));
}

function matchExpense(op: ReconcileOperationInput, expenses: ExpenseRow[]): ExpenseRow | null {
  const hay = combinedText(op);
  for (const exp of expenses) {
    const expName = norm(exp.name);
    if (expName && hay.includes(expName)) {
      return exp;
    }
    const aliasGroup = EXPENSE_ALIASES.find((a) => expName.includes(a.needle) || a.needle.includes(expName));
    if (aliasGroup && aliasGroup.keywords.some((kw) => hay.includes(kw))) {
      return exp;
    }
  }
  return null;
}

function isLikelyPersonTransferOut(op: ReconcileOperationInput): boolean {
  const hay = combinedText(op);
  const subtitle = norm(op.subtitle);
  if (subtitle.includes('перевод') || hay.includes('перевод по телефону') || hay.includes('перевод клиенту')) {
    return true;
  }
  // Short "Имя Ф." pattern like "Иван П."
  return /^[А-ЯЁA-Z][а-яёa-z]+\s+[А-ЯЁA-Z]\.?$/u.test(op.title.trim());
}

export function buildReconcilePreview(params: {
  operations: ReconcileOperationInput[];
  pendingEntries: EntryRow[];
  expenses: ExpenseRow[];
  senderRules: SenderRuleRow[];
  clients?: ClientRow[];
  defaultMonth: string;
}): { items: ReconcilePreviewItem[]; summary: ReconcilePreviewSummary } {
  const { operations, pendingEntries, expenses, senderRules, clients = [], defaultMonth } = params;

  const normalizedOps = operations.map((op, idx) => {
    const direction: 'in' | 'out' = op.direction ?? (op.amount < 0 ? 'out' : 'in');
    const absAmount = roundMoney(Math.abs(op.amount));
    return {
      idx,
      op,
      operationId: op.id ?? `op_${idx + 1}`,
      direction,
      absAmount,
      rule: findSenderRule(op, senderRules),
      client: findMatchingClient(op, clients)
    };
  });

  // Track pending entries consumed during preview matching so two ops don't double-close the same entry
  const remainingByEntry = new Map<string, number>();
  for (const e of pendingEntries) {
    remainingByEntry.set(e.id, roundMoney(Math.max(0, e.amount - e.paid_amount)));
  }

  // Pass 1: Identify colleague split outgoing deductions linked to colleague_split incoming transfers
  const consumedOutIndices = new Set<number>();
  const splitDeductionsByInIdx = new Map<number, Array<{ title: string; amount: number; date: string }>>();

  for (const item of normalizedOps) {
    if (item.direction !== 'in') continue;
    const isSplitSender = item.rule?.role === 'colleague_split';
    const hay = combinedText(item.op);
    const hasSplitHint =
      isSplitSender ||
      hay.includes('на всех') ||
      hay.includes('передержка') ||
      hay.includes('сплит') ||
      hay.includes('разделить');

    if (!hasSplitHint) continue;

    const deductions: Array<{ title: string; amount: number; date: string }> = [];
    let deductedTotal = 0;

    for (const candidate of normalizedOps) {
      if (candidate.direction !== 'out') continue;
      if (consumedOutIndices.has(candidate.idx)) continue;
      if (isSelfTransfer(candidate.op, candidate.rule)) continue;
      if (matchExpense(candidate.op, expenses)) continue;
      if (daysBetween(item.op.date, candidate.op.date) > 1) continue;
      if (!isLikelyPersonTransferOut(candidate.op) && candidate.rule?.role !== 'colleague_split') continue;

      if (deductedTotal + candidate.absAmount < item.absAmount) {
        consumedOutIndices.add(candidate.idx);
        deductedTotal = roundMoney(deductedTotal + candidate.absAmount);
        deductions.push({
          title: candidate.op.title,
          amount: candidate.absAmount,
          date: candidate.op.date
        });
      }
    }

    if (isSplitSender || deductions.length > 0) {
      splitDeductionsByInIdx.set(item.idx, deductions);
    }
  }

  const findPendingMatch = (
    senderName: string | null,
    sourceName: string | null,
    clientId: string | null,
    amount: number
  ): { entry: EntryRow; mode: 'mark_received' | 'partial_pay' } | null => {
    const sNorm = norm(senderName);
    const srcNorm = norm(sourceName);

    const candidates = pendingEntries.filter((e) => (remainingByEntry.get(e.id) ?? 0) > 0.01);

    // 1. Exact amount + clientId/sender/source match
    for (const e of candidates) {
      const rem = remainingByEntry.get(e.id) ?? 0;
      const clientMatches = Boolean(clientId && e.client_id && e.client_id === clientId);
      const senderMatches = Boolean(
        sNorm &&
          e.sender &&
          (norm(e.sender) === sNorm || sNorm.includes(norm(e.sender)) || norm(e.sender).includes(sNorm))
      );
      const sourceMatches = Boolean(srcNorm && norm(e.source) === srcNorm);
      if ((clientMatches || senderMatches || sourceMatches) && Math.abs(rem - amount) <= 1) {
        return { entry: e, mode: 'mark_received' };
      }
    }

    // 2. Partial payment match by clientId/sender/source where incoming < remaining
    for (const e of candidates) {
      const rem = remainingByEntry.get(e.id) ?? 0;
      const clientMatches = Boolean(clientId && e.client_id && e.client_id === clientId);
      const senderMatches = Boolean(
        sNorm &&
          e.sender &&
          (norm(e.sender) === sNorm || sNorm.includes(norm(e.sender)) || norm(e.sender).includes(sNorm))
      );
      const sourceMatches = Boolean(srcNorm && norm(e.source) === srcNorm);
      if ((clientMatches || senderMatches || sourceMatches) && amount < rem) {
        return { entry: e, mode: 'partial_pay' };
      }
    }

    // 3. Unique exact remaining match across compatible open pending entries
    const exactMatches = candidates.filter((e) => {
      if (Math.abs((remainingByEntry.get(e.id) ?? 0) - amount) > 1) return false;
      if (srcNorm && norm(e.source) !== srcNorm) return false;
      return true;
    });
    if (exactMatches.length === 1) {
      return { entry: exactMatches[0], mode: 'mark_received' };
    }

    return null;
  };

  const items: ReconcilePreviewItem[] = [];

  for (const current of normalizedOps) {
    const { op, operationId, direction, absAmount, rule, client } = current;
    const opMonth = op.date.slice(0, 7) || defaultMonth;
    const itemId = crypto.randomUUID().slice(0, 12);
    const resolvedPhone = op.phone?.trim() || client?.phone || null;
    const resolvedTelegram = normTelegram(op.telegram) || client?.telegram || null;

    // 1. Self-transfers -> ignore
    if (isSelfTransfer(op, rule)) {
      items.push({
        itemId,
        operationId,
        date: op.date,
        direction,
        title: op.title,
        subtitle: op.subtitle ?? null,
        message: op.message ?? null,
        grossAmount: absAmount,
        netAmount: 0,
        classification: 'SELF_TRANSFER',
        proposedAction: 'ignore',
        matchedEntryId: null,
        matchedExpenseId: null,
        matchedClientId: null,
        source: null,
        sender: op.title,
        phone: null,
        telegram: null,
        note: null,
        month: opMonth,
        passthroughDeductions: [],
        reason: 'Перевод между своими счетами/банками - не учитывается в доходе'
      });
      continue;
    }

    // 2. Outgoing colleague passthrough leg -> ignore (already deducted from Net share)
    if (direction === 'out' && consumedOutIndices.has(current.idx)) {
      items.push({
        itemId,
        operationId,
        date: op.date,
        direction,
        title: op.title,
        subtitle: op.subtitle ?? null,
        message: op.message ?? null,
        grossAmount: absAmount,
        netAmount: 0,
        classification: 'SPLIT_PASSTHROUGH_OUT',
        proposedAction: 'ignore',
        matchedEntryId: null,
        matchedExpenseId: null,
        matchedClientId: null,
        source: null,
        sender: op.title,
        phone: null,
        telegram: null,
        note: null,
        month: opMonth,
        passthroughDeductions: [],
        reason: 'Учтено как вычет передержки из группового перевода'
      });
      continue;
    }

    // 3. Personal sender -> ignore
    if (rule?.role === 'personal') {
      items.push({
        itemId,
        operationId,
        date: op.date,
        direction,
        title: op.title,
        subtitle: op.subtitle ?? null,
        message: op.message ?? null,
        grossAmount: absAmount,
        netAmount: 0,
        classification: 'PERSONAL',
        proposedAction: 'ignore',
        matchedEntryId: null,
        matchedExpenseId: null,
        matchedClientId: client?.id ?? null,
        source: null,
        sender: rule.sender_name,
        phone: resolvedPhone,
        telegram: resolvedTelegram,
        note: null,
        month: opMonth,
        passthroughDeductions: [],
        reason: `Личный перевод (${rule.sender_name}) - не смешивается с рабочим доходом`
      });
      continue;
    }

    // 4. Outgoing operations -> check expenses
    if (direction === 'out') {
      const matchedExp = matchExpense(op, expenses);
      if (matchedExp) {
        items.push({
          itemId,
          operationId,
          date: op.date,
          direction,
          title: op.title,
          subtitle: op.subtitle ?? null,
          message: op.message ?? null,
          grossAmount: absAmount,
          netAmount: absAmount,
          classification: 'EXPENSE_PAYMENT',
          proposedAction: 'mark_expense_paid',
          matchedEntryId: null,
          matchedExpenseId: matchedExp.id,
          matchedClientId: null,
          source: matchedExp.name,
          sender: null,
          phone: null,
          telegram: null,
          note: `Списание по расходнику ${matchedExp.name}`,
          month: opMonth,
          passthroughDeductions: [],
          reason: `Совпадение с расходником "${matchedExp.name}" - отметить оплаченным за ${opMonth}`
        });
      } else {
        items.push({
          itemId,
          operationId,
          date: op.date,
          direction,
          title: op.title,
          subtitle: op.subtitle ?? null,
          message: op.message ?? null,
          grossAmount: absAmount,
          netAmount: 0,
          classification: 'UNKNOWN',
          proposedAction: 'ignore',
          matchedEntryId: null,
          matchedExpenseId: null,
          matchedClientId: null,
          source: null,
          sender: op.title,
          phone: null,
          telegram: null,
          note: null,
          month: opMonth,
          passthroughDeductions: [],
          reason: 'Обычное списание, не совпадающее с расходниками'
        });
      }
      continue;
    }

    // 5. Incoming split passthrough (1-to-many group transfer -> Net share only)
    if (splitDeductionsByInIdx.has(current.idx)) {
      const deductions = splitDeductionsByInIdx.get(current.idx) ?? [];
      const deductedSum = roundMoney(deductions.reduce((acc, d) => acc + d.amount, 0));
      const netAmount = roundMoney(Math.max(0, absAmount - deductedSum));
      const source = rule?.default_source ?? 'Проект';
      const sender = rule?.sender_name ?? client?.name ?? op.title;
      const pendingMatch = netAmount > 0 ? findPendingMatch(sender, source, client?.id ?? null, netAmount) : null;

      if (pendingMatch) {
        const prevRem = remainingByEntry.get(pendingMatch.entry.id) ?? 0;
        remainingByEntry.set(pendingMatch.entry.id, roundMoney(Math.max(0, prevRem - netAmount)));
      }

      const deductionNote =
        deductions.length > 0
          ? `Чистая доля из ${absAmount} ₽ (передержка -${deductedSum} ₽: ${deductions.map((d) => `${d.title} ${d.amount}`).join(', ')})`
          : 'Групповой перевод (проверь передержку)';

      items.push({
        itemId,
        operationId,
        date: op.date,
        direction,
        title: op.title,
        subtitle: op.subtitle ?? null,
        message: op.message ?? null,
        grossAmount: absAmount,
        netAmount,
        classification: 'SPLIT_PASSTHROUGH',
        proposedAction:
          netAmount <= 0
            ? 'ignore'
            : pendingMatch
              ? pendingMatch.mode
              : deductions.length > 0
                ? 'add_received'
                : 'review',
        matchedEntryId: pendingMatch?.entry.id ?? null,
        matchedExpenseId: null,
        matchedClientId: client?.id ?? null,
        source,
        sender,
        phone: resolvedPhone,
        telegram: resolvedTelegram,
        note: deductionNote,
        month: opMonth,
        passthroughDeductions: deductions,
        reason:
          deductions.length > 0
            ? `Передержка: из ${absAmount} ₽ вычтено ${deductedSum} ₽, чистая доля ${netAmount} ₽`
            : `Отправитель отмечен как коллега-передержка (${sender}), подтверди чистую долю`
      });
      continue;
    }

    // 6. Incoming work income or pending debt match
    const defaultSource = rule?.default_source ?? null;
    const matched = findPendingMatch(
      rule?.sender_name ?? client?.name ?? op.title,
      defaultSource,
      client?.id ?? null,
      absAmount
    );

    if (matched) {
      const prevRem = remainingByEntry.get(matched.entry.id) ?? 0;
      remainingByEntry.set(matched.entry.id, roundMoney(Math.max(0, prevRem - absAmount)));

      items.push({
        itemId,
        operationId,
        date: op.date,
        direction,
        title: op.title,
        subtitle: op.subtitle ?? null,
        message: op.message ?? null,
        grossAmount: absAmount,
        netAmount: absAmount,
        classification: 'WORK_INCOME',
        proposedAction: matched.mode,
        matchedEntryId: matched.entry.id,
        matchedExpenseId: null,
        matchedClientId: matched.entry.client_id ?? client?.id ?? null,
        source: matched.entry.source,
        sender: matched.entry.sender ?? op.title,
        phone: resolvedPhone,
        telegram: resolvedTelegram,
        note: op.message ?? null,
        month: opMonth,
        passthroughDeductions: [],
        reason:
          matched.mode === 'mark_received'
            ? `Закрывает ожидание "${matched.entry.sender ?? matched.entry.source}" (${matched.entry.amount} ₽)`
            : `Частичная оплата по ожиданию "${matched.entry.sender ?? matched.entry.source}" (${absAmount} ₽ из ${prevRem} ₽)`
      });
      continue;
    }

    if (rule?.role === 'work') {
      items.push({
        itemId,
        operationId,
        date: op.date,
        direction,
        title: op.title,
        subtitle: op.subtitle ?? null,
        message: op.message ?? null,
        grossAmount: absAmount,
        netAmount: absAmount,
        classification: 'WORK_INCOME',
        proposedAction: 'add_received',
        matchedEntryId: null,
        matchedExpenseId: null,
        matchedClientId: client?.id ?? null,
        source: rule.default_source ?? 'Другое',
        sender: rule.sender_name,
        phone: resolvedPhone,
        telegram: resolvedTelegram,
        note: op.message ?? op.description ?? null,
        month: opMonth,
        passthroughDeductions: [],
        reason: `Рабочий отправитель "${rule.sender_name}" -> добавить как полученный доход (${rule.default_source ?? 'Другое'})`
      });
      continue;
    }

    // 7. Unknown incoming -> review
    items.push({
      itemId,
      operationId,
      date: op.date,
      direction,
      title: op.title,
      subtitle: op.subtitle ?? null,
      message: op.message ?? null,
      grossAmount: absAmount,
      netAmount: absAmount,
      classification: 'UNKNOWN',
      proposedAction: 'review',
      matchedEntryId: null,
      matchedExpenseId: null,
      matchedClientId: client?.id ?? null,
      source: 'Другое',
      sender: client?.name ?? op.title,
      phone: resolvedPhone,
      telegram: resolvedTelegram,
      note: op.message ?? op.description ?? null,
      month: opMonth,
      passthroughDeductions: [],
      reason: 'Неизвестный входящий перевод - требуется подтверждение (рабочий, личный или долг?)'
    });
  }

  const actionable = items.filter((i) =>
    ['mark_received', 'partial_pay', 'add_received', 'mark_expense_paid'].includes(i.proposedAction)
  );
  const ignored = items.filter((i) => i.proposedAction === 'ignore');
  const review = items.filter((i) => i.proposedAction === 'review');

  const summary: ReconcilePreviewSummary = {
    totalOperations: items.length,
    actionableCount: actionable.length,
    ignoredCount: ignored.length,
    reviewCount: review.length,
    totalNetIncomeToApply: roundMoney(
      actionable
        .filter((i) => i.proposedAction !== 'mark_expense_paid')
        .reduce((acc, i) => acc + i.netAmount, 0)
    ),
    totalExpensesToMarkPaid: actionable.filter((i) => i.proposedAction === 'mark_expense_paid').length,
    splitPassthroughCount: items.filter((i) => i.classification === 'SPLIT_PASSTHROUGH').length
  };

  return { items, summary };
}

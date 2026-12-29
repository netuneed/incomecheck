#!/usr/bin/env node
import fs from 'node:fs';

const API_BASE = (process.env.INCOMECHECK_API_URL ?? 'http://127.0.0.1:3001').replace(/\/+$/, '');
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function strFlag(flags: Record<string, string | boolean>, ...names: string[]): string | undefined {
  for (const name of names) {
    const val = flags[name];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return undefined;
}

function hasFlag(flags: Record<string, string | boolean>, ...names: string[]): boolean {
  return names.some((name) => name in flags);
}

function numFlag(flags: Record<string, string | boolean>, ...names: string[]): number | undefined {
  const raw = strFlag(flags, ...names);
  if (raw === undefined) return undefined;
  const parsed = Number(raw.replace(/\s+/g, '').replace(',', '.'));
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid numeric value for --${names[0]}: "${raw}"`);
  }
  return parsed;
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseOperationsInput(rawText: string): unknown[] {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  // JSON array or { operations: [...] }
  if (cleaned.startsWith('[') || cleaned.startsWith('{')) {
    const parsed = JSON.parse(cleaned) as unknown;
    const ops = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && 'operations' in parsed
        ? (parsed as { operations: unknown }).operations
        : null;
    if (!Array.isArray(ops)) {
      throw new Error('Input JSON must be an array of operations or { "operations": [...] }');
    }
    return ops;
  }

  // CSV / TSV fallback (header row required: date,amount,direction,title,subtitle,description,message,category,phone,telegram)
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('CSV/TSV input must include a header row and at least one operation row');
  }
  const firstLine = lines[0];
  const delimiter = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';
  const headers = splitDelimitedLine(firstLine, delimiter).map((h) => h.toLowerCase());

  const idx = (name: string) => headers.indexOf(name);
  const dateIdx = idx('date');
  const amountIdx = idx('amount');
  const titleIdx = idx('title');
  if (dateIdx === -1 || amountIdx === -1 || titleIdx === -1) {
    throw new Error('CSV/TSV header must include at least: date, amount, title');
  }

  const getCell = (row: string[], name: string): string | undefined => {
    const i = idx(name);
    if (i === -1) return undefined;
    const val = row[i]?.trim();
    return val ? val : undefined;
  };

  const operations: Record<string, unknown>[] = [];
  for (const line of lines.slice(1)) {
    const cols = splitDelimitedLine(line, delimiter);
    const rawDate = cols[dateIdx]?.trim();
    const rawAmount = cols[amountIdx]?.replace(/\s+/g, '').replace(',', '.');
    const title = cols[titleIdx]?.trim();
    const amount = Number(rawAmount);
    if (!rawDate || !title || !Number.isFinite(amount) || amount === 0) continue;

    const dirRaw = getCell(cols, 'direction')?.toLowerCase();
    const direction = dirRaw === 'in' || dirRaw === 'out' ? dirRaw : undefined;

    operations.push({
      date: rawDate,
      amount,
      ...(direction ? { direction } : {}),
      title,
      ...(getCell(cols, 'subtitle') ? { subtitle: getCell(cols, 'subtitle') } : {}),
      ...(getCell(cols, 'description') ? { description: getCell(cols, 'description') } : {}),
      ...(getCell(cols, 'message') ? { message: getCell(cols, 'message') } : {}),
      ...(getCell(cols, 'category') ? { category: getCell(cols, 'category') } : {}),
      ...(getCell(cols, 'phone') ? { phone: getCell(cols, 'phone') } : {}),
      ...(getCell(cols, 'telegram') ? { telegram: getCell(cols, 'telegram') } : {})
    });
  }
  return operations;
}

async function apiRequest(
  method: string,
  path: string,
  body?: unknown,
  token?: string
): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const effectiveToken = token ?? process.env.INCOMECHECK_API_TOKEN?.trim();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let json: unknown = text;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // keep raw text
  }

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error(
        `Unauthorized (401) on ${method} ${path}. Create an API key in Settings -> CLI / AI and set INCOMECHECK_API_TOKEN.`
      );
    }
    const errMsg =
      typeof json === 'object' && json !== null && 'error' in json
        ? String((json as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(`${errMsg} (${method} ${path})`);
  }

  return json;
}

function printHelp(): void {
  const help = `IncomeCheck CLI (API: ${API_BASE})

Auth:
  Set INCOMECHECK_API_TOKEN env variable (recommended) or pass --token <key>

Commands:
  dashboard [--month YYYY-MM]
  list-pending | list_pending
  add-entry | add_entry --amount <n> --source <name> [--sender <name>] [--client <clientIdOrName>] [--status pending|received] [--expected YYYY-MM-DD] [--date YYYY-MM-DD] [--hours <n>] [--rate <n>] [--note <text>]
  mark-received | mark_received --id <entryId> [--date YYYY-MM-DD]
  partial-pay | partial_pay --id <entryId> --amount <n> [--date YYYY-MM-DD]
  delete-entry --id <entryId>
  clients list [--q <search>]
  clients add --name <name> [--phone <tel>] [--telegram <user>] [--note <text>]
  clients update --id <clientId> [--name <name>] [--phone <tel>] [--telegram <user>] [--note <text>]
  clients delete --id <clientId>
  expenses list [--month YYYY-MM]
  expenses add --name <name> --amount <n> --day <1-31>
  expenses delete --id <expenseId>
  expenses toggle --id <expenseId> --month YYYY-MM
  rules list
  rules add --sender <name> --role work|personal|colleague_split|ignore [--source <defaultSource>]
  rules delete --id <ruleId>
  reconcile-preview | reconcile_preview (--file <ops.json|csv|tsv> | --stdin) [--month YYYY-MM]
  reconcile-apply | reconcile_apply (--proposal <id> [--approve id1,id2] | --file <actions.json>)
  actions [--limit 20]
  undo [--id <actionId>]
`;
  console.log(help.trim());
}

async function resolveClientArg(
  rawClient: string | undefined,
  token?: string
): Promise<{ clientId: string; name?: string } | null> {
  if (!rawClient) return null;
  if (UUID_REGEX.test(rawClient)) {
    return { clientId: rawClient };
  }
  const res = (await apiRequest(
    'GET',
    `/api/clients?q=${encodeURIComponent(rawClient)}`,
    undefined,
    token
  )) as { clients?: Array<{ id: string; name: string }> };
  const clients = res.clients ?? [];
  const exact = clients.find((c) => c.name.toLowerCase() === rawClient.toLowerCase()) ?? clients[0];
  if (!exact) {
    throw new Error(`Client "${rawClient}" not found. Add them first with: clients add --name "${rawClient}"`);
  }
  return { clientId: exact.id, name: exact.name };
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgv(process.argv.slice(2));
  const cmd = positional[0];
  const token = strFlag(flags, 'token');

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  let output: unknown;

  switch (cmd) {
    case 'dashboard': {
      const month = strFlag(flags, 'month');
      const qs = month ? `?month=${encodeURIComponent(month)}` : '';
      output = await apiRequest('GET', `/api/dashboard${qs}`, undefined, token);
      break;
    }

    case 'list-pending':
    case 'list_pending': {
      output = await apiRequest('GET', '/api/entries?status=pending', undefined, token);
      break;
    }

    case 'add-entry':
    case 'add_entry': {
      const hours = numFlag(flags, 'hours');
      const rate = numFlag(flags, 'rate', 'hourly-rate');
      const explicitAmount = numFlag(flags, 'amount');
      const amount = explicitAmount ?? (hours && rate ? Math.round(hours * rate) : undefined);
      const source = strFlag(flags, 'source') ?? 'Другое';
      const status = (strFlag(flags, 'status') ?? 'pending') as 'pending' | 'received';
      const clientArg = strFlag(flags, 'client', 'client-id');
      const resolvedClient = await resolveClientArg(clientArg, token);

      if (!amount || amount <= 0) {
        throw new Error('Provide --amount <positive number> or --hours <n> --rate <n>');
      }

      output = await apiRequest(
        'POST',
        '/api/entries',
        {
          amount,
          status,
          source,
          clientId: resolvedClient?.clientId ?? null,
          sender: strFlag(flags, 'sender') ?? resolvedClient?.name ?? null,
          hours: hours ?? null,
          hourlyRate: rate ?? null,
          note: strFlag(flags, 'note') ?? null,
          createdAt: strFlag(flags, 'date', 'created-at'),
          expectedAt: strFlag(flags, 'expected', 'expected-at') ?? null
        },
        token
      );
      break;
    }

    case 'mark-received':
    case 'mark_received': {
      const id = strFlag(flags, 'id') ?? positional[1];
      if (!id) throw new Error('Missing --id <entryId>');
      const receivedAt = strFlag(flags, 'date', 'received-at');
      output = await apiRequest(
        'POST',
        `/api/entries/${encodeURIComponent(id)}/receive`,
        { ...(receivedAt ? { receivedAt } : {}) },
        token
      );
      break;
    }

    case 'partial-pay':
    case 'partial_pay': {
      const id = strFlag(flags, 'id') ?? positional[1];
      const paidAmount = numFlag(flags, 'amount', 'paid-amount');
      if (!id || !paidAmount) throw new Error('Missing --id <entryId> and --amount <n>');
      const receivedAt = strFlag(flags, 'date', 'received-at');
      output = await apiRequest(
        'POST',
        `/api/entries/${encodeURIComponent(id)}/receive`,
        { paidAmount, ...(receivedAt ? { receivedAt } : {}) },
        token
      );
      break;
    }

    case 'delete-entry':
    case 'delete_entry': {
      const id = strFlag(flags, 'id') ?? positional[1];
      if (!id) throw new Error('Missing --id <entryId>');
      output = await apiRequest('DELETE', `/api/entries/${encodeURIComponent(id)}`, undefined, token);
      break;
    }

    case 'clients': {
      const sub = positional[1] ?? 'list';
      if (sub === 'list') {
        const q = strFlag(flags, 'q', 'query');
        const qs = q ? `?q=${encodeURIComponent(q)}` : '';
        output = await apiRequest('GET', `/api/clients${qs}`, undefined, token);
      } else if (sub === 'add') {
        const name = strFlag(flags, 'name');
        if (!name) {
          throw new Error('Usage: clients add --name <name> [--phone <tel>] [--telegram <user>] [--note <text>]');
        }
        output = await apiRequest(
          'POST',
          '/api/clients',
          {
            name,
            phone: strFlag(flags, 'phone') ?? null,
            telegram: strFlag(flags, 'telegram', 'tg') ?? null,
            note: strFlag(flags, 'note') ?? null
          },
          token
        );
      } else if (sub === 'update') {
        const id = strFlag(flags, 'id') ?? positional[2];
        if (!id) {
          throw new Error('Usage: clients update --id <clientId> [--name ...] [--phone ...] [--telegram ...] [--note ...]');
        }
        const patch: Record<string, string | null> = {};
        if (hasFlag(flags, 'name')) patch.name = strFlag(flags, 'name') ?? '';
        if (hasFlag(flags, 'phone')) patch.phone = strFlag(flags, 'phone') ?? null;
        if (hasFlag(flags, 'telegram', 'tg')) patch.telegram = strFlag(flags, 'telegram', 'tg') ?? null;
        if (hasFlag(flags, 'note')) patch.note = strFlag(flags, 'note') ?? null;
        output = await apiRequest('PATCH', `/api/clients/${encodeURIComponent(id)}`, patch, token);
      } else if (sub === 'delete') {
        const id = strFlag(flags, 'id') ?? positional[2];
        if (!id) throw new Error('Missing --id <clientId>');
        output = await apiRequest('DELETE', `/api/clients/${encodeURIComponent(id)}`, undefined, token);
      } else {
        throw new Error(`Unknown clients subcommand: ${sub}`);
      }
      break;
    }

    case 'expenses': {
      const sub = positional[1] ?? 'list';
      if (sub === 'list') {
        const month = strFlag(flags, 'month');
        const qs = month ? `?month=${encodeURIComponent(month)}` : '';
        output = await apiRequest('GET', `/api/expenses${qs}`, undefined, token);
      } else if (sub === 'add') {
        const name = strFlag(flags, 'name');
        const amount = numFlag(flags, 'amount');
        const billingDay = numFlag(flags, 'day', 'billing-day');
        if (!name || !amount || !billingDay) {
          throw new Error('Usage: expenses add --name <name> --amount <n> --day <1-31>');
        }
        output = await apiRequest('POST', '/api/expenses', { name, amount, billingDay }, token);
      } else if (sub === 'delete') {
        const id = strFlag(flags, 'id') ?? positional[2];
        if (!id) throw new Error('Missing --id <expenseId>');
        output = await apiRequest('DELETE', `/api/expenses/${encodeURIComponent(id)}`, undefined, token);
      } else if (sub === 'toggle') {
        const id = strFlag(flags, 'id') ?? positional[2];
        const month = strFlag(flags, 'month');
        if (!id || !month) throw new Error('Usage: expenses toggle --id <expenseId> --month YYYY-MM');
        output = await apiRequest(
          'POST',
          `/api/expenses/${encodeURIComponent(id)}/toggle-paid`,
          { month },
          token
        );
      } else {
        throw new Error(`Unknown expenses subcommand: ${sub}`);
      }
      break;
    }

    case 'rules': {
      const sub = positional[1] ?? 'list';
      if (sub === 'list') {
        output = await apiRequest('GET', '/api/sender-rules', undefined, token);
      } else if (sub === 'add') {
        const senderName = strFlag(flags, 'sender', 'name');
        const role = strFlag(flags, 'role');
        const defaultSource = strFlag(flags, 'source', 'default-source') ?? null;
        if (!senderName || !role) {
          throw new Error('Usage: rules add --sender <name> --role work|personal|colleague_split|ignore [--source <name>]');
        }
        output = await apiRequest(
          'POST',
          '/api/sender-rules',
          { senderName, role, defaultSource },
          token
        );
      } else if (sub === 'delete') {
        const id = strFlag(flags, 'id') ?? positional[2];
        if (!id) throw new Error('Missing --id <ruleId>');
        output = await apiRequest('DELETE', `/api/sender-rules/${encodeURIComponent(id)}`, undefined, token);
      } else {
        throw new Error(`Unknown rules subcommand: ${sub}`);
      }
      break;
    }

    case 'reconcile-preview':
    case 'reconcile_preview': {
      const file = strFlag(flags, 'file');
      let rawText = '';
      if (file) {
        rawText = fs.readFileSync(file, 'utf8');
      } else if (flags.stdin) {
        rawText = await readStdinText();
      } else {
        throw new Error('Provide --file <operations.json|csv|tsv> or --stdin');
      }

      const operations = parseOperationsInput(rawText);
      const month = strFlag(flags, 'month');
      output = await apiRequest(
        'POST',
        '/api/reconcile/preview',
        { operations, ...(month ? { month } : {}) },
        token
      );
      break;
    }

    case 'reconcile-apply':
    case 'reconcile_apply':
    case 'reconcile_batch': {
      const proposalId = strFlag(flags, 'proposal', 'proposal-id');
      const approveRaw = strFlag(flags, 'approve');
      const file = strFlag(flags, 'file');

      if (proposalId) {
        const approvedItemIds = approveRaw
          ? approveRaw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
        output = await apiRequest(
          'POST',
          '/api/reconcile/apply',
          { proposalId, ...(approvedItemIds ? { approvedItemIds } : {}) },
          token
        );
      } else if (file) {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as unknown;
        const payload = Array.isArray(raw) ? { actions: raw } : raw;
        output = await apiRequest('POST', '/api/reconcile/apply', payload, token);
      } else {
        throw new Error('Provide --proposal <proposalId> or --file <actions.json>');
      }
      break;
    }

    case 'actions': {
      const limit = numFlag(flags, 'limit') ?? 20;
      output = await apiRequest('GET', `/api/actions?limit=${encodeURIComponent(String(limit))}`, undefined, token);
      break;
    }

    case 'undo': {
      const actionId = strFlag(flags, 'id', 'action-id') ?? positional[1];
      output = await apiRequest('POST', '/api/undo', actionId ? { actionId } : {}, token);
      break;
    }

    default:
      throw new Error(`Unknown command: ${cmd}. Run with --help for usage.`);
  }

  console.log(JSON.stringify(output, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

import { balance, date, fail, sum } from './accounting.js';
import { outstanding } from './posting.js';

const signed = (a, value) =>
  ['liability', 'equity', 'revenue'].includes(a.type) ? -value : value;

export function businessReport(
  b,
  currency,
  query = {},
  today = new Date().toISOString().slice(0, 10),
) {
  const end = date(query.end || today);
  const start = date(query.start || end.slice(0, 7) + '-01');
  if (start > end) fail('Report start must precede its end.');
  const kind = query.kind || 'dashboard';
  const base = {
    kind,
    start,
    end,
    currency,
    basis: kind === 'cash' ? 'Cash movement' : 'Accrual',
    generatedAt: new Date().toISOString(),
    book: b.name,
  };
  const accounts = b.accounts.map((a) => {
    const opening = sum(
      b.journal
        .filter((j) => j.date < start)
        .flatMap((j) =>
          j.lines
            .filter((l) => l.accountId === a.id)
            .map((l) => l.debit - l.credit),
        ),
    );
    const lines = b.journal
      .filter((j) => j.date >= start && j.date <= end)
      .flatMap((j) =>
        j.lines
          .filter((l) => l.accountId === a.id)
          .map((l) => ({
            ...l,
            entryId: j.id,
            date: j.date,
            description: j.description,
          })),
      )
      .sort((x, y) => x.date.localeCompare(y.date));
    const debit = sum(lines.map((l) => l.debit));
    const credit = sum(lines.map((l) => l.credit));
    const closing = sum([opening, debit, -credit]);
    let running = opening;
    return {
      ...a,
      opening,
      debit,
      credit,
      closing,
      balance: signed(a, closing),
      period: signed(a, debit - credit),
      lines: lines.map((l) => ({
        ...l,
        running: (running = sum([running, l.debit, -l.credit])),
      })),
    };
  });
  const total = (type, key = 'balance') =>
    sum(accounts.filter((a) => a.type === type).map((a) => a[key]));
  const revenue = total('revenue', 'period');
  const cogs = sum(
    accounts.filter((a) => a.role === 'cogs').map((a) => a.period),
  );
  const expenses = sum(
    accounts
      .filter((a) => a.type === 'expense' && a.role !== 'cogs')
      .map((a) => a.period),
  );
  const profit = sum([revenue, -cogs, -expenses]);
  const earnings = sum([total('revenue'), -total('expense')]);
  const sheet = {
    assets: total('asset'),
    liabilities: total('liability'),
    equity: total('equity'),
    earnings,
  };
  const reversals = new Map(
    b.journal.filter((j) => j.reverses).map((j) => [j.reverses, j.date]),
  );
  const activeAt = (d) =>
    d.status !== 'draft' &&
    d.date <= end &&
    !(reversals.get(d.journalId) <= end);
  const aging = (type) =>
    b.documents
      .filter((d) => d.kind === type && activeAt(d))
      .map((d) => ({
        id: d.id,
        contactId: d.contactId,
        number: d.number,
        dueDate: d.dueDate,
        balance: outstanding(b, d, end),
        overdue: d.dueDate < end,
      }))
      .filter((d) => d.balance > 0);
  if (kind === 'trial')
    return {
      ...base,
      accounts: accounts.map(({ lines, ...a }) => a),
      debit: sum(accounts.map((a) => a.debit)),
      credit: sum(accounts.map((a) => a.credit)),
    };
  if (kind === 'ledger') {
    const a = accounts.find((x) => x.id === query.accountId);
    if (!a) fail('Choose an account for the general ledger.');
    return { ...base, account: a };
  }
  if (kind === 'profit')
    return {
      ...base,
      revenue,
      cogs,
      grossProfit: sum([revenue, -cogs]),
      expenses,
      profit,
      accounts: accounts
        .filter((a) => ['revenue', 'expense'].includes(a.type))
        .map(({ lines, ...a }) => a),
    };
  if (kind === 'balance')
    return {
      ...base,
      ...sheet,
      accounts: accounts
        .filter((a) => ['asset', 'liability', 'equity'].includes(a.type))
        .map(({ lines, ...a }) => a),
    };
  if (kind === 'receivables' || kind === 'payables')
    return {
      ...base,
      documents: aging(kind === 'receivables' ? 'invoice' : 'bill'),
      credits: b.payments
        .filter(
          (p) =>
            p.kind === (kind === 'receivables' ? 'invoice' : 'bill') &&
            p.date <= end &&
            (!p.reversedAt || p.reversedAt > end),
        )
        .map((p) => ({
          id: p.id,
          amount: sum([
            p.amount,
            -sum(
              b.allocations
                .filter(
                  (a) =>
                    a.paymentId === p.id &&
                    a.date <= end &&
                    (!a.reversedAt || a.reversedAt > end),
                )
                .map((a) => a.amount),
            ),
          ]),
        }))
        .filter((p) => p.amount > 0),
    };
  if (kind === 'cash')
    return {
      ...base,
      movements: b.journal
        .filter((j) => j.date >= start && j.date <= end)
        .map((j) => ({
          id: j.id,
          date: j.date,
          description: j.description,
          sourceType: j.sourceType,
          amount: sum(
            j.lines
              .filter((l) =>
                b.accounts.some(
                  (a) =>
                    a.id === l.accountId && ['cash', 'bank'].includes(a.role),
                ),
              )
              .map((l) => l.debit - l.credit),
          ),
        }))
        .filter((j) => j.amount),
    };
  if (kind === 'sales' || kind === 'tax') {
    const documents = [];
    const reversals = new Map(
      b.journal.filter((j) => j.reverses).map((j) => [j.reverses, j]),
    );
    for (const d of b.documents) {
      if (
        !['sale', 'daily', 'invoice', 'refund'].includes(d.kind) ||
        d.status === 'draft' ||
        d.opening ||
        (query.streamId && d.streamId !== query.streamId) ||
        (query.itemId && !d.lines?.some((l) => l.itemId === query.itemId)) ||
        (query.tenderId &&
          !d.tenders?.some((t) => t.accountId === query.tenderId))
      )
        continue;
      const row = {
        id: d.id,
        entryId: d.journalId,
        kind: d.kind,
        date: d.date,
        streamId: d.streamId,
        lines: d.lines,
        tenders: d.tenders,
        breakdown: d.breakdown,
        sourceDocumentId: d.sourceDocumentId,
        net: d.kind === 'refund' ? -d.net : d.net,
        tax: d.kind === 'refund' ? -d.tax : d.tax,
        total: d.kind === 'refund' ? -d.total : d.total,
        status: d.status,
      };
      if (d.date >= start && d.date <= end) documents.push(row);
      const reversal = reversals.get(d.journalId);
      if (reversal && reversal.date >= start && reversal.date <= end)
        documents.push({
          ...row,
          id: reversal.id,
          entryId: reversal.id,
          kind: 'reversal',
          date: reversal.date,
          net: -row.net,
          tax: -row.tax,
          total: -row.total,
        });
    }
    const taxMovements =
      kind === 'tax'
        ? b.journal
            .filter(
              (j) =>
                j.date >= start &&
                j.date <= end &&
                j.lines.some((l) =>
                  b.accounts.some(
                    (a) => a.id === l.accountId && a.role === 'tax',
                  ),
                ),
            )
            .map((j) => {
              const original = j.reverses
                ? b.journal.find((x) => x.id === j.reverses)
                : j;
              const source =
                b.documents.find((d) => d.id === original?.sourceId) ??
                b.payments.find((p) => p.id === original?.sourceId);
              return {
                id: j.id,
                date: j.date,
                code:
                  j.taxCode ??
                  original?.taxCode ??
                  source?.taxCode ??
                  'Standard',
                amount: sum(
                  j.lines
                    .filter((l) =>
                      b.accounts.some(
                        (a) => a.id === l.accountId && a.role === 'tax',
                      ),
                    )
                    .map((l) => l.credit - l.debit),
                ),
              };
            })
        : [];
    return { ...base, documents, taxMovements };
  }
  if (kind === 'stockMovements')
    return {
      ...base,
      movements: b.stock.filter((m) => m.date >= start && m.date <= end),
    };
  if (kind === 'inventory')
    return {
      ...base,
      items: b.items
        .filter((i) => i.tracked)
        .map((i) => ({
          ...i,
          quantity: sum(
            b.stock
              .filter((m) => m.itemId === i.id && m.date <= end)
              .map((m) => m.quantity),
          ),
          value: sum(
            b.stock
              .filter((m) => m.itemId === i.id && m.date <= end)
              .map((m) => m.value),
          ),
        })),
      movements: b.stock.filter((m) => m.date >= start && m.date <= end),
    };
  if (kind !== 'dashboard') fail('Unknown report.');
  const cash = accounts
    .filter((a) => a.role === 'cash')
    .map((a) => ({ id: a.id, name: a.name, balance: balance(b, a.id, end) }));
  const todaySales = sum(
    b.documents
      .filter(
        (d) =>
          ['sale', 'daily', 'refund'].includes(d.kind) &&
          d.date === today &&
          d.status !== 'draft' &&
          !(reversals.get(d.journalId) <= today),
      )
      .map((d) => (d.kind === 'refund' ? -d.net : d.net)),
  );
  return {
    ...base,
    todaySales,
    cash,
    receivables: sum(aging('invoice').map((d) => d.balance)),
    payables: sum(aging('bill').map((d) => d.balance)),
    profit,
    sheet,
  };
}

export function paginateReport(report, query = {}) {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 50);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 200
  )
    fail('Invalid report pagination.');
  const offset = (page - 1) * limit;
  const slice = (rows) => rows.slice(offset, offset + limit);
  const result = { ...report };
  let rows;
  if (report.kind === 'tax') {
    rows = report.taxMovements;
    result.taxMovements = slice(rows);
    result.documents = slice(report.documents);
  } else if (report.kind === 'stockMovements') {
    rows = report.movements;
    result.movements = slice(rows);
  } else if (report.kind === 'ledger') {
    rows = report.account.lines;
    result.account = { ...report.account, lines: slice(rows) };
  } else {
    const key =
      report.kind === 'inventory'
        ? 'items'
        : report.kind === 'cash'
          ? 'movements'
          : ['receivables', 'payables', 'sales', 'tax'].includes(report.kind)
            ? 'documents'
            : 'accounts';
    if (Array.isArray(report[key])) {
      rows = report[key];
      result[key] = slice(rows);
    }
  }
  if (report.taxMovements) result.taxMovements = slice(report.taxMovements);
  if (report.movements && report.kind === 'inventory')
    result.movements = slice(report.movements);
  if (report.credits) result.credits = slice(report.credits);
  if (rows)
    result.pagination = {
      page,
      limit,
      total: rows.length,
      pages: Math.max(1, Math.ceil(rows.length / limit)),
    };
  return result;
}

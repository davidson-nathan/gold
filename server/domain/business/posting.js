import { randomUUID } from 'node:crypto';
import {
  account,
  balance,
  checkDate,
  date,
  fail,
  integer,
  line,
  priceLine,
  quantity,
  sum,
  text,
  validateLines,
} from './accounting.js';
import { validateFields } from './validation.js';

const id = () => randomUUID();
const role = (b, r) => account(b, r, [r]).id;
const scope = (kind) =>
  ({
    sale: 'sales',
    daily: 'daily',
    invoice: 'invoices',
    bill: 'bills',
    expense: 'bills',
    recurring: 'bills',
  })[kind];
const find = (list, key, label) => {
  const result = list.find((x) => x.id === key);
  if (!result) fail(`Choose an existing ${label}.`);
  return result;
};

export function journal(
  b,
  currency,
  day,
  sourceType,
  sourceId,
  description,
  lines,
  now,
  reverses = null,
) {
  checkDate(b, day);
  validateLines(b, lines);
  if (
    b.drawerCloses.some(
      (c) =>
        c.status === 'complete' &&
        day <= c.date &&
        lines.some((l) => l.accountId === c.accountId),
    )
  )
    fail('Reopen the cash drawer before posting to this date.', 409);
  if (
    b.reconciliations.some(
      (r) =>
        r.status === 'complete' &&
        day <= r.end &&
        lines.some((l) => l.accountId === r.accountId),
    )
  )
    fail(
      'Reopen the reconciliation before posting to this account and date.',
      409,
    );
  if (
    b.journal.some(
      (j) => j.sourceType === sourceType && j.sourceId === sourceId,
    )
  )
    fail('This event was already posted.', 409);
  const entry = {
    id: id(),
    number: b.journal.length + 1,
    date: day,
    currency,
    sourceType,
    sourceId,
    description,
    lines,
    reverses,
    createdAt: now,
  };
  b.journal.push(entry);
  return entry;
}

function stockBalance(b, itemId) {
  const moves = b.stock.filter((m) => m.itemId === itemId);
  return [sum(moves.map((m) => m.quantity)), sum(moves.map((m) => m.value))];
}

function roundedRatio(value, numerator, denominator) {
  const v = BigInt(value) * BigInt(numerator);
  const d = BigInt(denominator);
  const result = (v + d / 2n) / d;
  return integer(Number(result), 'stock value');
}

function addStock(b, itemId, qty, value, journalId, day, reason) {
  b.stock.push({
    id: id(),
    itemId,
    quantity: qty,
    value,
    journalId,
    date: day,
    reason,
  });
}

function stockPlan(b, lines, direction) {
  const planned = [];
  const local = new Map();
  for (const l of lines) {
    const item = b.items.find((i) => i.id === l.itemId);
    if (!item?.tracked) continue;
    if (!b.capabilities.includes('inventory')) fail('Inventory is disabled.');
    const [available, value] = local.get(item.id) ?? stockBalance(b, item.id);
    const qty = quantity(l.quantity);
    if (direction < 0 && qty > available)
      fail(`Insufficient stock for ${item.name}.`, 409);
    const cost =
      direction > 0
        ? l.net
        : qty === available
          ? value
          : roundedRatio(value, qty, available);
    const movement = {
      itemId: item.id,
      quantity: direction * qty,
      value: direction * cost,
    };
    planned.push(movement);
    local.set(item.id, [
      sum([available, movement.quantity]),
      sum([value, movement.value]),
    ]);
  }
  return planned;
}

function normalizeLines(b, raw, taxAllowed) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 200)
    fail('Add between 1 and 200 lines.');
  return raw.map((l) => {
    if (!l || typeof l !== 'object') fail('Invalid document line.');
    const item = l.itemId ? find(b.items, l.itemId, 'item') : null;
    if (item && !item.active) fail('Item is retired.');
    if (l.taxable && (!taxAllowed || !b.capabilities.includes('tax') || !b.tax))
      fail('Configure tax before using it.');
    return priceLine(
      {
        description: text(l.description || item?.name, 'line description'),
        itemId: item?.id ?? null,
        quantity: l.quantity ?? '1',
        unitPrice: l.unitPrice ?? item?.price,
        discount: l.discount ?? 0,
        taxable: Boolean(l.taxable),
      },
      l.taxable ? b.tax : null,
    );
  });
}

function documentTotals(lines) {
  const net = sum(lines.map((l) => l.net));
  const tax = sum(lines.map((l) => l.tax));
  const total = sum([net, tax]);
  integer(total, 'document total', 1);
  return { net, tax, total };
}

function tenderLines(b, tenders, total, adjustment = 0) {
  if (!Array.isArray(tenders) || !tenders.length || tenders.length > 20)
    fail('Add at least one payment method.');
  const result = tenders.map((t) => {
    const a = account(b, t.accountId, ['cash', 'bank', 'clearing']);
    const amount = integer(t.amount, 'tender amount', 1);
    const change = integer(t.change ?? 0, 'change');
    if ((change && a.role !== 'cash') || change >= amount)
      fail('Invalid cash change.');
    return { accountId: a.id, amount, change };
  });
  if (sum(result.map((t) => t.amount - t.change)) !== sum([total, adjustment]))
    fail('Tender totals do not match the document.');
  return result;
}

export function prepareDocument(b, input, existing = null) {
  const kind = input.kind;
  if (
    !['sale', 'daily', 'invoice', 'bill', 'expense', 'recurring'].includes(kind)
  )
    fail('Unknown document type.');
  const day = date(input.date);
  const contactId = input.contactId || null;
  if (contactId) find(b.contacts, contactId, 'contact');
  if (['invoice', 'bill', 'expense', 'recurring'].includes(kind) && !contactId)
    fail('Choose a customer or vendor.');
  const dueDate = input.dueDate ? date(input.dueDate) : day;
  if (dueDate < day) fail('Due date cannot precede the document date.');
  const streamId = ['sale', 'daily'].includes(kind)
    ? find(b.streams, input.streamId || 'main', 'sales stream').id
    : null;
  const fieldVersion = existing?.fieldVersion ?? b.fieldVersion;
  const fields = validateFields(
    b,
    scope(kind),
    input.fields ?? {},
    false,
    fieldVersion,
  );
  let lines;
  let adjustment = 0;
  let breakdown = null;
  if (kind === 'daily') {
    const gross = integer(input.breakdown?.gross, 'gross sales');
    const discounts = integer(input.breakdown?.discounts ?? 0, 'discounts');
    const returns = integer(input.breakdown?.returns ?? 0, 'returns');
    const tax = integer(input.breakdown?.tax ?? 0, 'tax');
    if (tax && (!b.capabilities.includes('tax') || !b.tax))
      fail('Configure tax before recording tax.');
    if (sum([discounts, returns]) > gross)
      fail('Discounts and returns exceed gross sales.');
    breakdown = { gross, discounts, returns, tax };
    lines = [
      {
        description: 'Daily sales',
        net: gross - discounts - returns,
        tax,
        total: sum([gross - discounts - returns, tax]),
        itemId: null,
      },
    ];
    adjustment = input.adjustment ?? 0;
    if (!Number.isSafeInteger(adjustment)) fail('Invalid cash adjustment.');
    if (adjustment) text(input.reason, 'cash adjustment reason', 500);
  } else {
    lines = normalizeLines(b, input.lines, ['sale', 'invoice'].includes(kind));
  }
  const totals = documentTotals(lines);
  const tenders = ['sale', 'daily'].includes(kind)
    ? tenderLines(b, input.tenders, totals.total, adjustment)
    : [];
  const accountId =
    kind === 'expense'
      ? account(b, input.accountId, ['cash', 'bank']).id
      : null;
  const category = ['expense', 'bill', 'recurring'].includes(kind)
    ? account(b, input.categoryId || 'expense')
    : null;
  if (category && category.type !== 'expense' && category.role !== 'inventory')
    fail('Choose an expense or inventory account.');
  const categoryId = category?.id ?? null;
  return {
    id: existing?.id ?? id(),
    kind,
    date: day,
    dueDate,
    contactId,
    streamId,
    fields: structuredClone(fields),
    fieldVersion,
    taxCode: b.tax?.code ?? 'Standard',
    lines,
    ...totals,
    tenders,
    adjustment,
    breakdown,
    reason: input.reason || '',
    reference:
      typeof input.reference === 'string' ? input.reference.slice(0, 120) : '',
    accountId,
    categoryId,
    status: 'draft',
    revision: (existing?.revision ?? 0) + 1,
    number: null,
    journalId: null,
  };
}

export function postDocument(b, doc, currency, now) {
  if (doc.kind === 'recurring')
    fail('Recurring templates must be reviewed as a new bill or expense.');
  checkDate(b, doc.date);
  if (doc.kind === 'daily' && b.capabilities.includes('inventory'))
    fail('Use itemized sales for inventory-tracked books.');
  if (['sale', 'daily'].includes(doc.kind)) {
    const other = b.documents.filter(
      (d) =>
        d.id !== doc.id &&
        d.status === 'posted' &&
        d.date === doc.date &&
        d.streamId === doc.streamId,
    );
    if (other.some((d) => d.kind === 'daily' || doc.kind === 'daily'))
      fail(
        'This stream and date already have overlapping sales coverage.',
        409,
      );
  }
  const lines = [];
  const add = (a, v) => {
    if (v) lines.push(line(a, v));
  };
  if (['sale', 'daily'].includes(doc.kind)) {
    doc.tenders.forEach((t) => add(t.accountId, t.amount - t.change));
    add(role(b, 'variance'), -doc.adjustment);
  } else if (doc.kind === 'invoice') add(role(b, 'receivable'), doc.total);
  else if (doc.kind === 'bill') add(role(b, 'payable'), -doc.total);
  else if (doc.kind === 'expense') add(doc.accountId, -doc.total);
  if (['sale', 'daily', 'invoice'].includes(doc.kind)) {
    add(role(b, doc.opening ? 'opening' : 'revenue'), -doc.net);
    add(role(b, 'tax'), -doc.tax);
  } else {
    add(doc.opening ? role(b, 'opening') : doc.categoryId, doc.net);
    add(role(b, 'tax'), doc.tax);
  }
  const movements =
    doc.kind === 'daily'
      ? []
      : stockPlan(
          b,
          doc.lines,
          ['bill', 'expense'].includes(doc.kind) ? 1 : -1,
        );
  for (const m of movements) {
    if (b.stock.some((s) => s.itemId === m.itemId && s.date > doc.date))
      fail('Stock movements must be posted in date order.', 409);
  }
  if (movements.length) {
    if (
      ['bill', 'expense'].includes(doc.kind) &&
      doc.categoryId !== role(b, 'inventory')
    )
      fail('Tracked purchases must use the inventory account.');
    if (['sale', 'invoice'].includes(doc.kind)) {
      const cost = -sum(movements.map((m) => m.value));
      add(role(b, 'cogs'), cost);
      add(role(b, 'inventory'), -cost);
    }
  } else if (doc.categoryId === role(b, 'inventory'))
    fail('Inventory purchases require tracked items.');
  const entry = journal(
    b,
    currency,
    doc.date,
    'document',
    doc.id,
    `${doc.kind} ${doc.reference}`,
    lines,
    now,
  );
  movements.forEach((m) =>
    addStock(b, m.itemId, m.quantity, m.value, entry.id, doc.date, doc.kind),
  );
  doc.status = 'posted';
  doc.journalId = entry.id;
  doc.number =
    b.documents.filter((d) => d.kind === doc.kind && d.number !== null).length +
    1;
  return doc;
}

export function reverseEntry(b, entryId, day, reason, currency, now) {
  const original = find(b.journal, entryId, 'journal entry');
  if (original.reverses || b.journal.some((j) => j.reverses === entryId))
    fail('Entry already reversed or is a reversal.', 409);
  if (day < original.date) fail('Reversal cannot precede the original.');
  text(reason, 'reversal reason', 500);
  const moves = b.stock.filter((m) => m.journalId === entryId);
  for (const m of moves) {
    if (b.stock.some((s) => s.itemId === m.itemId && s.date > day))
      fail('Reverse stock in date order.', 409);
    const [qty, value] = stockBalance(b, m.itemId);
    if (
      sum([qty, -m.quantity]) < 0 ||
      sum([value, -m.value]) < 0 ||
      (qty === m.quantity && value !== m.value)
    )
      fail('Stock has changed. Review inventory before reversing.', 409);
  }
  const entry = journal(
    b,
    currency,
    day,
    'reversal',
    entryId,
    reason,
    original.lines.map((l) => ({
      accountId: l.accountId,
      debit: l.credit,
      credit: l.debit,
    })),
    now,
    entryId,
  );
  moves.forEach((m) =>
    addStock(b, m.itemId, -m.quantity, -m.value, entry.id, day, reason),
  );
  return entry;
}

export function outstanding(b, doc, through = '9999-12-31') {
  const allocated = b.allocations.filter(
    (a) =>
      a.documentId === doc.id &&
      a.date <= through &&
      (!a.reversedAt || a.reversedAt > through),
  );
  return sum([doc.total, -sum(allocated.map((a) => a.amount))]);
}

export function recordPayment(b, input, currency, now) {
  const kind = input.kind;
  if (!['invoice', 'bill'].includes(kind))
    fail('Choose invoice or bill payment.');
  const contactId = find(b.contacts, input.contactId, 'contact').id;
  const day = date(input.date);
  const amount = integer(input.amount, 'payment amount', 1);
  const a = account(b, input.accountId, ['cash', 'bank', 'clearing']);
  const p = {
    id: id(),
    kind,
    contactId,
    date: day,
    amount,
    accountId: a.id,
    journalId: null,
    reversedAt: null,
  };
  const allocations = input.allocations ?? [];
  if (!Array.isArray(allocations) || allocations.length > 200)
    fail('Invalid allocations.');
  const seen = new Set();
  let total = 0;
  for (const allocation of allocations) {
    const d = find(b.documents, allocation.documentId, 'document');
    const value = integer(allocation.amount, 'allocation', 1);
    if (
      seen.has(d.id) ||
      d.kind !== kind ||
      d.contactId !== contactId ||
      d.status !== 'posted' ||
      d.date > day ||
      value > outstanding(b, d, day)
    )
      fail('Invalid or excessive payment allocation.');
    seen.add(d.id);
    total = sum([total, value]);
  }
  if (total > amount) fail('Allocations exceed payment.');
  const control = role(b, kind === 'invoice' ? 'receivable' : 'payable');
  // Unallocated customer/vendor amounts remain in the control account as credits.
  const signed = kind === 'invoice' ? amount : -amount;
  const entry = journal(
    b,
    currency,
    day,
    'payment',
    p.id,
    `${kind} payment`,
    [line(a.id, signed), line(control, -signed)],
    now,
  );
  p.journalId = entry.id;
  b.payments.push(p);
  allocations.forEach((a) =>
    b.allocations.push({
      id: id(),
      paymentId: p.id,
      documentId: a.documentId,
      amount: a.amount,
      date: day,
      reversedAt: null,
    }),
  );
  return p;
}

export function allocatePayment(b, input) {
  const p = find(b.payments, input.paymentId, 'payment');
  const d = find(b.documents, input.documentId, 'document');
  const day = date(input.date);
  checkDate(b, day);
  const amount = integer(input.amount, 'allocation', 1);
  if (
    p.reversedAt ||
    d.status !== 'posted' ||
    p.kind !== d.kind ||
    p.contactId !== d.contactId ||
    day < p.date ||
    day < d.date ||
    amount > outstanding(b, d, day) ||
    sum([
      ...b.allocations
        .filter((a) => a.paymentId === p.id && !a.reversedAt)
        .map((a) => a.amount),
      amount,
    ]) > p.amount
  )
    fail('Invalid allocation.');
  b.allocations.push({
    id: id(),
    paymentId: p.id,
    documentId: d.id,
    amount,
    date: day,
    reversedAt: null,
  });
  return d;
}

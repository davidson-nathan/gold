import {
  account,
  date,
  fail,
  integer,
  priceLine,
  sum,
  text,
  validateLines,
} from './accounting.js';
import {
  BUSINESS_TEMPLATES,
  CAPABILITIES,
  FIELD_SCOPES,
  FIELD_TYPES,
} from './templates.js';

const TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'];
const COLLECTIONS = [
  'fields',
  'accounts',
  'contacts',
  'items',
  'streams',
  'documents',
  'payments',
  'allocations',
  'journal',
  'stock',
  'reconciliations',
  'locks',
  'audit',
  'requests',
  'drawerCloses',
];
const ROLES = [
  'cash',
  'bank',
  'clearing',
  'receivable',
  'inventory',
  'payable',
  'tax',
  'equity',
  'opening',
  'revenue',
  'cogs',
  'expense',
  'fees',
  'variance',
];

function unique(items, key) {
  const values = new Set();
  for (const item of items) {
    if (!item || typeof item !== 'object') fail('Invalid business record.');
    const value = text(item[key], key, 160);
    if (values.has(value)) fail(`Duplicate ${key}.`);
    values.add(value);
  }
}

export function validateFieldDefinition(field) {
  text(field.id, 'field ID', 80);
  text(field.label, 'field label', 80);
  if (
    !FIELD_SCOPES.includes(field.scope) ||
    !FIELD_TYPES.includes(field.type) ||
    typeof field.retired !== 'boolean' ||
    typeof field.required !== 'boolean'
  )
    fail('Invalid custom field definition.');
  if (field.type === 'select') {
    if (
      !Array.isArray(field.options) ||
      !field.options.length ||
      field.options.length > 50
    )
      fail('Select fields need options.');
    unique(field.options, 'id');
    field.options.forEach((option) => text(option.label, 'option label', 80));
  }
}

export function validateFields(
  business,
  scope,
  values = {},
  historical = false,
  version = business.fieldVersion,
) {
  if (!values || typeof values !== 'object' || Array.isArray(values))
    fail('Invalid custom fields.');
  const definitions =
    business.fieldHistory?.find((h) => h.version === version)?.fields ??
    business.fields;
  for (const [id, value] of Object.entries(values)) {
    const field = definitions.find(
      (f) => f.id === id && f.scope === scope && (historical || !f.retired),
    );
    if (!field) fail('Unknown or retired custom field.');
    if (field.type === 'text') text(value, field.label, 500);
    if (field.type === 'integer' && !Number.isSafeInteger(value))
      fail('Invalid integer field.');
    if (
      field.type === 'decimal' &&
      (typeof value !== 'string' || !/^-?\d{1,9}(?:\.\d{1,4})?$/.test(value))
    )
      fail('Invalid decimal field.');
    if (field.type === 'date') date(value);
    if (field.type === 'boolean' && typeof value !== 'boolean')
      fail('Invalid boolean field.');
    if (
      field.type === 'select' &&
      !field.options.some(
        (option) => option.id === value && (historical || !option.retired),
      )
    )
      fail('Invalid select option.');
  }
  if (!historical)
    for (const field of definitions.filter(
      (f) => f.scope === scope && !f.retired && f.required,
    )) {
      if (!Object.hasOwn(values, field.id)) fail(`Complete ${field.label}.`);
    }
  return values;
}

export function validateBusiness(b, settings) {
  const type = settings?.bookType ?? 'personal';
  if (type === 'personal') {
    if (b !== null && b !== undefined)
      fail('Personal books cannot contain business data.');
    return;
  }
  if (type !== 'business' || !b || b.version !== 1)
    fail('Invalid business book.');
  text(b.name, 'business name', 60);
  if (b.typeName !== undefined) text(b.typeName, 'business type name', 60);
  date(b.openingDate);
  if (
    !BUSINESS_TEMPLATES.some((t) => t.id === b.templateId) ||
    b.templateVersion !== 1 ||
    !/^\d{2}-\d{2}$/.test(b.financialYearStart) ||
    !Array.isArray(b.capabilities) ||
    b.capabilities.some((c) => !CAPABILITIES.includes(c)) ||
    typeof b.setupComplete !== 'boolean'
  )
    fail('Invalid business settings.');
  date(`2000-${b.financialYearStart}`);
  if (
    b.tax &&
    (typeof b.tax.inclusive !== 'boolean' ||
      integer(b.tax.basisPoints, 'tax rate') > 10000)
  )
    fail('Invalid tax configuration.');
  for (const key of COLLECTIONS) {
    if (!Array.isArray(b[key])) fail(`Invalid ${key} collection.`);
    unique(b[key], 'id');
  }
  b.fields.forEach(validateFieldDefinition);
  if (
    !Array.isArray(b.fieldHistory) ||
    !b.fieldHistory.some((h) => h.version === b.fieldVersion)
  )
    fail('Invalid field history.');
  for (const h of b.fieldHistory) {
    integer(h.version, 'field version', 1);
    if (!Array.isArray(h.fields)) fail('Invalid field history.');
    h.fields.forEach(validateFieldDefinition);
  }
  unique(b.accounts, 'code');
  for (const a of b.accounts) {
    text(a.name, 'account name');
    text(a.code, 'account code', 30);
    if (
      !TYPES.includes(a.type) ||
      typeof a.active !== 'boolean' ||
      (a.role && !ROLES.includes(a.role))
    )
      fail('Invalid chart account.');
    const seen = new Set([a.id]);
    let parent = a.parentId;
    while (parent) {
      if (seen.has(parent)) fail('Account hierarchy contains a cycle.');
      seen.add(parent);
      const p = b.accounts.find((x) => x.id === parent);
      if (!p || p.type !== a.type) fail('Invalid parent account.');
      parent = p.parentId;
    }
  }
  const journalById = new Map(b.journal.map((j) => [j.id, j]));
  const contacts = new Map(b.contacts.map((c) => [c.id, c]));
  const items = new Map(b.items.map((i) => [i.id, i]));
  const payments = new Map(b.payments.map((p) => [p.id, p]));
  for (const c of b.contacts) {
    text(c.name, 'contact name');
    if (
      !['customer', 'vendor', 'both'].includes(c.kind) ||
      typeof c.active !== 'boolean'
    )
      fail('Invalid contact.');
    validateFields(b, 'contacts', c.fields ?? {}, true, c.fieldVersion);
  }
  for (const i of b.items) {
    text(i.name, 'item name');
    integer(i.price, 'item price');
    if (typeof i.tracked !== 'boolean' || typeof i.active !== 'boolean')
      fail('Invalid item.');
    validateFields(b, 'items', i.fields ?? {}, true, i.fieldVersion);
  }
  const sources = new Set();
  const reversed = new Set();
  for (const [index, j] of b.journal.entries()) {
    date(j.date);
    if (
      j.number !== index + 1 ||
      j.currency !== settings.currency ||
      j.date < b.openingDate
    )
      fail('Invalid journal identity or date.');
    if (
      ![
        'document',
        'payment',
        'reversal',
        'opening',
        'openingStock',
        'transfer',
        'owner',
        'settlement',
        'adjustment',
        'taxRemittance',
        'stockCount',
        'drawerClose',
        'drawerTransfer',
      ].includes(j.sourceType)
    )
      fail('Unknown journal source.');
    text(j.sourceType, 'source type');
    text(j.sourceId, 'source ID');
    const key = `${j.sourceType}:${j.sourceId}`;
    if (sources.has(key)) fail('Duplicate journal source.');
    sources.add(key);
    validateLines(b, j.lines, { historical: true });
    if (j.reverses) {
      const original = journalById.get(j.reverses);
      if (
        !original ||
        original.number >= j.number ||
        original.reverses ||
        reversed.has(original.id) ||
        JSON.stringify(j.lines) !==
          JSON.stringify(
            original.lines.map((l) => ({
              accountId: l.accountId,
              debit: l.credit,
              credit: l.debit,
            })),
          )
      )
        fail('Invalid reversal.');
      reversed.add(original.id);
    }
  }
  const docs = new Map(b.documents.map((d) => [d.id, d]));
  for (const d of b.documents) {
    date(d.date);
    if (
      ![
        'sale',
        'daily',
        'invoice',
        'bill',
        'expense',
        'recurring',
        'refund',
      ].includes(d.kind) ||
      !['draft', 'posted', 'reversed'].includes(d.status)
    )
      fail('Invalid document.');
    if (d.contactId && !contacts.has(d.contactId))
      fail('Missing document contact.');
    if (
      d.status !== 'draft' &&
      (journalById.get(d.journalId)?.sourceId !== d.id ||
        journalById.get(d.journalId)?.sourceType !== 'document')
    )
      fail('Missing document journal.');
    if (d.status === 'reversed' && !reversed.has(d.journalId))
      fail('Missing document reversal.');
    integer(d.total);
    integer(d.tax);
    integer(d.net);
    if (sum([d.net, d.tax]) !== d.total) fail('Invalid document totals.');
    if (!['daily', 'refund'].includes(d.kind)) {
      if (!Array.isArray(d.lines) || !d.lines.length)
        fail('Invalid document lines.');
      for (const l of d.lines) {
        const calculated = priceLine(
          l,
          l.taxRate
            ? { basisPoints: l.taxRate, inclusive: l.taxInclusive }
            : null,
        );
        if (
          calculated.net !== l.net ||
          calculated.tax !== l.tax ||
          calculated.total !== l.total
        )
          fail('Invalid document line totals.');
        if (l.itemId && !items.has(l.itemId)) fail('Missing document item.');
      }
      if (
        sum(d.lines.map((l) => l.net)) !== d.net ||
        sum(d.lines.map((l) => l.tax)) !== d.tax
      )
        fail('Document lines do not agree with totals.');
    }
    validateFields(
      b,
      d.kind === 'sale'
        ? 'sales'
        : d.kind === 'daily'
          ? 'daily'
          : d.kind === 'invoice'
            ? 'invoices'
            : d.kind === 'refund'
              ? 'sales'
              : 'bills',
      d.fields ?? {},
      true,
      d.fieldVersion,
    );
  }
  for (const p of b.payments) {
    date(p.date);
    integer(p.amount, 'payment', 1);
    if (
      journalById.get(p.journalId)?.sourceId !== p.id ||
      journalById.get(p.journalId)?.sourceType !== 'payment'
    )
      fail('Missing payment journal.');
  }
  const allocated = new Map();
  for (const a of b.allocations) {
    const d = docs.get(a.documentId);
    const p = payments.get(a.paymentId);
    if (
      !d ||
      !p ||
      !['invoice', 'bill'].includes(d.kind) ||
      p.contactId !== d.contactId ||
      p.kind !== d.kind
    )
      fail('Invalid payment allocation.');
    integer(a.amount, 'allocation', 1);
    allocated.set(p.id, sum([allocated.get(p.id) ?? 0, a.amount]));
    if (allocated.get(p.id) > p.amount) fail('Payment is overallocated.');
  }
  for (const m of b.stock) {
    if (!items.has(m.itemId) || !journalById.has(m.journalId))
      fail('Invalid stock movement.');
    date(m.date);
    if (
      !Number.isSafeInteger(m.quantity) ||
      !Number.isSafeInteger(m.value) ||
      !m.quantity ||
      (Math.sign(m.quantity) !== Math.sign(m.value) && m.value !== 0)
    )
      fail('Invalid stock value.');
  }
  const stock = new Map();
  for (const m of b.stock) {
    const previous = stock.get(m.itemId) ?? [0, 0];
    const next = [sum([previous[0], m.quantity]), sum([previous[1], m.value])];
    if (next.some((v) => v < 0) || (!next[0] && next[1]))
      fail('Stock movements do not reconcile.');
    stock.set(m.itemId, next);
  }
  const inventory = b.accounts.find((a) => a.role === 'inventory');
  if (inventory) {
    const ledger = sum(
      b.journal.flatMap((j) =>
        j.lines
          .filter((l) => l.accountId === inventory.id)
          .map((l) => l.debit - l.credit),
      ),
    );
    if (ledger !== sum(b.stock.map((m) => m.value)))
      fail('Inventory does not reconcile to the journal.');
  }
  for (const [kind, role, sign] of [
    ['invoice', 'receivable', 1],
    ['bill', 'payable', -1],
  ]) {
    const control = b.accounts.find((a) => a.role === role);
    if (!control) fail('Missing control account.');
    const ledger = sum(
      b.journal.flatMap((j) =>
        j.lines
          .filter((l) => l.accountId === control.id)
          .map((l) => l.debit - l.credit),
      ),
    );
    const documents = sum(
      b.documents
        .filter((d) => d.kind === kind && d.status === 'posted')
        .map((d) => d.total),
    );
    const paid = sum(
      b.payments
        .filter((p) => p.kind === kind && !p.reversedAt)
        .map((p) => p.amount),
    );
    if (ledger !== sign * sum([documents, -paid]))
      fail('Control account does not reconcile to its documents.');
  }
  for (const d of b.documents.filter((x) =>
    ['invoice', 'bill'].includes(x.kind),
  )) {
    const allocations = b.allocations.filter((a) => a.documentId === d.id);
    const dates = [
      ...new Set(
        allocations.flatMap((a) => [a.date, a.reversedAt].filter(Boolean)),
      ),
    ];
    for (const day of dates) {
      const total = sum(
        allocations
          .filter((a) => a.date <= day && (!a.reversedAt || a.reversedAt > day))
          .map((a) => a.amount),
      );
      if (total > d.total) fail('Document is overallocated.');
    }
  }
  const used = new Set();
  for (const r of b.reconciliations.filter((r) => r.status === 'complete')) {
    account(b, r.accountId, ['cash', 'bank', 'clearing']);
    for (const key of r.lines) {
      if (used.has(key)) fail('A journal line was reconciled twice.');
      used.add(key);
    }
  }
}

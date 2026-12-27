import { createHash, randomUUID } from 'node:crypto';
import { addDays, addMonths } from '../../domain/dates.js';
import { balance } from '../../domain/business/accounting.js';
import {
  account,
  checkDate,
  date,
  fail,
  integer,
  line,
  quantity,
  sum,
  text,
} from '../../domain/business/accounting.js';
import {
  allocatePayment,
  journal,
  outstanding,
  postDocument,
  prepareDocument,
  recordPayment,
  reverseEntry,
} from '../../domain/business/posting.js';
import {
  CAPABILITIES,
  businessTemplate,
} from '../../domain/business/templates.js';
import {
  validateBusiness,
  validateFieldDefinition,
  validateFields,
} from '../../domain/business/validation.js';

const id = () => randomUUID();
const get = (list, key, label) => {
  const value = list.find((x) => x.id === key);
  if (!value) fail(`Choose an existing ${label}.`);
  return value;
};
const role = (b, r) => account(b, r, [r]).id;

function saveReference(b, collection, input) {
  if (!['accounts', 'contacts', 'items', 'streams'].includes(collection))
    fail('Unknown reference collection.');
  const list = b[collection];
  const previous = input.id ? get(list, input.id, collection) : null;
  let next;
  if (collection === 'accounts') {
    const types = ['asset', 'liability', 'equity', 'revenue', 'expense'];
    if (!types.includes(input.type)) fail('Invalid account type.');
    if (
      previous &&
      previous.type !== input.type &&
      b.journal.some((j) => j.lines.some((l) => l.accountId === previous.id))
    )
      fail('An account with activity cannot change type.', 409);
    if (previous?.role && previous.type !== input.type)
      fail('Control account types cannot change.');
    if (
      previous &&
      !previous.role &&
      input.role &&
      b.journal.some((j) => j.lines.some((l) => l.accountId === previous.id))
    )
      fail('An account with activity cannot change financial role.', 409);
    const code = text(input.code, 'account code', 30);
    if (list.some((a) => a.id !== previous?.id && a.code === code))
      fail('Account code already exists.');
    next = {
      id: previous?.id ?? id(),
      code,
      name: text(input.name, 'account name'),
      type: input.type,
      role:
        previous?.role ||
        (['cash', 'bank', 'clearing'].includes(input.role) ? input.role : null),
      parentId: input.parentId || null,
      active: input.active !== false,
    };
    if (
      next.role &&
      !['cash', 'bank', 'clearing'].includes(next.role) &&
      !next.active
    )
      fail('Control accounts cannot be retired.');
    if (
      ['cash', 'bank', 'clearing'].includes(next.role) &&
      next.type !== 'asset'
    )
      fail('Financial accounts must be assets.');
  } else if (collection === 'contacts') {
    next = {
      id: previous?.id ?? id(),
      name: text(input.name, 'contact name'),
      kind: ['customer', 'vendor', 'both'].includes(input.kind)
        ? input.kind
        : 'both',
      active: input.active !== false,
    };
  } else if (collection === 'streams') {
    next = {
      id: previous?.id ?? id(),
      name: text(input.name, 'stream name'),
      active: input.active !== false,
    };
  } else if (collection === 'items') {
    if (input.tracked && !b.capabilities.includes('inventory'))
      fail('Enable inventory first.');
    if (
      previous &&
      previous.tracked !== Boolean(input.tracked) &&
      b.stock.some((m) => m.itemId === previous.id)
    )
      fail('An item with stock movements cannot change tracking.', 409);
    next = {
      id: previous?.id ?? id(),
      name: text(input.name, 'item name'),
      sku: typeof input.sku === 'string' ? input.sku.slice(0, 80) : '',
      price: integer(input.price ?? 0, 'selling price'),
      tracked: Boolean(input.tracked),
      active: input.active !== false,
    };
  } else fail('Unknown reference collection.');
  if (['contacts', 'items'].includes(collection)) {
    next.fields = structuredClone(
      validateFields(b, collection, input.fields ?? previous?.fields ?? {}),
    );
    next.fieldVersion = b.fieldVersion;
  }
  if (previous) Object.assign(previous, next);
  else list.push(next);
  return next;
}

function apply(b, settings, action, input, now) {
  const currency = settings.currency;
  if (action === 'reference') return saveReference(b, input.collection, input);
  if (action === 'settings') {
    if (input.name !== undefined)
      b.name = text(input.name, 'business name', 60);
    if (input.typeName !== undefined)
      b.typeName = text(input.typeName, 'business type name', 60);
    if (input.financialYearStart !== undefined) {
      date(`2000-${input.financialYearStart}`);
      b.financialYearStart = input.financialYearStart;
    }
    if (
      input.openingDate !== undefined &&
      input.openingDate !== b.openingDate
    ) {
      if (b.journal.length)
        fail('Opening date cannot change after posting.', 409);
      b.openingDate = date(input.openingDate);
    }
    if (input.templateId !== undefined) {
      if (!businessTemplate(input.templateId)) fail('Unknown template.');
      b.templateId = input.templateId;
      b.templateVersion = businessTemplate(input.templateId).version;
      if (input.applyTemplateDefaults) {
        const template = businessTemplate(input.templateId);
        b.capabilities = [
          ...new Set([...b.capabilities, ...template.capabilities]),
        ];
        if (
          input.templateFieldIds !== undefined &&
          (!Array.isArray(input.templateFieldIds) ||
            input.templateFieldIds.some(
              (key) => !template.fields.some((f) => f.key === key),
            ))
        )
          fail('Invalid template fields.');
        const additions = template.fields.filter(
          (f) =>
            !b.fields.some((old) => old.id === f.key) &&
            (input.templateFieldIds === undefined ||
              input.templateFieldIds.includes(f.key)),
        );
        if (additions.length) {
          b.fieldVersion++;
          b.fields.push(
            ...additions.map((f) => ({
              ...f,
              id: f.key,
              version: b.fieldVersion,
              retired: false,
              required: false,
            })),
          );
          b.fieldHistory.push({
            version: b.fieldVersion,
            fields: structuredClone(b.fields),
          });
        }
      }
    }
    if (input.capabilities !== undefined) {
      if (
        !Array.isArray(input.capabilities) ||
        input.capabilities.some((c) => !CAPABILITIES.includes(c))
      )
        fail('Invalid capabilities.');
      if (!input.capabilities.includes('inventory') && b.stock.length)
        fail('Inventory has activity and cannot be disabled.');
      b.capabilities = [...new Set(input.capabilities)];
    }
    if (input.tax !== undefined) {
      if (
        input.tax !== null &&
        (typeof input.tax.inclusive !== 'boolean' ||
          integer(input.tax.basisPoints, 'tax rate') > 10000)
      )
        fail('Invalid tax configuration.');
      b.tax = input.tax
        ? {
            ...input.tax,
            code: text(input.tax.code || 'Standard', 'tax code', 40),
          }
        : null;
    }
    return { id: 'settings' };
  }
  if (action === 'field') {
    const previous = input.id ? get(b.fields, input.id, 'field') : null;
    if (
      previous &&
      (input.type !== previous.type || input.scope !== previous.scope)
    )
      fail('Create a new field to change its type or scope.');
    const next = {
      ...previous,
      id: previous?.id ?? id(),
      label: text(input.label, 'field label', 80),
      type: input.type,
      scope: input.scope,
      required: Boolean(input.required),
      retired: Boolean(input.retired),
      ...(input.type === 'select' ? { options: input.options } : {}),
    };
    if (previous && previous.type === 'select') {
      for (const option of previous.options)
        if (!next.options?.some((o) => o.id === option.id))
          fail('Retire or retain existing options.');
    }
    validateFieldDefinition(next);
    b.fieldVersion += 1;
    next.version = b.fieldVersion;
    if (previous) Object.assign(previous, next);
    else b.fields.push(next);
    b.fieldHistory.push({
      version: b.fieldVersion,
      fields: structuredClone(b.fields),
    });
    return next;
  }
  if (action === 'opening') {
    if (b.setupComplete) fail('Opening setup is complete.', 409);
    if (!Array.isArray(input.lines) || !input.lines.length)
      fail('Add opening balances.');
    const lines = input.lines.map((l) => {
      const a = account(b, l.accountId, ['cash', 'bank', 'clearing', 'equity']);
      if (!Number.isSafeInteger(l.amount) || !l.amount)
        fail('Enter a nonzero signed opening balance.');
      return line(a.id, l.amount);
    });
    const offset = -sum(input.lines.map((l) => l.amount));
    if (offset) lines.push(line(role(b, 'opening'), offset));
    return journal(
      b,
      currency,
      b.openingDate,
      'opening',
      id(),
      'Opening balances',
      lines,
      now,
    );
  }
  if (action === 'openingDocument') {
    if (b.setupComplete || !['invoice', 'bill'].includes(input.kind))
      fail('Opening documents are unavailable.');
    const doc = prepareDocument(b, {
      ...input,
      date: b.openingDate,
      lines: input.lines,
      categoryId: 'expense',
    });
    if (
      doc.tax ||
      doc.lines.some((l) => b.items.find((i) => i.id === l.itemId)?.tracked)
    )
      fail('Use a stock opening for tracked goods.');
    doc.opening = true;
    b.documents.push(doc);
    return postDocument(b, doc, currency, now);
  }
  if (action === 'openingStock') {
    if (b.setupComplete || !b.capabilities.includes('inventory'))
      fail('Opening stock is unavailable.');
    const item = get(b.items, input.itemId, 'item');
    if (!item.tracked) fail('Choose a tracked item.');
    const qty = quantity(input.quantity);
    const value = integer(input.value, 'stock value', 1);
    const entry = journal(
      b,
      currency,
      b.openingDate,
      'openingStock',
      id(),
      'Opening stock',
      [line(role(b, 'inventory'), value), line(role(b, 'opening'), -value)],
      now,
    );
    b.stock.push({
      id: id(),
      itemId: item.id,
      quantity: qty,
      value,
      journalId: entry.id,
      date: b.openingDate,
      reason: 'Opening stock',
    });
    return entry;
  }
  if (action === 'finishSetup') {
    b.setupComplete = true;
    return { id: 'setup' };
  }
  if (!b.setupComplete)
    fail('Complete opening setup before posting activity.', 409);
  if (action === 'draft' || action === 'post') {
    const previous = input.id ? get(b.documents, input.id, 'draft') : null;
    if (
      previous &&
      (previous.status !== 'draft' || input.revision !== previous.revision)
    )
      fail('Draft changed. Reload before saving.', 409);
    const doc = prepareDocument(b, input, previous);
    if (previous) Object.assign(previous, doc);
    else b.documents.push(doc);
    const saved = previous ?? doc;
    if (action === 'post') postDocument(b, saved, currency, now);
    return saved;
  }
  if (action === 'replaceCoverage') {
    const original = get(b.documents, input.documentId, 'sales coverage');
    if (
      !['sale', 'daily'].includes(original.kind) ||
      original.status !== 'posted'
    )
      fail('Choose posted sales coverage.');
    const reason = text(input.reason, 'correction reason', 500);
    const coverage = b.documents.filter(
      (d) =>
        ['sale', 'daily'].includes(d.kind) &&
        d.status === 'posted' &&
        d.date === original.date &&
        d.streamId === original.streamId,
    );
    if (
      !Array.isArray(input.replacements) ||
      !input.replacements.length ||
      input.replacements.length > 200
    )
      fail('Add replacement sales.');
    if (
      coverage.some((d) =>
        b.documents.some(
          (r) => r.sourceDocumentId === d.id && r.status === 'posted',
        ),
      )
    )
      fail('Reverse linked refunds before replacing coverage.', 409);
    const correctionId = id();
    for (const doc of coverage) {
      reverseEntry(b, doc.journalId, original.date, reason, currency, now);
      doc.status = 'reversed';
      doc.correctionId = correctionId;
    }
    const replacements = [];
    for (const raw of input.replacements) {
      if (!['sale', 'daily'].includes(raw.kind))
        fail('Invalid replacement type.');
      const doc = prepareDocument(b, {
        ...raw,
        date: original.date,
        streamId: original.streamId,
      });
      doc.correctionId = correctionId;
      b.documents.push(doc);
      postDocument(b, doc, currency, now);
      replacements.push(doc.id);
    }
    return {
      id: correctionId,
      originals: coverage.map((d) => d.id),
      replacements,
    };
  }
  if (action === 'refund') {
    const original = get(b.documents, input.documentId, 'sale');
    if (
      !['sale', 'daily'].includes(original.kind) ||
      original.status !== 'posted'
    )
      fail('Choose a posted sale.');
    const day = date(input.date);
    if (day < original.date) fail('Refund cannot precede the sale.');
    const amount = integer(input.amount, 'refund', 1);
    const prior = b.documents.filter(
      (d) =>
        d.kind === 'refund' &&
        d.sourceDocumentId === original.id &&
        d.status === 'posted',
    );
    const refunded = sum(prior.map((d) => d.total));
    if (sum([refunded, amount]) > original.total)
      fail('Refund exceeds the remaining sale.');
    const tax =
      refunded + amount === original.total
        ? original.tax - sum(prior.map((d) => d.tax))
        : Number(
            (BigInt(original.tax) * BigInt(amount) +
              BigInt(original.total) / 2n) /
              BigInt(original.total),
          );
    const net = amount - tax;
    const target = account(b, input.accountId, ['cash', 'bank', 'clearing']);
    const reason = text(input.reason, 'refund reason', 500);
    const lines = [
      ...(net ? [line(role(b, 'revenue'), net)] : []),
      ...(tax ? [line(role(b, 'tax'), tax)] : []),
      line(target.id, -amount),
    ];
    const doc = {
      id: id(),
      kind: 'refund',
      date: day,
      dueDate: day,
      contactId: original.contactId,
      streamId: original.streamId,
      sourceDocumentId: original.id,
      taxCode: original.taxCode ?? 'Standard',
      status: 'posted',
      net,
      tax,
      total: amount,
      fields: {},
      lines: [],
      tenders: [],
      reference: reason,
      number: b.documents.filter((d) => d.kind === 'refund').length + 1,
    };
    const entry = journal(
      b,
      currency,
      day,
      'document',
      doc.id,
      reason,
      lines,
      now,
    );
    doc.journalId = entry.id;
    b.documents.push(doc);
    return doc;
  }
  if (action === 'credit') {
    const doc = get(b.documents, input.documentId, 'document');
    if (!['invoice', 'bill'].includes(doc.kind) || doc.status !== 'posted')
      fail('Choose an issued invoice or bill.');
    if (doc.lines.some((l) => b.items.find((i) => i.id === l.itemId)?.tracked))
      fail('Reverse the tracked document and review stock before replacement.');
    const day = date(input.date);
    if (day < doc.date) fail('Credit cannot precede the document.');
    const amount = integer(input.amount, 'credit', 1);
    const prior = b.payments.filter(
      (p) => p.creditFor === doc.id && !p.reversedAt,
    );
    const used = sum(prior.map((p) => p.amount));
    if (sum([used, amount]) > doc.total) fail('Credit exceeds the document.');
    const tax =
      used + amount === doc.total
        ? doc.tax - sum(prior.map((p) => p.tax))
        : Number(
            (BigInt(doc.tax) * BigInt(amount) + BigInt(doc.total) / 2n) /
              BigInt(doc.total),
          );
    const net = amount - tax;
    const p = {
      id: id(),
      kind: doc.kind,
      contactId: doc.contactId,
      date: day,
      amount,
      tax,
      creditFor: doc.id,
      taxCode: doc.taxCode ?? 'Standard',
      reversedAt: null,
    };
    const lines =
      doc.kind === 'invoice'
        ? [
            ...(net ? [line(role(b, 'revenue'), net)] : []),
            ...(tax ? [line(role(b, 'tax'), tax)] : []),
            line(role(b, 'receivable'), -amount),
          ]
        : [line(role(b, 'payable'), amount), line(doc.categoryId, -amount)];
    p.journalId = journal(
      b,
      currency,
      day,
      'payment',
      p.id,
      text(input.reason, 'credit reason', 500),
      lines,
      now,
    ).id;
    b.payments.push(p);
    const allocated = Math.min(amount, outstanding(b, doc, day));
    if (allocated)
      b.allocations.push({
        id: id(),
        paymentId: p.id,
        documentId: doc.id,
        amount: allocated,
        date: day,
        reversedAt: null,
      });
    return p;
  }
  if (action === 'taxRemittance') {
    const day = date(input.date);
    const amount = integer(input.amount, 'tax payment', 1);
    const cash = account(b, input.accountId, ['cash', 'bank']);
    if (balance(b, role(b, 'tax'), day) > -amount)
      fail('Tax payment exceeds the recorded liability.');
    const entry = journal(
      b,
      currency,
      day,
      'taxRemittance',
      id(),
      text(input.reason || 'Tax remittance', 'reason', 500),
      [line(role(b, 'tax'), amount), line(cash.id, -amount)],
      now,
    );
    entry.taxCode = text(
      input.taxCode || b.tax?.code || 'Standard',
      'tax code',
      40,
    );
    return entry;
  }
  if (action === 'journalAdjustment') {
    const day = date(input.date);
    const reason = text(input.reason, 'adjustment reason', 500);
    if (!Array.isArray(input.lines)) fail('Add adjustment lines.');
    const lines = input.lines.map((l) => {
      const a = account(b, l.accountId);
      if (
        ['receivable', 'payable', 'inventory', 'tax', 'clearing'].includes(
          a.role,
        )
      )
        fail('Use the linked workflow for control accounts.');
      if (!Number.isSafeInteger(l.amount) || !l.amount)
        fail('Enter a nonzero signed amount.');
      return line(a.id, l.amount);
    });
    return journal(b, currency, day, 'adjustment', id(), reason, lines, now);
  }
  if (action === 'drawerClose') {
    const cash = account(b, input.accountId, ['cash']);
    const day = date(input.date);
    const stream = get(b.streams, input.streamId || 'main', 'stream');
    if (
      b.drawerCloses.some(
        (c) =>
          c.status === 'complete' && c.accountId === cash.id && c.date === day,
      )
    )
      fail('This drawer has already been counted.', 409);
    const expected = balance(b, cash.id, day);
    const counted = integer(input.counted, 'cash count');
    const difference = sum([counted, -expected]);
    const reason = difference
      ? text(input.reason, 'difference reason', 500)
      : '';
    const close = {
      id: id(),
      accountId: cash.id,
      streamId: stream.id,
      date: day,
      expected,
      counted,
      difference,
      reason,
      documentIds: b.documents
        .filter(
          (d) =>
            ['sale', 'daily', 'refund'].includes(d.kind) &&
            d.date === day &&
            d.streamId === stream.id &&
            d.status === 'posted',
        )
        .map((d) => d.id),
      journalId: null,
      transferId: null,
      status: 'complete',
    };
    if (difference)
      close.journalId = journal(
        b,
        currency,
        day,
        'drawerClose',
        close.id,
        reason,
        [line(cash.id, difference), line(role(b, 'variance'), -difference)],
        now,
      ).id;
    if (input.deposit) {
      const amount = integer(input.deposit, 'cash deposit', 1);
      const bank = account(b, input.bankId, ['bank']);
      if (amount > counted) fail('Deposit exceeds counted cash.');
      close.transferId = journal(
        b,
        currency,
        day,
        'drawerTransfer',
        close.id,
        'Cash drawer deposit',
        [line(bank.id, amount), line(cash.id, -amount)],
        now,
      ).id;
    }
    b.drawerCloses.push(close);
    return close;
  }
  if (action === 'reopenDrawer') {
    const close = get(b.drawerCloses, input.id, 'drawer close');
    text(input.reason, 'reopening reason', 500);
    close.status = 'review';
    return close;
  }
  if (action === 'payment') return recordPayment(b, input, currency, now);
  if (action === 'allocate') return allocatePayment(b, input);
  if (action === 'reverse') {
    const doc = b.documents.find((d) => d.id === input.id);
    const payment = b.payments.find((p) => p.id === input.id);
    const source = doc ?? payment;
    if (
      !source?.journalId ||
      source.reversedAt ||
      (doc?.status !== undefined && doc.status !== 'posted')
    )
      fail('Choose a posted document or payment.');
    if (
      doc &&
      b.allocations.some((a) => a.documentId === doc.id && !a.reversedAt)
    )
      fail('Reverse allocated payments first.', 409);
    if (
      (doc &&
        b.documents.some(
          (d) => d.sourceDocumentId === doc.id && d.status === 'posted',
        )) ||
      (doc && b.payments.some((p) => p.creditFor === doc.id && !p.reversedAt))
    )
      fail('Reverse linked refunds or credits first.', 409);
    const day = date(input.date);
    const entry = reverseEntry(
      b,
      source.journalId,
      day,
      text(input.reason, 'reason', 500),
      currency,
      now,
    );
    if (doc) doc.status = 'reversed';
    if (payment) {
      payment.reversedAt = day;
      b.allocations
        .filter((a) => a.paymentId === payment.id && !a.reversedAt)
        .forEach((a) => {
          a.reversedAt = day;
        });
    }
    return entry;
  }
  if (
    action === 'transfer' ||
    action === 'owner' ||
    action === 'settlement' ||
    action === 'adjustment'
  ) {
    const day = date(input.date);
    const amount = integer(input.amount, 'amount', 1);
    const reason = text(input.reason || action, 'description', 500);
    let lines;
    if (action === 'transfer') {
      const from = account(b, input.fromId, ['cash', 'bank', 'clearing']);
      const to = account(b, input.toId, ['cash', 'bank', 'clearing']);
      if (from.id === to.id) fail('Choose different accounts.');
      lines = [line(to.id, amount), line(from.id, -amount)];
    } else if (action === 'settlement') {
      const fee = integer(input.fee ?? 0, 'fee');
      if (fee >= amount) fail('Fee must be less than the gross settlement.');
      lines = [
        line(role(b, 'bank'), amount - fee),
        ...(fee ? [line(role(b, 'fees'), fee)] : []),
        line(role(b, 'clearing'), -amount),
      ];
    } else if (action === 'owner') {
      const cash = account(b, input.accountId, ['cash', 'bank']);
      if (!['funding', 'withdrawal'].includes(input.direction))
        fail('Choose funding or withdrawal.');
      const signed = input.direction === 'funding' ? amount : -amount;
      lines = [line(cash.id, signed), line(role(b, 'equity'), -signed)];
    } else {
      const cash = account(b, input.accountId, ['cash', 'bank']);
      if (!['over', 'short'].includes(input.direction))
        fail('Choose over or short.');
      const signed = input.direction === 'over' ? amount : -amount;
      lines = [line(cash.id, signed), line(role(b, 'variance'), -signed)];
    }
    return journal(b, currency, day, action, id(), reason, lines, now);
  }
  if (action === 'stockCount') {
    if (!b.capabilities.includes('inventory')) fail('Inventory is disabled.');
    const item = get(b.items, input.itemId, 'item');
    if (!item.tracked) fail('Choose a tracked item.');
    const day = date(input.date);
    const counted =
      input.quantity === '0' || input.quantity === 0
        ? 0
        : quantity(input.quantity);
    const moves = b.stock.filter((m) => m.itemId === item.id);
    const qty = sum(moves.map((m) => m.quantity));
    const value = sum(moves.map((m) => m.value));
    const delta = counted - qty;
    if (!delta) fail('Count matches expected stock.');
    const cost = delta > 0 ? integer(input.unitCost, 'unit cost', 1) : 0;
    const magnitude =
      delta > 0
        ? Math.round((cost * delta) / 1000)
        : counted === 0
          ? value
          : Math.round((value * -delta) / qty);
    integer(magnitude, 'stock value');
    if (!magnitude) fail('Stock adjustment must have a value.');
    const reason = text(input.reason, 'count reason', 500);
    const signed = Math.sign(delta) * magnitude;
    const entry = journal(
      b,
      currency,
      day,
      'stockCount',
      id(),
      reason,
      [line(role(b, 'inventory'), signed), line(role(b, 'variance'), -signed)],
      now,
    );
    b.stock.push({
      id: id(),
      itemId: item.id,
      quantity: delta,
      value: signed,
      journalId: entry.id,
      date: day,
      reason,
    });
    return entry;
  }
  if (action === 'reconcile') {
    const a = account(b, input.accountId, ['cash', 'bank', 'clearing']);
    const start = date(input.start);
    const end = date(input.end);
    if (start > end) fail('Invalid statement period.');
    const prior = b.reconciliations
      .filter((r) => r.accountId === a.id && r.status === 'complete')
      .sort((x, y) => y.end.localeCompare(x.end))[0];
    if (prior && start <= prior.end)
      fail('Statement overlaps a completed reconciliation.', 409);
    if (
      !Number.isSafeInteger(input.opening) ||
      !Number.isSafeInteger(input.closing)
    )
      fail('Invalid statement balances.');
    if (prior && input.opening !== prior.closing)
      fail('Opening balance must match the prior statement.');
    if (!prior && input.opening !== balanceBefore(b, a.id, start))
      fail('Opening balance must match the book balance before the statement.');
    if (
      !Array.isArray(input.lines) ||
      new Set(input.lines).size !== input.lines.length
    )
      fail('Invalid cleared lines.');
    const used = new Set(
      b.reconciliations
        .filter((r) => r.status === 'complete')
        .flatMap((r) => r.lines),
    );
    let movement = 0;
    for (const key of input.lines) {
      const [entryId, index] = String(key).split(':');
      const j = get(b.journal, entryId, 'journal entry');
      const l = j.lines[Number(index)];
      if (used.has(key) || !l || l.accountId !== a.id || j.date > end)
        fail('Invalid cleared line.');
      movement = sum([movement, l.debit, -l.credit]);
    }
    if (sum([input.opening, movement]) !== input.closing)
      fail('Reconciled difference must be zero.');
    const r = {
      id: id(),
      accountId: a.id,
      start,
      end,
      opening: input.opening,
      closing: input.closing,
      lines: input.lines,
      status: 'complete',
      completedAt: now,
    };
    b.reconciliations.push(r);
    return r;
  }
  if (action === 'reopenReconciliation') {
    const r = get(b.reconciliations, input.id, 'reconciliation');
    text(input.reason, 'reopening reason', 500);
    b.reconciliations
      .filter(
        (x) =>
          x.accountId === r.accountId &&
          x.end >= r.end &&
          x.status === 'complete',
      )
      .forEach((x) => {
        x.status = 'review';
      });
    return r;
  }
  if (action === 'closePeriod') {
    const end = date(input.end);
    const reason = text(input.reason, 'closing review', 500);
    if (b.locks.some((l) => l.active && l.end >= end))
      fail('Period is already closed.');
    const open = b.documents.filter(
      (d) => d.status === 'draft' && d.date <= end,
    );
    if (open.length && !input.acknowledgeDrafts)
      fail('Review outstanding drafts before closing.');
    const lock = { id: id(), end, reason, active: true };
    b.locks.push(lock);
    return lock;
  }
  if (action === 'reopenPeriod') {
    const lock = get(b.locks, input.id, 'period lock');
    text(input.reason, 'reopening reason', 500);
    lock.active = false;
    return lock;
  }
  if (action === 'recurring') {
    const previous = input.id
      ? get(b.documents, input.id, 'recurring template')
      : null;
    if (
      previous &&
      (previous.kind !== 'recurring' || previous.revision !== input.revision)
    )
      fail('Template changed. Reload before saving.', 409);
    const doc = prepareDocument(b, { ...input, kind: 'recurring' }, previous);
    doc.frequency = ['monthly', 'weekly', 'yearly'].includes(input.frequency)
      ? input.frequency
      : 'monthly';
    doc.nextDue = previous?.nextDue ?? doc.date;
    if (previous) Object.assign(previous, doc);
    else b.documents.push(doc);
    return previous ?? doc;
  }
  if (action === 'useRecurring') {
    const template = get(b.documents, input.id, 'recurring template');
    if (template.kind !== 'recurring' || date(input.date) < template.nextDue)
      fail('Template is not due.');
    const doc = {
      ...structuredClone(template),
      id: id(),
      kind: 'bill',
      date: input.date,
      dueDate: input.date,
      revision: 1,
      number: null,
      journalId: null,
      status: 'draft',
      templateId: template.id,
    };
    delete doc.frequency;
    delete doc.nextDue;
    b.documents.push(doc);
    template.nextDue =
      template.frequency === 'weekly'
        ? addDays(template.nextDue, 7)
        : addMonths(template.nextDue, template.frequency === 'yearly' ? 12 : 1);
    return doc;
  }
  fail('Unknown business action.');
}

function balanceBefore(b, accountId, day) {
  return sum(
    b.journal
      .filter((j) => j.date < day)
      .flatMap((j) =>
        j.lines
          .filter((l) => l.accountId === accountId)
          .map((l) => l.debit - l.credit),
      ),
  );
}

export async function executeBusiness({ store, now = () => new Date() }, body) {
  if (!body || typeof body !== 'object') fail('Invalid request.');
  const requestId = text(body.requestId, 'request ID', 100);
  const action = text(body.action, 'action', 50);
  const input = body.input ?? {};
  if (!input || typeof input !== 'object' || Array.isArray(input))
    fail('Invalid action input.');
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([action, input]))
    .digest('hex');
  let result;
  await store.update((draft) => {
    if (draft.settings.bookType !== 'business' || !draft.business)
      fail('Open a business book first.', 409);
    const b = draft.business;
    const previous = b.requests.find((r) => r.id === requestId);
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        fail('Request ID was reused with different data.', 409);
      result = structuredClone(previous.result);
      return;
    }
    const timestamp = new Date(now()).toISOString();
    result = apply(b, draft.settings, action, input, timestamp);
    b.audit.push({
      id: id(),
      action,
      targetId: result?.id ?? null,
      timestamp,
      reason:
        typeof input.reason === 'string' ? input.reason.slice(0, 500) : '',
    });
    b.requests.push({
      id: requestId,
      fingerprint,
      result: structuredClone(result),
    });
    // Sales are validated by the document, stock and journal posting handlers.
    // Full-book validation remains in imports, restores and configuration changes.
    if (!(action === 'post' && ['sale', 'daily'].includes(input.kind)))
      validateBusiness(b, draft.settings);
  });
  return result;
}

export { outstanding };

export function previewBusiness(store, body) {
  const { settings, business } = store.data;
  if (settings.bookType !== 'business' || !business)
    fail('Open a business book first.', 409);
  if (
    ![
      'post',
      'opening',
      'openingDocument',
      'payment',
      'transfer',
      'owner',
      'settlement',
      'adjustment',
      'replaceCoverage',
      'openingStock',
      'stockCount',
      'refund',
      'credit',
      'reverse',
      'taxRemittance',
      'journalAdjustment',
      'drawerClose',
    ].includes(body?.action)
  )
    fail('This action cannot be previewed.');
  const copy = structuredClone(business);
  const before = copy.journal.length;
  apply(
    copy,
    settings,
    body.action,
    body.input ?? {},
    new Date().toISOString(),
  );
  validateBusiness(copy, settings);
  return { entries: copy.journal.slice(before) };
}

/** Populate a newly created, isolated example book through normal posting rules. */
export async function seedBusinessExample(data, now = () => new Date()) {
  const store = {
    data,
    async update(fn) {
      await fn(this.data);
    },
  };
  const b = data.business;
  const day = b.openingDate;
  const run = (action, input = {}) =>
    executeBusiness({ store, now }, { action, input, requestId: id() });
  const customer = await run('reference', {
    collection: 'contacts',
    name: 'Example customer',
  });
  await run('opening', { lines: [{ accountId: 'bank', amount: 100000 }] });
  let item;
  if (b.capabilities.includes('inventory')) {
    item = await run('reference', {
      collection: 'items',
      name: 'Example product',
      sku: 'EX-001',
      tracked: true,
      price: 1200,
    });
    await run('openingStock', { itemId: item.id, quantity: '10', value: 6000 });
  }
  await run('finishSetup');
  const line = {
    description: item?.name ?? 'Example service',
    itemId: item?.id ?? null,
    quantity: '1',
    unitPrice: 1200,
  };
  if (b.templateId === 'services') {
    await run('post', {
      kind: 'invoice',
      date: day,
      contactId: customer.id,
      lines: [line],
    });
  } else {
    await run('post', {
      kind: 'sale',
      date: day,
      lines: [line],
      tenders: [{ accountId: 'cash', amount: 1200 }],
    });
  }
}

import { createHash, randomUUID } from 'node:crypto';
import { AppError, notFound } from '../errors.js';
import { TEMPLATE_SCHEMA, validateStore } from '../store/schema.js';
import { rules, validate } from '../validation.js';
import { createTransaction, updateTransaction } from './transactions.js';

export const BATCH_LIMIT = 200;
export const RECEIPT_DAYS = 30;
export const BATCH_BYTES = 256 * 1024;
const RECEIPT_LIMIT = 100;
const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const transactionRevision = (record) => hash(record);
const conflict = (message, details = []) =>
  new AppError('CONFLICT', 409, message, details);
const invalid = (message, details = []) =>
  new AppError('VALIDATION_ERROR', 400, message, details);

function rowsFrom(body, key) {
  if (Buffer.byteLength(JSON.stringify(body ?? {}), 'utf8') > BATCH_BYTES)
    throw invalid(`Batch requests must not exceed ${BATCH_BYTES} bytes.`);
  const rows = body?.[key];
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > BATCH_LIMIT) {
    throw invalid(`Provide between 1 and ${BATCH_LIMIT} ${key}.`);
  }
  return rows;
}

function localStore(data) {
  return { data, update: async (fn) => fn(data) };
}

function linked(data, record) {
  return Boolean(
    record.recurringId ||
    (data.contributions ?? []).some((c) => c.transactionId === record.id) ||
    (data.investmentEvents ?? []).some(
      (e) => e.transactionId === record.id || e.cashTransactionId === record.id,
    ) ||
    (data.goals ?? []).some((g) =>
      g.reserve?.cycles.some(
        (c) =>
          c.settlements.some((s) => s.expenseId === record.id) ||
          c.corrections?.some((s) => s.refundId === record.id),
      ),
    ),
  );
}

function duplicate(data, row) {
  return (data.transactions ?? []).some(
    (t) =>
      t.kind === row.kind &&
      t.accountId === row.accountId &&
      t.date === row.date &&
      t.amount === row.amount &&
      String(t.payee).trim().toLocaleLowerCase() ===
        String(row.payee ?? '')
          .trim()
          .toLocaleLowerCase(),
  );
}

async function prepareCreate(data, rows, now) {
  const draft = structuredClone(data);
  const errors = [];
  const created = [];
  const duplicates = [];
  for (const [index, raw] of rows.entries()) {
    try {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw invalid('Expected a transaction.');
      const { allowDuplicate = false, ...input } = raw;
      if (!['expense', 'income'].includes(input.kind))
        throw invalid('Only expenses and income are supported.');
      if (!Number.isSafeInteger(input.amount) || input.amount <= 0)
        throw invalid('Amount must be a positive safe integer.', [
          { field: 'amount', message: 'Enter a valid amount.' },
        ]);
      if (
        input.categoryId &&
        draft.categories.find((c) => c.id === input.categoryId)?.archived
      )
        throw invalid('Archived categories cannot receive new entries.', [
          { field: 'categoryId', message: 'Choose an active category.' },
        ]);
      const account = draft.accounts.find((a) => a.id === input.accountId);
      if (account?.archived)
        throw invalid('Archived accounts cannot receive new entries.', [
          { field: 'accountId', message: 'Choose an active account.' },
        ]);
      const isDuplicate = duplicate(draft, input);
      if (isDuplicate) duplicates.push(index);
      const candidate = structuredClone(draft);
      const result = await createTransaction(
        { store: localStore(candidate), now },
        input,
      );
      if (isDuplicate && allowDuplicate !== true)
        throw invalid('Possible duplicate requires confirmation.', [
          {
            field: 'allowDuplicate',
            message: 'Confirm this duplicate to continue.',
          },
        ]);
      draft.transactions = candidate.transactions;
      created.push(result.id);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      errors.push({
        index,
        message: error.message,
        details: error.details ?? [],
      });
    }
  }
  return { draft, errors, created, duplicates };
}

export async function previewBatch({ store, now = () => new Date() }, body) {
  const result = await prepareCreate(store.data, rowsFrom(body, 'rows'), now);
  return {
    errors: result.errors,
    duplicates: result.duplicates,
    limit: BATCH_LIMIT,
    maxBytes: BATCH_BYTES,
  };
}

function keepReceipt(data, receipt, now) {
  const cutoff = now().getTime() - RECEIPT_DAYS * 86400000;
  data.batchReceipts = (data.batchReceipts ?? [])
    .filter((r) => Date.parse(r.createdAt) >= cutoff)
    .slice(-(RECEIPT_LIMIT - 1));
  data.batchReceipts.push(receipt);
}

const REQUEST_SCHEMA = { requestId: rules.uuid() };
function previous(data, id, requestHash, mode) {
  const receipt = data.batchReceipts.find((r) => r.id === id);
  if (!receipt) return null;
  if (receipt.requestHash !== requestHash || receipt.mode !== mode)
    throw conflict('Request identifier was already used.');
  if (receipt.undone) throw conflict('This operation was undone.');
  return {
    ids: receipt.entries.map((e) => e.id),
    receiptId: receipt.id,
    retentionDays: RECEIPT_DAYS,
    maxReceipts: RECEIPT_LIMIT,
  };
}

export async function createBatch({ store, now = () => new Date() }, body) {
  const rows = rowsFrom(body, 'rows');
  validate({ requestId: body.requestId }, REQUEST_SCHEMA);
  const requestHash = hash(rows);
  let result;
  await store.update(async (draft) => {
    result = previous(draft, body.requestId, requestHash, 'create');
    if (result) return;
    const prepared = await prepareCreate(draft, rows, now);
    if (prepared.errors.length)
      throw invalid('No transactions were saved.', prepared.errors);
    draft.transactions = prepared.draft.transactions;
    const entries = prepared.created.map((id) => ({
      id,
      afterHash: hash(draft.transactions.find((t) => t.id === id)),
      before: null,
    }));
    keepReceipt(
      draft,
      {
        id: body.requestId,
        requestHash,
        mode: 'create',
        createdAt: now().toISOString(),
        undone: false,
        entries,
      },
      now,
    );
    validateStore(draft);
    result = {
      ids: prepared.created,
      receiptId: body.requestId,
      retentionDays: RECEIPT_DAYS,
      maxReceipts: RECEIPT_LIMIT,
    };
  });
  return result;
}

function editFields(record) {
  return {
    categoryId: record.categoryId ?? null,
    categoryAllocations: record.categoryAllocations ?? null,
    tags: record.tags ?? [],
    status: record.status,
  };
}

async function prepareEdit(data, body, now) {
  const rows = rowsFrom(body, 'rows');
  const changes = body.changes;
  if (
    !changes ||
    typeof changes !== 'object' ||
    Array.isArray(changes) ||
    !Object.keys(changes).length ||
    Object.keys(changes).some(
      (key) => !['categoryId', 'tags', 'status'].includes(key),
    )
  ) {
    throw invalid('Choose category, tags or status changes.');
  }
  const tagMode = body.tagMode ?? 'replace';
  if (!['replace', 'add', 'remove'].includes(tagMode))
    throw invalid('Invalid tag operation.');
  const draft = structuredClone(data);
  const errors = [];
  const preview = [];
  const entries = [];
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    try {
      if (!row || seen.has(row.id))
        throw invalid('Duplicate or missing transaction ID.');
      seen.add(row.id);
      const record = draft.transactions.find((t) => t.id === row.id);
      if (!record || hash(record) !== row.revision)
        throw conflict('Transaction changed or was deleted.');
      if (linked(draft, record))
        throw conflict('Linked transactions must be edited individually.');
      if (
        'categoryId' in changes &&
        (record.kind === 'transfer' || record.categoryAllocations?.length)
      ) {
        throw invalid(
          'Transfers and split categories cannot be bulk categorized.',
        );
      }
      const patch = structuredClone(changes);
      if ('tags' in patch) {
        if (
          !Array.isArray(patch.tags) ||
          patch.tags.some((t) => typeof t !== 'string')
        )
          throw invalid('Tags must be a list of strings.');
        const tags = patch.tags.map((t) => t.trim()).filter(Boolean);
        patch.tags =
          tagMode === 'add'
            ? [...new Set([...(record.tags ?? []), ...tags])]
            : tagMode === 'remove'
              ? (record.tags ?? []).filter((t) => !tags.includes(t))
              : tags;
      }
      const candidate = structuredClone(draft);
      await updateTransaction(
        { store: localStore(candidate), now },
        record.id,
        patch,
      );
      const next = candidate.transactions.find((t) => t.id === record.id);
      preview.push({
        id: record.id,
        payee: record.payee,
        date: record.date,
        before: editFields(record),
        after: editFields(next),
        amount: record.amount,
        currency: record.currency,
      });
      entries.push({
        id: record.id,
        before: editFields(record),
        afterHash: hash(next),
      });
      draft.transactions = candidate.transactions;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      errors.push({
        index,
        id: row?.id,
        message: error.message,
        details: error.details ?? [],
      });
    }
  }
  return { draft, errors, preview, entries };
}

export async function previewBulkEdit({ store, now = () => new Date() }, body) {
  const { errors, preview } = await prepareEdit(store.data, body, now);
  const totals = {};
  for (const row of preview)
    totals[row.currency] = (totals[row.currency] ?? 0) + row.amount;
  return { errors, preview, totals, limit: BATCH_LIMIT, maxBytes: BATCH_BYTES };
}

export async function applyBulkEdit({ store, now = () => new Date() }, body) {
  validate({ requestId: body?.requestId }, REQUEST_SCHEMA);
  const requestHash = hash([
    body.rows,
    body.changes,
    body.tagMode ?? 'replace',
  ]);
  let result;
  await store.update(async (draft) => {
    result = previous(draft, body.requestId, requestHash, 'edit');
    if (result) return;
    const prepared = await prepareEdit(draft, body, now);
    if (prepared.errors.length)
      throw conflict(
        'Nothing was changed. Refresh the preview.',
        prepared.errors,
      );
    draft.transactions = prepared.draft.transactions;
    keepReceipt(
      draft,
      {
        id: body.requestId,
        requestHash,
        mode: 'edit',
        createdAt: now().toISOString(),
        undone: false,
        entries: prepared.entries,
      },
      now,
    );
    validateStore(draft);
    result = {
      ids: prepared.entries.map((e) => e.id),
      receiptId: body.requestId,
      retentionDays: RECEIPT_DAYS,
      maxReceipts: RECEIPT_LIMIT,
    };
  });
  return result;
}

export async function undoBatch({ store, now = () => new Date() }, id) {
  await store.update(async (draft) => {
    const receipt = draft.batchReceipts.find((r) => r.id === id);
    if (
      !receipt ||
      receipt.undone ||
      now().getTime() - Date.parse(receipt.createdAt) > RECEIPT_DAYS * 86400000
    )
      throw conflict('This undo is unavailable or expired.');
    for (const entry of receipt.entries) {
      const record = draft.transactions.find((t) => t.id === entry.id);
      if (!record || hash(record) !== entry.afterHash || linked(draft, record))
        throw conflict(
          'A transaction changed or is linked. Undo was not applied.',
        );
    }
    for (const entry of receipt.entries) {
      if (receipt.mode === 'create')
        draft.transactions = draft.transactions.filter(
          (t) => t.id !== entry.id,
        );
      else {
        const { categoryAllocations, ...before } = entry.before;
        await updateTransaction({ store: localStore(draft), now }, entry.id, {
          ...before,
          categoryAllocations: categoryAllocations ?? null,
        });
      }
    }
    receipt.undone = true;
    validateStore(draft);
  });
}

function checkTemplate(data, template) {
  if (
    template.accountId &&
    !data.accounts.some((a) => a.id === template.accountId && !a.archived)
  )
    throw invalid('Template account is missing or archived.');
  if (
    template.categoryId &&
    !data.categories.some(
      (c) =>
        c.id === template.categoryId && c.kind === template.kind && !c.archived,
    )
  )
    throw invalid(
      'Template category is missing, archived or has the wrong kind.',
    );
}

export function listTemplates({ store }) {
  return { items: structuredClone(store.data.transactionTemplates) };
}
export async function saveTemplate({ store }, body, id = null) {
  const schema = Object.fromEntries(
    Object.entries(TEMPLATE_SCHEMA)
      .filter(([key]) => key !== 'id')
      .map(([key, rule]) => [
        key,
        { ...rule, required: key === 'name' || key === 'kind' },
      ]),
  );
  const input = validate(body, schema);
  let result;
  await store.update((draft) => {
    if (id && !draft.transactionTemplates.some((t) => t.id === id))
      throw notFound('Template not found.');
    result = {
      id: id ?? randomUUID(),
      accountId: null,
      categoryId: null,
      amount: null,
      payee: '',
      note: null,
      tags: [],
      ...input,
    };
    validate(result, TEMPLATE_SCHEMA);
    checkTemplate(draft, result);
    draft.transactionTemplates = [
      ...draft.transactionTemplates.filter((t) => t.id !== result.id),
      result,
    ];
    validateStore(draft);
  });
  return result;
}
export async function deleteTemplate({ store }, id) {
  await store.update((draft) => {
    if (!draft.transactionTemplates.some((t) => t.id === id))
      throw notFound('Template not found.');
    draft.transactionTemplates = draft.transactionTemplates.filter(
      (t) => t.id !== id,
    );
  });
}

/** Local payee and account suggestions. Multiple historical accounts remain choices. */
export function entrySuggestions({ store }, query = {}) {
  const needle =
    typeof query.q === 'string'
      ? query.q.trim().toLocaleLowerCase().slice(0, 80)
      : '';
  if (!needle) return { payees: [], accounts: [] };
  const kind = ['expense', 'income'].includes(query.kind)
    ? query.kind
    : 'expense';
  const matching = store.data.transactions
    .filter(
      (t) =>
        t.kind === kind &&
        t.status === 'cleared' &&
        t.payee.toLocaleLowerCase().includes(needle),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const payees = [...new Set(matching.map((t) => t.payee))].slice(0, 20);
  const exact = matching.filter((t) => t.payee.toLocaleLowerCase() === needle);
  const ids = new Set(exact.map((t) => t.accountId));
  return {
    payees,
    accounts: store.data.accounts
      .filter((a) => ids.has(a.id) && !a.archived)
      .map((a) => ({ id: a.id, name: a.name, currency: a.currency })),
  };
}

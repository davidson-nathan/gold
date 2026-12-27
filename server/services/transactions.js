import { createHash, randomUUID } from 'node:crypto';
import { convertHistoricalMinor } from '../domain/money.js';
import { AppError, notFound } from '../errors.js';
import {
  TRANSACTION_SCHEMA,
  validateStore,
  validateTransaction,
} from '../store/schema.js';
import { isValidDate, validate } from '../validation.js';
import { categoryParts } from '../domain/transaction-categories.js';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const SORT_FIELDS = Object.freeze(['date', 'amount']);
const SORT_DIRECTIONS = Object.freeze(['asc', 'desc']);
const PAYMENT_METHODS = new Set([
  'debit',
  'direct_debit',
  'cash',
  'credit',
  'other',
]);

const CREATE_SCHEMA = Object.freeze({
  date: TRANSACTION_SCHEMA.date,
  kind: TRANSACTION_SCHEMA.kind,
  amount: TRANSACTION_SCHEMA.amount,
  currency: { ...TRANSACTION_SCHEMA.currency, required: false },
  accountId: TRANSACTION_SCHEMA.accountId,
  paymentMethod: TRANSACTION_SCHEMA.paymentMethod,
  toAccountId: { ...TRANSACTION_SCHEMA.toAccountId, required: false },
  toAmount: { ...TRANSACTION_SCHEMA.toAmount, required: false },
  categoryId: { ...TRANSACTION_SCHEMA.categoryId, required: false },
  categoryAllocations: TRANSACTION_SCHEMA.categoryAllocations,
  payee: TRANSACTION_SCHEMA.payee,
  note: TRANSACTION_SCHEMA.note,
  status: { ...TRANSACTION_SCHEMA.status, required: false },
  fxOverride: TRANSACTION_SCHEMA.fxOverride,
  tags: TRANSACTION_SCHEMA.tags,
});

const UPDATE_SCHEMA = Object.freeze({
  date: { ...TRANSACTION_SCHEMA.date, required: false },
  kind: { ...TRANSACTION_SCHEMA.kind, required: false },
  amount: { ...TRANSACTION_SCHEMA.amount, required: false },
  accountId: { ...TRANSACTION_SCHEMA.accountId, required: false },
  paymentMethod: TRANSACTION_SCHEMA.paymentMethod,
  toAccountId: { ...TRANSACTION_SCHEMA.toAccountId, required: false },
  toAmount: { ...TRANSACTION_SCHEMA.toAmount, required: false },
  categoryId: { ...TRANSACTION_SCHEMA.categoryId, required: false },
  categoryAllocations: TRANSACTION_SCHEMA.categoryAllocations,
  payee: { ...TRANSACTION_SCHEMA.payee, required: false },
  note: TRANSACTION_SCHEMA.note,
  status: { ...TRANSACTION_SCHEMA.status, required: false },
  fxOverride: TRANSACTION_SCHEMA.fxOverride,
  tags: TRANSACTION_SCHEMA.tags,
});

function fieldError(message, field, detailMessage) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detailMessage },
  ]);
}

function findAccount(store, id, field) {
  const account = (store.accounts ?? []).find((item) => item.id === id);
  if (!account) {
    throw fieldError(
      'Account is not valid.',
      field,
      field === 'toAccountId'
        ? 'Destination account does not exist.'
        : 'Account does not exist.',
    );
  }
  return account;
}

function checkCategory(store, categoryId, kind) {
  const category = (store.categories ?? []).find(
    (item) => item.id === categoryId,
  );
  if (!category) {
    throw fieldError(
      'Category is not valid.',
      'categoryId',
      'Category does not exist.',
    );
  }
  if (category.kind !== kind) {
    throw fieldError(
      'Category is not valid.',
      'categoryId',
      `Expected a ${kind} category.`,
    );
  }
  return category;
}

function rejectDestinationLeg(field) {
  throw fieldError(
    'Transaction is not valid.',
    field,
    'Only a transfer carries a destination leg.',
  );
}

function rejectTransferCategory() {
  throw fieldError(
    'Transfer is not valid.',
    'categoryId',
    'A transfer must not reference a category.',
  );
}

/**
 * Fills currency and destination leg of a transfer from its accounts.
 * A same-currency transfer always moves the same amount on both legs; a
 * cross-currency transfer needs an explicit positive destination amount.
 */
function resolveTransfer(
  store,
  record,
  requestedToAmount,
  explicit = requestedToAmount !== undefined,
) {
  const source = findAccount(store, record.accountId, 'accountId');
  const target = findAccount(store, record.toAccountId, 'toAccountId');
  record.currency = source.currency;
  record.toCurrency = target.currency;

  if (record.currency === record.toCurrency) {
    if (
      explicit &&
      requestedToAmount !== undefined &&
      requestedToAmount !== null &&
      requestedToAmount !== record.amount
    ) {
      throw fieldError(
        'Transfer is not valid.',
        'toAmount',
        'A same-currency transfer must move the same amount on both legs.',
      );
    }
    record.toAmount = record.amount;
    return;
  }

  if (
    requestedToAmount === undefined ||
    requestedToAmount === null ||
    !(requestedToAmount > 0)
  ) {
    throw fieldError(
      'Transfer is not valid.',
      'toAmount',
      'A destination amount is required when the account currencies differ.',
    );
  }
  record.toAmount = requestedToAmount;
}

function viewContext(data) {
  return {
    accounts: new Map((data.accounts ?? []).map((item) => [item.id, item])),
    categories: new Map((data.categories ?? []).map((item) => [item.id, item])),
  };
}

function toItem(transaction, context, data) {
  const settings = data.settings;
  const converted = convertHistoricalMinor(
    transaction.amount,
    transaction.currency,
    settings.currency,
    {
      date: transaction.date,
      observations: data.fxObservations ?? [],
      fxRates: settings.fxRates,
      override: transaction.fxOverride,
    },
  );
  const account = context.accounts.get(transaction.accountId);
  const target = transaction.toAccountId
    ? context.accounts.get(transaction.toAccountId)
    : null;
  const category = transaction.categoryId
    ? context.categories.get(transaction.categoryId)
    : null;

  return {
    ...structuredClone(transaction),
    revision: createHash('sha256')
      .update(JSON.stringify(transaction))
      .digest('hex'),
    accountName: account?.name ?? null,
    toAccountName: target?.name ?? null,
    categoryName: transaction.categoryAllocations?.length
      ? 'Split categories'
      : (category?.name ?? null),
    categoryBreakdown:
      transaction.categoryAllocations?.map((part) => ({
        ...part,
        name:
          context.categories.get(part.categoryId)?.name ?? 'Unknown category',
      })) ?? [],
    categoryColor: category?.color ?? null,
    categoryIcon: category?.icon ?? null,
    amountBase: converted.minor,
    conversionRate: converted.rate,
  };
}

function firstValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

function queryString(value) {
  const text = firstValue(value);
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function queryInteger(value, field, { min } = {}) {
  const text = queryString(value);
  if (text === undefined) {
    return undefined;
  }
  if (!/^-?\d+$/.test(text)) {
    throw fieldError('Query is not valid.', field, 'Expected an integer.');
  }
  const parsed = Number.parseInt(text, 10);
  const valid =
    Number.isSafeInteger(parsed) && (min === undefined || parsed >= min);
  if (!valid) {
    throw fieldError(
      'Query is not valid.',
      field,
      min === undefined
        ? 'Expected a safe integer.'
        : `Expected an integer of at least ${min}.`,
    );
  }
  return parsed;
}

function queryDate(value, field) {
  const text = queryString(value);
  if (text === undefined) {
    return undefined;
  }
  if (!isValidDate(text)) {
    throw fieldError(
      'Query is not valid.',
      field,
      'Expected a valid date (YYYY-MM-DD).',
    );
  }
  return text;
}

function querySort(value) {
  const text = queryString(value);
  if (text === undefined) {
    return { field: 'date', direction: 'desc' };
  }
  const [field, direction] = text.split(',');
  if (!SORT_FIELDS.includes(field) || !SORT_DIRECTIONS.includes(direction)) {
    throw fieldError(
      'Query is not valid.',
      'sort',
      'Expected field,direction with date or amount.',
    );
  }
  return { field, direction };
}

function parseFilters(query) {
  const paymentMethod = queryString(query.paymentMethod);
  if (paymentMethod && !PAYMENT_METHODS.has(paymentMethod)) {
    throw fieldError(
      'Query is not valid.',
      'paymentMethod',
      'Expected a supported payment method.',
    );
  }
  return {
    ids: queryString(query.ids)?.split(',').slice(0, 200),
    accountId: queryString(query.accountId),
    categoryId: queryString(query.categoryId),
    group: queryString(query.group),
    kind: queryString(query.kind),
    status: queryString(query.status),
    paymentMethod,
    tag: queryString(query.tag),
    recurringId: queryString(query.recurringId),
    q: queryString(query.q),
    min: queryInteger(query.min, 'min'),
    max: queryInteger(query.max, 'max'),
    from: queryDate(query.from, 'from'),
    to: queryDate(query.to, 'to'),
  };
}

function matchesFilters(transaction, filters, context, data) {
  if (filters.ids && !filters.ids.includes(transaction.id)) return false;
  if (
    filters.accountId &&
    transaction.accountId !== filters.accountId &&
    transaction.toAccountId !== filters.accountId
  ) {
    return false;
  }
  if (
    filters.categoryId &&
    !categoryParts(transaction).some((part) =>
      filters.categoryId === 'uncategorized'
        ? part.categoryId == null
        : part.categoryId === filters.categoryId,
    )
  ) {
    return false;
  }
  if (
    filters.group &&
    !categoryParts(transaction).some(
      (part) =>
        (context.categories.get(part.categoryId)?.group ?? 'Uncategorized') ===
        filters.group,
    )
  )
    return false;
  if (filters.kind && transaction.kind !== filters.kind) {
    return false;
  }
  if (filters.status && transaction.status !== filters.status) {
    return false;
  }
  if (
    filters.paymentMethod &&
    transaction.paymentMethod !== filters.paymentMethod
  ) {
    return false;
  }
  if (filters.tag && !(transaction.tags ?? []).includes(filters.tag)) {
    return false;
  }
  if (filters.recurringId && transaction.recurringId !== filters.recurringId) {
    return false;
  }
  if (filters.q) {
    const needle = filters.q.toLowerCase();
    const haystack =
      `${transaction.payee ?? ''}\n${transaction.note ?? ''}`.toLowerCase();
    if (!haystack.includes(needle)) {
      return false;
    }
  }
  if (filters.min !== undefined || filters.max !== undefined) {
    const account = context.accounts.get(transaction.accountId);
    // The renderer sends the bounds in the base currency, so compare a
    // foreign-currency amount by its converted value. An orphaned
    // transaction keeps the raw comparison.
    const amount = account
      ? convertHistoricalMinor(
          transaction.amount,
          account.currency,
          data.settings.currency,
          {
            date: transaction.date,
            observations: data.fxObservations ?? [],
            fxRates: data.settings.fxRates,
            override: transaction.fxOverride,
          },
        ).minor
      : transaction.amount;
    if (filters.min !== undefined && amount < filters.min) {
      return false;
    }
    if (filters.max !== undefined && amount > filters.max) {
      return false;
    }
  }
  if (filters.from && transaction.date < filters.from) {
    return false;
  }
  if (filters.to && transaction.date > filters.to) {
    return false;
  }
  return true;
}

function compareText(left, right) {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function compareTransactions(left, right, sort) {
  const direction = sort.direction === 'asc' ? 1 : -1;
  const primary =
    sort.field === 'amount'
      ? left.amount - right.amount
      : compareText(left.date, right.date);
  if (primary !== 0) {
    return primary * direction;
  }
  const created = compareText(left.createdAt ?? '', right.createdAt ?? '');
  if (created !== 0) {
    return -created;
  }
  return compareText(left.id, right.id);
}

/**
 * Lists transactions with the documented filters, sorting and pagination.
 * `accountId` matches either leg of a transfer. The response is
 * `{ items, page, limit, total }`; `limit` defaults to 50 and is clamped to
 * 200, and a page past the end returns an empty item list.
 */
export function listTransactions({ store }, query = {}) {
  const data = store.data;
  const filters = parseFilters(query);
  const sort = querySort(query.sort);
  const page = queryInteger(query.page, 'page', { min: 1 }) ?? 1;
  const requestedLimit =
    queryInteger(query.limit, 'limit', { min: 1 }) ?? DEFAULT_PAGE_SIZE;
  const limit = Math.min(requestedLimit, MAX_PAGE_SIZE);
  const context = viewContext(data);

  const matching = (data.transactions ?? [])
    .filter((transaction) =>
      matchesFilters(transaction, filters, context, data),
    )
    .sort((left, right) => compareTransactions(left, right, sort));

  const start = (page - 1) * limit;

  return {
    items: matching
      .slice(start, start + limit)
      .map((transaction) => toItem(transaction, context, data)),
    page,
    limit,
    total: matching.length,
  };
}

/** Selects every transaction matching the list filters without pagination. */
export function selectTransactions(store, query = {}) {
  const data = store.data;
  const filters = parseFilters(query);
  const sort = querySort(query.sort);
  const context = viewContext(data);

  return (data.transactions ?? [])
    .filter((transaction) =>
      matchesFilters(transaction, filters, context, data),
    )
    .sort((left, right) => compareTransactions(left, right, sort))
    .map((transaction) => toItem(transaction, context, data));
}

/** Returns one transaction with its resolved names and base amount. */
export function getTransaction({ store }, id) {
  const data = store.data;
  const transaction = (data.transactions ?? []).find((item) => item.id === id);
  if (!transaction) {
    throw notFound('Transaction not found.');
  }
  return toItem(transaction, viewContext(data), data);
}

/**
 * Creates a transaction. `currency` is copied from the source account (a
 * body value must agree) and a transfer fills `toCurrency` and `toAmount`
 * from its accounts. The draft is validated as a whole store before the
 * update commits.
 */
export async function createTransaction(
  { store, now = () => new Date(), onCreate },
  body,
) {
  const input = validate(body ?? {}, CREATE_SCHEMA);
  const timestamp = now().toISOString();
  let created;

  await store.update((draft) => {
    const source = findAccount(draft, input.accountId, 'accountId');
    if (input.currency !== undefined && input.currency !== source.currency) {
      throw fieldError(
        'Currency is not valid.',
        'currency',
        `Expected the account currency (${source.currency}).`,
      );
    }

    const record = {
      id: randomUUID(),
      date: input.date,
      kind: input.kind,
      amount: input.amount,
      currency: source.currency,
      accountId: input.accountId,
      paymentMethod: input.paymentMethod ?? null,
      toAccountId: null,
      toAmount: null,
      toCurrency: null,
      categoryId: input.categoryId ?? null,
      ...(input.categoryAllocations
        ? { categoryAllocations: input.categoryAllocations }
        : {}),
      payee: input.payee,
      note: input.note ?? null,
      status: input.status ?? 'cleared',
      recurringId: null,
      fxOverride: input.fxOverride ?? null,
      tags: input.tags ?? [],
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    if (input.kind === 'transfer') {
      if (input.categoryId !== undefined && input.categoryId !== null) {
        rejectTransferCategory();
      }
      if (input.toAccountId !== undefined && input.toAccountId !== null) {
        record.toAccountId = input.toAccountId;
        resolveTransfer(draft, record, input.toAmount);
      }
    } else {
      if (
        (input.toAccountId !== undefined && input.toAccountId !== null) ||
        (input.toAmount !== undefined && input.toAmount !== null)
      ) {
        rejectDestinationLeg(
          input.toAccountId !== undefined && input.toAccountId !== null
            ? 'toAccountId'
            : 'toAmount',
        );
      }
      if (record.categoryId !== null) {
        checkCategory(draft, record.categoryId, record.kind);
      }
      for (const part of record.categoryAllocations ?? [])
        checkCategory(draft, part.categoryId, record.kind);
    }

    created = validateTransaction(record, draft.accounts);
    draft.transactions.push(structuredClone(created));
    onCreate?.(draft, created);
    validateStore(draft);
  });

  return toItem(created, viewContext(store.data), store.data);
}

/**
 * Updates a transaction. Only the editable fields are accepted; `currency`,
 * `toCurrency` and `recurringId` are managed by the server and rejected as
 * unknown fields. Currency and destination leg are re-derived from the
 * accounts, so moving a transfer to an account with another currency needs a
 * new `toAmount`.
 */
export async function updateTransaction(
  { store, now = () => new Date() },
  id,
  body,
) {
  const changes = validate(body ?? {}, UPDATE_SCHEMA);
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    const index = (draft.transactions ?? []).findIndex(
      (item) => item.id === id,
    );
    if (index === -1) {
      throw notFound('Transaction not found.');
    }
    const current = draft.transactions[index];
    const next = {
      ...structuredClone(current),
      ...changes,
      updatedAt: timestamp,
    };
    if (changes.categoryAllocations) {
      if (changes.categoryId != null) {
        throw fieldError(
          'Transaction is not valid.',
          'categoryAllocations',
          'Choose either a single category or split allocations.',
        );
      }
      next.categoryId = null;
    } else if (
      changes.categoryId != null ||
      changes.categoryAllocations === null ||
      next.kind === 'transfer'
    ) {
      delete next.categoryAllocations;
    }

    if (next.kind === 'transfer') {
      if (changes.categoryId !== undefined && changes.categoryId !== null) {
        rejectTransferCategory();
      }
      next.categoryId = null;

      if (next.toAccountId !== undefined && next.toAccountId !== null) {
        const target = findAccount(draft, next.toAccountId, 'toAccountId');
        const explicit = changes.toAmount !== undefined;
        const requested = explicit
          ? changes.toAmount
          : current.toCurrency === target.currency
            ? current.toAmount
            : undefined;
        resolveTransfer(draft, next, requested, explicit);
      } else {
        next.toAccountId = null;
      }
    } else {
      if (
        (changes.toAccountId !== undefined && changes.toAccountId !== null) ||
        (changes.toAmount !== undefined && changes.toAmount !== null)
      ) {
        rejectDestinationLeg(
          changes.toAccountId !== undefined && changes.toAccountId !== null
            ? 'toAccountId'
            : 'toAmount',
        );
      }
      next.toAccountId = null;
      next.toAmount = null;
      next.toCurrency = null;

      const source = findAccount(draft, next.accountId, 'accountId');
      next.currency = source.currency;
      if (next.categoryId !== null) {
        checkCategory(draft, next.categoryId, next.kind);
      }
      for (const part of next.categoryAllocations ?? [])
        checkCategory(draft, part.categoryId, next.kind);
    }

    updated = validateTransaction(next, draft.accounts);
    draft.transactions[index] = structuredClone(updated);
    validateStore(draft);
  });

  return toItem(updated, viewContext(store.data), store.data);
}

/**
 * Deletes a transaction and clears `transactionId` on every contribution that
 * referenced it, so no dangling reference survives.
 */
export async function deleteTransaction({ store }, id) {
  return store.updateRecoverable('transaction', id, (draft) => {
    const transaction = (draft.transactions ?? []).find(
      (item) => item.id === id,
    );
    if (!transaction) {
      throw notFound('Transaction not found.');
    }
    const contributions = [];
    draft.transactions = draft.transactions.filter((item) => item.id !== id);
    for (const contribution of draft.contributions ?? []) {
      if (contribution.transactionId === id) {
        contribution.transactionId = null;
        contributions.push(structuredClone(contribution));
      }
    }
    validateStore(draft);
    return { transaction: structuredClone(transaction), contributions };
  });
}

/**
 * Distinct payees across all transactions, optionally filtered by a
 * case-insensitive `q`, sorted alphabetically and capped at 200.
 */
export function listPayees({ store }, query = {}) {
  const needle = queryString(query.q)?.toLowerCase();
  const seen = new Set();
  for (const transaction of store.data.transactions ?? []) {
    if (typeof transaction.payee === 'string' && transaction.payee.length > 0) {
      seen.add(transaction.payee);
    }
  }
  const items = [...seen]
    .filter((payee) => !needle || payee.toLowerCase().includes(needle))
    .sort(compareText)
    .slice(0, MAX_PAGE_SIZE);
  return { items };
}

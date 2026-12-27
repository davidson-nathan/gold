import { today } from '../domain/dates.js';
import { randomUUID } from 'node:crypto';
import {
  installmentCommitments,
  installmentDates,
  installmentView,
  splitInstallments,
} from '../domain/credit-installments.js';
import { AppError, notFound } from '../errors.js';
import { validateCreditInstallment, validateStore } from '../store/schema.js';
import { isValidDate, isValidMonth } from '../validation.js';
import { createTransaction } from './transactions.js';

function invalid(field, message) {
  return new AppError(
    'VALIDATION_ERROR',
    422,
    'Installment agreement is not valid.',
    [{ field, message }],
  );
}
function conflict(message) {
  return new AppError('CONFLICT', 409, message);
}
function positive(value, field) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw invalid(field, 'Expected a positive safe integer in minor units.');
  return value;
}
function find(data, id) {
  const agreement = data.creditInstallments.find((a) => a.id === id);
  if (!agreement) throw notFound('Installment agreement not found.');
  return agreement;
}
function itemFor(agreement, id) {
  const item = agreement.items.find((i) => i.id === id);
  if (!item) throw notFound('Installment not found.');
  return item;
}
function checkRevision(agreement, revision) {
  if (revision !== agreement.revision)
    throw conflict(
      'This agreement changed. Reload and review it before saving.',
    );
}
function touch(agreement, now) {
  agreement.revision += 1;
  agreement.updatedAt = now().toISOString();
}
function build(data, body, now) {
  const card = data.accounts.find((a) => a.id === body.cardId);
  if (!card || card.type !== 'credit' || card.archived)
    throw invalid('cardId', 'Choose an active credit account.');
  const category = data.categories.find((c) => c.id === body.categoryId);
  if (!category || category.kind !== 'expense' || category.archived)
    throw invalid('categoryId', 'Choose an active expense category.');
  if (body.currency && body.currency !== card.currency)
    throw invalid('currency', 'Currency must match the card.');
  if (!isValidDate(body.purchaseDate))
    throw invalid('purchaseDate', 'Enter a valid purchase date.');
  if (
    !isValidMonth(body.firstBillingMonth) ||
    body.firstBillingMonth < body.purchaseDate.slice(0, 7)
  )
    throw invalid(
      'firstBillingMonth',
      'Choose a billing month on or after the purchase month.',
    );
  const total = positive(body.total, 'total');
  const count = body.count;
  let amounts;
  try {
    amounts = splitInstallments(total, count);
  } catch (error) {
    throw invalid('count', error.message);
  }
  if (body.amounts !== undefined) {
    if (!Array.isArray(body.amounts) || body.amounts.length !== count)
      throw invalid('amounts', 'Enter one amount per installment.');
    amounts = body.amounts.map((n) => positive(n, 'amounts'));
    if (amounts.reduce((sum, n) => sum + BigInt(n), 0n) !== BigInt(total))
      throw invalid(
        'amounts',
        'Amounts must equal the explicit total, including fees.',
      );
  }
  const day = card.statementDay ?? Number(body.purchaseDate.slice(-2));
  let dates;
  try {
    dates = installmentDates(body.firstBillingMonth, count, day);
  } catch {
    throw invalid(
      'firstBillingMonth',
      'Schedule exceeds the supported date range.',
    );
  }
  if (body.expectedDates !== undefined) {
    if (
      !Array.isArray(body.expectedDates) ||
      body.expectedDates.length !== count
    )
      throw invalid('expectedDates', 'Enter one date per installment.');
    dates = dates.map((d, index) => ({
      ...d,
      expectedDate: body.expectedDates[index],
    }));
  }
  for (const d of dates) {
    if (
      !isValidDate(d.expectedDate) ||
      d.expectedDate.slice(0, 7) !== d.month ||
      d.expectedDate < body.purchaseDate
    )
      throw invalid(
        'expectedDates',
        'Each expected date must be in its billing month and on or after purchase.',
      );
  }
  if (
    typeof body.payee !== 'string' ||
    !body.payee.trim() ||
    body.payee.trim().length > 80
  )
    throw invalid('payee', 'Enter a payee of up to 80 characters.');
  const timestamp = now().toISOString();
  return {
    id: randomUUID(),
    cardId: card.id,
    categoryId: category.id,
    payee: body.payee.trim(),
    currency: card.currency,
    originalTotal: total,
    total,
    purchaseDate: body.purchaseDate,
    firstBillingMonth: body.firstBillingMonth,
    revision: 1,
    items: dates.map((d, index) => ({
      id: randomUUID(),
      ...d,
      amount: amounts[index],
      cancelled: false,
      transactionId: null,
    })),
    refunds: [],
    payoffTransactionId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}
export function previewInstallment({ store, now = () => new Date() }, body) {
  const agreement = build(store.data, body ?? {}, now);
  validateCreditInstallment(agreement);
  return installmentView(agreement, store.data);
}
export function listInstallments({ store }, query = {}) {
  const data = store.data;
  return {
    items: data.creditInstallments
      .filter((a) => !query.cardId || a.cardId === query.cardId)
      .map((a) => installmentView(a, data)),
    commitments: installmentCommitments(data, {
      cardId: query.cardId,
      ...(isValidMonth(query.month)
        ? { from: query.month + '-01', to: query.month + '-31' }
        : {}),
    }),
  };
}
export function getInstallment({ store }, id) {
  return installmentView(find(store.data, id), store.data);
}
export async function createInstallment(
  { store, now = () => new Date() },
  body,
) {
  let saved;
  await store.update((draft) => {
    saved = build(draft, body ?? {}, now);
    draft.creditInstallments.push(saved);
    validateStore(draft);
  });
  return installmentView(saved, store.data);
}
function link(draft, agreement, item, transactionId) {
  if (item.cancelled || item.transactionId)
    throw conflict('Installment is cancelled or already linked.');
  const tx = draft.transactions.find((t) => t.id === transactionId);
  if (
    !tx ||
    tx.kind !== 'expense' ||
    tx.accountId !== agreement.cardId ||
    tx.currency !== agreement.currency
  )
    throw invalid(
      'transactionId',
      'Choose an expense on this card in the agreement currency.',
    );
  if (tx.amount !== item.amount)
    throw invalid(
      'transactionId',
      'Charge differs from the plan. Review the future schedule and total first.',
    );
  if (
    draft.creditInstallments.some(
      (a) =>
        a.items.some((i) => i.transactionId === tx.id) ||
        a.refunds.some((r) => r.transactionId === tx.id),
    )
  )
    throw conflict('Transaction is already linked.');
  item.transactionId = tx.id;
}
export async function linkInstallment(
  { store, now = () => new Date() },
  id,
  itemId,
  body,
) {
  let saved;
  await store.update((draft) => {
    saved = find(draft, id);
    checkRevision(saved, body?.revision);
    link(draft, saved, itemFor(saved, itemId), body?.transactionId);
    touch(saved, now);
    validateStore(draft);
  });
  return installmentView(saved, store.data);
}
export async function unlinkInstallment(
  { store, now = () => new Date() },
  id,
  itemId,
  body,
) {
  let saved;
  await store.update((draft) => {
    saved = find(draft, id);
    checkRevision(saved, body?.revision);
    const item = itemFor(saved, itemId);
    if (!item.transactionId) throw conflict('Installment is not linked.');
    if (
      saved.refunds.some((r) => r.originalTransactionId === item.transactionId)
    )
      throw conflict('Remove the associated refund link first.');
    item.transactionId = null;
    touch(saved, now);
    validateStore(draft);
  });
  return installmentView(saved, store.data);
}
/** Only unlinked items can change. Explicit total and confirmation are required. */
export async function reviseInstallment(
  { store, now = () => new Date() },
  id,
  body,
) {
  let saved;
  await store.update((draft) => {
    saved = find(draft, id);
    checkRevision(saved, body?.revision);
    if (body.confirm !== true || !Array.isArray(body.items))
      throw invalid('confirm', 'Review and confirm the revised schedule.');
    if (!Number.isSafeInteger(body.total) || body.total < 0)
      throw invalid('total', 'Enter a nonnegative safe total.');
    const seen = new Set();
    for (const change of body.items) {
      const item = itemFor(saved, change.id);
      if (seen.has(item.id)) throw invalid('items', 'Duplicate installment.');
      seen.add(item.id);
      if (item.transactionId)
        throw conflict(
          'Linked history cannot be changed. Correct the ledger explicitly first.',
        );
      const changing =
        (change.amount !== undefined && change.amount !== item.amount) ||
        (change.cancelled !== undefined &&
          change.cancelled !== item.cancelled) ||
        (change.expectedDate !== undefined &&
          change.expectedDate !== item.expectedDate);
      if (changing && item.expectedDate < today(now()))
        throw conflict(
          'Past installments cannot be revised. Review the ledger and create an explicit correction.',
        );
      if (change.amount !== undefined)
        item.amount = positive(change.amount, 'amount');
      if (change.cancelled !== undefined) {
        if (typeof change.cancelled !== 'boolean')
          throw invalid('cancelled', 'Expected a boolean.');
        item.cancelled = change.cancelled;
      }
      if (change.expectedDate !== undefined) {
        if (
          !isValidDate(change.expectedDate) ||
          change.expectedDate.slice(0, 7) !== item.month
        )
          throw invalid(
            'expectedDate',
            'Expected date must be within the billing month.',
          );
        item.expectedDate = change.expectedDate;
      }
    }
    if (body.payoffTransactionId) {
      const tx = draft.transactions.find(
        (t) => t.id === body.payoffTransactionId,
      );
      if (
        !tx ||
        tx.status !== 'cleared' ||
        !(
          (tx.kind === 'expense' &&
            tx.accountId === saved.cardId &&
            tx.currency === saved.currency) ||
          (tx.kind === 'transfer' &&
            tx.toAccountId === saved.cardId &&
            tx.toCurrency === saved.currency)
        )
      )
        throw invalid(
          'payoffTransactionId',
          'Select a cleared card charge or payment for early payoff.',
        );
      saved.payoffTransactionId = tx.id;
    }
    saved.total = body.total;
    touch(saved, now);
    validateStore(draft);
  });
  return installmentView(saved, store.data);
}
function applyRefund(draft, saved, body) {
  if (body.confirm !== true)
    throw invalid('confirm', 'Confirm the refund and original charge.');
  const original = saved.items.find(
    (i) => i.transactionId === body.originalTransactionId,
  );
  const tx = draft.transactions.find((t) => t.id === body.transactionId);
  if (
    !original ||
    !tx ||
    tx.kind !== 'income' ||
    tx.accountId !== saved.cardId ||
    tx.currency !== saved.currency
  )
    throw invalid(
      'transactionId',
      'Choose a card credit and its original linked charge.',
    );
  const prior = saved.refunds
    .filter((r) => r.originalTransactionId === original.transactionId)
    .reduce((n, r) => n + r.amount, 0);
  if (prior + tx.amount > original.amount)
    throw invalid('transactionId', 'Refunds exceed the original charge.');
  saved.refunds.push({
    transactionId: tx.id,
    originalTransactionId: original.transactionId,
    amount: tx.amount,
  });
}
export async function linkRefund({ store, now = () => new Date() }, id, body) {
  let saved;
  await store.update((draft) => {
    saved = find(draft, id);
    checkRevision(saved, body?.revision);
    applyRefund(draft, saved, body);
    touch(saved, now);
    validateStore(draft);
  });
  return installmentView(saved, store.data);
}
export async function unlinkRefund(
  { store, now = () => new Date() },
  id,
  body,
) {
  let saved;
  await store.update((draft) => {
    saved = find(draft, id);
    checkRevision(saved, body?.revision);
    if (body.confirm !== true)
      throw invalid('confirm', 'Confirm removal of the refund link.');
    const index = saved.refunds.findIndex(
      (r) => r.transactionId === body.transactionId,
    );
    if (index < 0) throw notFound('Refund link not found.');
    saved.refunds.splice(index, 1);
    touch(saved, now);
    validateStore(draft);
  });
  return installmentView(saved, store.data);
}
export async function recordRefund(ctx, id, body) {
  return createTransaction(
    {
      ...ctx,
      onCreate(draft, tx) {
        const agreement = find(draft, id);
        checkRevision(agreement, body?.revision);
        applyRefund(draft, agreement, {
          confirm: body.confirm,
          originalTransactionId: body.originalTransactionId,
          transactionId: tx.id,
        });
        touch(agreement, ctx.now ?? (() => new Date()));
      },
    },
    body?.transaction,
  );
}
export async function recordInstallment(ctx, id, itemId, body) {
  const { revision, transaction } = body ?? {};
  return createTransaction(
    {
      ...ctx,
      onCreate(draft, tx) {
        const agreement = find(draft, id);
        checkRevision(agreement, revision);
        link(draft, agreement, itemFor(agreement, itemId), tx.id);
        touch(agreement, ctx.now ?? (() => new Date()));
      },
    },
    transaction,
  );
}

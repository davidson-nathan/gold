import { monthRange } from './dates.js';

const BANK_ACCOUNT_TYPES = new Set(['checking', 'savings']);

function addTotal(totals, currency, field, amount) {
  if (!totals.has(currency)) {
    totals.set(currency, {
      currency,
      clearedExpenses: 0,
      debitCardPurchases: 0,
      unclassifiedExpenses: 0,
      transfersOut: 0,
      pendingExpenses: 0,
    });
  }
  totals.get(currency)[field] += amount;
}

/**
 * Builds native-currency debit totals and activity for one calendar month.
 * Expense classifications depend on transaction metadata, not account type.
 */
export function summarizeDebits(store, month, accountId) {
  const { start, end } = monthRange(month);
  const accounts = new Map(
    (store.accounts ?? []).map((account) => [account.id, account]),
  );
  const categories = new Map(
    (store.categories ?? []).map((category) => [category.id, category]),
  );
  const totals = new Map();
  const activity = [];

  for (const transaction of store.transactions ?? []) {
    if (transaction.date < start || transaction.date > end) {
      continue;
    }

    const account = accounts.get(transaction.accountId);
    if (!account || !BANK_ACCOUNT_TYPES.has(account.type)) {
      continue;
    }
    if (accountId && transaction.accountId !== accountId) {
      continue;
    }

    const category = categories.get(transaction.categoryId);
    const row = {
      id: transaction.id,
      date: transaction.date,
      payee: transaction.payee,
      description: transaction.payee,
      category: transaction.categoryAllocations?.length
        ? 'Split categories'
        : (category?.name ?? null),
      accountName: account.name,
      paymentMethod: transaction.paymentMethod ?? null,
      amountMinor: transaction.amount,
      currency: account.currency,
      status: transaction.status,
      kind: transaction.kind,
    };

    if (transaction.kind === 'transfer') {
      addTotal(totals, account.currency, 'transfersOut', transaction.amount);
      activity.push(row);
      continue;
    }
    if (transaction.kind !== 'expense') {
      continue;
    }
    if (transaction.status === 'pending') {
      addTotal(totals, account.currency, 'pendingExpenses', transaction.amount);
      activity.push(row);
      continue;
    }
    if (transaction.status !== 'cleared') {
      continue;
    }

    addTotal(totals, account.currency, 'clearedExpenses', transaction.amount);
    if (transaction.paymentMethod === 'debit') {
      addTotal(
        totals,
        account.currency,
        'debitCardPurchases',
        transaction.amount,
      );
    }
    if (!transaction.paymentMethod) {
      addTotal(
        totals,
        account.currency,
        'unclassifiedExpenses',
        transaction.amount,
      );
    }
    activity.push(row);
  }

  activity.sort(
    (left, right) =>
      right.date.localeCompare(left.date) || right.id.localeCompare(left.id),
  );

  return {
    byCurrency: [...totals.values()].sort((left, right) =>
      left.currency.localeCompare(right.currency),
    ),
    activity,
  };
}

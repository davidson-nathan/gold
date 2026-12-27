import { toBase } from './money.js';

/**
 * Account types that count as assets in net worth: checking, savings, cash,
 * investment and other. An investment account contributes its cash balance
 * plus the value of its holdings.
 */
const ASSET_ACCOUNT_TYPES = new Set([
  'checking',
  'savings',
  'cash',
  'investment',
  'other',
]);

/**
 * Account types that count as liabilities in net worth: credit and loan. A
 * liability's owed amount is the negated balance, so a card carrying debt has
 * a positive owed value and an overpaid card has a negative one.
 */
const LIABILITY_ACCOUNT_TYPES = new Set(['credit', 'loan']);

export const CASH_ACCOUNT_TYPES = Object.freeze(
  new Set(['checking', 'savings', 'cash', 'other']),
);

/**
 * Transaction statuses that do not move money. Schema version 1 stores
 * `cleared` or `pending`; `cancelled` and `void` are tolerated so a future
 * status cannot silently count as posted.
 */
const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);

function isWithinDate(record, upTo) {
  return !upTo || String(record.date) <= upTo;
}

/**
 * Computes every account balance in the account's own currency (integer
 * minor units).
 *
 * The balance starts at `initialBalance` and applies the posted records:
 * income `+amount` on `accountId`, expense `-amount` on `accountId`, transfer
 * `-amount` on `accountId` and `+toAmount` on `toAccountId`, buy `-amount` and
 * sell `+amount` for activities. Pending (and any cancelled or void)
 * transactions are ignored. When `upTo` is given (a `YYYY-MM-DD` date) only
 * records dated on or before it are applied.
 *
 * Returns a map of account id to balance. Accounts without records keep their
 * initial balance.
 */
export function accountBalances(store, { upTo } = {}) {
  const balances = {};

  for (const account of store.accounts ?? []) {
    balances[account.id] = account.initialBalance ?? 0;
  }

  for (const transaction of store.transactions ?? []) {
    if (
      NON_POSTING_STATUSES.has(transaction.status) ||
      !isWithinDate(transaction, upTo)
    ) {
      continue;
    }
    const amount = transaction.amount ?? 0;
    if (transaction.kind === 'income') {
      balances[transaction.accountId] =
        (balances[transaction.accountId] ?? 0) + amount;
    } else if (transaction.kind === 'expense') {
      balances[transaction.accountId] =
        (balances[transaction.accountId] ?? 0) - amount;
    } else if (transaction.kind === 'transfer') {
      balances[transaction.accountId] =
        (balances[transaction.accountId] ?? 0) - amount;
      if (transaction.toAccountId) {
        balances[transaction.toAccountId] =
          (balances[transaction.toAccountId] ?? 0) +
          (transaction.toAmount ?? 0);
      }
    }
  }

  for (const activity of store.activities ?? []) {
    if (!isWithinDate(activity, upTo)) {
      continue;
    }
    const amount = activity.amount ?? 0;
    const delta =
      activity.type === 'buy' ? -amount : activity.type === 'sell' ? amount : 0;
    balances[activity.accountId] = (balances[activity.accountId] ?? 0) + delta;
  }

  return balances;
}

/**
 * Extends an account with its derived figures in the account currency and
 * their base currency conversions:
 *
 * - `balance` and `balanceBase` for every account.
 * - `owed` and `owedBase` for credit and loan accounts (`-balance`), zero
 *   otherwise.
 * - `available` and `availableBase` for credit accounts
 *   (`creditLimit - owed`), zero otherwise.
 * - `utilization` for credit accounts (`owed / creditLimit` rounded to four
 *   decimals), zero otherwise.
 * - `cash` and `cashBase` for investment accounts (the account balance).
 * - `holdingsValue` and `holdingsValueBase` for investment accounts, taken
 *   from the supplied native holdings value.
 */
export function summarizeAccount(
  account,
  balance = 0,
  holdingsValue = 0,
  settings,
) {
  const currency = account.currency;
  const isLiability = LIABILITY_ACCOUNT_TYPES.has(account.type);
  const isCredit = account.type === 'credit';
  const isInvestment = account.type === 'investment';

  const owed = isLiability ? -balance : 0;
  const available = isCredit ? (account.creditLimit ?? 0) - owed : 0;
  const creditLimit = account.creditLimit ?? 0;
  const utilization =
    isCredit && creditLimit > 0 ? Number((owed / creditLimit).toFixed(4)) : 0;
  const cash = isInvestment ? balance : 0;
  const value = isInvestment ? holdingsValue : 0;

  return {
    ...account,
    balance,
    balanceBase: toBase(balance, currency, settings),
    owed,
    owedBase: toBase(owed, currency, settings),
    available,
    availableBase: toBase(available, currency, settings),
    utilization,
    cash,
    cashBase: toBase(cash, currency, settings),
    holdingsValue: value,
    holdingsValueBase: toBase(value, currency, settings),
  };
}

function countWhere(items, predicate) {
  let count = 0;
  for (const item of items ?? []) {
    if (predicate(item)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Counts the entities that point at an account:
 *
 * - `transactions`: transactions whose `accountId` or `toAccountId` is the
 *   account.
 * - `recurring`: recurring rules whose `accountId` or `toAccountId` is the
 *   account.
 * - `holdings`: holdings whose `accountId` is the account.
 * - `goals`: goals whose `linkedAccountId` or `roundUpAccountId` is the account.
 */
export function accountReferences(store, accountId) {
  const onAccount = (record) =>
    record.accountId === accountId || record.toAccountId === accountId;

  return {
    transactions: countWhere(store.transactions, onAccount),
    recurring: countWhere(store.recurring, onAccount),
    holdings: countWhere(
      store.holdings,
      (holding) => holding.accountId === accountId,
    ),
    goals: countWhere(
      store.goals,
      (goal) =>
        goal.linkedAccountId === accountId ||
        goal.roundUpAccountId === accountId,
    ),
    debtGoals: countWhere(
      store.debtGoals,
      (goal) => goal.accountId === accountId,
    ),
  };
}

/**
 * Splits net worth into assets, liabilities and the difference, both in the
 * base currency and per currency in native minor units.
 *
 * Asset account types are checking, savings, cash, investment and other; an
 * investment account adds its holdings value to its cash balance. Liability
 * account types are credit and loan and contribute the negated balance as
 * owed. Every native amount is converted to the base currency with
 * `settings.currency` and `settings.fxRates` before the base totals are
 * summed.
 *
 * Returns `{ assets, liabilities, netWorth, byCurrency }` where `byCurrency`
 * holds `{ assets, liabilities, netWorth }` in native minor units for each
 * currency that an account uses.
 */
export function netWorthParts(
  store,
  balances = {},
  holdingsValueByAccount = {},
  settings = store.settings,
  valuationDate = null,
  fx = null,
) {
  const convert = (amount, currency) =>
    fx && valuationDate
      ? fx.convert(amount, currency, valuationDate)
      : toBase(amount, currency, settings);
  const totals = { assets: 0, liabilities: 0 };
  const byCurrency = {};

  for (const account of store.accounts ?? []) {
    const currency = account.currency;
    const balance = balances[account.id] ?? 0;
    const bucket = (byCurrency[currency] ??= {
      assets: 0,
      liabilities: 0,
      netWorth: 0,
    });

    if (ASSET_ACCOUNT_TYPES.has(account.type)) {
      const native = balance + (holdingsValueByAccount[account.id] ?? 0);
      totals.assets += convert(native, currency);
      bucket.assets += native;
    } else if (LIABILITY_ACCOUNT_TYPES.has(account.type)) {
      const native = -balance;
      totals.liabilities += convert(native, currency);
      bucket.liabilities += native;
    }
  }

  for (const bucket of Object.values(byCurrency)) {
    bucket.netWorth = bucket.assets - bucket.liabilities;
  }

  return {
    assets: totals.assets,
    liabilities: totals.liabilities,
    netWorth: totals.assets - totals.liabilities,
    byCurrency,
  };
}

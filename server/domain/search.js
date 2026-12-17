/**
 * Read-only global search over a store snapshot.
 *
 * The query is trimmed and case folded once, then matched against the display
 * fields of each group: transaction payee and note, account and category
 * names, recurring rule names, goal names, and holding symbol and name. A
 * numeric query also matches transaction amounts, read as a decimal amount and
 * compared in minor units against the native amount and the transfer
 * destination amount.
 *
 * Every function here is pure: nothing reads the clock, nothing is stored and
 * the input store is never mutated. Results within a group are ranked with
 * prefix matches first; transactions then follow date descending and
 * `createdAt` descending, every other group follows the name.
 */

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 50;
const AMOUNT_PATTERN = /^\d+(?:\.\d{1,2})?$/;

function normalize(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function contains(value, needle) {
  return normalize(value).includes(needle);
}

function parseAmount(needle) {
  if (!AMOUNT_PATTERN.test(needle)) {
    return null;
  }
  const value = Number(needle);
  if (!Number.isFinite(value)) {
    return null;
  }
  return Math.round(value * 100);
}

function prefixRank(value, needle) {
  return normalize(value).startsWith(needle) ? 0 : 1;
}

function compareNames(left, right) {
  return String(left.name ?? '').localeCompare(String(right.name ?? ''));
}

function byRankThenName(needle) {
  return (left, right) =>
    prefixRank(left.name, needle) - prefixRank(right.name, needle) ||
    compareNames(left, right);
}

function compareDescending(left, right) {
  if (left === right) {
    return 0;
  }
  return left < right ? 1 : -1;
}

function byRankThenNewest(needle) {
  return (left, right) =>
    prefixRank(left.payee, needle) - prefixRank(right.payee, needle) ||
    compareDescending(left.date, right.date) ||
    compareDescending(left.createdAt, right.createdAt);
}

function resolveLimit(options) {
  const requested = options?.limit;
  if (!Number.isInteger(requested)) {
    return DEFAULT_LIMIT;
  }
  return Math.min(MAX_LIMIT, Math.max(1, requested));
}

function matchesTransaction(transaction, needle, amount) {
  if (
    contains(transaction.payee, needle) ||
    contains(transaction.note, needle)
  ) {
    return true;
  }
  if (amount === null) {
    return false;
  }
  return transaction.amount === amount || transaction.toAmount === amount;
}

function transactionItem(transaction) {
  return {
    id: transaction.id,
    date: transaction.date,
    kind: transaction.kind,
    payee: transaction.payee,
    note: transaction.note ?? null,
    amount: transaction.amount,
    currency: transaction.currency,
    toAmount: transaction.toAmount ?? null,
    toCurrency: transaction.toCurrency ?? null,
    accountId: transaction.accountId,
    categoryId: transaction.categoryId ?? null,
  };
}

function accountItem(account) {
  return {
    id: account.id,
    name: account.name,
    type: account.type,
    currency: account.currency,
  };
}

function categoryItem(category) {
  return { id: category.id, name: category.name, kind: category.kind };
}

function recurringItem(rule) {
  return {
    id: rule.id,
    name: rule.name,
    type: rule.type,
    amount: rule.amount,
    currency: rule.currency,
  };
}

function goalItem(goal) {
  return {
    id: goal.id,
    name: goal.name,
    targetAmount: goal.targetAmount,
    currency: goal.currency,
  };
}

function holdingItem(holding) {
  return {
    id: holding.id,
    symbol: holding.symbol,
    name: holding.name,
    accountId: holding.accountId,
    currency: holding.currency,
  };
}

/**
 * Searches every group of the store for `query`.
 *
 * Returns `{ transactions, accounts, categories, recurring, goals, holdings }`
 * with at most `limit` items per group (default 5, clamped to 1..50). Archived
 * accounts, categories and goals, and inactive recurring rules, are excluded.
 */
export function searchStore(store, query, options = {}) {
  const needle = normalize(query);
  const amount = parseAmount(needle);
  const limit = resolveLimit(options);

  const transactions = (store.transactions ?? [])
    .filter((transaction) => matchesTransaction(transaction, needle, amount))
    .sort(byRankThenNewest(needle))
    .slice(0, limit)
    .map(transactionItem);

  const accounts = (store.accounts ?? [])
    .filter((account) => !account.archived && contains(account.name, needle))
    .sort(byRankThenName(needle))
    .slice(0, limit)
    .map(accountItem);

  const categories = (store.categories ?? [])
    .filter((category) => !category.archived && contains(category.name, needle))
    .sort(byRankThenName(needle))
    .slice(0, limit)
    .map(categoryItem);

  const recurring = (store.recurring ?? [])
    .filter((rule) => rule.active !== false && contains(rule.name, needle))
    .sort(byRankThenName(needle))
    .slice(0, limit)
    .map(recurringItem);

  const goals = (store.goals ?? [])
    .filter((goal) => !goal.archived && contains(goal.name, needle))
    .sort(byRankThenName(needle))
    .slice(0, limit)
    .map(goalItem);

  const holdings = (store.holdings ?? [])
    .filter(
      (holding) =>
        contains(holding.symbol, needle) || contains(holding.name, needle),
    )
    .sort(byRankThenName(needle))
    .slice(0, limit)
    .map(holdingItem);

  return { transactions, accounts, categories, recurring, goals, holdings };
}

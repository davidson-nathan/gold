import { daysInMonth, monthRange, today as todayOf } from './dates.js';
import { evaluateBudgets } from './budgets.js';
import { accountBalances, CASH_ACCOUNT_TYPES } from './ledger.js';
import { toBase } from './money.js';
import { expand } from './recurring.js';

const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);

function resolveToday(now) {
  if (typeof now === 'function') {
    return todayOf(now());
  }
  return todayOf(now ?? new Date());
}

function activeSettings(store, settings) {
  return settings ?? store.settings;
}

function isPosted(transaction) {
  return !NON_POSTING_STATUSES.has(transaction.status);
}

function isInRange(date, start, end) {
  return date >= start && date <= end;
}

function monthOccurrences(store, month) {
  const range = monthRange(month);
  return (store.recurring ?? []).flatMap((rule) =>
    expand(rule, { from: range.start, to: range.end }).map((date) => ({
      rule,
      date,
    })),
  );
}

function postedExpenses(store, start, end) {
  return (store.transactions ?? []).filter(
    (transaction) =>
      transaction.kind === 'expense' &&
      isPosted(transaction) &&
      isInRange(transaction.date, start, end),
  );
}

function convertedAmount(amount, currency, settings) {
  return toBase(amount, currency, settings);
}

function sumTransactions(transactions, settings) {
  return transactions.reduce(
    (sum, transaction) =>
      sum + convertedAmount(transaction.amount, transaction.currency, settings),
    0,
  );
}

function monthScopeMatch(categoryId, scopeType, scopeId, categories) {
  if (scopeType === 'total') {
    return true;
  }
  if (scopeType === 'category') {
    return categoryId === scopeId;
  }
  if (scopeType === 'group') {
    return categories.get(categoryId)?.group === scopeId;
  }
  return false;
}

function scopeRunRate(
  store,
  month,
  today,
  daysLeft,
  settings,
  item,
  categories,
) {
  const { start, end } = monthRange(month);
  const elapsedDays = elapsedDaysFor(month, today);
  if (elapsedDays === 0 || daysLeft === 0) {
    return 0;
  }

  const spent = postedExpenses(store, start, today < end ? today : end)
    .filter(
      (transaction) =>
        transaction.recurringId == null &&
        monthScopeMatch(
          transaction.categoryId,
          item.scopeType,
          item.scopeId,
          categories,
        ),
    )
    .reduce(
      (sum, transaction) =>
        sum +
        convertedAmount(transaction.amount, transaction.currency, settings),
      0,
    );
  return spent === 0
    ? 0
    : Math.round((spent * daysLeft) / Math.max(1, elapsedDays));
}

function elapsedDaysFor(month, date) {
  const { start, end } = monthRange(month);
  if (date < start) {
    return 0;
  }
  if (date > end) {
    return daysInMonth(month);
  }
  return Number(date.slice(8, 10));
}

function isCostRule(rule) {
  return rule.type === 'bill' || rule.type === 'subscription';
}

/**
 * Projects month expenses using posted activity, active recurring costs and a
 * daily run rate derived only from posted non-recurring expenses.
 */
export function projectedExpenses(
  store,
  month,
  settings,
  now,
  hypothetical = null,
) {
  const active = activeSettings(store, settings);
  const { start, end } = monthRange(month);
  const currentDate = resolveToday(now);
  const lastSpentDate = currentDate < end ? currentDate : end;
  const spentTransactions =
    currentDate < start ? [] : postedExpenses(store, start, lastSpentDate);
  const spent = sumTransactions(spentTransactions, active);
  const nonRecurringSpent = sumTransactions(
    spentTransactions.filter((transaction) => transaction.recurringId == null),
    active,
  );
  const daysInSelectedMonth = daysInMonth(month);
  const elapsedDays = elapsedDaysFor(month, currentDate);
  const daysLeft = daysInSelectedMonth - elapsedDays;
  const occurrences = monthOccurrences(store, month);
  const futurePostedExpenses = postedExpenses(store, start, end).filter(
    (transaction) => transaction.date > currentDate,
  );
  const recurringCosts = occurrences
    .filter(({ rule }) => isCostRule(rule))
    .reduce(
      (sum, { rule }) =>
        sum + convertedAmount(rule.amount, rule.currency, active),
      0,
    );
  const committed =
    sumTransactions(futurePostedExpenses, active) +
    recurringCosts +
    (hypothetical
      ? convertedAmount(hypothetical.amount, hypothetical.currency, active)
      : 0);
  const runRate =
    elapsedDays === 0 || nonRecurringSpent === 0
      ? 0
      : Math.round((nonRecurringSpent * daysLeft) / Math.max(1, elapsedDays));

  return {
    spent,
    committed,
    runRate,
    projected: spent + committed + runRate,
    daysLeft,
  };
}

/**
 * Projects the combined month-end balance of checking, savings, cash and
 * other accounts in the base currency.
 */
export function projectedLiquidBalance(
  store,
  month,
  settings,
  now,
  hypothetical = null,
) {
  const active = activeSettings(store, settings);
  const { end } = monthRange(month);
  const currentDate = resolveToday(now);
  const accounts = new Map(
    (store.accounts ?? []).map((account) => [account.id, account]),
  );
  const liquidAccounts = (store.accounts ?? []).filter((account) =>
    CASH_ACCOUNT_TYPES.has(account.type),
  );
  const balancesToday = accountBalances(store, { upTo: currentDate });
  const balancesEnd = accountBalances(store, { upTo: end });
  const totalLiquid = (balances) =>
    liquidAccounts.reduce(
      (sum, account) =>
        sum +
        convertedAmount(balances[account.id] ?? 0, account.currency, active),
      0,
    );
  const current = totalLiquid(balancesToday);
  let projected = totalLiquid(balancesEnd);

  for (const { rule } of monthOccurrences(store, month)) {
    if (rule.type === 'income') {
      projected += convertedAmount(rule.amount, rule.currency, active);
    } else if (isCostRule(rule)) {
      projected -= convertedAmount(rule.amount, rule.currency, active);
    } else if (rule.type === 'transfer') {
      if (CASH_ACCOUNT_TYPES.has(accounts.get(rule.toAccountId)?.type)) {
        projected += convertedAmount(rule.toAmount, rule.toCurrency, active);
      }
      if (CASH_ACCOUNT_TYPES.has(accounts.get(rule.accountId)?.type)) {
        projected -= convertedAmount(rule.amount, rule.currency, active);
      }
    }
  }

  projected -= projectedExpenses(store, month, active, now).runRate;
  if (
    hypothetical &&
    CASH_ACCOUNT_TYPES.has(accounts.get(hypothetical.accountId)?.type)
  ) {
    projected -= convertedAmount(
      hypothetical.amount,
      hypothetical.currency,
      active,
    );
  }
  return { current, projected };
}

/**
 * Adds base-currency projected spending and remaining allowance to each
 * evaluated budget without changing its native-currency spending fields.
 */
export function projectedBudgets(
  store,
  month,
  settings,
  now,
  hypothetical = null,
) {
  const active = activeSettings(store, settings);
  const result = evaluateBudgets(store, month, active, now);
  const { start, end } = monthRange(month);
  const currentDate = resolveToday(now);
  const occurrences = monthOccurrences(store, month).filter(({ rule }) =>
    isCostRule(rule),
  );
  const categories = new Map(
    (store.categories ?? []).map((category) => [category.id, category]),
  );
  const daysLeft = daysInMonth(month) - elapsedDaysFor(month, currentDate);

  return {
    ...result,
    items: result.items.map((item) => {
      const recurringCommitted = occurrences
        .filter(({ rule }) =>
          monthScopeMatch(
            rule.categoryId,
            item.scopeType,
            item.scopeId,
            categories,
          ),
        )
        .reduce(
          (sum, { rule }) =>
            sum + convertedAmount(rule.amount, rule.currency, active),
          0,
        );
      const runRate = scopeRunRate(
        store,
        month,
        currentDate,
        daysLeft,
        active,
        item,
        categories,
      );
      const hypotheticalAmount =
        hypothetical &&
        monthScopeMatch(
          hypothetical.categoryId,
          item.scopeType,
          item.scopeId,
          categories,
        )
          ? convertedAmount(hypothetical.amount, hypothetical.currency, active)
          : 0;
      const projectedSpent =
        item.spentBase + recurringCommitted + runRate + hypotheticalAmount;
      return {
        ...item,
        projectedSpent,
        projectedRemaining: item.amountBase - projectedSpent,
      };
    }),
  };
}

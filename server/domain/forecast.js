import { installmentCommitments } from './credit-installments.js';
import { daysInMonth, monthRange, today as todayOf } from './dates.js';
import { evaluateBudgets } from './budgets.js';
import { accountBalances, CASH_ACCOUNT_TYPES } from './ledger.js';
import { historicalConverter } from './money.js';
import { expand } from './recurring.js';
import { reserveOccurrences } from './reserves.js';
import { convertedCategoryParts } from './transaction-categories.js';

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

function sumTransactions(transactions, fx) {
  return transactions.reduce(
    (sum, transaction) => sum + fx.transaction(transaction),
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

function linkedInstallmentIds(store) {
  return new Set(
    (store.creditInstallments ?? []).flatMap((a) =>
      a.items.map((i) => i.transactionId).filter(Boolean),
    ),
  );
}

function scopeRunRate(store, month, today, daysLeft, item, categories, fx) {
  const { start, end } = monthRange(month);
  const elapsedDays = elapsedDaysFor(month, today);
  if (elapsedDays === 0 || daysLeft === 0) {
    return 0;
  }

  const linked = linkedInstallmentIds(store);
  const spent = postedExpenses(store, start, today < end ? today : end)
    .filter(
      (transaction) =>
        transaction.recurringId == null && !linked.has(transaction.id),
    )
    .flatMap((transaction) =>
      convertedCategoryParts(transaction, (part) => fx.transaction(part)),
    )
    .filter((part) =>
      monthScopeMatch(
        part.categoryId,
        item.scopeType,
        item.scopeId,
        categories,
      ),
    )
    .reduce((sum, part) => sum + part.amount, 0);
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
  const fx = historicalConverter(store, active);
  const { start, end } = monthRange(month);
  const currentDate = resolveToday(now);
  const lastSpentDate = currentDate < end ? currentDate : end;
  const spentTransactions =
    currentDate < start ? [] : postedExpenses(store, start, lastSpentDate);
  const spent = sumTransactions(spentTransactions, fx);
  const linked = linkedInstallmentIds(store);
  const nonRecurringSpent = sumTransactions(
    spentTransactions.filter(
      (transaction) =>
        transaction.recurringId == null && !linked.has(transaction.id),
    ),
    fx,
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
      (sum, { rule, date }) =>
        sum + fx.convert(rule.amount, rule.currency, date),
      0,
    );
  const committed =
    sumTransactions(futurePostedExpenses, fx) +
    installmentCommitments(store, { from: start, to: end }).reduce(
      (n, i) => n + fx.convert(i.amount, i.currency, i.date),
      0,
    ) +
    (store.transactions ?? [])
      .filter(
        (t) =>
          linked.has(t.id) &&
          t.status === 'pending' &&
          isInRange(t.date, start, end),
      )
      .reduce((n, t) => n + fx.transaction(t), 0) +
    reserveOccurrences(store, start, end)
      .filter((r) => r.date >= currentDate)
      .reduce((sum, r) => sum + fx.convert(r.amount, r.currency, r.date), 0) +
    recurringCosts +
    (hypothetical
      ? fx.convert(
          hypothetical.amount,
          hypothetical.currency,
          hypothetical.date ?? currentDate,
        )
      : 0);
  const runRate =
    elapsedDays === 0 || nonRecurringSpent === 0
      ? 0
      : Math.round((nonRecurringSpent * daysLeft) / Math.max(1, elapsedDays));

  return {
    ...fx.metadata(),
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
  const fx = historicalConverter(store, active);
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
  const totalLiquid = (balances, date) =>
    liquidAccounts.reduce(
      (sum, account) =>
        sum + fx.convert(balances[account.id] ?? 0, account.currency, date),
      0,
    );
  const current = totalLiquid(balancesToday, currentDate);
  let projected = totalLiquid(balancesEnd, end);

  for (const { rule, date } of monthOccurrences(store, month)) {
    if (rule.type === 'income') {
      projected += fx.convert(rule.amount, rule.currency, date);
    } else if (isCostRule(rule)) {
      projected -= fx.convert(rule.amount, rule.currency, date);
    } else if (rule.type === 'transfer') {
      if (CASH_ACCOUNT_TYPES.has(accounts.get(rule.toAccountId)?.type)) {
        projected += fx.convert(rule.toAmount, rule.toCurrency, date);
      }
      if (CASH_ACCOUNT_TYPES.has(accounts.get(rule.accountId)?.type)) {
        projected -= fx.convert(rule.amount, rule.currency, date);
      }
    }
  }

  projected -= projectedExpenses(store, month, active, now).runRate;
  if (
    hypothetical &&
    CASH_ACCOUNT_TYPES.has(accounts.get(hypothetical.accountId)?.type)
  ) {
    projected -= fx.convert(
      hypothetical.amount,
      hypothetical.currency,
      hypothetical.date ?? currentDate,
    );
  }
  return { ...fx.metadata(), current, projected };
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
  { estimateDailySpending = true } = {},
) {
  const active = activeSettings(store, settings);
  const fx = historicalConverter(store, active);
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

  const items = result.items.map((item) => {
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
        (sum, { rule, date }) =>
          sum + fx.convert(rule.amount, rule.currency, date),
        0,
      );
    const runRate = estimateDailySpending
      ? scopeRunRate(store, month, currentDate, daysLeft, item, categories, fx)
      : 0;
    const hypotheticalAmount =
      hypothetical &&
      monthScopeMatch(
        hypothetical.categoryId,
        item.scopeType,
        item.scopeId,
        categories,
      )
        ? fx.convert(
            hypothetical.amount,
            hypothetical.currency,
            hypothetical.date ?? currentDate,
          )
        : 0;
    const linked = linkedInstallmentIds(store);
    const scheduled = installmentCommitments(store, { from: start, to: end });
    const pending = (store.transactions ?? []).filter(
      (t) =>
        linked.has(t.id) &&
        t.status === 'pending' &&
        isInRange(t.date, start, end),
    );
    const installmentAmount = [...scheduled, ...pending]
      .flatMap((t) =>
        convertedCategoryParts({ ...t, categoryId: t.categoryId }, (part) =>
          fx.convert(part.amount, t.currency, t.date),
        ),
      )
      .filter((part) =>
        monthScopeMatch(
          part.categoryId,
          item.scopeType,
          item.scopeId,
          categories,
        ),
      )
      .reduce((n, part) => n + part.amount, 0);
    const projectedSpent =
      item.spentBase +
      recurringCommitted +
      installmentAmount +
      runRate +
      hypotheticalAmount;
    return {
      ...item,
      projectedSpent,
      projectedRemaining: item.amountBase - projectedSpent,
    };
  });
  return { ...result, ...fx.metadata(), items };
}

import { evaluateBudgets } from './budgets.js';
import { cardSummaries } from './credit.js';
import {
  addDays,
  daysInMonth,
  diffDays,
  monthOf,
  today as todayOf,
} from './dates.js';
import { goalMetrics } from './goals.js';
import { projectedBudgets } from './forecast.js';
import { balanceForecast } from './balance-forecast.js';
import { accountBalances, CASH_ACCOUNT_TYPES } from './ledger.js';
import { currencyExponent, fromMinor, toBase } from './money.js';
import { expand, monthlyEquivalent } from './recurring.js';

/**
 * Pure insight rules over a store snapshot.
 *
 * Every rule takes `(store, settings, now)` and returns zero or more insight
 * objects `{ id, severity, title, message, action }` where `severity` is
 * `alert`, `warning` or `info`, `id` is the stable rule id and `action` links to
 * the view that owns the problem. `settings` is always supplied by the caller
 * and every threshold comparison converts native amounts to the base currency
 * with `toBase`, so a bill in BRL is compared against a USD balance at the
 * manual rate instead of by raw minor units.
 */

const SEVERITY_ORDER = Object.freeze({ alert: 0, warning: 1, info: 2 });
const BILL_WINDOW_DAYS = 7;
const DUPLICATE_WINDOW_DAYS = 3;
const UTILIZATION_WARNING = 0.3;
const UTILIZATION_ALERT = 0.9;
const UNUSUAL_SPENDING_DAYS = 90;
const NEW_RECURRING_DAYS = 30;

const LIQUID_ACCOUNT_TYPES = new Set(['checking', 'savings']);

/** Largest insight list the dashboard shows; the standalone route is uncapped. */
export const MAX_DASHBOARD_INSIGHTS = 5;

function resolveToday(now = new Date()) {
  return todayOf(typeof now === 'function' ? now() : now);
}

function insight(id, severity, title, message, action) {
  return { id, severity, title, message, action };
}

/** Renders integer minor units as a major-unit decimal with fixed decimals. */
function formatMoney(minor, currency) {
  return fromMinor(minor, currency).toFixed(currencyExponent(currency));
}

/**
 * Credit cards over 30 percent of their limit warn and over 90 percent alert.
 * The utilization ratio is currency independent, so one insight per card is
 * enough.
 */
export function cardUtilizationRule(store, settings, now = new Date()) {
  const results = [];
  for (const card of cardSummaries(store, resolveToday(now))) {
    if (!(card.limit > 0)) {
      continue;
    }
    const severity =
      card.utilization > UTILIZATION_ALERT
        ? 'alert'
        : card.utilization > UTILIZATION_WARNING
          ? 'warning'
          : null;
    if (!severity) {
      continue;
    }
    const percent = Math.round(card.utilization * 100);
    results.push(
      insight(
        'card-utilization',
        severity,
        `${card.name} utilization is ${percent}%`,
        `${card.name} is using ${percent}% of its ${formatMoney(card.limit, card.currency)} ${card.currency} limit.`,
        { label: 'View cards', route: '/cards' },
      ),
    );
  }
  return results;
}

/**
 * Bills due in the next seven days that exceed the liquid checking and savings
 * balances. Every amount is converted to the base currency first, so a BRL
 * bill is compared against USD balances at the current rate.
 */
export function billsExceedBalancesRule(store, settings, now = new Date()) {
  const today = resolveToday(now);
  const to = addDays(today, BILL_WINDOW_DAYS);
  const balances = accountBalances(store, { upTo: today });

  let liquid = 0;
  for (const account of store.accounts ?? []) {
    if (LIQUID_ACCOUNT_TYPES.has(account.type)) {
      liquid += toBase(balances[account.id] ?? 0, account.currency, settings);
    }
  }

  let due = 0;
  for (const rule of store.recurring ?? []) {
    if (rule.type !== 'bill') {
      continue;
    }
    for (const date of expand(rule, { from: today, to })) {
      if (date >= today && date <= to) {
        due += toBase(rule.amount ?? 0, rule.currency, settings);
      }
    }
  }

  if (due <= 0 || due <= liquid) {
    return [];
  }
  return [
    insight(
      'bills-exceed-balances',
      'warning',
      'Upcoming bills exceed available cash',
      `Bills due within ${BILL_WINDOW_DAYS} days total ${formatMoney(due, settings.currency)} in ${settings.currency}, more than the ${formatMoney(liquid, settings.currency)} in checking and savings.`,
      { label: 'View bills', route: '/recurring' },
    ),
  ];
}

/**
 * Budgets already over pace whose month-end projection is above their limit.
 * The projection is `round(spent * daysInMonth / elapsedDays)`, the current
 * spend rate extended to the end of the month.
 */
export function budgetProjectionRule(store, settings, now = new Date()) {
  const today = resolveToday(now);
  const month = monthOf(today);
  const totalDays = daysInMonth(month);
  const elapsed = Math.min(Math.max(Number(today.slice(8, 10)), 1), totalDays);
  const { items } = evaluateBudgets(store, month, settings, now);

  const results = [];
  for (const item of items) {
    if (item.status !== 'over' || !(item.amount > 0)) {
      continue;
    }
    const projected = Math.round((item.spent * totalDays) / elapsed);
    if (projected <= item.amount) {
      continue;
    }
    results.push(
      insight(
        'budget-projection',
        'warning',
        `${item.scopeName} budget is on track to overspend`,
        `Projected ${formatMoney(projected, item.currency)} against a ${formatMoney(item.amount, item.currency)} limit in ${item.currency}.`,
        { label: 'View budgets', route: '/budgets' },
      ),
    );
  }
  return results;
}

/** Warns when a budget's month-end forecast exceeds its allowance. */
export function forecastOverspendRule(store, settings, now = new Date()) {
  const month = monthOf(resolveToday(now));
  const { items } = projectedBudgets(store, month, settings, now);
  return items
    .filter((item) => item.projectedRemaining < 0)
    .map((item) =>
      insight(
        'forecast-overspend',
        'warning',
        `${item.scopeName} budget is projected to overspend`,
        `Projected spending exceeds the budget by ${formatMoney(-item.projectedRemaining, settings.currency)} ${settings.currency}.`,
        { label: 'View budgets', route: '/budgets' },
      ),
    );
}

/**
 * Subscriptions whose latest amount history entry is below the current
 * amount, meaning the price was raised.
 */
export function subscriptionIncreaseRule(store, settings, now) {
  const results = [];
  for (const rule of store.recurring ?? []) {
    if (rule.type !== 'subscription') {
      continue;
    }
    const history = rule.amountHistory ?? [];
    const last = history[history.length - 1];
    if (!last || !(last.amount < rule.amount)) {
      continue;
    }
    results.push(
      insight(
        'subscription-increase',
        'warning',
        `${rule.name} costs more than before`,
        `The price rose from ${formatMoney(last.amount, rule.currency)} to ${formatMoney(rule.amount, rule.currency)} ${rule.currency}.`,
        { label: 'View subscriptions', route: '/recurring' },
      ),
    );
  }
  return results;
}

/** Goals behind schedule warn and achieved goals are reported as info. */
export function goalStatusRule(store, settings, now = new Date()) {
  const today = resolveToday(now);
  const results = [];
  for (const goal of store.goals ?? []) {
    if (goal.archived) {
      continue;
    }
    const metrics = goalMetrics(
      goal,
      store.contributions ?? [],
      settings,
      today,
    );
    if (metrics.status === 'behind') {
      results.push(
        insight(
          'goal-behind',
          'warning',
          `${goal.name} is behind schedule`,
          `Saved ${formatMoney(metrics.saved, goal.currency)} of ${formatMoney(goal.targetAmount, goal.currency)} ${goal.currency}.`,
          { label: 'View goals', route: '/goals' },
        ),
      );
    } else if (metrics.status === 'achieved') {
      results.push(
        insight(
          'goal-achieved',
          'info',
          `${goal.name} reached its target`,
          `Saved the full ${formatMoney(goal.targetAmount, goal.currency)} ${goal.currency}.`,
          { label: 'View goals', route: '/goals' },
        ),
      );
    }
  }
  return results;
}

/**
 * Transactions on the same account with the same amount and payee dated within
 * three days of each other. A matching group reports once.
 */
export function duplicateTransactionsRule(store, settings, now) {
  const groups = new Map();
  for (const transaction of store.transactions ?? []) {
    const amount = transaction.amount ?? 0;
    if (amount <= 0) {
      continue;
    }
    const payee = String(transaction.payee ?? '')
      .trim()
      .toLowerCase();
    const key = `${transaction.accountId}|${amount}|${payee}`;
    const group = groups.get(key);
    if (group) {
      group.push(transaction);
    } else {
      groups.set(key, [transaction]);
    }
  }

  const results = [];
  for (const group of groups.values()) {
    if (group.length < 2) {
      continue;
    }
    const dates = group.map((transaction) => transaction.date).sort();
    let duplicate = false;
    for (let index = 1; index < dates.length; index += 1) {
      if (diffDays(dates[index], dates[index - 1]) <= DUPLICATE_WINDOW_DAYS) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) {
      continue;
    }
    const sample = group[0];
    results.push(
      insight(
        'duplicate-transactions',
        'warning',
        `Possible duplicate: ${sample.payee}`,
        `${group.length} transactions of ${formatMoney(sample.amount, sample.currency)} ${sample.currency} on the same account within ${DUPLICATE_WINDOW_DAYS} days.`,
        { label: 'View transactions', route: '/transactions' },
      ),
    );
  }
  return results;
}

function mean(values) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function standardDeviation(values, average) {
  return Math.sqrt(
    values.reduce((total, value) => total + (value - average) ** 2, 0) /
      values.length,
  );
}

function postedTransactions(store) {
  return (store.transactions ?? []).filter(
    (transaction) => transaction.status === 'cleared',
  );
}

/** Flags posted category expenses that are extreme against the other samples. */
export function unusualSpendingRule(store, settings, now = new Date()) {
  const today = resolveToday(now);
  const from = addDays(today, -UNUSUAL_SPENDING_DAYS);
  const categories = new Map(
    (store.categories ?? [])
      .filter((category) => category.kind === 'expense')
      .map((category) => [category.id, category]),
  );
  const grouped = new Map();

  for (const transaction of postedTransactions(store)) {
    if (
      transaction.kind !== 'expense' ||
      transaction.date < from ||
      transaction.date > today
    )
      continue;
    for (const part of convertedCategoryParts(transaction, (value) =>
      toBase(value.amount, value.currency, settings),
    )) {
      if (!categories.has(part.categoryId)) continue;
      const values = grouped.get(part.categoryId) ?? [];
      values.push({ transaction, amount: part.amount });
      grouped.set(part.categoryId, values);
    }
  }

  const results = [];
  for (const [categoryId, values] of grouped) {
    if (values.length < 7) {
      continue;
    }
    const category = categories.get(categoryId);
    for (let index = 0; index < values.length; index += 1) {
      const sample = values
        .filter((_, sampleIndex) => sampleIndex !== index)
        .map((entry) => entry.amount);
      if (sample.length < 6) {
        continue;
      }
      const sorted = [...sample].sort((left, right) => left - right);
      const middle = Math.floor(sorted.length / 2);
      const median =
        sorted.length % 2
          ? sorted[middle]
          : (sorted[middle - 1] + sorted[middle]) / 2;
      const average = mean(sample);
      const amount = values[index].amount;
      if (
        amount <= median * 3 ||
        amount <= average + 3 * standardDeviation(sample, average)
      ) {
        continue;
      }
      const transaction = values[index].transaction;
      results.push(
        insight(
          'unusual-spending',
          'warning',
          `Unusually large ${category.name} expense`,
          `${formatMoney(amount, settings.currency)} ${settings.currency} is unusually high for ${category.name}.`,
          {
            label: 'View transaction',
            route: `/transactions/${transaction.id}`,
          },
        ),
      );
    }
  }
  return results;
}

/** Reports recurring charges above their fixed amount and recently added rules. */
export function unusualChargeRule(store, settings, now = new Date()) {
  const today = resolveToday(now);
  const from = addDays(today, -NEW_RECURRING_DAYS);
  const rules = new Map((store.recurring ?? []).map((rule) => [rule.id, rule]));
  const results = [];

  for (const transaction of postedTransactions(store)) {
    if (!transaction.recurringId) {
      continue;
    }
    const rule = rules.get(transaction.recurringId);
    if (
      !rule ||
      rule.variable ||
      (rule.type !== 'bill' && rule.type !== 'subscription') ||
      transaction.amount <= 0 ||
      toBase(transaction.amount, transaction.currency, settings) <=
        toBase(rule.amount, rule.currency, settings) * 1.2
    ) {
      continue;
    }
    const amount = toBase(transaction.amount, transaction.currency, settings);
    results.push(
      insight(
        'unusual-charge',
        'info',
        `${rule.name} charge is higher than expected`,
        `The posted charge was ${formatMoney(amount, settings.currency)} ${settings.currency}.`,
        { label: 'View transaction', route: `/transactions/${transaction.id}` },
      ),
    );
  }

  for (const rule of store.recurring ?? []) {
    if (
      !rule.active ||
      (rule.type !== 'bill' && rule.type !== 'subscription') ||
      typeof rule.createdAt !== 'string' ||
      rule.createdAt.slice(0, 10) < from ||
      rule.createdAt.slice(0, 10) > today
    ) {
      continue;
    }
    const amount = toBase(rule.amount, rule.currency, settings);
    results.push(
      insight(
        'unusual-charge',
        'info',
        `${rule.name} is a new recurring charge`,
        `This recurring charge is ${formatMoney(amount, settings.currency)} ${settings.currency}.`,
        { label: 'View recurring items', route: '/recurring' },
      ),
    );
  }
  return results;
}

/** Suggests budget room, high subscription costs, and rising category spend. */
export function recommendationRule(store, settings, now = new Date()) {
  const today = resolveToday(now);
  const currentMonth = monthOf(today);
  const previousMonth = monthOf(addDays(`${currentMonth}-01`, -1));
  const results = [];
  const { items } = evaluateBudgets(store, currentMonth, settings, now);
  const unusedRoom = items.reduce(
    (total, item) => total + Math.max(item.remainingBase, 0),
    0,
  );

  if (unusedRoom > 0) {
    results.push(
      insight(
        'recommendation',
        'info',
        'Budget room is available',
        `You have ${formatMoney(unusedRoom, settings.currency)} ${settings.currency} of unused budget room this month.`,
        { label: 'View budgets', route: '/budgets' },
      ),
    );
  }

  let lastMonthIncome = 0;
  for (const transaction of postedTransactions(store)) {
    if (
      transaction.kind === 'income' &&
      monthOf(transaction.date) === previousMonth &&
      transaction.date <= today
    ) {
      lastMonthIncome += toBase(
        transaction.amount,
        transaction.currency,
        settings,
      );
    }
  }
  if (lastMonthIncome > 0) {
    for (const rule of store.recurring ?? []) {
      if (
        rule.type !== 'subscription' ||
        !rule.active ||
        !(
          toBase(monthlyEquivalent(rule), rule.currency, settings) >
          lastMonthIncome * 0.05
        )
      ) {
        continue;
      }
      const amount = toBase(monthlyEquivalent(rule), rule.currency, settings);
      results.push(
        insight(
          'recommendation',
          'info',
          `${rule.name} is a large share of income`,
          `Its monthly cost is ${formatMoney(amount, settings.currency)} ${settings.currency}, over 5% of last month's income.`,
          { label: 'View subscriptions', route: '/recurring' },
        ),
      );
    }
  }

  const categoryTotals = new Map();
  for (const transaction of postedTransactions(store)) {
    if (
      transaction.kind !== 'expense' ||
      (monthOf(transaction.date) !== currentMonth &&
        monthOf(transaction.date) !== previousMonth) ||
      transaction.date > today
    ) {
      continue;
    }
    for (const part of convertedCategoryParts(transaction, (value) =>
      toBase(value.amount, value.currency, settings),
    )) {
      const key = `${part.categoryId ?? ''}|${monthOf(transaction.date)}`;
      categoryTotals.set(key, (categoryTotals.get(key) ?? 0) + part.amount);
    }
  }
  const categoryNames = new Map(
    (store.categories ?? []).map((category) => [category.id, category.name]),
  );
  for (const [key, current] of categoryTotals) {
    const [categoryId, month] = key.split('|');
    if (month !== currentMonth) {
      continue;
    }
    const previous = categoryTotals.get(`${categoryId}|${previousMonth}`) ?? 0;
    if (previous <= 0 || current <= previous * 1.25) {
      continue;
    }
    results.push(
      insight(
        'recommendation',
        'info',
        `${categoryNames.get(categoryId) ?? 'Category'} spending increased`,
        `Spending rose by ${formatMoney(current - previous, settings.currency)} ${settings.currency} compared with last month.`,
        { label: 'View spending report', route: '/reports' },
      ),
    );
  }
  return results;
}

/** Warns when recent spending projects a liquid account below zero. */
export function balanceShortfallRule(store, settings, now = new Date()) {
  const projection = balanceForecast(store, {
    days: 90,
    settings,
    now,
  });
  if (projection.assumptions.historyDays < 30) {
    return [];
  }

  return projection.accounts
    .filter(
      (account) =>
        CASH_ACCOUNT_TYPES.has(account.type) && account.flag === 'negative',
    )
    .map((account) =>
      insight(
        'balance-shortfall',
        'warning',
        `${account.name} is projected to go below zero`,
        `Lowest projected balance is ${formatMoney(account.lowest.balance, account.currency)} ${account.currency} on ${account.lowest.date}.`,
        {
          label: 'View forecast',
          route: `/reports?tab=forecast&accountId=${account.id}`,
        },
      ),
    );
}

/** Every rule in evaluation order. */
export const INSIGHT_RULES = Object.freeze([
  cardUtilizationRule,
  billsExceedBalancesRule,
  budgetProjectionRule,
  subscriptionIncreaseRule,
  goalStatusRule,
  duplicateTransactionsRule,
  forecastOverspendRule,
  unusualSpendingRule,
  unusualChargeRule,
  recommendationRule,
  balanceShortfallRule,
]);

/**
 * Runs every rule, sorts the result by severity (alert, warning, info) and
 * caps the list at `limit` entries. The sort is stable, so entries of equal
 * severity keep the rule order. `limit` defaults to no cap for the standalone
 * insights route; the dashboard passes `MAX_DASHBOARD_INSIGHTS`.
 */
export function runInsightRules(
  store,
  settings = store.settings,
  now = new Date(),
  limit = Number.POSITIVE_INFINITY,
) {
  const results = [];
  for (const rule of INSIGHT_RULES) {
    results.push(...rule(store, settings, now));
  }
  results.sort(
    (left, right) =>
      SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity],
  );
  if (!Number.isFinite(limit)) {
    return results;
  }
  return results.slice(0, Math.max(0, Math.trunc(limit)));
}
import { convertedCategoryParts } from './transaction-categories.js';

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
import { accountBalances } from './ledger.js';
import { currencyExponent, fromMinor, toBase } from './money.js';
import { expand } from './recurring.js';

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

/** Every rule in evaluation order. */
export const INSIGHT_RULES = Object.freeze([
  cardUtilizationRule,
  billsExceedBalancesRule,
  budgetProjectionRule,
  subscriptionIncreaseRule,
  goalStatusRule,
  duplicateTransactionsRule,
  forecastOverspendRule,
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

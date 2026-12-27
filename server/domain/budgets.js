import {
  addMonths,
  daysInMonth,
  monthOf,
  monthRange,
  today as todayOf,
} from './dates.js';
import { convertHistoricalMinor, toBase } from './money.js';
import { convertedCategoryParts } from './transaction-categories.js';

/**
 * Statuses that do not move money, mirroring the ledger rules: only cleared
 * transactions count toward spending. `cancelled` and `void` are tolerated so
 * a future status cannot silently count as posted.
 */
const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);

const SCOPE_ORDER = Object.freeze({ total: 0, group: 1, category: 2 });

function round4(value) {
  return Number(value.toFixed(4));
}

function resolveToday(now) {
  if (typeof now === 'function') {
    return todayOf(now());
  }
  return todayOf(now ?? new Date());
}

function matchesScope(transaction, scopeType, scopeId, categories) {
  if (scopeType === 'total') {
    return true;
  }
  if (scopeType === 'category') {
    return transaction.categoryId === scopeId;
  }
  if (scopeType === 'group') {
    const category = categories.get(transaction.categoryId);
    return category !== undefined && category.group === scopeId;
  }
  return false;
}

/**
 * Sums the posted expenses of one month that match a budget scope, converted
 * into the budget currency.
 *
 * Only `expense` transactions with a posting status count (transfers and
 * income never do), all accounts count (credit card charges included) and each
 * amount is converted from its account currency into `currency` with exact
 * integer arithmetic through `convertMinor`. The scope is `category` (the
 * transaction category id), `group` (the category group name of the
 * transaction category) or `total` (every expense).
 */
export function spentForScope(
  store,
  month,
  scopeType,
  scopeId,
  currency,
  settings,
) {
  const { start, end } = monthRange(month);
  const categories = new Map(
    (store.categories ?? []).map((category) => [category.id, category]),
  );
  const accounts = new Map(
    (store.accounts ?? []).map((account) => [account.id, account]),
  );
  const fxRates = (settings ?? store.settings ?? {}).fxRates;

  let total = 0;
  for (const transaction of store.transactions ?? []) {
    if (transaction.kind !== 'expense') {
      continue;
    }
    if (NON_POSTING_STATUSES.has(transaction.status)) {
      continue;
    }
    if (transaction.date < start || transaction.date > end) {
      continue;
    }
    const accountCurrency =
      accounts.get(transaction.accountId)?.currency ?? transaction.currency;
    const parts = convertedCategoryParts(
      transaction,
      (part) =>
        convertHistoricalMinor(part.amount, accountCurrency, currency, {
          date: transaction.date,
          observations: store.fxObservations ?? [],
          fxRates,
          override: transaction.fxOverride,
        }).minor,
    );
    for (const part of parts) {
      if (matchesScope(part, scopeType, scopeId, categories))
        total += part.amount;
    }
  }
  return total;
}

/**
 * Compares spending against a budget limit for the elapsed part of the month
 * and returns `{ pace, status }`.
 *
 * `today` is a `YYYY-MM-DD` date inside the budget month. Elapsed days are the
 * day of month, so the elapsed fraction is `day / daysInMonth` and the pace is
 * `(spent / amount) / elapsedFraction`. The status thresholds are `ok` when
 * the pace is below 0.9, `warning` from 0.9 through 1 and `over` above 1. The
 * pace is rounded to four decimals. A non-positive limit reports pace 0 and
 * status `ok`.
 */
export function paceStatus(spent, amount, today) {
  if (!(amount > 0)) {
    return { pace: 0, status: 'ok' };
  }
  const total = daysInMonth(monthOf(today));
  const elapsed = Math.min(Math.max(Number(today.slice(8, 10)), 1), total);
  const fraction = elapsed / total;
  const pace = fraction > 0 ? spent / amount / fraction : 0;
  const status = pace > 1 ? 'over' : pace >= 0.9 ? 'warning' : 'ok';
  return { pace: round4(pace), status };
}

function elapsedDays(month, date) {
  const { start, end } = monthRange(month);
  if (date < start) {
    return 0;
  }
  if (date > end) {
    return daysInMonth(month);
  }
  return Number(date.slice(8, 10));
}

/** Keeps the pace date inside the budget month so past and future months
 * compare against a fully elapsed or freshly started month. */
function paceDate(month, date) {
  const currentMonth = monthOf(date);
  if (month === currentMonth) {
    return date;
  }
  const { start, end } = monthRange(month);
  return month < currentMonth ? end : start;
}

/**
 * Remaining allowance per day, including today, in the budget currency. The
 * remaining amount is floored at 0 and divided by the days left in the month
 * (at least one), rounded to whole minor units.
 */
function dailyRemaining(remaining, month, date) {
  const total = daysInMonth(month);
  const elapsed = elapsedDays(month, date);
  const daysLeft = Math.min(total, Math.max(1, total - elapsed + 1));
  return Math.round(Math.max(0, remaining) / daysLeft);
}

function scopeNameFor(scopeType, scopeId, categories) {
  if (scopeType === 'total') {
    return 'Total';
  }
  if (scopeType === 'group') {
    return scopeId;
  }
  return categories.get(scopeId)?.name ?? scopeId;
}

function summarize(store, month, budget, settings, date, categories) {
  const spent = spentForScope(
    store,
    month,
    budget.scopeType,
    budget.scopeId,
    budget.currency,
    settings,
  );
  const remaining = budget.amount - spent;
  const progress = budget.amount > 0 ? round4(spent / budget.amount) : 0;
  const { pace, status } = paceStatus(
    spent,
    budget.amount,
    paceDate(month, date),
  );
  const previousMonth = monthOf(addMonths(`${month}-01`, -1));
  const previousSpent = spentForScope(
    store,
    previousMonth,
    budget.scopeType,
    budget.scopeId,
    budget.currency,
    settings,
  );

  return {
    ...structuredClone(budget),
    scopeName: scopeNameFor(budget.scopeType, budget.scopeId, categories),
    spent,
    remaining,
    progress,
    pace,
    status,
    dailyRemaining: dailyRemaining(remaining, month, date),
    previousSpent,
    amountBase: toBase(budget.amount, budget.currency, settings),
    spentBase: toBase(spent, budget.currency, settings),
    remainingBase: toBase(remaining, budget.currency, settings),
  };
}

/**
 * Expense categories with spending in the month that have neither a category
 * budget nor a group budget. Their amounts are reported in the base currency.
 */
function unbudgetedSpending(store, month, budgets, settings) {
  const categoryScopes = new Set();
  const groupScopes = new Set();
  for (const budget of budgets) {
    if (budget.scopeType === 'category') {
      categoryScopes.add(budget.scopeId);
    } else if (budget.scopeType === 'group') {
      groupScopes.add(budget.scopeId);
    }
  }

  const items = [];
  for (const category of store.categories ?? []) {
    if (category.kind !== 'expense') {
      continue;
    }
    if (categoryScopes.has(category.id) || groupScopes.has(category.group)) {
      continue;
    }
    const spent = spentForScope(
      store,
      month,
      'category',
      category.id,
      settings.currency,
      settings,
    );
    if (spent <= 0) {
      continue;
    }
    items.push({
      categoryId: category.id,
      name: category.name,
      group: category.group,
      color: category.color,
      icon: category.icon,
      currency: settings.currency,
      spent,
    });
  }

  return items.sort(
    (left, right) =>
      right.spent - left.spent || left.name.localeCompare(right.name),
  );
}

/**
 * Evaluates every budget of a month against the store.
 *
 * Returns `{ month, currency, items, unbudgeted }` where `currency` is the
 * base currency, each item is the stored budget extended with `scopeName`,
 * `spent`, `remaining`, `progress` (four decimals), `pace`, `status`,
 * `dailyRemaining`, `previousSpent` and the base conversions `amountBase`,
 * `spentBase` and `remainingBase`, and `unbudgeted` lists expense categories
 * with spending but no category or group budget. Items are ordered total,
 * group, category, then by scope name. `now` is a clock function or a date.
 */
export function evaluateBudgets(store, month, settings, now) {
  const activeSettings = settings ?? store.settings;
  const date = resolveToday(now);
  const categories = new Map(
    (store.categories ?? []).map((category) => [category.id, category]),
  );
  const monthBudgets = (store.budgets ?? []).filter(
    (budget) => budget.month === month,
  );

  const items = monthBudgets
    .map((budget) =>
      summarize(store, month, budget, activeSettings, date, categories),
    )
    .sort((left, right) => {
      const scope = SCOPE_ORDER[left.scopeType] - SCOPE_ORDER[right.scopeType];
      if (scope !== 0) {
        return scope;
      }
      return String(left.scopeName).localeCompare(String(right.scopeName));
    });

  return {
    month,
    currency: activeSettings.currency,
    items,
    unbudgeted: unbudgetedSpending(store, month, monthBudgets, activeSettings),
  };
}

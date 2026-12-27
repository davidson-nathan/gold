import {
  addDays,
  addMonths,
  diffDays,
  monthOf,
  monthRange,
  today as todayOf,
} from './dates.js';
import { priceAt, quantityAt } from './investments.js';
import { netWorthParts } from './ledger.js';
import { historicalConverter, mulRound } from './money.js';
import { convertedCategoryParts } from './transaction-categories.js';

/**
 * Read-only report computations over a store snapshot.
 *
 * Every function is pure: `now` (a clock function or a date value) and
 * `settings` are supplied by the caller, nothing reads the wall clock and
 * nothing is stored. Amounts are converted to the base currency with the
 * manual exchange rates through `toBase`, so every aggregate is reported in
 * `settings.currency`.
 */

const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);
const UNCATEGORIZED = 'Uncategorized';

function resolveToday(now) {
  return todayOf(typeof now === 'function' ? now() : now);
}

function round4(value) {
  return Number(value.toFixed(4));
}

function resolveSettings(store, settings) {
  return settings ?? store.settings;
}

function isPosted(record) {
  return !NON_POSTING_STATUSES.has(record.status);
}

function accountMap(store) {
  return new Map(
    (store.accounts ?? []).map((account) => [account.id, account]),
  );
}

function categoryMap(store) {
  return new Map(
    (store.categories ?? []).map((category) => [category.id, category]),
  );
}

function transactionCurrency(accounts, transaction) {
  return accounts.get(transaction.accountId)?.currency ?? transaction.currency;
}

/** The `months` YYYY-MM strings ending with `month`, oldest first. */
export function monthsEndingAt(month, count) {
  const months = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    months.push(monthOf(addMonths(`${month}-01`, -offset)));
  }
  return months;
}

function byDateAscending(left, right) {
  if (left.date === right.date) {
    return 0;
  }
  return left.date < right.date ? -1 : 1;
}

/**
 * Monthly cash flow in the base currency, oldest month first and ending with
 * the current month. Income and expenses come from posted income and expense
 * transactions (transfers are excluded, credit card charges count on their
 * charge date) and each amount is converted from its account currency. Dates
 * after `now` are ignored so the current month is month-to-date.
 *
 * Each item is `{ month, income, expenses, net, savingsRate }`; `savingsRate`
 * is `net / income` rounded to four decimals, or null when income is 0.
 */
export function cashFlowReport(store, { months = 12, now, settings } = {}) {
  const activeSettings = resolveSettings(store, settings);
  const fx = historicalConverter(store, activeSettings);
  const today = resolveToday(now);
  const monthList = monthsEndingAt(monthOf(today), months);
  const buckets = new Map(
    monthList.map((month) => [month, { income: 0, expenses: 0 }]),
  );
  const accounts = accountMap(store);

  for (const transaction of store.transactions ?? []) {
    if (!isPosted(transaction) || transaction.kind === 'transfer') {
      continue;
    }
    if (transaction.date > today) {
      continue;
    }
    const bucket = buckets.get(monthOf(transaction.date));
    if (!bucket) {
      continue;
    }
    const amount = fx.transaction(
      transaction,
      transactionCurrency(accounts, transaction),
    );
    if (transaction.kind === 'income') {
      bucket.income += amount;
    } else if (transaction.kind === 'expense') {
      bucket.expenses += amount;
    }
  }

  return {
    ...fx.metadata(),
    currency: activeSettings.currency,
    items: monthList.map((month) => {
      const { income, expenses } = buckets.get(month);
      const net = income - expenses;
      return {
        month,
        income,
        expenses,
        net,
        savingsRate: income > 0 ? round4(net / income) : null,
      };
    }),
  };
}

function spendingKey(transaction, groupBy, categories) {
  const category = categories.get(transaction.categoryId);
  if (groupBy === 'group') {
    const group = category?.group ?? UNCATEGORIZED;
    return { id: group, name: group, group };
  }
  return {
    id: transaction.categoryId ?? UNCATEGORIZED,
    name: category?.name ?? UNCATEGORIZED,
    group: category?.group ?? null,
  };
}

function addSpending(entries, key, amount) {
  const entry = entries.get(key.id);
  if (entry) {
    entry.amount += amount;
  } else {
    entries.set(key.id, { ...key, amount });
  }
}

/**
 * Spending for an inclusive `from`..`to` period in the base currency, grouped
 * by `category` or by the category `group`.
 *
 * Each posted expense is converted from its account currency. The previous
 * period is the same number of days immediately before `from`, so every item
 * reports `previousAmount` and `changePct` (null when the previous amount is
 * 0). Items are sorted by amount descending and carry `pct`, their share of
 * the period total rounded to four decimals. Returns
 * `{ currency, from, to, groupBy, total, previousTotal, items }`.
 */
export function spendingReport(
  store,
  { from, to, groupBy = 'category', accountId = null, settings } = {},
) {
  const activeSettings = resolveSettings(store, settings);
  const fx = historicalConverter(store, activeSettings);
  const categories = categoryMap(store);
  const accounts = accountMap(store);
  const span = diffDays(to, from);
  const previousTo = addDays(from, -1);
  const previousFrom = addDays(previousTo, -span);
  const current = new Map();
  const previous = new Map();

  for (const transaction of store.transactions ?? []) {
    if (!isPosted(transaction) || transaction.kind !== 'expense') {
      continue;
    }
    if (accountId !== null && transaction.accountId !== accountId) {
      continue;
    }
    let target;
    if (transaction.date >= from && transaction.date <= to) {
      target = current;
    } else if (
      transaction.date >= previousFrom &&
      transaction.date <= previousTo
    ) {
      target = previous;
    } else {
      continue;
    }
    for (const part of convertedCategoryParts(transaction, (value) =>
      fx.transaction(value, transactionCurrency(accounts, value)),
    )) {
      addSpending(target, spendingKey(part, groupBy, categories), part.amount);
    }
  }

  const total = [...current.values()].reduce(
    (sum, entry) => sum + entry.amount,
    0,
  );
  const previousTotal = [...previous.values()].reduce(
    (sum, entry) => sum + entry.amount,
    0,
  );

  const items = [...current.values()]
    .map((entry) => {
      const previousAmount = previous.get(entry.id)?.amount ?? 0;
      return {
        id: entry.id,
        name: entry.name,
        group: entry.group,
        amount: entry.amount,
        pct: total > 0 ? round4(entry.amount / total) : 0,
        previousAmount,
        changePct:
          previousAmount === 0
            ? null
            : round4((entry.amount - previousAmount) / previousAmount),
      };
    })
    .sort(
      (left, right) =>
        right.amount - left.amount || left.name.localeCompare(right.name),
    );

  return {
    ...fx.metadata(),
    currency: activeSettings.currency,
    from,
    to,
    groupBy,
    accountId,
    total,
    previousTotal,
    items,
  };
}

/**
 * Monthly spending trend in the base currency. The `months` months ending with
 * the current month are aggregated per category and the `top` categories by
 * total spending keep a per-month series.
 *
 * Returns `{ currency, months, top, series }` where each series item is
 * `{ categoryId, name, group, total, points: [{ month, amount }] }`, sorted by
 * total descending.
 */
export function spendingTrendReport(
  store,
  { months = 6, top = 3, now, settings } = {},
) {
  const activeSettings = resolveSettings(store, settings);
  const fx = historicalConverter(store, activeSettings);
  const today = resolveToday(now);
  const monthList = monthsEndingAt(monthOf(today), months);
  const wanted = new Set(monthList);
  const categories = categoryMap(store);
  const accounts = accountMap(store);
  const entries = new Map();

  for (const transaction of store.transactions ?? []) {
    if (!isPosted(transaction) || transaction.kind !== 'expense') {
      continue;
    }
    if (transaction.date > today) {
      continue;
    }
    const month = monthOf(transaction.date);
    if (!wanted.has(month)) {
      continue;
    }
    for (const part of convertedCategoryParts(transaction, (value) =>
      fx.transaction(value, transactionCurrency(accounts, value)),
    )) {
      const category = categories.get(part.categoryId);
      const id = part.categoryId ?? UNCATEGORIZED;
      let entry = entries.get(id);
      if (!entry) {
        entry = {
          categoryId: id,
          name: category?.name ?? UNCATEGORIZED,
          group: category?.group ?? null,
          total: 0,
          byMonth: new Map(),
        };
        entries.set(id, entry);
      }
      const amount = part.amount;
      entry.total += amount;
      entry.byMonth.set(month, (entry.byMonth.get(month) ?? 0) + amount);
    }
  }

  const series = [...entries.values()]
    .sort(
      (left, right) =>
        right.total - left.total || left.name.localeCompare(right.name),
    )
    .slice(0, top)
    .map((entry) => ({
      categoryId: entry.categoryId,
      name: entry.name,
      group: entry.group,
      total: entry.total,
      points: monthList.map((month) => ({
        month,
        amount: entry.byMonth.get(month) ?? 0,
      })),
    }));

  return {
    ...fx.metadata(),
    currency: activeSettings.currency,
    months,
    top,
    series,
  };
}

/**
 * Monthly income sources in the base currency for the `months` months ending
 * with the current month. Only posted income transactions up to `now` count,
 * each converted from its account currency.
 *
 * Returns `{ currency, items: [{ month, total, bySource }] }` where each
 * source is `{ categoryId, name, amount }` sorted by amount descending.
 */
export function incomeReport(store, { months = 12, now, settings } = {}) {
  const activeSettings = resolveSettings(store, settings);
  const fx = historicalConverter(store, activeSettings);
  const today = resolveToday(now);
  const monthList = monthsEndingAt(monthOf(today), months + 1);
  const categories = categoryMap(store);
  const accounts = accountMap(store);
  const buckets = new Map(monthList.map((month) => [month, new Map()]));

  for (const transaction of store.transactions ?? []) {
    if (!isPosted(transaction) || transaction.kind !== 'income') {
      continue;
    }
    if (transaction.date > today) {
      continue;
    }
    const bucket = buckets.get(monthOf(transaction.date));
    if (!bucket) {
      continue;
    }
    for (const part of convertedCategoryParts(transaction, (value) =>
      fx.transaction(value, transactionCurrency(accounts, value)),
    )) {
      const amount = part.amount;
      const id = part.categoryId ?? UNCATEGORIZED;
      bucket.set(id, (bucket.get(id) ?? 0) + amount);
    }
  }

  const allItems = monthList.map((month) => {
    const bySource = [...buckets.get(month).entries()]
      .map(([categoryId, amount]) => ({
        categoryId,
        name: categories.get(categoryId)?.name ?? UNCATEGORIZED,
        amount,
      }))
      .sort(
        (left, right) =>
          right.amount - left.amount || left.name.localeCompare(right.name),
      );
    return {
      month,
      total: bySource.reduce((sum, source) => sum + source.amount, 0),
      bySource,
    };
  });
  const items = allItems.slice(1).map((item, index) => {
    const previous = allItems[index];
    const previousSources = new Map(
      previous.bySource.map((source) => [source.categoryId, source.amount]),
    );
    return {
      ...item,
      previousTotal: previous.total,
      changePct:
        previous.total === 0
          ? null
          : round4((item.total - previous.total) / previous.total),
      bySource: item.bySource.map((source) => {
        const previousAmount = previousSources.get(source.categoryId) ?? 0;
        return {
          ...source,
          previousAmount,
          changePct:
            previousAmount === 0
              ? null
              : round4((source.amount - previousAmount) / previousAmount),
        };
      }),
    };
  });

  return { ...fx.metadata(), currency: activeSettings.currency, items };
}

function applyTransaction(balances, transaction) {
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
        (balances[transaction.toAccountId] ?? 0) + (transaction.toAmount ?? 0);
    }
  }
}

function applyActivity(balances, activity) {
  const amount = activity.amount ?? 0;
  const delta = activity.type === 'buy' ? -amount : amount;
  balances[activity.accountId] = (balances[activity.accountId] ?? 0) + delta;
}

function holdingsValueByAccount(store, date) {
  const values = {};
  for (const holding of store.holdings ?? []) {
    const quantity = quantityAt(holding, date, store.activities ?? [], store);
    if (quantity === '0') {
      continue;
    }
    const price =
      priceAt(store.prices?.[holding.symbol], date) ?? holding.avgCost;
    values[holding.accountId] =
      (values[holding.accountId] ?? 0) + mulRound(quantity, price);
  }
  return values;
}

/**
 * Month-end net worth in the base currency for the `months` months ending with
 * the current month (the current month ends today). Returns
 * `{ currency, items: [{ month, assets, liabilities, netWorth }] }`.
 *
 * Posted transactions and activities are walked once in date order while the
 * native balance of every account is kept. At each month end the balances are
 * snapshotted and the snapshot is converted once with the current rates, so
 * the cost is linear in the ledger size and no rounding accumulates per day.
 * Holdings are valued per account at each snapshot with the quantity at that
 * date and the latest price history entry on or before it (falling back to the
 * average cost). Asset and liability account types follow the ledger rules.
 */
export function netWorthHistory(store, { months = 12, now, settings } = {}) {
  const activeSettings = resolveSettings(store, settings);
  const fx = historicalConverter(store, activeSettings);
  const today = resolveToday(now);
  const monthList = monthsEndingAt(monthOf(today), months);
  const balances = {};
  for (const account of store.accounts ?? []) {
    balances[account.id] = account.initialBalance ?? 0;
  }

  const transactions = (store.transactions ?? [])
    .filter(isPosted)
    .slice()
    .sort(byDateAscending);
  const activities = (store.activities ?? []).slice().sort(byDateAscending);
  let transactionIndex = 0;
  let activityIndex = 0;
  const items = [];

  for (const month of monthList) {
    const { end } = monthRange(month);
    const upTo = end < today ? end : today;

    while (
      transactionIndex < transactions.length &&
      transactions[transactionIndex].date <= upTo
    ) {
      applyTransaction(balances, transactions[transactionIndex]);
      transactionIndex += 1;
    }
    while (
      activityIndex < activities.length &&
      activities[activityIndex].date <= upTo
    ) {
      applyActivity(balances, activities[activityIndex]);
      activityIndex += 1;
    }

    const parts = netWorthParts(
      store,
      { ...balances },
      holdingsValueByAccount(store, upTo),
      activeSettings,
      upTo,
      fx,
    );
    items.push({
      month,
      assets: parts.assets,
      liabilities: parts.liabilities,
      netWorth: parts.netWorth,
    });
  }

  const first = items[0];
  const last = items.at(-1);
  const prior = items.at(-2);
  const change = last.netWorth - first.netWorth;
  const previousChange = prior ? last.netWorth - prior.netWorth : 0;

  return {
    ...fx.metadata(),
    currency: activeSettings.currency,
    since: first.month,
    change,
    changePct:
      first.netWorth === 0 ? null : round4(change / Math.abs(first.netWorth)),
    previousChange,
    previousChangePct:
      !prior || prior.netWorth === 0
        ? null
        : round4(previousChange / Math.abs(prior.netWorth)),
    items,
  };
}

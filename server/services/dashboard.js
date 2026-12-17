import { evaluateBudgets } from '../domain/budgets.js';
import { addDays, monthOf, today as todayOf } from '../domain/dates.js';
import { goalMetrics } from '../domain/goals.js';
import { MAX_DASHBOARD_INSIGHTS, runInsightRules } from '../domain/insights.js';
import { priceAt, quantityAt } from '../domain/investments.js';
import { accountBalances, netWorthParts } from '../domain/ledger.js';
import { mulRound, toBase } from '../domain/money.js';
import { cashFlowReport, netWorthHistory } from '../domain/reports.js';
import { upcoming } from './recurring.js';

/**
 * Dashboard aggregates for the base currency, derived on read from one store
 * snapshot.
 *
 * Every total is converted with `toBase` using the current settings, while the
 * recent transactions and upcoming occurrences keep their native amounts and
 * currency. `now` is the injected clock; nothing here reads the wall clock or
 * writes the store.
 */

const RECENT_TRANSACTION_LIMIT = 8;
const UPCOMING_DAYS = 14;
const NEAR_LIMIT_COUNT = 4;
const HISTORY_MONTHS = 12;
const CHANGE_WINDOW_DAYS = 30;
const CASH_ACCOUNT_TYPES = new Set(['checking', 'savings', 'cash', 'other']);

function resolveToday(now) {
  return todayOf(typeof now === 'function' ? now() : now);
}

/** Current native holdings value per account, in each holding's currency. */
function holdingsValueByAccount(store, date) {
  const values = {};
  for (const holding of store.holdings ?? []) {
    const quantity = quantityAt(holding, date, store.activities ?? []);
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

function netWorthAt(store, settings, date) {
  const balances = accountBalances(store, { upTo: date });
  return netWorthParts(
    store,
    balances,
    holdingsValueByAccount(store, date),
    settings,
  ).netWorth;
}

function accountGroups(store, balances, holdings, settings) {
  const groups = { cash: 0, investments: 0, debt: 0 };
  for (const account of store.accounts ?? []) {
    const balance = balances[account.id] ?? 0;
    if (account.type === 'investment') {
      groups.investments += toBase(
        balance + (holdings[account.id] ?? 0),
        account.currency,
        settings,
      );
    } else if (CASH_ACCOUNT_TYPES.has(account.type)) {
      groups.cash += toBase(balance, account.currency, settings);
    } else if (account.type === 'credit' || account.type === 'loan') {
      groups.debt += toBase(-balance, account.currency, settings);
    }
  }
  return groups;
}

function newestFirst(left, right) {
  if (left.date !== right.date) {
    return left.date < right.date ? 1 : -1;
  }
  const leftCreated = left.createdAt ?? '';
  const rightCreated = right.createdAt ?? '';
  if (leftCreated !== rightCreated) {
    return leftCreated < rightCreated ? 1 : -1;
  }
  return String(left.id) < String(right.id) ? 1 : -1;
}

function activeGoals(store, settings, now) {
  return (store.goals ?? [])
    .filter((goal) => !goal.archived)
    .map((goal) => ({
      ...structuredClone(goal),
      ...goalMetrics(goal, store.contributions ?? [], settings, now),
    }));
}

/**
 * Returns the dashboard payload:
 *
 * `{ asOf, currency, netWorth, netWorthChange30d, assets, liabilities,
 * byCurrency, groups, month, recentTransactions, upcoming, goals,
 * budgetsNearLimit, insights, netWorthHistory }`.
 *
 * `groups` holds the base-currency cash, investments and debt sums, `month`
 * the current month income, expenses, budget totals and savings rate,
 * `budgetsNearLimit` the four budgets with the highest progress and `insights`
 * the five highest-severity insight objects from the shared rules.
 */
export function getDashboard({ store, now = () => new Date() }) {
  const data = store.data;
  const settings = data.settings;
  const asOf = resolveToday(now);
  const balances = accountBalances(data, { upTo: asOf });
  const holdings = holdingsValueByAccount(data, asOf);
  const parts = netWorthParts(data, balances, holdings, settings);

  const monthKey = monthOf(asOf);
  const cashFlow = cashFlowReport(data, { months: 1, now, settings });
  const monthItem = cashFlow.items[0] ?? {
    income: 0,
    expenses: 0,
    savingsRate: null,
  };
  const budgetReport = evaluateBudgets(data, monthKey, settings, now);
  const budgetTotal = budgetReport.items.reduce(
    (sum, item) => sum + item.amountBase,
    0,
  );
  const budgetSpent = budgetReport.items.reduce(
    (sum, item) => sum + item.spentBase,
    0,
  );

  const recentTransactions = (data.transactions ?? [])
    .slice()
    .sort(newestFirst)
    .slice(0, RECENT_TRANSACTION_LIMIT)
    .map((transaction) => structuredClone(transaction));

  const budgetsNearLimit = budgetReport.items
    .slice()
    .sort(
      (left, right) =>
        right.progress - left.progress ||
        String(left.scopeName).localeCompare(String(right.scopeName)),
    )
    .slice(0, NEAR_LIMIT_COUNT);

  return {
    asOf,
    currency: settings.currency,
    netWorth: parts.netWorth,
    netWorthChange30d:
      parts.netWorth -
      netWorthAt(data, settings, addDays(asOf, -CHANGE_WINDOW_DAYS)),
    assets: parts.assets,
    liabilities: parts.liabilities,
    byCurrency: parts.byCurrency,
    groups: accountGroups(data, balances, holdings, settings),
    month: {
      income: monthItem.income,
      expenses: monthItem.expenses,
      budgetTotal,
      budgetSpent,
      savingsRate: monthItem.savingsRate,
    },
    recentTransactions,
    upcoming: upcoming({ store, now }, { days: UPCOMING_DAYS }).items,
    goals: activeGoals(data, settings, now),
    budgetsNearLimit,
    insights: runInsightRules(data, settings, now, MAX_DASHBOARD_INSIGHTS),
    netWorthHistory: netWorthHistory(data, {
      months: HISTORY_MONTHS,
      now,
      settings,
    }).items,
  };
}

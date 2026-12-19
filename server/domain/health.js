import {
  addDays,
  addMonths,
  diffDays,
  monthOf,
  today as todayOf,
} from './dates.js';
import { evaluateBudgets } from './budgets.js';
import { accountBalances, CASH_ACCOUNT_TYPES } from './ledger.js';
import { toBase } from './money.js';
import { expand } from './recurring.js';

const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);
const LIQUID_TYPES = CASH_ACCOUNT_TYPES;

function resolveToday(now) {
  return todayOf(typeof now === 'function' ? now() : now);
}

function clamp(value, min = 0, max = 100) {
  return Math.min(max, Math.max(min, value));
}

function transactionCurrency(accounts, transaction) {
  return accounts.get(transaction.accountId)?.currency ?? transaction.currency;
}

function historyStart(store) {
  const dates = [];
  for (const transaction of store.transactions ?? []) {
    if (!NON_POSTING_STATUSES.has(transaction.status)) {
      dates.push(transaction.date);
    }
  }
  for (const activity of store.activities ?? []) {
    dates.push(activity.date);
  }
  return dates.sort()[0];
}

function amountInBase(amount, currency, settings) {
  return toBase(amount ?? 0, currency, settings);
}

function periodFlow(store, from, to, settings) {
  const accounts = new Map(
    (store.accounts ?? []).map((account) => [account.id, account]),
  );
  const totals = { income: 0, expenses: 0 };
  for (const transaction of store.transactions ?? []) {
    if (
      NON_POSTING_STATUSES.has(transaction.status) ||
      transaction.kind === 'transfer' ||
      transaction.date < from ||
      transaction.date > to
    ) {
      continue;
    }
    const amount = amountInBase(
      transaction.amount,
      transactionCurrency(accounts, transaction),
      settings,
    );
    if (transaction.kind === 'income') {
      totals.income += amount;
    } else if (transaction.kind === 'expense') {
      totals.expenses += amount;
    }
  }
  return totals;
}

function liquidBalance(store, today, settings) {
  const balances = accountBalances(store, { upTo: today });
  return (store.accounts ?? [])
    .filter((account) => LIQUID_TYPES.has(account.type))
    .reduce(
      (sum, account) =>
        sum + amountInBase(balances[account.id], account.currency, settings),
      0,
    );
}

function savingsFactor(flow) {
  if (flow.income <= 0) {
    return null;
  }
  const rate = (flow.income - flow.expenses) / flow.income;
  return {
    id: 'savingsRate',
    score: clamp((rate / 0.3) * 100),
    label: 'Savings rate',
    value: rate * 100,
  };
}

function budgetFactor(store, today, settings) {
  const budgets = evaluateBudgets(store, monthOf(today), settings, today).items;
  if (budgets.length === 0) {
    return null;
  }
  const onPace = budgets.filter((budget) => budget.status !== 'over').length;
  return {
    id: 'budgets',
    score: clamp((onPace / budgets.length) * 100),
    label: 'Budgets on pace',
    value: (onPace / budgets.length) * 100,
  };
}

function emergencyFundFactor(balance, expenses) {
  if (expenses <= 0) {
    return null;
  }
  const averageMonthlyExpenses = expenses / 3;
  const coverage = balance / averageMonthlyExpenses;
  return {
    id: 'emergencyFund',
    score: clamp(coverage * 100),
    label: 'Emergency fund coverage',
    value: coverage * 100,
  };
}

function debtFactor(store, today) {
  const cards = (store.accounts ?? []).filter(
    (account) => account.type === 'credit' && !account.archived,
  );
  if (cards.length === 0) {
    return null;
  }
  const balances = accountBalances(store, { upTo: today });
  const utilizations = cards.map((account) => {
    const limit = account.creditLimit ?? 0;
    const owed = Math.max(0, -(balances[account.id] ?? 0));
    return limit > 0 ? clamp((owed / limit) * 100) : 0;
  });
  const utilization =
    utilizations.reduce((sum, value) => sum + value, 0) / utilizations.length;
  return {
    id: 'debt',
    score: clamp(100 - utilization),
    label: 'Credit utilization',
    value: utilization,
  };
}

function billsFactor(store, today, settings, balance) {
  const through = addDays(today, 7);
  const accounts = new Map(
    (store.accounts ?? []).map((account) => [account.id, account]),
  );
  const expected = (store.recurring ?? [])
    .filter((rule) => rule.type === 'bill' || rule.type === 'subscription')
    .reduce((sum, rule) => {
      const dueDates = expand(rule, { from: today, to: through });
      if (dueDates.length === 0) {
        return sum;
      }
      return (
        sum +
        dueDates.reduce(
          (ruleTotal) =>
            ruleTotal + amountInBase(rule.amount, rule.currency, settings),
          0,
        )
      );
    }, 0);
  const hasUpcomingChargeExceedingBalance = expected > 0 && expected > balance;
  return {
    id: 'bills',
    score: hasUpcomingChargeExceedingBalance ? 0 : 100,
    label: 'Upcoming bills',
    value: { balance, expected },
  };
}

/**
 * Scores financial health from posted store data, without mutating the store.
 */
export function healthScore(store, settings, now) {
  const accounts = store.accounts ?? [];
  const today = resolveToday(now);
  const start = historyStart(store);
  if (accounts.length === 0 || !start || diffDays(today, start) < 29) {
    return { score: null, factors: [] };
  }

  const activeSettings = settings ?? store.settings;
  const monthStart = `${monthOf(today)}-01`;
  const from = addMonths(monthStart, -2);
  const flow = periodFlow(store, from, today, activeSettings);
  const liquid = liquidBalance(store, today, activeSettings);
  const factors = [
    savingsFactor(flow),
    budgetFactor(store, today, activeSettings),
    emergencyFundFactor(liquid, flow.expenses),
    debtFactor(store, today),
    billsFactor(store, today, activeSettings, liquid),
  ].filter(Boolean);

  return {
    score:
      factors.length === 0
        ? null
        : Math.round(
            factors.reduce((sum, factor) => sum + factor.score, 0) /
              factors.length,
          ),
    factors,
  };
}

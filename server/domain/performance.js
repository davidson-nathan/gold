import { evaluateBudgets } from './budgets.js';
import { daysInMonth, monthOf, monthRange, today as todayOf } from './dates.js';
import { elapsedFraction, goalMetrics } from './goals.js';
import { accountBalances } from './ledger.js';
import { historicalConverter, mulRound } from './money.js';
import { priceAt, quantityAt, roundRatio } from './investments.js';
import { cashFlowReport, monthsEndingAt } from './reports.js';

const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);

function resolveToday(now) {
  return todayOf(typeof now === 'function' ? now() : (now ?? new Date()));
}

function resolveSettings(store, settings) {
  return settings ?? store.settings;
}

function round4(value) {
  return Number(value.toFixed(4));
}

function posted(transaction) {
  return !NON_POSTING_STATUSES.has(transaction.status);
}

function portfolioValue(store, date, fx) {
  const balances = accountBalances(store, { upTo: date });
  const investmentAccounts = new Map(
    (store.accounts ?? [])
      .filter((account) => account.type === 'investment')
      .map((account) => [account.id, account]),
  );
  let value = 0;

  for (const [accountId, balance] of Object.entries(balances)) {
    const account = investmentAccounts.get(accountId);
    if (account) {
      value += fx.convert(balance, account.currency, date);
    }
  }

  for (const holding of store.holdings ?? []) {
    if (!investmentAccounts.has(holding.accountId)) {
      continue;
    }
    const quantity = quantityAt(holding, date, store.activities ?? [], store);
    const price =
      priceAt(store.prices?.[holding.symbol], date) ?? holding.avgCost;
    value += fx.convert(mulRound(quantity, price), holding.currency, date);
  }

  return value;
}

function externalFlows(store, month, date, fx) {
  const accounts = new Map(
    (store.accounts ?? []).map((account) => [account.id, account]),
  );
  let flows = 0;
  for (const transaction of store.transactions ?? []) {
    if (
      !posted(transaction) ||
      transaction.kind !== 'transfer' ||
      transaction.date.slice(0, 7) !== month ||
      transaction.date > date
    ) {
      continue;
    }
    const sourceIsInvestment =
      accounts.get(transaction.accountId)?.type === 'investment';
    const destinationIsInvestment =
      accounts.get(transaction.toAccountId)?.type === 'investment';
    if (sourceIsInvestment === destinationIsInvestment) {
      continue;
    }
    if (destinationIsInvestment) {
      flows += fx.convert(
        transaction.toAmount ?? 0,
        transaction.toCurrency,
        transaction.date,
      );
    } else {
      flows -= fx.transaction(
        transaction,
        accounts.get(transaction.accountId)?.currency ?? transaction.currency,
      );
    }
  }
  return flows;
}

function priceHistorySummary(store) {
  let lastPriceDate = null;
  let unpricedHoldings = 0;
  const prices = store.prices ?? {};
  for (const holding of store.holdings ?? []) {
    const entry = prices[holding.symbol];
    const history = entry?.history ?? [];
    if (history.length === 0) {
      unpricedHoldings += 1;
      continue;
    }
    for (const point of history) {
      if (lastPriceDate === null || point.date > lastPriceDate) {
        lastPriceDate = point.date;
      }
    }
  }
  return { lastPriceDate, unpricedHoldings };
}

export function portfolioPerformance(
  store,
  { months = 12, now, settings } = {},
) {
  const activeSettings = resolveSettings(store, settings);
  const fx = historicalConverter(store, activeSettings);
  const today = resolveToday(now);
  const currentMonth = monthOf(today);
  const monthList = monthsEndingAt(currentMonth, months);
  const values = monthList.map((month) => {
    const { end } = monthRange(month);
    const date = month === currentMonth ? today : end;
    return {
      month,
      date,
      value: portfolioValue(store, date, fx),
      flows: externalFlows(store, month, date, fx),
    };
  });

  let gain = 0;
  let netFlows = 0;
  let compoundedReturn = 1;
  const items = values.map((item, index) => {
    if (index === 0) {
      return { ...item, gain: 0, return: 0 };
    }
    const previous = values[index - 1];
    const itemGain = item.value - previous.value - item.flows;
    const days =
      item.month === currentMonth
        ? Number(today.slice(8, 10))
        : daysInMonth(item.month);
    const weightedFlows = (store.transactions ?? []).reduce(
      (sum, transaction) => {
        if (
          !posted(transaction) ||
          transaction.kind !== 'transfer' ||
          transaction.date.slice(0, 7) !== item.month ||
          transaction.date > item.date
        ) {
          return sum;
        }
        const accounts = new Map(
          (store.accounts ?? []).map((account) => [account.id, account]),
        );
        const sourceIsInvestment =
          accounts.get(transaction.accountId)?.type === 'investment';
        const destinationIsInvestment =
          accounts.get(transaction.toAccountId)?.type === 'investment';
        if (sourceIsInvestment === destinationIsInvestment) {
          return sum;
        }
        const flow = destinationIsInvestment
          ? fx.convert(
              transaction.toAmount ?? 0,
              transaction.toCurrency,
              transaction.date,
            )
          : -fx.transaction(
              transaction,
              accounts.get(transaction.accountId)?.currency ??
                transaction.currency,
            );
        const day = Number(transaction.date.slice(8, 10));
        return sum + ((days - day) / days) * flow;
      },
      0,
    );
    const denominator = previous.value + weightedFlows;
    const rawReturn = denominator === 0 ? 0 : itemGain / denominator;
    const roundedReturn =
      denominator > 0 ? roundRatio(itemGain, denominator) : round4(rawReturn);
    gain += itemGain;
    netFlows += item.flows;
    compoundedReturn *= 1 + rawReturn;
    return { ...item, gain: itemGain, return: roundedReturn };
  });

  const firstDate = values[0]?.date;
  const lastDate = values.at(-1)?.date;
  const periodDays =
    firstDate && lastDate ? dateDifference(lastDate, firstDate) : 0;
  const totalReturn = compoundedReturn - 1;
  const annualized =
    periodDays < 365
      ? null
      : round4((1 + totalReturn) ** (365 / periodDays) - 1);

  return {
    ...fx.metadata(),
    items,
    return: round4(totalReturn),
    annualized,
    gain,
    netFlows,
    ...priceHistorySummary(store),
  };
}

function dateDifference(date, earlier) {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) /
      86_400_000,
  );
}

export function budgetAdherence(store, { months = 12, now, settings } = {}) {
  const activeSettings = resolveSettings(store, settings);
  const today = resolveToday(now);
  const currentMonth = monthOf(today);
  const items = monthsEndingAt(currentMonth, months).map((month) => {
    const evaluated = evaluateBudgets(store, month, activeSettings, now);
    const budgets = evaluated.items
      .filter((budget) => budget.amount > 0)
      .map((budget) => ({
        scopeName: budget.scopeName,
        amountBase: budget.amountBase,
        spentBase: budget.spentBase,
        over: budget.spentBase > budget.amountBase,
      }));
    const overruns = budgets.filter((budget) => budget.over);
    const worstBudget = overruns.reduce(
      (worst, budget) =>
        worst === null ||
        budget.spentBase - budget.amountBase >
          worst.spentBase - worst.amountBase
          ? budget
          : worst,
      null,
    );
    return {
      month,
      budgets,
      over: overruns.length,
      worst: worstBudget
        ? {
            scopeName: worstBudget.scopeName,
            amountBase: worstBudget.spentBase - worstBudget.amountBase,
          }
        : null,
      current: month === currentMonth,
    };
  });
  const monthsWithBudgets = items.filter(
    (item) => item.budgets.length > 0,
  ).length;
  const monthsOnBudget = items.filter(
    (item) => item.budgets.length > 0 && item.over === 0,
  ).length;

  return { items, monthsWithBudgets, monthsOnBudget };
}

export function savingsRateSummary(store, { months = 12, now, settings } = {}) {
  const report = cashFlowReport(store, { months, now, settings });
  const incomeMonths = report.items.filter((item) => item.income > 0);
  const income = incomeMonths.reduce((sum, item) => sum + item.income, 0);
  const net = incomeMonths.reduce((sum, item) => sum + item.net, 0);
  return {
    average: income > 0 ? round4(net / income) : null,
    latest: report.items.at(-1)?.savingsRate ?? null,
    items: report.items,
  };
}

const GOAL_STATUS_ORDER = new Map([
  ['behind', 0],
  ['on-track', 1],
  ['achieved', 2],
]);

export function goalPlan(store, { now, settings } = {}) {
  const activeSettings = resolveSettings(store, settings);
  const today = resolveToday(now);
  const items = (store.goals ?? [])
    .filter((goal) => !goal.archived)
    .map((goal) => {
      const metrics = goalMetrics(
        goal,
        store.contributions ?? [],
        activeSettings,
        now,
      );
      return {
        id: goal.id,
        name: goal.name,
        currency: goal.currency,
        targetAmount: goal.targetAmount,
        targetDate: goal.targetDate,
        progress: metrics.progress,
        expectedProgress:
          elapsedFraction(goal, today) === null
            ? null
            : round4(elapsedFraction(goal, today)),
        status: metrics.status,
        predictedDate: metrics.predictedDate,
        requiredMonthly: metrics.requiredMonthly,
        savedBase: metrics.savedBase,
        targetBase: metrics.targetBase,
      };
    })
    .sort(
      (left, right) =>
        GOAL_STATUS_ORDER.get(left.status) -
          GOAL_STATUS_ORDER.get(right.status) ||
        left.name.localeCompare(right.name),
    );

  return {
    items,
    total: items.length,
    onTrack: items.filter((item) => item.status === 'on-track').length,
    behind: items.filter((item) => item.status === 'behind').length,
    achieved: items.filter((item) => item.status === 'achieved').length,
  };
}

export function performanceReport(store, { months = 12, now, settings } = {}) {
  const activeSettings = resolveSettings(store, settings);
  const today = resolveToday(now);
  const currentMonth = monthOf(today);
  const monthList = monthsEndingAt(currentMonth, months);
  return {
    currency: activeSettings.currency,
    months,
    from: monthList[0],
    to: currentMonth,
    portfolio: portfolioPerformance(store, {
      months,
      now,
      settings: activeSettings,
    }),
    budgets: budgetAdherence(store, {
      months,
      now,
      settings: activeSettings,
    }),
    savingsRate: savingsRateSummary(store, {
      months,
      now,
      settings: activeSettings,
    }),
    goals: goalPlan(store, { now, settings: activeSettings }),
  };
}

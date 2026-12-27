import { balanceForecast } from './balance-forecast.js';
import { minPaymentFor } from './credit.js';
import { diffDays, monthRange, today as todayOf } from './dates.js';
import {
  outstanding,
  payoffSchedule,
  portfolioPayoff,
  rankDebts,
} from './debt.js';
import { savedForGoal, savingsSchedule } from './goals.js';
import { reserveCycles } from './reserves.js';
import { accountBalances, CASH_ACCOUNT_TYPES } from './ledger.js';
import { convertMinor } from './money.js';
import { convertedCategoryParts } from './transaction-categories.js';

function convert(amount, from, to, rates) {
  try {
    return convertMinor(amount, from, to, rates);
  } catch {
    return null;
  }
}

function orderedGoals(data, priority) {
  const order = new Map(priority.map((id, index) => [id, index]));
  return (data.goals ?? [])
    .filter((goal) => !goal.archived)
    .sort(
      (a, b) =>
        (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) ||
        a.name.localeCompare(b.name),
    );
}

/** Remaining current-month cash flow. All amounts are minor units. */
export function monthlyPlan(data, settings, now, overrides = {}) {
  const today = todayOf(now());
  const end = monthRange(today.slice(0, 7)).end;
  const accounts = new Map((data.accounts ?? []).map((a) => [a.id, a]));
  const liquid = [...accounts.values()].filter((a) =>
    CASH_ACCOUNT_TYPES.has(a.type),
  );
  const selectedIds = overrides.fundingAccountIds ?? settings.fundingAccountIds;
  const selected = new Set(
    liquid
      .filter((a) =>
        selectedIds.length ? selectedIds.includes(a.id) : !a.archived,
      )
      .map((a) => a.id),
  );
  const currency = settings.cashBuffer.currency;
  const rates = data.settings.fxRates;
  const buffer = settings.cashBuffer.amount;
  const balances = accountBalances(data, { upTo: today });
  const forecast = balanceForecast(data, {
    days: diffDays(end, today),
    now,
    nativeOnly: true,
  });
  const groups = new Map();
  function group(code) {
    if (!groups.has(code))
      groups.set(code, {
        currency: code,
        opening: 0,
        confirmedIncome: 0,
        estimatedIncome: 0,
        essential: 0,
        discretionary: 0,
        estimatedExpenses: 0,
        otherMovements: 0,
        debtPayments: 0,
        minimums: 0,
        remainingMinimums: 0,
        earmarked: 0,
      });
    return groups.get(code);
  }
  for (const account of liquid) {
    if (selected.has(account.id))
      group(account.currency).opening += balances[account.id] ?? 0;
  }
  const categories = new Map((data.categories ?? []).map((c) => [c.id, c]));
  const estimatedDiscretionary = new Map();
  const addEstimatedDiscretionary = (code, amount) => {
    estimatedDiscretionary.set(
      code,
      (estimatedDiscretionary.get(code) ?? 0) + amount,
    );
  };
  const paidByAccount = new Map();
  for (const transaction of data.transactions ?? []) {
    if (
      transaction.kind === 'transfer' &&
      transaction.status === 'cleared' &&
      transaction.date >= today.slice(0, 7) + '-01' &&
      transaction.date <= today &&
      ['credit', 'loan'].includes(
        accounts.get(transaction.toAccountId)?.type,
      ) &&
      CASH_ACCOUNT_TYPES.has(accounts.get(transaction.accountId)?.type)
    ) {
      paidByAccount.set(
        transaction.toAccountId,
        (paidByAccount.get(transaction.toAccountId) ?? 0) +
          (transaction.toAmount ?? 0),
      );
    }
  }
  for (const flow of forecast.flows) {
    const source = accounts.get(flow.accountId);
    const destination = accounts.get(flow.toAccountId);
    const sourceSelected = selected.has(flow.accountId);
    const destinationSelected = selected.has(flow.toAccountId);
    if (flow.kind === 'transfer') {
      if (
        CASH_ACCOUNT_TYPES.has(source?.type) &&
        ['credit', 'loan'].includes(destination?.type)
      ) {
        if (sourceSelected) group(source.currency).debtPayments += flow.amount;
        paidByAccount.set(
          destination.id,
          (paidByAccount.get(destination.id) ?? 0) + (flow.toAmount ?? 0),
        );
      } else {
        if (sourceSelected)
          group(source.currency).otherMovements -= flow.amount;
        if (destinationSelected)
          group(destination.currency).otherMovements += flow.toAmount ?? 0;
      }
    } else if (sourceSelected) {
      const row = group(source.currency);
      if (flow.kind === 'income') {
        row[
          flow.source === 'future' && !flow.estimated
            ? 'confirmedIncome'
            : 'estimatedIncome'
        ] += flow.amount;
      } else if (flow.kind === 'expense') {
        if (flow.estimated || flow.source === 'pending') {
          row.estimatedExpenses += flow.amount;
          if (!categories.get(flow.categoryId)?.essential)
            addEstimatedDiscretionary(source.currency, flow.amount);
        } else
          row[
            categories.get(flow.categoryId)?.essential
              ? 'essential'
              : 'discretionary'
          ] += flow.amount;
      }
    }
  }
  // The balance forecast's daily spending estimate is applied only to selected liquid accounts.
  for (const rate of forecast.assumptions.dailyRates) {
    if (selected.has(rate.accountId)) {
      const account = accounts.get(rate.accountId);
      group(account.currency).estimatedExpenses +=
        rate.amount * diffDays(end, today);
      addEstimatedDiscretionary(
        account.currency,
        rate.amount * diffDays(end, today),
      );
    }
  }
  if (Number.isSafeInteger(overrides.spendingLimit)) {
    const row = group(currency);
    const estimated = estimatedDiscretionary.get(currency) ?? 0;
    const reduction = Math.max(
      0,
      row.discretionary + estimated - overrides.spendingLimit,
    );
    const actualReduction = Math.min(row.discretionary, reduction);
    row.discretionary -= actualReduction;
    row.estimatedExpenses -= Math.min(estimated, reduction - actualReduction);
  }
  // Budget limits describe spending across payment methods and are not cash movements.
  const budgets = (data.budgets ?? [])
    .filter((b) => b.month === today.slice(0, 7))
    .map((budget) => {
      let spent = 0;
      for (const transaction of data.transactions ?? []) {
        if (
          transaction.kind !== 'expense' ||
          transaction.status !== 'cleared' ||
          transaction.date < today.slice(0, 7) + '-01' ||
          transaction.date > today
        )
          continue;
        const convertible =
          convert(
            transaction.amount,
            transaction.currency,
            budget.currency,
            rates,
          ) !== null;
        const parts = convertedCategoryParts(
          transaction,
          (part) =>
            convert(part.amount, part.currency, budget.currency, rates) ?? 0,
        );
        for (const part of parts) {
          const category = categories.get(part.categoryId);
          if (
            budget.scopeType === 'category' &&
            part.categoryId !== budget.scopeId
          )
            continue;
          if (
            budget.scopeType === 'group' &&
            category?.group !== budget.scopeId
          )
            continue;
          const amount = part.amount;
          if (!convertible)
            return {
              ...budget,
              name:
                budget.scopeType === 'category'
                  ? (categories.get(budget.scopeId)?.name ?? 'Category')
                  : (budget.scopeId ?? 'Total'),
              spent: null,
              remaining: null,
            };
          spent += amount;
        }
      }
      return {
        ...budget,
        name:
          budget.scopeType === 'category'
            ? (categories.get(budget.scopeId)?.name ?? 'Category')
            : (budget.scopeId ?? 'Total'),
        spent,
        remaining: budget.amount - spent,
      };
    });
  const goals = orderedGoals(data, settings.goalPriority ?? []);
  const allocations = new Map(
    (settings.goalAllocations ?? []).map((a) => [a.goalId, a.amount]),
  );
  const earmarks = new Map();
  for (const goal of data.goals ?? []) {
    const saved = savedForGoal(
      (data.contributions ?? []).filter((c) => c.date <= today),
      goal.id,
    );
    if (goal.linkedAccountId)
      earmarks.set(
        goal.linkedAccountId,
        (earmarks.get(goal.linkedAccountId) ?? 0) + saved,
      );
    else group(goal.currency).earmarked += saved;
  }
  const warnings = [];
  const earmarkAccounts = [];
  for (const [id, amount] of earmarks) {
    const account = accounts.get(id);
    if (!account) continue;
    earmarkAccounts.push({
      id,
      name: account.name,
      currency: account.currency,
      earmarked: amount,
      balance: balances[id] ?? 0,
      available: Math.max(0, (balances[id] ?? 0) - amount),
    });
    if (selected.has(id)) group(account.currency).earmarked += amount;
    if (amount > (balances[id] ?? 0))
      warnings.push(`Goals earmark more than the balance of ${account.name}.`);
  }
  const activeDebtGoals = new Map(
    (data.debtGoals ?? [])
      .filter((g) => !g.archived)
      .map((g) => [g.accountId, g]),
  );
  const debts = [];
  for (const account of accounts.values()) {
    if (!['credit', 'loan'].includes(account.type)) continue;
    const balance = balances[account.id] ?? 0;
    const owed = outstanding(balance);
    if (!owed) continue;
    const goal = activeDebtGoals.get(account.id);
    const minimum =
      goal?.minimumPayment ??
      (account.type === 'credit' ? minPaymentFor(owed, account) : null);
    const paid = paidByAccount.get(account.id) ?? 0;
    const remainingMinimum = Math.max(0, Math.min(owed, minimum ?? 0) - paid);
    const row = group(account.currency);
    row.minimums += Math.min(owed, minimum ?? 0);
    row.remainingMinimums += remainingMinimum;
    if (minimum === null)
      warnings.push(`Minimum payment unknown for ${account.name}.`);
    debts.push({
      id: goal?.id ?? account.id,
      accountId: account.id,
      name: account.name,
      currency: account.currency,
      balance: owed,
      apr: goal?.apr ?? account.apr ?? null,
      minimum,
      minimumVerified: goal?.minimumPayment != null,
      remainingMinimum,
      plannedPayment: goal?.plannedPayment ?? 0,
    });
  }
  for (const row of groups.values()) {
    row.free =
      row.opening +
      row.confirmedIncome +
      row.estimatedIncome +
      row.otherMovements -
      row.essential -
      row.discretionary -
      row.estimatedExpenses -
      row.debtPayments -
      row.remainingMinimums -
      row.earmarked;
  }
  const rows = [...groups.values()];
  const convertPlan = (amount, code) => convert(amount, code, currency, rates);
  const combined = rows.every((r) => convertPlan(r.free, r.currency) !== null);
  const free = combined
    ? rows.reduce((sum, r) => sum + convertPlan(r.free, r.currency), 0)
    : (groups.get(currency)?.free ?? 0);
  const unknownMinimum = debts.some((debt) => debt.minimum === null);
  const available = unknownMinimum ? 0 : Math.max(0, free - buffer);
  const shortfall = Math.max(0, buffer - free);
  const reserveRequests = goals
    .filter((g) => g.reserve)
    .reduce((sum, g) => {
      const required = reserveCycles(g, data.contributions ?? [], today).at(
        -1,
      ).requiredMonthly;
      return (
        sum + (convertPlan(allocations.get(g.id) ?? required, g.currency) ?? 0)
      );
    }, 0);
  let requestedSavings = settings.plannedSavings + reserveRequests;
  if (overrides.savingsPayment) {
    const goal = goals.find((g) => g.id === overrides.savingsPayment.goalId);
    if (goal) {
      const saved = savedForGoal(
        (data.contributions ?? []).filter((c) => c.date <= today),
        goal.id,
      );
      const suggested = savingsSchedule(
        goal,
        Math.max(0, goal.targetAmount - saved),
        today,
      ).suggestedMonthly;
      const previous = allocations.get(goal.id) ?? suggested ?? 0;
      requestedSavings = Math.max(
        0,
        requestedSavings +
          (convertPlan(
            overrides.savingsPayment.amount - previous,
            goal.currency,
          ) ?? 0),
      );
      allocations.set(goal.id, overrides.savingsPayment.amount);
    }
  }
  const overrideDebt =
    overrides.debtPayment &&
    debts.find((d) => d.accountId === overrides.debtPayment.accountId);
  if (overrideDebt) overrideDebt.plannedPayment = overrides.debtPayment.amount;
  const requestedExtra =
    settings.plannedExtraDebt +
    debts.reduce(
      (sum, d) => sum + (convertPlan(d.plannedPayment, d.currency) ?? 0),
      0,
    );
  // Required payments are reserved above. Extra debt receives its requested share first.
  const strategy = settings.debtStrategy;
  const unknownApr = debts.some((d) => d.apr === null);
  const extraBudget =
    strategy === 'highest-interest' && unknownApr
      ? Math.min(
          available,
          overrideDebt
            ? (convertPlan(
                overrideDebt.plannedPayment,
                overrideDebt.currency,
              ) ?? 0)
            : 0,
        )
      : Math.min(available, requestedExtra);
  const ranked =
    strategy === 'highest-interest' && unknownApr
      ? debts.map((d) => ({ ...d, unranked: true }))
      : rankDebts(strategy, debts, rates);
  let extraLeft = extraBudget;
  const preferred = new Map();
  for (const debt of ranked) {
    const native =
      combined || debt.currency === currency
        ? (convert(extraLeft, currency, debt.currency, rates) ?? 0)
        : 0;
    const amount = Math.min(
      Math.max(0, debt.balance - (debt.minimum ?? 0)),
      strategy === 'highest-interest' &&
        unknownApr &&
        debt.accountId !== overrideDebt?.accountId
        ? 0
        : debt.plannedPayment,
      native,
    );
    const cost = convertPlan(amount, debt.currency) ?? 0;
    preferred.set(debt.accountId, amount);
    extraLeft = Math.max(0, extraLeft - cost);
  }
  const debtPlans = ranked.map((debt) => {
    const nativeBudget =
      combined || debt.currency === currency
        ? convert(extraLeft, currency, debt.currency, rates)
        : 0;
    const cap = Math.max(0, debt.balance - (debt.minimum ?? 0));
    const initial = preferred.get(debt.accountId) ?? 0;
    const additional =
      strategy === 'highest-interest' && unknownApr
        ? 0
        : Math.min(cap - initial, Math.max(0, nativeBudget ?? 0));
    const extra = initial + additional;
    const cost = convertPlan(additional, debt.currency) ?? 0;
    extraLeft = Math.max(0, extraLeft - cost);
    const schedule = payoffSchedule({
      balance: -debt.balance,
      apr: debt.apr,
      minimumPayment: debt.minimum ?? 0,
      plannedPayment: extra,
      startDate: today,
    });
    return {
      ...debt,
      extra,
      payoffMonth: schedule.payoffMonth,
      estimatedInterest: schedule.estimatedInterest,
      endingBalance: schedule.endingBalance,
      negativeAmortization: schedule.negativeAmortization,
      insufficientMinimum: schedule.insufficientMinimum,
      horizonNotReached: schedule.horizonNotReached,
    };
  });
  const actualExtra = extraBudget - extraLeft;
  if (combined && !(strategy === 'highest-interest' && unknownApr)) {
    const portfolio = new Map(
      portfolioPayoff(ranked, {
        currency,
        rates,
        extraBudget,
        startDate: today,
      }).map((d) => [d.accountId, d]),
    );
    for (const debt of debtPlans)
      Object.assign(debt, portfolio.get(debt.accountId));
  }
  let savingsLeft = Math.min(
    Math.max(0, available - actualExtra),
    requestedSavings,
  );
  const goalPlans = goals.map((goal) => {
    const saved = savedForGoal(
      (data.contributions ?? []).filter((c) => c.date <= today),
      goal.id,
    );
    const reserve = goal.reserve
      ? reserveCycles(goal, data.contributions ?? [], today).at(-1)
      : null;
    const remaining = reserve
      ? reserve.gap
      : Math.max(0, goal.targetAmount - saved);
    const suggested = reserve
      ? reserve.requiredMonthly
      : savingsSchedule(goal, remaining, today).suggestedMonthly;
    const requested = allocations.get(goal.id) ?? suggested ?? 0;
    const nativeBudget =
      combined || goal.currency === currency
        ? convert(savingsLeft, currency, goal.currency, rates)
        : 0;
    const amount = Math.min(
      remaining,
      requested,
      Math.max(0, nativeBudget ?? 0),
    );
    const cost = convertPlan(amount, goal.currency) ?? 0;
    savingsLeft = Math.max(0, savingsLeft - cost);
    const schedule = reserve
      ? {
          suggestedMonthly: reserve.requiredMonthly,
          depositDates: reserve.depositDates,
          overdue: reserve.overdue,
        }
      : savingsSchedule(goal, remaining, today, amount);
    if (reserve && (amount < reserve.requiredMonthly || reserve.overdue))
      warnings.push(`Reserve ${goal.name} is underfunded for its schedule.`);
    return {
      id: goal.id,
      name: goal.name,
      currency: goal.currency,
      ...(reserve
        ? { reserve: true, fundingGap: reserve.gap, dueDate: reserve.dueDate }
        : {}),
      requested,
      amount,
      remaining,
      ...schedule,
      missesDeadline: Boolean(
        goal.targetDate &&
        remaining > 0 &&
        (schedule.overdue ||
          !schedule.estimatedCompletionMonth ||
          schedule.estimatedCompletionMonth > goal.targetDate.slice(0, 7)),
      ),
    };
  });
  return {
    month: today.slice(0, 7),
    asOf: today,
    currency,
    accounts: [...selected],
    currencies: rows,
    budgets,
    earmarkAccounts,
    combined,
    free,
    buffer,
    available,
    shortfall,
    requestedSavings,
    requestedExtra,
    extraDebt: actualExtra,
    availableToSave: Math.max(0, available - actualExtra),
    savings:
      Math.min(Math.max(0, available - actualExtra), requestedSavings) -
      savingsLeft,
    unallocated: Math.max(
      0,
      available -
        actualExtra -
        (Math.min(Math.max(0, available - actualExtra), requestedSavings) -
          savingsLeft),
    ),
    goals: goalPlans,
    debts: debtPlans,
    warnings,
    unknownApr,
    unknownMinimum,
    strategy,
  };
}

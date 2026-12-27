import { balanceForecast } from './balance-forecast.js';
import { projectedBudgets } from './forecast.js';
import { addDays, diffDays, monthOf, today } from './dates.js';
import { payoffSchedule } from './debt.js';
import { minPaymentFor } from './credit.js';
import { savedForGoal } from './goals.js';
import { accountBalances } from './ledger.js';
import { historicalConverter } from './money.js';
import { reserveCycles } from './reserves.js';
import { validate } from '../validation.js';
import { validationError } from '../errors.js';

export const SCENARIO_VERSION = 1;
export const MAX_SCENARIO_DAYS = 366;
const amountRule = {
  type: 'number',
  int: true,
  min: 1,
  check: Number.isSafeInteger,
};
const changeSchema = {
  id: { type: 'uuid', required: true },
  kind: {
    type: 'string',
    required: true,
    enum: [
      'income',
      'expense',
      'transfer',
      'recurring-amount',
      'pause',
      'budget',
      'savings',
      'debt',
    ],
  },
  date: { type: 'date', required: true },
  currency: { type: 'currency', required: true },
  amount: amountRule,
  accountId: { type: 'uuid' },
  toAccountId: { type: 'uuid' },
  toAmount: amountRule,
  categoryId: { type: 'uuid' },
  ruleId: { type: 'uuid' },
  budgetId: { type: 'uuid' },
  goalId: { type: 'uuid' },
  repeat: { type: 'string', enum: ['once', 'monthly'] },
  name: { type: 'string', maxLength: 100 },
};
const definitionSchema = {
  schemaVersion: {
    type: 'number',
    required: true,
    check: (v) => v === SCENARIO_VERSION,
  },
  name: {
    type: 'string',
    required: true,
    trim: true,
    minLength: 1,
    maxLength: 100,
  },
  baselineDate: { type: 'date', required: true },
  startDate: { type: 'date', required: true },
  endDate: { type: 'date', required: true },
  assumptions: {
    type: 'object',
    required: true,
    schema: {
      dailySpending: { type: 'boolean', required: true },
      interest: { type: 'boolean', required: true },
    },
  },
  changes: {
    type: 'array',
    required: true,
    maxItems: 100,
    items: { type: 'object', schema: changeSchema },
  },
};

function fail(field, message) {
  throw validationError('Scenario is not valid.', [{ field, message }]);
}

/** Validate the definition independently of the book so deleted references can be saved. */
export function validateScenario(input) {
  const d = validate(input, definitionSchema);
  if (
    d.baselineDate > d.startDate ||
    d.startDate > d.endDate ||
    diffDays(d.endDate, d.baselineDate) > MAX_SCENARIO_DAYS
  )
    fail(
      'endDate',
      'Use an ordered range of at most 366 days from the baseline.',
    );
  const ids = new Set();
  const edits = new Set();
  d.changes.forEach((c, i) => {
    const path = 'changes[' + i + ']';
    if (ids.has(c.id)) fail(path + '.id', 'Change IDs must be unique.');
    ids.add(c.id);
    if (c.date < d.startDate || c.date > d.endDate)
      fail(path + '.date', 'Date must be within the scenario range.');
    const required = {
      income: ['amount', 'accountId'],
      expense: ['amount', 'accountId', 'categoryId'],
      transfer: ['amount', 'accountId', 'toAccountId'],
      'recurring-amount': ['amount', 'ruleId'],
      pause: ['ruleId'],
      budget: ['amount', 'budgetId'],
      savings: ['amount', 'goalId'],
      debt: ['amount', 'accountId', 'toAccountId'],
    }[c.kind];
    for (const key of required)
      if (c[key] == null) fail(path + '.' + key, 'This field is required.');
    if (c.ruleId || c.budgetId) {
      const key = (c.ruleId ?? c.budgetId) + ':' + c.date;
      if (edits.has(key))
        fail(path, 'Conflicting edits to the same source and date.');
      edits.add(key);
    }
    const allowed = new Set([
      'id',
      'kind',
      'date',
      'currency',
      'name',
      ...required,
      ...(['income', 'expense', 'transfer', 'debt'].includes(c.kind)
        ? ['repeat']
        : []),
      ...(['transfer', 'debt', 'recurring-amount'].includes(c.kind)
        ? ['toAmount']
        : []),
    ]);
    for (const key of Object.keys(c))
      if (!allowed.has(key))
        fail(path + '.' + key, 'Field does not apply to this change.');
  });
  return d;
}

export function scenarioReferences(data, definition) {
  const refs = [];
  for (const c of definition.changes) {
    for (const [field, collection] of [
      ['accountId', 'accounts'],
      ['toAccountId', 'accounts'],
      ['categoryId', 'categories'],
      ['ruleId', 'recurring'],
      ['budgetId', 'budgets'],
      ['goalId', 'goals'],
    ]) {
      if (c[field])
        refs.push({
          changeId: c.id,
          field,
          id: c[field],
          collection,
          record:
            (data[collection] ?? []).find((r) => r.id === c[field]) ?? null,
        });
    }
  }
  return refs;
}

/** Resolve references and currency legs without changing the source book. */
export function scenarioIssues(data, definition) {
  const issues = scenarioReferences(data, definition)
    .filter((r) => !r.record)
    .map((r) => ({
      changeId: r.changeId,
      field: r.field,
      message: 'Referenced record was deleted or is unavailable.',
    }));
  for (const c of definition.changes) {
    const get = (collection, id) =>
      (data[collection] ?? []).find((r) => r.id === id);
    const account = get('accounts', c.accountId);
    const target = get('accounts', c.toAccountId);
    const rule = get('recurring', c.ruleId);
    const budget = get('budgets', c.budgetId);
    const goal = get('goals', c.goalId);
    const category = get('categories', c.categoryId);
    const issue = (field, message) =>
      issues.push({ changeId: c.id, field, message });
    if (account && (account.archived || account.currency !== c.currency))
      issue('accountId', 'Select an active account in the change currency.');
    if (target && target.archived)
      issue('toAccountId', 'Destination account is archived.');
    if (account && target && account.id === target.id)
      issue('toAccountId', 'Transfer accounts must differ.');
    if (target && target.currency !== c.currency && !c.toAmount)
      issue(
        'toAmount',
        'Cross-currency transfers require an explicit destination amount.',
      );
    if (
      target?.currency === c.currency &&
      c.toAmount &&
      c.toAmount !== c.amount
    )
      issue('toAmount', 'Same-currency transfer amounts must match.');
    if (
      c.kind === 'debt' &&
      target &&
      !['credit', 'loan'].includes(target.type)
    )
      issue('toAccountId', 'Select a debt account.');
    if (category && category.kind !== 'expense')
      issue('categoryId', 'Select an expense category.');
    if (rule && rule.currency !== c.currency)
      issue('currency', 'Currency must match the recurring rule.');
    if (rule && !rule.active) issue('ruleId', 'Recurring rule is inactive.');
    if (rule?.type === 'transfer' && c.kind === 'recurring-amount') {
      if (rule.toCurrency !== rule.currency && !c.toAmount)
        issue(
          'toAmount',
          'Cross-currency transfers require an explicit destination amount.',
        );
      if (
        rule.toCurrency === rule.currency &&
        c.toAmount &&
        c.toAmount !== c.amount
      )
        issue('toAmount', 'Same-currency transfer amounts must match.');
    } else if (c.kind === 'recurring-amount' && c.toAmount)
      issue('toAmount', 'Only transfers have a destination amount.');
    if (budget && budget.currency !== c.currency)
      issue('currency', 'Currency must match the budget.');
    if (budget && budget.month !== monthOf(c.date))
      issue('date', 'Date must fall in the budget month.');
    if (goal && (goal.archived || goal.currency !== c.currency))
      issue('goalId', 'Select an active goal in the change currency.');
  }
  return issues;
}

function overlay(changes) {
  return (transaction, rule, date) => {
    const change = changes
      .filter((c) => c.ruleId === rule.id && c.date <= date)
      .at(-1);
    if (!change) return transaction;
    if (change.kind === 'pause') return null;
    return {
      ...transaction,
      amount: change.amount,
      ...(rule.type === 'transfer'
        ? { toAmount: change.toAmount ?? change.amount }
        : {}),
      changeId: change.id,
    };
  };
}

function monthList(start, end) {
  const months = [];
  let date = start;
  while (date <= end) {
    const month = monthOf(date);
    months.push(month);
    do {
      date = addDays(date, 1);
    } while (date <= end && monthOf(date) === month);
  }
  return months;
}

function transferFlow(c, data) {
  const target = data.accounts.find((a) => a.id === c.toAccountId);
  return {
    ...c,
    kind: 'transfer',
    toCurrency: target?.currency,
    toAmount: c.toAmount ?? c.amount,
    changeId: c.id,
  };
}

/** Evaluate two branches against one dated snapshot. All inputs remain untouched. */
function evaluate(data, input, now) {
  const definition = validateScenario(input);
  const instant = typeof now === 'function' ? now() : now;
  const day = today(instant);
  const issues = scenarioIssues(data, definition);
  if (definition.baselineDate !== day)
    issues.push({
      field: 'baselineDate',
      message:
        'The baseline date has changed. Update it to today to calculate a complete result.',
    });
  if (
    definition.endDate > addDays(day, MAX_SCENARIO_DAYS) ||
    definition.endDate < day
  )
    issues.push({
      field: 'endDate',
      message: 'The forecast must end within 366 days of today.',
    });
  const assumptions = [
    definition.assumptions.dailySpending
      ? 'Unknown spending uses the recent daily run rate.'
      : 'Unknown spending is excluded.',
    definition.assumptions.interest
      ? 'Debt interest uses the recorded APR when available.'
      : 'Debt interest is excluded.',
    'Variable income and expenses use their recorded amounts. No new borrowing is assumed.',
    'Currency conversion uses the same book rates in both branches. Savings changes are earmarks and do not move cash.',
  ];
  if (issues.length)
    return {
      complete: false,
      issues,
      assumptions,
      warnings: ['Correct the references or dates before calculating.'],
      baseline: null,
      scenario: null,
      differences: [],
    };
  const changes = [...definition.changes].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const options = {
    days: diffDays(definition.endDate, day),
    now: instant,
    estimateDailySpending: definition.assumptions.dailySpending,
  };
  const baseline = balanceForecast(data, {
    ...options,
    occurrenceOverlay: (t) => t,
  });
  const hypothetical = changes
    .filter((c) => ['income', 'expense', 'transfer', 'debt'].includes(c.kind))
    .map((c) =>
      ['transfer', 'debt'].includes(c.kind)
        ? transferFlow(c, data)
        : { ...c, changeId: c.id },
    );
  const scenario = balanceForecast(data, {
    ...options,
    occurrenceOverlay: overlay(changes),
    hypothetical,
  });
  const fx = historicalConverter(data);
  const months = monthList(definition.startDate, definition.endDate);
  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const matches = (flow, budget) =>
    budget.scopeType === 'total' ||
    (budget.scopeType === 'category' && flow.categoryId === budget.scopeId) ||
    (budget.scopeType === 'group' &&
      categories.get(flow.categoryId)?.group === budget.scopeId);
  const expense = (flow) =>
    flow.kind === 'expense' && flow.amountBase != null ? flow.amountBase : 0;
  const sum = (flows, month, kind) =>
    flows
      .filter((f) => monthOf(f.date) === month && f.kind === kind)
      .reduce((n, f) => n + (f.amountBase ?? 0), 0);
  const monthPoint = (forecast, month) =>
    forecast.liquid.series.filter((p) => monthOf(p.date) === month).at(-1)
      ?.balance ?? null;
  const monthly = months.map((month) => {
    const budgetItems = projectedBudgets(
      data,
      month,
      data.settings,
      instant,
      null,
      { estimateDailySpending: definition.assumptions.dailySpending },
    ).items.map((b) => {
      const spend = (forecast) =>
        forecast.flows
          .filter((f) => monthOf(f.date) === month && matches(f, b))
          .reduce((n, f) => n + expense(f), 0);
      // Posted activity is common to both branches. Use the existing budget forecast as the baseline.
      const base = b.projectedSpent;
      const delta = spend(scenario) - spend(baseline);
      const edit = changes
        .filter(
          (c) =>
            c.kind === 'budget' &&
            c.budgetId === b.id &&
            monthOf(c.date) === month,
        )
        .at(-1);
      const limit = edit
        ? fx.convert(edit.amount, edit.currency, edit.date)
        : b.amountBase;
      return {
        id: b.id,
        name: b.scopeName,
        baselineSpent: base,
        scenarioSpent: base + delta,
        baselineLimit: b.amountBase,
        scenarioLimit: limit,
        variance: limit - base - delta,
      };
    });
    const baseCash = monthPoint(baseline, month);
    const cash = monthPoint(scenario, month);
    return {
      month,
      baselineCash: baseCash,
      scenarioCash: cash,
      cashDifference: cash - baseCash,
      incomeDifference:
        sum(scenario.flows, month, 'income') -
        sum(baseline.flows, month, 'income'),
      expenseDifference:
        sum(scenario.flows, month, 'expense') -
        sum(baseline.flows, month, 'expense'),
      budgets: budgetItems,
    };
  });
  const balances = accountBalances(data, { upTo: day });
  const debts = data.accounts
    .filter((a) => !a.archived && ['credit', 'loan'].includes(a.type))
    .map((account) => {
      const g =
        (data.debtGoals ?? []).find(
          (d) => d.accountId === account.id && !d.archived,
        ) ?? {};
      const apr = g.apr ?? account?.apr ?? null;
      const minimum =
        g.minimumPayment ??
        (account.type === 'credit'
          ? minPaymentFor(Math.max(0, -(balances[account.id] ?? 0)), account)
          : null);
      const extras = changes.filter(
        (c) => c.kind === 'debt' && c.toAccountId === account.id,
      );
      const extraPayments = {};
      for (const c of extras) {
        const offset =
          (Number(c.date.slice(0, 4)) - Number(day.slice(0, 4))) * 12 +
          Number(c.date.slice(5, 7)) -
          Number(day.slice(5, 7)) +
          1;
        for (let month = Math.max(1, offset); month <= 600; month++) {
          const date = addDays(day, 0);
          const limit =
            (Number(definition.endDate.slice(0, 4)) -
              Number(date.slice(0, 4))) *
              12 +
            Number(definition.endDate.slice(5, 7)) -
            Number(date.slice(5, 7)) +
            1;
          if (month > limit) break;
          extraPayments[month] =
            (extraPayments[month] ?? 0) + (c.toAmount ?? c.amount);
          if (c.repeat !== 'monthly') break;
        }
      }
      const termsMissing =
        minimum == null || (definition.assumptions.interest && apr == null);
      const schedule = (payments) =>
        termsMissing
          ? null
          : payoffSchedule({
              balance: balances[account.id] ?? 0,
              apr: definition.assumptions.interest ? apr : 0,
              minimumPayment: minimum,
              plannedPayment: g.plannedPayment ?? 0,
              startDate: day,
              extraPayments: payments,
            });
      const base = schedule(null);
      const alternative = schedule(extraPayments);
      return {
        id: g.id ?? account.id,
        name: account.name,
        currency: account.currency,
        baselinePayoffMonth: base?.payoffMonth ?? null,
        scenarioPayoffMonth: alternative?.payoffMonth ?? null,
        termsMissing,
      };
    });
  const goals = data.goals
    .filter((g) => !g.archived)
    .map((g) => {
      const saved = savedForGoal(
        data.contributions.filter((c) => c.date <= day),
        g.id,
      );
      const target = g.reserve
        ? (reserveCycles(g, data.contributions, day).at(-1)?.gap ?? 0)
        : Math.max(0, g.targetAmount - saved);
      const added = changes
        .filter((c) => c.kind === 'savings' && c.goalId === g.id)
        .reduce((n, c) => n + c.amount, 0);
      return {
        id: g.id,
        name: g.name,
        currency: g.currency,
        baselineGap: target,
        scenarioGap: Math.max(0, target - added),
        monthlyGaps: months.map((month) => ({
          month,
          baselineGap: target,
          scenarioGap: Math.max(
            0,
            target -
              changes
                .filter(
                  (c) =>
                    c.kind === 'savings' &&
                    c.goalId === g.id &&
                    monthOf(c.date) <= month,
                )
                .reduce((n, c) => n + c.amount, 0),
          ),
        })),
      };
    });
  const warnings = [];
  if (baseline.fx?.fallback || scenario.fx?.fallback)
    warnings.push('Some conversions use current book rates as a fallback.');
  if (debts.some((d) => d.termsMissing))
    warnings.push(
      'Some debt terms are missing. Payoff estimates may be unavailable or exclude interest.',
    );
  if (scenario.accounts.some((a) => a.flag === 'negative'))
    warnings.push('An account goes negative during the forecast.');
  return {
    complete: true,
    issues: [],
    assumptions,
    warnings,
    currency: data.settings.currency,
    from: day,
    to: definition.endDate,
    baseline: {
      lowest: baseline.liquid.lowest,
      series: baseline.liquid.series,
    },
    scenario: {
      lowest: scenario.liquid.lowest,
      series: scenario.liquid.series,
      accounts: scenario.accounts.map(
        ({ id, name, currency, lowest, flag }) => ({
          id,
          name,
          currency,
          lowest,
          flag,
        }),
      ),
    },
    differences: monthly,
    debts,
    goals,
    changes: changes.map((c) => {
      const occurrences = c.ruleId
        ? baseline.flows.filter(
            (f) =>
              f.ruleId === c.ruleId &&
              changes
                .filter(
                  (edit) => edit.ruleId === c.ruleId && edit.date <= f.dueDate,
                )
                .at(-1)?.id === c.id,
          )
        : [];
      const added = scenario.flows.filter((f) => f.changeId === c.id);
      return {
        id: c.id,
        kind: c.kind,
        date: c.date,
        sourceId: c.ruleId ?? c.budgetId ?? c.goalId ?? c.accountId ?? null,
        affectedOccurrences: c.ruleId ? occurrences.length : added.length,
        expenseDifference:
          added.reduce((n, f) => n + expense(f), 0) -
          occurrences.reduce((n, f) => n + expense(f), 0),
        amount: c.amount ?? null,
        currency: c.currency,
      };
    }),
  };
}

/** Missing conversion terms leave native amounts intact and label the result incomplete. */
export function evaluateScenario(data, input, now = new Date()) {
  try {
    return evaluate(data, input, now);
  } catch (error) {
    if (error.message !== 'Exchange rates are not valid.') throw error;
    const definition = validateScenario(input);
    const instant = typeof now === 'function' ? now() : now;
    const day = today(instant);
    const changes = [...definition.changes].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    const options = {
      days: diffDays(definition.endDate, day),
      now: instant,
      nativeOnly: true,
      estimateDailySpending: definition.assumptions.dailySpending,
    };
    const hypothetical = changes
      .filter((c) => ['income', 'expense', 'transfer', 'debt'].includes(c.kind))
      .map((c) =>
        ['transfer', 'debt'].includes(c.kind)
          ? transferFlow(c, data)
          : { ...c, changeId: c.id },
      );
    const baseline = balanceForecast(data, {
      ...options,
      occurrenceOverlay: (t) => t,
    });
    const scenario = balanceForecast(data, {
      ...options,
      occurrenceOverlay: overlay(changes),
      hypothetical,
    });
    return {
      complete: false,
      issues: [],
      assumptions: [],
      warnings: [
        'Exchange rates are unavailable or invalid.',
        ...(error.details ?? []).map((d) => d.message),
      ],
      baseline: null,
      scenario: null,
      differences: [],
      nativeAccounts: scenario.accounts.map((a) => ({
        id: a.id,
        name: a.name,
        currency: a.currency,
        lowest: a.lowest,
        end: a.end,
        baselineEnd: baseline.accounts.find((b) => b.id === a.id)?.end ?? null,
      })),
    };
  }
}

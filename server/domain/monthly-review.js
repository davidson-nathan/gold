import { createHash } from 'node:crypto';
import { addDays, addMonths, monthOf, monthRange } from './dates.js';
import { historicalConverter } from './money.js';
import { categoryParts } from './transaction-categories.js';
import { goalMetrics } from './goals.js';
import {
  cardMovements,
  owedAt,
  dueDateAfter,
  statementDateFor,
} from './credit.js';
import { expand } from './recurring.js';
import { installmentCommitments } from './credit-installments.js';
import { reserveCycles, reserveOccurrences } from './reserves.js';

const add = (a, b) => (a === null || b === null ? null : a + b);
const subtract = (a, b) => (a === null || b === null ? null : a - b);
const sum = (items) => items.reduce(add, 0);
const previousMonth = (month) => monthOf(addMonths(month + '-01', -1));

function convertedParts(transaction, convert) {
  let cumulative = 0;
  let previous = 0;
  return categoryParts(transaction).map((part) => {
    cumulative += part.amount;
    const next = convert(cumulative);
    const amount = subtract(next, previous);
    previous = next;
    return { ...part, amount };
  });
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  return value;
}

function sourceFingerprint(data, month, date, derived) {
  const end = monthRange(month).end;
  const year = Number(month.slice(0, 4));
  const comparisonStart =
    String(Math.max(1, year - 1)).padStart(4, '0') + '-01-01';
  const policies = data.budgetCarryovers.filter((p) => p.startMonth <= month);
  const debtAccounts = new Set([
    ...data.accounts
      .filter((a) => a.type === 'credit' && !a.archived)
      .map((a) => a.id),
    ...data.debtGoals.filter((g) => !g.archived).map((g) => g.accountId),
  ]);
  const transactions = data.transactions.filter((t) => {
    if (t.date > end) return false;
    if (debtAccounts.has(t.accountId) || debtAccounts.has(t.toAccountId))
      return true;
    if (t.kind === 'transfer') return false;
    if (t.date >= comparisonStart) return true;
    return (
      t.kind === 'expense' &&
      policies.some(
        (p) =>
          p.startMonth <= monthOf(t.date) &&
          categoryParts(t).some((part) => part.categoryId === p.categoryId),
      )
    );
  });
  const budgets = data.budgets.filter(
    (b) =>
      b.month === month ||
      (b.scopeType === 'category' &&
        policies.some(
          (p) =>
            p.categoryId === b.scopeId &&
            p.startMonth <= b.month &&
            b.month <= month,
        )),
  );
  const categoryIds = new Set([
    ...transactions.flatMap((t) =>
      categoryParts(t).map((part) => part.categoryId),
    ),
    ...budgets.filter((b) => b.scopeType === 'category').map((b) => b.scopeId),
    ...policies.map((p) => p.categoryId),
  ]);
  const accountIds = new Set([
    ...debtAccounts,
    ...transactions.flatMap((t) => [t.accountId, t.toAccountId]),
  ]);
  const sort = (items) =>
    items.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const records = {
    currency: data.settings.currency,
    transactions: sort(
      transactions.map(
        ({
          id,
          date: d,
          kind,
          amount,
          currency,
          accountId,
          toAccountId,
          toAmount,
          categoryId,
          categoryAllocations,
          status,
          fxOverride,
          payee,
        }) => ({
          id,
          date: d,
          effective: d <= date,
          kind,
          amount,
          currency,
          accountId,
          toAccountId,
          toAmount,
          categoryId,
          categoryAllocations,
          status,
          fxOverride,
          payee,
        }),
      ),
    ),
    budgets: sort(
      budgets.map(({ id, month: m, scopeType, scopeId, amount, currency }) => ({
        id,
        month: m,
        scopeType,
        scopeId,
        amount,
        currency,
      })),
    ),
    policies: sort(policies),
    categories: sort(
      data.categories
        .filter((c) => categoryIds.has(c.id))
        .map(({ id, name, group, kind, archived }) => ({
          id,
          name,
          group,
          kind,
          archived,
        })),
    ),
    accounts: sort(
      data.accounts
        .filter((a) => accountIds.has(a.id))
        .map(
          ({
            id,
            currency,
            type,
            name,
            statementDay,
            dueDay,
            minPaymentRate,
            minPaymentFloor,
            initialBalance,
            archived,
          }) => ({
            id,
            currency,
            type,
            name,
            statementDay,
            dueDay,
            minPaymentRate,
            minPaymentFloor,
            initialBalance,
            archived,
          }),
        ),
    ),
    goals: sort(
      data.goals.filter((g) => !g.archived && g.createdAt.slice(0, 7) <= month),
    ),
    contributions: sort(
      data.contributions.filter(
        (c) =>
          c.date <= end &&
          data.goals.some((g) => g.id === c.goalId && !g.archived),
      ),
    ),
    debtGoals: sort(data.debtGoals.filter((g) => !g.archived)),
    derived,
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(records)))
    .digest('hex');
}

/** Read-only review. All amounts are minor units in the labeled currency. */
export function monthlyReview(data, month, date) {
  const { start, end } = monthRange(month);
  const cutoff = date < end ? date : end;
  const currency = data.settings.currency;
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const fx = historicalConverter(data);
  const missing = new Set();
  function convert(amount, from, when, override = null, to = currency) {
    try {
      return fx.convert(amount, from, when, override, to);
    } catch (error) {
      if (
        error.code !== 'VALIDATION_ERROR' ||
        !error.details?.some((d) => d.field === 'fxRates')
      )
        throw error;
      missing.add(from + '/' + to + ' on ' + when);
      return null;
    }
  }
  const native = {};
  const rows = new Map();
  let income = 0;
  let expenses = 0;
  let debtPayments = 0;
  let savings = 0;
  const pending = [];
  const future = [];
  const uncategorized = [];
  const ytd = { income: 0, expenses: 0 };
  const prior = { income: 0, expenses: 0 };
  const priorYtd = { income: 0, expenses: 0 };
  let priorCount = 0;
  let priorYtdCount = 0;
  const priorYearCutoff =
    Number(month.slice(0, 4)) > 1 ? addMonths(cutoff, -12) : null;
  const previous = month === '0001-01' ? null : previousMonth(month);
  function amountFor(t, amount = t.amount, target = currency) {
    return convert(
      amount,
      accounts.get(t.accountId)?.currency ?? t.currency,
      t.date,
      t.fxOverride,
      target,
    );
  }
  for (const t of data.transactions) {
    const m = monthOf(t.date);
    if (!['cleared', 'pending'].includes(t.status)) continue;
    if (m === month && (t.status === 'pending' || t.date > date)) {
      (t.date > date ? future : pending).push({
        id: t.id,
        name: t.payee,
        date: t.date,
        amount: t.amount,
        currency: accounts.get(t.accountId)?.currency ?? t.currency,
        kind: t.kind,
      });
      continue;
    }
    if (t.status !== 'cleared' || t.date > date) continue;
    if (['income', 'expense'].includes(t.kind)) {
      if (m.startsWith(month.slice(0, 4)) && m <= month)
        ytd[t.kind === 'expense' ? 'expenses' : 'income'] = add(
          ytd[t.kind === 'expense' ? 'expenses' : 'income'],
          amountFor(t),
        );
      if (
        priorYearCutoff &&
        t.date.slice(0, 4) === priorYearCutoff.slice(0, 4) &&
        t.date <= priorYearCutoff
      ) {
        priorYtdCount++;
        const key = t.kind === 'expense' ? 'expenses' : 'income';
        priorYtd[key] = add(priorYtd[key], amountFor(t));
      }
      if (m === previous) {
        priorCount++;
        prior[t.kind === 'expense' ? 'expenses' : 'income'] = add(
          prior[t.kind === 'expense' ? 'expenses' : 'income'],
          amountFor(t),
        );
      }
    }
    if (m !== month) continue;
    if (t.kind === 'transfer') {
      if (['credit', 'loan'].includes(accounts.get(t.toAccountId)?.type))
        debtPayments = add(
          debtPayments,
          convert(t.toAmount, accounts.get(t.toAccountId).currency, t.date),
        );
      continue;
    }
    const nativeCurrency = accounts.get(t.accountId)?.currency ?? t.currency;
    native[nativeCurrency] ??= { income: 0, expenses: 0 };
    native[nativeCurrency][t.kind === 'expense' ? 'expenses' : 'income'] +=
      t.amount;
    if (t.kind === 'income') income = add(income, amountFor(t));
    if (t.kind !== 'expense') continue;
    expenses = add(expenses, amountFor(t));
    const parts = convertedParts(t, (amount) => amountFor(t, amount));
    for (const part of parts) {
      const id = part.categoryId ?? null;
      const category = categories.get(id);
      const row = rows.get(id) ?? {
        categoryId: id,
        name: category?.name ?? 'Uncategorized',
        group: category?.group ?? 'Uncategorized',
        actual: 0,
      };
      row.actual = add(row.actual, part.amount);
      rows.set(id, row);
      if (!id) uncategorized.push({ id: t.id, name: t.payee, date: t.date });
    }
  }

  // Carryover is computed in the policy currency, from its explicit start.
  const carry = new Map();
  for (const policy of data.budgetCarryovers) {
    if (policy.startMonth > month) continue;
    let opening = 0;
    let m = policy.startMonth;
    for (;;) {
      const budget = data.budgets.find(
        (b) =>
          b.month === m &&
          b.scopeType === 'category' &&
          b.scopeId === policy.categoryId,
      );
      const allocation = budget
        ? convert(
            budget.amount,
            budget.currency,
            monthRange(m).start,
            null,
            policy.currency,
          )
        : 0;
      const range = monthRange(m);
      let spent = 0;
      for (const t of data.transactions) {
        if (
          t.kind !== 'expense' ||
          t.status !== 'cleared' ||
          t.date < range.start ||
          t.date > range.end ||
          t.date > date
        )
          continue;
        for (const part of convertedParts(t, (amount) =>
          amountFor(t, amount, policy.currency),
        ))
          if (part.categoryId === policy.categoryId)
            spent = add(spent, part.amount);
      }
      const closing = subtract(add(opening, allocation), spent);
      if (m === month) {
        carry.set(policy.categoryId, {
          ...policy,
          opening,
          allocation,
          spent,
          closing:
            policy.mode === 'surplus' && closing !== null
              ? Math.max(0, closing)
              : closing,
        });
        break;
      }
      opening =
        policy.mode === 'surplus' && closing !== null
          ? Math.max(0, closing)
          : closing;
      m = monthOf(addMonths(m + '-01', 1));
    }
  }
  const budgets = data.budgets.filter((b) => b.month === month);
  function budgetAmount(b) {
    return convert(b.amount, b.currency, start);
  }
  const categoryBudgets = new Map(
    budgets
      .filter((b) => b.scopeType === 'category')
      .map((b) => [b.scopeId, b]),
  );
  for (const id of new Set([...categoryBudgets.keys(), ...carry.keys()])) {
    if (!rows.has(id))
      rows.set(id, {
        categoryId: id,
        name: categories.get(id)?.name ?? id,
        group: categories.get(id)?.group ?? '',
        actual: 0,
      });
  }
  const items = [...rows.values()]
    .map((row) => {
      const budget = categoryBudgets.get(row.categoryId);
      const policy = carry.get(row.categoryId);
      const opening = policy
        ? policy.opening === null
          ? null
          : convert(policy.opening, policy.currency, start)
        : 0;
      const allocation = budget ? budgetAmount(budget) : 0;
      const available = add(allocation, opening);
      return {
        ...row,
        budgeted: Boolean(budget),
        allocation,
        opening,
        available,
        variance: subtract(available, row.actual),
        percent:
          available > 0 && row.actual !== null ? row.actual / available : null,
        carryover: policy ? { ...policy } : null,
        link: {
          path: '/transactions',
          query: {
            from: start,
            to: cutoff < start ? start : cutoff,
            kind: 'expense',
            status: 'cleared',
            categoryId: row.categoryId ?? 'uncategorized',
          },
        },
      };
    })
    .sort(
      (a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name),
    );
  const groups = [
    ...new Set([
      ...items.map((r) => r.group),
      ...budgets.filter((b) => b.scopeType === 'group').map((b) => b.scopeId),
    ]),
  ].map((group) => {
    const members = items.filter((r) => r.group === group);
    const budget = budgets.find(
      (b) => b.scopeType === 'group' && b.scopeId === group,
    );
    const actual = sum(members.map((r) => r.actual));
    const allocation = budget ? budgetAmount(budget) : null;
    return {
      group,
      actual,
      allocation,
      link: {
        path: '/transactions',
        query: {
          from: start,
          to: cutoff < start ? start : cutoff,
          kind: 'expense',
          status: 'cleared',
          group,
        },
      },
      variance: subtract(allocation, actual),
      percent: allocation > 0 && actual !== null ? actual / allocation : null,
    };
  });
  const unbudgeted = items.filter(
    (r) =>
      r.actual !== 0 &&
      !r.budgeted &&
      !carry.has(r.categoryId) &&
      !budgets.some((b) => b.scopeType === 'group' && b.scopeId === r.group),
  );
  const obligations = [];
  for (const account of data.accounts.filter(
    (a) => !a.archived && a.type === 'credit' && a.statementDay && a.dueDay,
  )) {
    const statement = statementDateFor(start, account.statementDay);
    for (const statementDate of new Set([
      statement,
      statementDateFor(end, account.statementDay),
    ])) {
      const due = dueDateAfter(statementDate, account.dueDay);
      if (due < start || due > end) continue;
      const asOf = due < date ? due : date;
      const balance = owedAt(
        data,
        account.id,
        statementDate < date ? statementDate : date,
      );
      const payments =
        asOf > statementDate
          ? cardMovements(data, account.id, {
              from: addDays(statementDate, 1),
              to: asOf,
            }).payments
          : 0;
      if (balance > payments)
        obligations.push({
          id: account.id,
          name: account.name,
          date: due,
          type: 'card',
        });
    }
  }
  for (const goal of data.debtGoals.filter((g) => !g.archived && g.dueDay)) {
    const account = accounts.get(goal.accountId);
    if (!account || account.type === 'credit') continue;
    const due = month + '-' + String(goal.dueDay).padStart(2, '0');
    const payments = data.transactions.filter(
      (t) =>
        t.status === 'cleared' &&
        t.kind === 'transfer' &&
        t.toAccountId === account.id &&
        t.date >= start &&
        t.date <= end &&
        t.date <= date,
    );
    const paid = payments.reduce((n, t) => n + (t.toAmount ?? 0), 0);
    if (paid < (goal.minimumPayment ?? goal.plannedPayment ?? 1))
      obligations.push({
        id: goal.id,
        name: account.name,
        date: due,
        type: 'debt',
      });
  }
  for (const rule of data.recurring.filter((r) =>
    ['bill', 'subscription'].includes(r.type),
  )) {
    for (const due of expand(rule, { from: start, to: end })) {
      if (
        !data.transactions.some(
          (t) =>
            t.recurringId === rule.id &&
            t.date === due &&
            t.status === 'cleared',
        )
      )
        obligations.push({
          id: rule.id,
          name: rule.name ?? rule.payee,
          date: due,
          type: 'recurring',
        });
    }
  }
  for (const item of installmentCommitments(data, { from: start, to: end }))
    obligations.push({
      id: item.agreementId,
      name: item.name,
      date: item.date,
      type: 'installment',
    });
  for (const item of reserveOccurrences(data, start, end))
    obligations.push({
      id: item.goalId,
      name: item.name,
      date: item.date,
      type: 'reserve',
    });
  const goals = data.goals
    .filter((g) => !g.archived && g.createdAt.slice(0, 7) <= month)
    .flatMap((g) => {
      if (g.reserve) {
        const cycle = reserveCycles(g, data.contributions, cutoff).find(
          (entry) =>
            entry.state === 'open' &&
            monthOf(entry.dueDate) === month &&
            entry.gap > 0,
        );
        return cycle
          ? [
              {
                id: g.id,
                name: g.name,
                remaining: cycle.gap,
                currency: g.currency,
              },
            ]
          : [];
      }
      // Metrics use current-rate conversions internally, so calculate the schedule
      // only when the book has the required display rates.
      try {
        const metrics = goalMetrics(
          g,
          data.contributions,
          data.settings,
          cutoff,
        );
        return metrics.status === 'behind'
          ? [
              {
                id: g.id,
                name: g.name,
                remaining: metrics.remaining,
                currency: g.currency,
              },
            ]
          : [];
      } catch (error) {
        if (error.code !== 'VALIDATION_ERROR') throw error;
        missing.add(g.currency + '/' + currency + ' goal');
        return [];
      }
    });
  for (const c of data.contributions.filter(
    (c) => c.date >= start && c.date <= cutoff,
  )) {
    const g = data.goals.find((goal) => goal.id === c.goalId);
    if (g)
      savings = add(
        savings,
        c.kind !== 'withdrawal'
          ? convert(c.amount, g.currency, c.date)
          : subtract(0, convert(c.amount, g.currency, c.date)),
      );
  }
  const totalBudget = budgets.find((b) => b.scopeType === 'total');
  const totalAllocation = totalBudget ? budgetAmount(totalBudget) : null;
  const fingerprint = sourceFingerprint(data, month, date, {
    rates: fx.summary().rates,
    missing: [...missing].sort(),
    obligations,
    goals,
  });
  const history = data.monthlyReviews.filter((r) => r.month === month);
  const review = history.at(-1) ?? null;
  return {
    month,
    start,
    end,
    cutoff,
    partial: month === monthOf(date),
    futureMonth: start > date,
    currency,
    income,
    expenses,
    cashFlow: subtract(income, expenses),
    debtPayments,
    savings,
    native,
    items,
    groups,
    unbudgeted,
    hasBudget: budgets.length > 0,
    totalBudget: totalBudget
      ? {
          allocation: totalAllocation,
          actual: expenses,
          variance: subtract(totalAllocation, expenses),
        }
      : null,
    prior:
      previous && priorCount > 0
        ? {
            month: previous,
            ...prior,
            cashFlow: subtract(prior.income, prior.expenses),
          }
        : null,
    ytd: {
      ...ytd,
      cashFlow: subtract(ytd.income, ytd.expenses),
      previous:
        priorYearCutoff && priorYtdCount > 0
          ? {
              ...priorYtd,
              cashFlow: subtract(priorYtd.income, priorYtd.expenses),
            }
          : null,
    },
    checklist: {
      uncategorized,
      pending,
      future,
      overBudget: items.filter((r) => r.budgeted && r.variance < 0),
      obligations,
      goals,
    },
    policies: data.budgetCarryovers,
    categories: data.categories
      .filter((c) => c.kind === 'expense')
      .map(({ id, name, archived }) => ({ id, name, archived })),
    review: review
      ? {
          ...review,
          stale:
            review.state === 'reviewed' && review.fingerprint !== fingerprint,
        }
      : null,
    history,
    fingerprint,
    assumptions: {
      currency,
      budgets: data.budgets
        .filter(
          (b) =>
            b.month === month ||
            data.budgetCarryovers.some(
              (p) =>
                p.startMonth <= b.month &&
                b.month <= month &&
                b.scopeType === 'category' &&
                b.scopeId === p.categoryId,
            ),
        )
        .map(
          ({
            id,
            month: m,
            scopeType,
            scopeId,
            amount,
            currency: c,
            updatedAt,
          }) => ({
            id,
            month: m,
            scopeType,
            scopeId,
            amount,
            currency: c,
            updatedAt,
          }),
        ),
      policies: data.budgetCarryovers.filter((p) => p.startMonth <= month),
      rates: fx.summary().rates,
      missingRates: [...missing],
    },
    fx: fx.summary(),
    missingRates: [...missing],
  };
}

import { installmentCommitments } from './credit-installments.js';
import {
  addDays,
  addMonths,
  diffDays,
  monthOf,
  today as todayOf,
} from './dates.js';
import { accountBalances, CASH_ACCOUNT_TYPES } from './ledger.js';
import { historicalConverter } from './money.js';
import { expand, toTransaction } from './recurring.js';
import { reserveOccurrences } from './reserves.js';

const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);

function resolveToday(now) {
  if (typeof now === 'function') {
    return todayOf(now());
  }
  return todayOf(now ?? new Date());
}

function posted(transaction) {
  return !NON_POSTING_STATUSES.has(transaction.status);
}

function deltaFor(transaction, amount, accountId, date, flow) {
  const sign = transaction.kind === 'income' ? 1 : -1;
  return { accountId, amount: sign * amount, date, flow };
}

function transactionFlow(transaction, account, date, source, options = {}) {
  const transfer = transaction.kind === 'transfer';
  return {
    date,
    dueDate: options.dueDate ?? null,
    kind: transaction.kind,
    name:
      options.name ?? transaction.payee ?? transaction.note ?? transaction.kind,
    accountId: transaction.accountId,
    toAccountId: transfer ? (transaction.toAccountId ?? null) : null,
    categoryId: transaction.categoryId ?? null,
    accountName: account?.name ?? null,
    amount: transaction.amount ?? 0,
    currency: transaction.currency,
    amountBase: options.nativeOnly
      ? null
      : options.fx.convert(
          transaction.amount ?? 0,
          transaction.currency,
          date,
          transaction.fxOverride,
        ),
    toAmount: transfer ? (transaction.toAmount ?? null) : null,
    toCurrency: transfer ? (transaction.toCurrency ?? null) : null,
    source,
    overdue: options.overdue ?? false,
    estimated: options.estimated ?? false,
  };
}

function addTransactionDeltas(transaction, effectiveDate, flow, deltas) {
  if (transaction.kind === 'transfer') {
    deltas.push({
      accountId: transaction.accountId,
      amount: -(transaction.amount ?? 0),
      date: effectiveDate,
      flow,
    });
    if (transaction.toAccountId) {
      deltas.push({
        accountId: transaction.toAccountId,
        amount: transaction.toAmount ?? 0,
        date: effectiveDate,
        flow,
      });
    }
  } else {
    deltas.push(
      deltaFor(
        transaction,
        transaction.amount ?? 0,
        transaction.accountId,
        effectiveDate,
        flow,
      ),
    );
  }
}

function effectiveDate(date, today) {
  return date <= today ? addDays(today, 1) : date;
}

function earliestHistoryDays(transactions, today) {
  const dates = transactions
    .filter((transaction) => posted(transaction) && transaction.date <= today)
    .map((transaction) => transaction.date);
  if (dates.length === 0) {
    return 0;
  }
  return Math.min(
    90,
    diffDays(
      today,
      dates.reduce((first, date) => (date < first ? date : first), dates[0]),
    ) + 1,
  );
}

function dailySpending(store, today, historyDays) {
  const linked = new Set(
    (store.creditInstallments ?? []).flatMap((a) =>
      a.items.map((i) => i.transactionId),
    ),
  );
  if (historyDays === 0) {
    return [];
  }
  const from = addDays(today, -(historyDays - 1));
  const totals = new Map();
  for (const transaction of store.transactions ?? []) {
    if (
      transaction.kind === 'expense' &&
      posted(transaction) &&
      transaction.recurringId == null &&
      !linked.has(transaction.id) &&
      transaction.date >= from &&
      transaction.date <= today
    ) {
      totals.set(
        transaction.accountId,
        (totals.get(transaction.accountId) ?? 0) + (transaction.amount ?? 0),
      );
    }
  }
  return (store.accounts ?? []).map((account) => ({
    accountId: account.id,
    amount: Math.round((totals.get(account.id) ?? 0) / historyDays),
  }));
}

function hypotheticalFlows(hypothetical, end) {
  if (!Array.isArray(hypothetical)) {
    return [];
  }
  return hypothetical.flatMap((item) => {
    if (!item || !item.date || item.date > end) {
      return [];
    }
    const dates = [item.date];
    if (item.repeat === 'monthly') {
      for (let index = 1; ; index += 1) {
        const date = addMonths(item.date, index);
        if (date > end) {
          break;
        }
        dates.push(date);
      }
    }
    return dates.map((date) => ({
      transaction: {
        ...item,
      },
      date,
      source: 'hypothetical',
      name:
        item.name ??
        (item.kind === 'income' ? 'What-if income' : 'What-if expense'),
      estimated: false,
      overdue: false,
    }));
  });
}

function monthEnd(date) {
  return monthOf(addDays(date, 1)) !== monthOf(date);
}

/**
 * Projects account and liquid balances from confirmed balances and dated
 * native-currency deltas without recomputing the ledger for each day.
 */
export function balanceForecast(
  store,
  {
    days = 90,
    accountId = null,
    settings,
    now,
    hypothetical = null,
    nativeOnly = false,
    occurrenceOverlay = null,
    estimateDailySpending = true,
  } = {},
) {
  const activeSettings = settings ?? store.settings;
  const fx = historicalConverter(store, activeSettings);
  const today = resolveToday(now);
  const end = addDays(today, days);
  const accounts = store.accounts ?? [];
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const confirmed = accountBalances(store, { upTo: today });
  const transactions = store.transactions ?? [];
  const historyDays = earliestHistoryDays(transactions, today);
  const dailyRates = estimateDailySpending
    ? dailySpending(store, today, historyDays)
    : [];
  const deltas = [];
  const flows = [];

  for (const transaction of transactions) {
    const isPending = transaction.status === 'pending';
    if (
      (!isPending && !posted(transaction)) ||
      transaction.date > end ||
      (!isPending && transaction.date <= today)
    ) {
      continue;
    }
    const flow = transactionFlow(
      transaction,
      accountById.get(transaction.accountId),
      transaction.date,
      isPending ? 'pending' : 'future',
      { settings: activeSettings, fx, nativeOnly },
    );
    flows.push(flow);
    addTransactionDeltas(
      transaction,
      effectiveDate(transaction.date, today),
      flow,
      deltas,
    );
  }

  for (const rule of store.recurring ?? []) {
    if (rule.active === false) {
      continue;
    }
    const from = rule.nextDue && rule.nextDue < today ? rule.nextDue : today;
    for (const date of expand(rule, { from, to: end })) {
      if (
        occurrenceOverlay &&
        transactions.some(
          (t) =>
            t.recurringId === rule.id &&
            t.date === date &&
            !['cancelled', 'void'].includes(t.status),
        )
      )
        continue;
      const original = toTransaction(rule, date);
      const transaction = occurrenceOverlay
        ? occurrenceOverlay(original, rule, date)
        : original;
      if (!transaction) continue;
      const estimated = Boolean(rule.variable);
      const overdue = date < today;
      const flow = transactionFlow(
        transaction,
        accountById.get(transaction.accountId),
        date,
        'recurring',
        {
          settings: activeSettings,
          fx,
          nativeOnly,
          dueDate: date,
          name: rule.name,
          overdue,
          estimated,
        },
      );
      if (occurrenceOverlay) {
        flow.ruleId = rule.id;
        flow.changeId = transaction.changeId ?? null;
        flow.hypothetical = Boolean(transaction.changeId);
      }
      flows.push(flow);
      addTransactionDeltas(
        transaction,
        effectiveDate(date, today),
        flow,
        deltas,
      );
    }
  }

  for (const item of installmentCommitments(store, { to: end })) {
    const transaction = {
      kind: 'expense',
      amount: item.amount,
      currency: item.currency,
      accountId: item.cardId,
      payee: item.name,
      categoryId: item.categoryId,
    };
    const flow = transactionFlow(
      transaction,
      accountById.get(item.cardId),
      item.date,
      'installment',
      { fx, nativeOnly, name: item.name, estimated: true },
    );
    flows.push(flow);
    addTransactionDeltas(
      transaction,
      effectiveDate(item.date, today),
      flow,
      deltas,
    );
  }

  const unassignedReserves = [];
  for (const reserve of reserveOccurrences(store, today, end)) {
    const goal = store.goals.find((g) => g.id === reserve.goalId);
    const account = accountById.get(goal.linkedAccountId);
    const transaction = {
      kind: 'expense',
      amount: reserve.amount,
      currency: reserve.currency,
      accountId: account?.id ?? null,
      payee: reserve.name,
    };
    const flow = transactionFlow(
      transaction,
      account,
      reserve.date,
      'reserve',
      { fx, nativeOnly, name: reserve.name },
    );
    flows.push(flow);
    if (account)
      addTransactionDeltas(
        transaction,
        effectiveDate(reserve.date, today),
        flow,
        deltas,
      );
    else
      unassignedReserves.push({
        date: effectiveDate(reserve.date, today),
        amount: flow.amountBase ?? 0,
      });
  }

  for (const item of hypotheticalFlows(hypothetical, end)) {
    const account = accountById.get(item.transaction.accountId);
    const flow = transactionFlow(
      item.transaction,
      account,
      item.date,
      item.source,
      {
        settings: activeSettings,
        fx,
        nativeOnly,
        name: item.name,
        estimated: item.estimated,
      },
    );
    if (occurrenceOverlay) {
      flow.changeId = item.transaction.changeId ?? null;
      flow.hypothetical = true;
    }
    flows.push(flow);
    addTransactionDeltas(
      item.transaction,
      effectiveDate(item.date, today),
      flow,
      deltas,
    );
  }

  deltas.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.flow.name.localeCompare(right.flow.name),
  );
  flows.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.name.localeCompare(right.name),
  );

  const balanceById = Object.fromEntries(
    accounts.map((account) => [account.id, confirmed[account.id] ?? 0]),
  );
  let deltaIndex = 0;
  const accountSeries = new Map(accounts.map((account) => [account.id, []]));
  const liquidSeries = [];
  const monthEnds = [];
  let liquidLowest = null;
  let unassignedCost = 0;

  for (let offset = 0; offset <= days; offset += 1) {
    const date = addDays(today, offset);
    if (offset > 0) {
      for (const rate of dailyRates) {
        balanceById[rate.accountId] =
          (balanceById[rate.accountId] ?? 0) - rate.amount;
      }
      while (deltaIndex < deltas.length && deltas[deltaIndex].date <= date) {
        const delta = deltas[deltaIndex];
        balanceById[delta.accountId] =
          (balanceById[delta.accountId] ?? 0) + delta.amount;
        deltaIndex += 1;
      }
    }
    for (const account of accounts) {
      accountSeries.get(account.id).push({
        date,
        balance: balanceById[account.id] ?? 0,
      });
    }
    if (!nativeOnly) {
      unassignedCost = unassignedReserves
        .filter((r) => r.date <= date)
        .reduce((sum, r) => sum + r.amount, 0);
    }
    const liquidBalance =
      accounts.reduce(
        (total, account) =>
          total +
          (!nativeOnly && CASH_ACCOUNT_TYPES.has(account.type)
            ? fx.convert(balanceById[account.id] ?? 0, account.currency, date)
            : 0),
        0,
      ) - unassignedCost;
    liquidSeries.push({ date, balance: liquidBalance });
    if (liquidLowest === null || liquidBalance < liquidLowest.balance) {
      liquidLowest = { date, balance: liquidBalance };
    }
    if (monthEnd(date)) {
      monthEnds.push({ month: monthOf(date), date, balance: liquidBalance });
    }
  }

  const accountResults = accounts.map((account) => {
    const series = accountSeries.get(account.id);
    let lowest = series[0];
    for (const point of series.slice(1)) {
      if (point.balance < lowest.balance) {
        lowest = point;
      }
    }
    const flag =
      CASH_ACCOUNT_TYPES.has(account.type) && lowest.balance < 0
        ? 'negative'
        : account.type === 'credit' &&
            -lowest.balance > (account.creditLimit ?? 0)
          ? 'over-limit'
          : null;
    return {
      id: account.id,
      name: account.name,
      type: account.type,
      currency: account.currency,
      current: series[0].balance,
      end: series.at(-1).balance,
      lowest,
      flag,
      series,
    };
  });

  const selectedAccounts = accountId
    ? accountResults.filter((account) => account.id === accountId)
    : accountResults;
  const liquid = {
    current: liquidSeries[0].balance,
    end: liquidSeries.at(-1).balance,
    lowest: liquidLowest,
    negative: liquidLowest.balance < 0,
    series: liquidSeries,
    monthEnds,
  };

  return {
    ...fx.metadata(),
    currency: activeSettings.currency,
    from: today,
    to: end,
    days,
    assumptions: {
      historyDays,
      dailyRates,
      overdue: flows.filter((flow) => flow.overdue).length,
      estimated: flows.filter((flow) => flow.estimated).length,
    },
    accounts: selectedAccounts,
    liquid,
    flows,
  };
}

import { installmentCommitments } from './credit-installments.js';
import {
  cardSummary,
  dueDateAfter,
  minPaymentFor,
  owedAt,
  statementDateFor,
} from './credit.js';
import { monthOf, monthRange } from './dates.js';
import { expand, toTransaction } from './recurring.js';
import { categoryParts } from './transaction-categories.js';

const NON_POSTING = new Set(['cancelled', 'void']);

function monthIndex(month) {
  const [year, number] = month.split('-').map(Number);
  return year * 12 + number - 1;
}

export function reductionTarget(plan, month) {
  if (!plan) return null;
  const n = monthIndex(plan.zeroMonth) - monthIndex(plan.startMonth);
  const i = monthIndex(month) - monthIndex(plan.startMonth);
  if (plan.startTargetMinor === 0 || i >= n) return 0;
  if (i < 0) return plan.startTargetMinor;
  if (n <= 0) return 0;
  return Number((BigInt(plan.startTargetMinor) * BigInt(n - i)) / BigInt(n));
}

function actualMovements(data, accountId, { start, end }, cutoff = end) {
  const categories = new Map(
    (data.categories ?? []).map((item) => [item.id, item]),
  );
  const breakdown = new Map();
  const purchases = [];
  const futureItems = [];
  const result = {
    grossPurchasesMinor: 0,
    otherDebtIncreasesMinor: 0,
    refundsMinor: 0,
    paymentsMinor: 0,
    clearedActualMinor: 0,
    futureMinor: 0,
    pendingMinor: 0,
  };
  for (const tx of data.transactions ?? []) {
    if (tx.date < start || tx.date > end || NON_POSTING.has(tx.status))
      continue;
    if (tx.date > cutoff && tx.status === 'cleared') {
      if (
        tx.accountId === accountId &&
        (tx.kind === 'expense' || tx.kind === 'transfer')
      ) {
        result.futureMinor += tx.amount;
        futureItems.push({
          transactionId: tx.id,
          date: tx.date,
          name: tx.payee,
          kind: tx.kind,
          amountMinor: tx.amount,
          status: 'future',
        });
      }
      continue;
    }
    if (tx.accountId === accountId && tx.kind === 'expense') {
      for (const part of categoryParts(tx)) {
        const categoryId = part.categoryId;
        const category = categories.get(categoryId);
        const entry = breakdown.get(categoryId) ?? {
          categoryId,
          name: category?.name ?? 'Uncategorized',
          amountMinor: 0,
          essential: category?.essential === true,
        };
        entry.amountMinor += part.amount;
        breakdown.set(categoryId, entry);
        if (!entry.essential) {
          purchases.push({
            transactionId: tx.id,
            date: tx.date,
            payee: tx.payee,
            categoryId,
            categoryName: entry.name,
            amountMinor: part.amount,
            currency: data.accounts?.find((item) => item.id === accountId)
              ?.currency,
          });
        }
      }
      if (tx.status === 'cleared') {
        result.grossPurchasesMinor += tx.amount;
        result.clearedActualMinor += tx.amount;
      } else if (tx.status === 'pending') result.pendingMinor += tx.amount;
    } else if (tx.accountId === accountId && tx.kind === 'transfer') {
      if (tx.status === 'cleared') {
        result.otherDebtIncreasesMinor += tx.amount;
        result.clearedActualMinor += tx.amount;
      } else if (tx.status === 'pending') result.pendingMinor += tx.amount;
    } else if (tx.toAccountId === accountId) {
      if (tx.status === 'cleared')
        result.paymentsMinor += tx.toAmount ?? tx.amount;
    } else if (tx.accountId === accountId && tx.kind === 'income') {
      if (tx.status === 'cleared') result.refundsMinor += tx.amount;
    }
  }
  result.combinedUsageMinor =
    result.grossPurchasesMinor + result.otherDebtIncreasesMinor;
  result.categoryBreakdown = [...breakdown.values()].sort(
    (a, b) => b.amountMinor - a.amountMinor,
  );
  result.largestDiscretionary = purchases
    .sort((a, b) => b.amountMinor - a.amountMinor)
    .slice(0, 5);
  result.futureItems = futureItems;
  return result;
}

function commitmentsFor(data, card, month, actual) {
  const { start, end } = monthRange(month);
  const rules = (data.recurring ?? []).filter(
    (rule) =>
      rule.active !== false &&
      ((rule.type === 'transfer' && rule.accountId === card.id) ||
        (rule.type !== 'transfer' &&
          rule.type !== 'income' &&
          rule.accountId === card.id)),
  );
  const transactions = data.transactions ?? [];
  const occurrences = new Set();
  let pendingMinor = actual.pendingMinor;
  let scheduledMinor = 0;
  const items = actual.futureItems.slice();
  for (const rule of rules) {
    for (const date of expand(rule, { from: start, to: end })) {
      const posted = transactions.find(
        (tx) =>
          tx.recurringId === rule.id &&
          tx.date === date &&
          !NON_POSTING.has(tx.status),
      );
      if (posted) continue;
      const occurrenceKey = `${rule.id}\0${date}`;
      if (occurrences.has(occurrenceKey)) continue;
      occurrences.add(occurrenceKey);
      const transaction = toTransaction(rule, date);
      const amount = transaction.amount;
      scheduledMinor += amount;
      items.push({
        transactionId: null,
        recurringId: rule.id,
        date,
        name: rule.name,
        kind: transaction.kind,
        amountMinor: amount,
        status: 'scheduled',
      });
    }
  }
  for (const item of installmentCommitments(data, {
    from: start,
    to: end,
    cardId: card.id,
  })) {
    scheduledMinor += item.amount;
    items.push({
      ...item,
      date: item.date,
      amountMinor: item.amount,
      status: 'unbilled',
      kind: 'expense',
    });
  }
  for (const tx of transactions) {
    if (
      tx.status === 'pending' &&
      tx.date >= start &&
      tx.date <= end &&
      tx.accountId === card.id &&
      (tx.kind === 'expense' || tx.kind === 'transfer') &&
      !occurrences.has(`${tx.recurringId}\0${tx.date}`)
    ) {
      if (tx.recurringId) occurrences.add(`${tx.recurringId}\0${tx.date}`);
      items.push({
        recurringId: tx.recurringId,
        transactionId: tx.id,
        date: tx.date,
        name: tx.payee,
        kind: tx.kind,
        amountMinor: tx.amount,
        status: 'pending',
      });
    }
  }
  return {
    clearedActualMinor: actual.clearedActualMinor,
    pendingMinor,
    scheduledMinor,
    futureMinor: actual.futureMinor ?? 0,
    projectedMinor:
      actual.clearedActualMinor +
      pendingMinor +
      scheduledMinor +
      (actual.futureMinor ?? 0),
    items,
  };
}

export function cardReduction(data, card, month, today) {
  const range = monthRange(month);
  const current = month === monthOf(today);
  const movements = actualMovements(
    data,
    card.id,
    range,
    current ? today : range.end,
  );
  const plan =
    (data.cardReductionPlans ?? [])
      .filter(
        (version) =>
          version.cardId === card.id && version.effectiveMonth <= month,
      )
      .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0] ??
    null;
  const target = reductionTarget(plan, month);
  const summary = cardSummary(data, card, today);
  const statementDate = statementDateFor(range.end, card.statementDay);
  const statementBalance = owedAt(data, card.id, statementDate);
  const balanceAsOf = current ? today : range.end;
  const balance = owedAt(data, card.id, balanceAsOf);
  const commitments = commitmentsFor(data, card, month, movements);
  const scheduleStart = plan ? monthIndex(plan.startMonth) : monthIndex(month);
  const scheduleEnd = plan
    ? Math.max(monthIndex(plan.zeroMonth), monthIndex(month))
    : monthIndex(month);
  const schedule = [];
  for (let index = scheduleStart; index <= scheduleEnd; index += 1) {
    const scheduleMonth = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    const monthMovements = actualMovements(
      data,
      card.id,
      monthRange(scheduleMonth),
      scheduleMonth === monthOf(today) ? today : undefined,
    );
    const schedulePlan =
      (data.cardReductionPlans ?? [])
        .filter(
          (version) =>
            version.cardId === card.id &&
            version.effectiveMonth <= scheduleMonth,
        )
        .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0] ??
      null;
    const scheduleActual =
      scheduleMonth < monthOf(today)
        ? monthMovements.combinedUsageMinor
        : scheduleMonth === monthOf(today)
          ? commitmentsFor(data, card, scheduleMonth, monthMovements)
              .projectedMinor
          : commitmentsFor(data, card, scheduleMonth, monthMovements)
              .projectedMinor;
    schedule.push({
      month: scheduleMonth,
      targetMinor: reductionTarget(schedulePlan, scheduleMonth),
      actualMinor:
        scheduleMonth < monthOf(today)
          ? monthMovements.combinedUsageMinor
          : null,
      projectedUsageMinor: scheduleActual,
    });
  }
  const usage = movements.combinedUsageMinor;
  const remaining = target === null ? null : target - usage;
  return {
    cardId: card.id,
    name: card.name,
    currency: card.currency,
    issuerLimitMinor: card.creditLimit ?? 0,
    utilization: summary.utilization,
    currentBalanceMinor: balance,
    balanceAsOf,
    statementBalanceMinor: statementBalance,
    minimumPaymentMinor: minPaymentFor(statementBalance, card),
    statementDate,
    dueDate: dueDateAfter(statementDate, card.dueDay),
    ...movements,
    targetMinor: target,
    remainingMinor: remaining,
    reductionNeededMinor: target === null ? null : Math.max(0, usage - target),
    status: target === null ? 'none' : usage > target ? 'over' : 'within',
    plan,
    schedule,
    commitments,
    recurringCharges: commitments.items,
    categoryBreakdown: movements.categoryBreakdown,
    largestDiscretionary: movements.largestDiscretionary,
  };
}

import { evaluateBudgets } from '../domain/budgets.js';
import { today } from '../domain/dates.js';
import { toCsv } from '../domain/csv.js';
import { goalMetrics } from '../domain/goals.js';
import { fromMinor } from '../domain/money.js';
import { selectTransactions } from './transactions.js';

function exportFile(name, date, headers, rows) {
  return {
    fileName: `${name}-${date}.csv`,
    mimeType: 'text/csv',
    content: toCsv(headers, rows),
  };
}

function localDate(now) {
  return today(typeof now === 'function' ? now() : now);
}

export function transactionsCsv(store, query = {}, now = () => new Date()) {
  const data = store.data;
  const transactions = selectTransactions(store, query);
  return exportFile(
    'transactions',
    localDate(now),
    [
      'date',
      'kind',
      'payee',
      'account',
      'category',
      'amount',
      'currency',
      'status',
      'note',
    ],
    transactions.map((transaction) => [
      transaction.date,
      transaction.kind,
      transaction.payee,
      transaction.accountName,
      transaction.categoryBreakdown?.length
        ? transaction.categoryBreakdown
            .map(
              (part) =>
                `${part.name}: ${fromMinor(part.amount, transaction.currency)}`,
            )
            .join(' | ')
        : transaction.categoryName,
      fromMinor(transaction.amount, transaction.currency),
      transaction.currency,
      transaction.status,
      transaction.note,
    ]),
  );
}

export function budgetsCsv(store, now = () => new Date()) {
  const data = store.data;
  const date = localDate(now);
  const month = date.slice(0, 7);
  const budgets = evaluateBudgets(data, month, data.settings, now);
  return exportFile(
    'budgets',
    date,
    [
      'month',
      'scopeType',
      'scope',
      'amount',
      'spent',
      'remaining',
      'currency',
      'status',
    ],
    budgets.items.map((budget) => [
      budgets.month,
      budget.scopeType,
      budget.scopeName,
      fromMinor(budget.amount, budget.currency),
      fromMinor(budget.spent, budget.currency),
      fromMinor(budget.remaining, budget.currency),
      budget.currency,
      budget.status,
    ]),
  );
}

export function goalsCsv(store, now = () => new Date()) {
  const data = store.data;
  const date = localDate(now);
  return exportFile(
    'goals',
    date,
    [
      'name',
      'targetAmount',
      'saved',
      'remaining',
      'currency',
      'targetDate',
      'status',
    ],
    (data.goals ?? []).map((goal) => {
      const metrics = goalMetrics(goal, data.contributions, data.settings, now);
      return [
        goal.name,
        fromMinor(goal.targetAmount, goal.currency),
        fromMinor(metrics.saved, goal.currency),
        fromMinor(metrics.remaining, goal.currency),
        goal.currency,
        goal.targetDate,
        metrics.status,
      ];
    }),
  );
}

export function contributionsCsv(store, now = () => new Date()) {
  const data = store.data;
  const date = localDate(now);
  const goalNames = new Map(
    (data.goals ?? []).map((goal) => [goal.id, goal.name]),
  );
  return exportFile(
    'contributions',
    date,
    ['date', 'goal', 'amount', 'currency', 'note'],
    (data.contributions ?? []).map((contribution) => [
      contribution.date,
      goalNames.get(contribution.goalId),
      fromMinor(contribution.amount, contribution.currency),
      contribution.currency,
      contribution.note,
    ]),
  );
}

/** Exports dated investment events in their native currencies. */
export function investmentsCsv(store, now = () => new Date()) {
  const holdings = new Map(
    (store.data.holdings ?? []).map((holding) => [holding.id, holding]),
  );
  const events = (store.data.investmentEvents ?? [])
    .slice()
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
  return exportFile(
    'investment-events',
    localDate(now),
    [
      'date',
      'symbol',
      'accountId',
      'type',
      'quantity',
      'price',
      'grossAmount',
      'fee',
      'withholding',
      'currency',
      'reinvestmentOfEventId',
      'note',
    ],
    events.map((event) => [
      event.date,
      holdings.get(event.holdingId)?.symbol,
      event.accountId,
      event.type,
      event.quantity,
      event.priceMinor == null
        ? ''
        : fromMinor(event.priceMinor, event.currency),
      fromMinor(event.amountMinor, event.currency),
      fromMinor(event.feeMinor, event.currency),
      fromMinor(event.withholdingMinor, event.currency),
      event.currency,
      event.reinvestmentOfEventId,
      event.note,
    ]),
  );
}

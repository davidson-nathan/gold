import { installmentCommitments } from './credit-installments.js';
import { addDays, daysInMonth, diffDays, monthOf } from './dates.js';
import { accountBalances, summarizeAccount } from './ledger.js';
import { mulRound } from './money.js';

const DEFAULT_MIN_PAYMENT_RATE = 0.02;
const DEFAULT_MIN_PAYMENT_FLOOR = 2500;
const DEFAULT_PERIOD_COUNT = 3;
const MIN_PERIOD_COUNT = 1;
const MAX_PERIOD_COUNT = 12;
const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);

function pad(value, length) {
  return String(value).padStart(length, '0');
}

function formatDate(year, month, day) {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function splitMonth(date) {
  const [year, month] = monthOf(date).split('-').map(Number);
  return { year, month };
}

function shiftMonth(year, month, amount) {
  const total = year * 12 + (month - 1) + amount;
  return {
    year: Math.floor(total / 12),
    month: (((total % 12) + 12) % 12) + 1,
  };
}

function dayIn(year, month, day) {
  return Math.min(day, daysInMonth(year, month));
}

function dateInMonth(year, month, day) {
  return formatDate(year, month, dayIn(year, month, day));
}

/**
 * Latest statement date on or before `today`: the most recent calendar day
 * equal to `statementDay`, clamped to the month length so a day past the month
 * end falls on its last day.
 */
export function statementDateFor(today, statementDay) {
  const { year, month } = splitMonth(today);
  const current = dateInMonth(year, month, statementDay);
  if (current <= today) {
    return current;
  }
  const previous = shiftMonth(year, month, -1);
  return dateInMonth(previous.year, previous.month, statementDay);
}

/** Statement date one month after the given statement date, day clamped. */
export function nextStatementDateAfter(statementDate, statementDay) {
  const { year, month } = splitMonth(statementDate);
  const target = shiftMonth(year, month, 1);
  return dateInMonth(target.year, target.month, statementDay);
}

/** Statement date `monthsAgo` months before the given statement date. */
export function statementDateBefore(statementDate, statementDay, monthsAgo) {
  const { year, month } = splitMonth(statementDate);
  const target = shiftMonth(year, month, -monthsAgo);
  return dateInMonth(target.year, target.month, statementDay);
}

/**
 * First due date after a statement date: the next calendar day equal to
 * `dueDay`, in the statement month when it is later than the statement date and
 * in the following month otherwise (a due day earlier than the statement day
 * therefore wraps).
 */
export function dueDateAfter(statementDate, dueDay) {
  const { year, month } = splitMonth(statementDate);
  const candidate = dateInMonth(year, month, dueDay);
  if (candidate > statementDate) {
    return candidate;
  }
  const target = shiftMonth(year, month, 1);
  return dateInMonth(target.year, target.month, dueDay);
}

/** Whole days from `today` to `target` (negative when the target has passed). */
export function daysUntil(today, target) {
  return diffDays(target, today);
}

/**
 * Owed amount (positive minor units) of one account at the end of a date,
 * floored at zero. It reuses `accountBalances` with its `upTo` cutoff, so it
 * applies exactly the same posting rules as every other balance.
 */
export function owedAt(store, accountId, upTo) {
  const balances = accountBalances(store, upTo ? { upTo } : {});
  return Math.max(0, -(balances[accountId] ?? 0));
}

/** Signed balance movement a posted or pending transaction gives an account. */
function balanceEffect(transaction, accountId) {
  if (transaction.accountId === accountId) {
    if (transaction.kind === 'income') {
      return transaction.amount ?? 0;
    }
    if (transaction.kind === 'expense') {
      return -(transaction.amount ?? 0);
    }
    if (transaction.kind === 'transfer') {
      return -(transaction.amount ?? 0);
    }
    return 0;
  }
  if (transaction.toAccountId === accountId) {
    return transaction.toAmount ?? 0;
  }
  return 0;
}

/**
 * Card activity between two inclusive dates. `charges` sums the posted
 * movements that increase what the card owes (expenses and transfers out of
 * the card), `payments` sums the posted movements that reduce it (transfers
 * into the card and income posted to it), and `items` holds a copy of every
 * transaction that touches the card in the window, whatever its status.
 */
export function cardMovements(store, accountId, { from, to } = {}) {
  const result = { charges: 0, payments: 0, items: [] };

  for (const transaction of store.transactions ?? []) {
    if (from !== undefined && transaction.date < from) {
      continue;
    }
    if (to !== undefined && transaction.date > to) {
      continue;
    }
    const effect = balanceEffect(transaction, accountId);
    if (effect === 0) {
      continue;
    }
    result.items.push(structuredClone(transaction));
    if (NON_POSTING_STATUSES.has(transaction.status)) {
      continue;
    }
    if (effect < 0) {
      result.charges += -effect;
    } else {
      result.payments += effect;
    }
  }

  return result;
}

/**
 * Minimum payment of a statement balance in minor units:
 * `min(balance, max(floor, round(rate x balance)))`. The rate defaults to
 * 2 percent and the floor to 2500 minor units when the account omits them, and
 * the multiplication rounds half-up like every other money product.
 */
export function minPaymentFor(statementBalance, account = {}) {
  const balance = Math.max(0, statementBalance);
  const rate = account.minPaymentRate ?? DEFAULT_MIN_PAYMENT_RATE;
  const floor = account.minPaymentFloor ?? DEFAULT_MIN_PAYMENT_FLOOR;
  return Math.min(balance, Math.max(floor, mulRound(rate, balance)));
}

/**
 * Derived figures of one credit card in its own currency. Balances come from
 * `accountBalances` and the account metrics from `summarizeAccount`; the
 * statement figures come from the same balance function cut at the statement
 * date. `today` is a `YYYY-MM-DD` string so callers pin the clock.
 */
export function cardSummary(store, account, today) {
  const balances = accountBalances(store);
  const summary = summarizeAccount(
    account,
    balances[account.id] ?? 0,
    0,
    store.settings,
  );
  const lastStatementDate = statementDateFor(today, account.statementDay);
  const nextStatementDate = nextStatementDateAfter(
    lastStatementDate,
    account.statementDay,
  );
  const nextDueDate = dueDateAfter(lastStatementDate, account.dueDay);
  const statementBalance = owedAt(store, account.id, lastStatementDate);
  const movements = cardMovements(store, account.id, {
    from: addDays(lastStatementDate, 1),
    to: today,
  });

  return {
    id: account.id,
    name: account.name,
    currency: account.currency,
    limit: account.creditLimit ?? 0,
    owed: summary.owed,
    available: summary.available,
    utilization: summary.utilization,
    lastStatementDate,
    nextStatementDate,
    nextDueDate,
    daysUntilDue: daysUntil(today, nextDueDate),
    statementBalance,
    minPayment: minPaymentFor(statementBalance, account),
    remainingStatementBalance: Math.max(
      0,
      statementBalance - movements.payments,
    ),
    currentCharges: movements.charges,
    unbilledCommitments: installmentCommitments(store, {
      cardId: account.id,
    }).reduce((n, i) => n + i.amount, 0),
  };
}

/** Summaries of every non-archived credit account. */
export function cardSummaries(store, today) {
  return (store.accounts ?? [])
    .filter((account) => account.type === 'credit' && !account.archived)
    .map((account) => cardSummary(store, account, today));
}

/**
 * Closed statement periods, most recent first. A period opens the day after the
 * previous statement date and closes on its statement date, so the newest
 * period ends on the latest statement date on or before `today`. The count is
 * clamped to 1..12.
 */
export function cardStatements(store, account, today, periods) {
  const requested = Number.isFinite(periods)
    ? Math.trunc(periods)
    : DEFAULT_PERIOD_COUNT;
  const count = Math.min(
    MAX_PERIOD_COUNT,
    Math.max(MIN_PERIOD_COUNT, requested),
  );
  const lastStatementDate = statementDateFor(today, account.statementDay);
  const statements = [];

  for (let index = 0; index < count; index += 1) {
    const endDate = statementDateBefore(
      lastStatementDate,
      account.statementDay,
      index,
    );
    const previousEnd = statementDateBefore(
      lastStatementDate,
      account.statementDay,
      index + 1,
    );
    const startDate = addDays(previousEnd, 1);
    const movements = cardMovements(store, account.id, {
      from: startDate,
      to: endDate,
    });

    statements.push({
      startDate,
      endDate,
      openingBalance: owedAt(store, account.id, previousEnd),
      charges: movements.charges,
      payments: movements.payments,
      closingBalance: owedAt(store, account.id, endDate),
      items: movements.items,
    });
  }

  return statements;
}

export const CREDIT_PERIOD_LIMITS = Object.freeze({
  default: DEFAULT_PERIOD_COUNT,
  min: MIN_PERIOD_COUNT,
  max: MAX_PERIOD_COUNT,
});

import { addDays, addMonths, daysInMonth, diffDays, monthOf } from './dates.js';
import { mulRound } from './money.js';

const WEEKLY_STEP = 7;
const BIWEEKLY_STEP = 14;
const MAX_EXPANSIONS = 10_000;

const MONTHLY_STEPS = Object.freeze({
  monthly: 1,
  quarterly: 3,
  yearly: 12,
});

function pad(value) {
  return String(value).padStart(2, '0');
}

/** The requested day clamped to the length of a YYYY-MM month. */
function clampedDate(month, day) {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  return `${month}-${pad(Math.min(day, daysInMonth(year, monthNumber)))}`;
}

function semimonthlyDays(rule) {
  const days = [rule.dayOfMonth];
  if (rule.secondDayOfMonth !== undefined && rule.secondDayOfMonth !== null) {
    days.push(rule.secondDayOfMonth);
  }
  return [...new Set(days)].sort((left, right) => left - right);
}

/**
 * First candidate date that is at or after `startDate` and strictly after
 * `after`. Candidates are generated month by month from the start month, so a
 * monthly rule anchored on the 31st yields the month end in short months and
 * the 31st again afterwards, without drifting.
 */
function firstMatching(startDate, after, candidatesForMonth, stepMonths = 1) {
  const startMonth = monthOf(startDate);
  const startYear = Number(startMonth.slice(0, 4));
  const startMonthNumber = Number(startMonth.slice(5, 7));
  const monthsApart =
    (Number(after.slice(0, 4)) - startYear) * 12 +
    (Number(after.slice(5, 7)) - startMonthNumber);
  let index =
    monthsApart > 0 ? Math.max(0, Math.floor(monthsApart / stepMonths) - 1) : 0;

  for (;;) {
    const month = monthOf(addMonths(`${startMonth}-01`, index * stepMonths));
    for (const candidate of candidatesForMonth(month)) {
      if (candidate >= startDate && candidate > after) {
        return candidate;
      }
    }
    index += 1;
  }
}

/**
 * Next occurrence of a rule strictly after `after` (a YYYY-MM-DD date), never
 * before `startDate`.
 *
 * - `once` has a single occurrence, its start date.
 * - `weekly` and `biweekly` step 7 and 14 days from the start date.
 * - `monthly`, `quarterly` and `yearly` step 1, 3 and 12 months from the start
 *   month and place `dayOfMonth` in each target month, clamped to the month
 *   length (31 means the last day).
 * - `semimonthly` places `dayOfMonth` and `secondDayOfMonth` in each month,
 *   both clamped and sorted.
 */
export function computeNextDue(rule, after) {
  const { frequency, startDate } = rule;

  if (frequency === 'once') {
    return startDate;
  }

  if (frequency === 'weekly' || frequency === 'biweekly') {
    const step = frequency === 'weekly' ? WEEKLY_STEP : BIWEEKLY_STEP;
    if (after < startDate) {
      return startDate;
    }
    const steps = Math.floor(diffDays(after, startDate) / step) + 1;
    return addDays(startDate, steps * step);
  }

  if (frequency === 'semimonthly') {
    const days = semimonthlyDays(rule);
    return firstMatching(startDate, after, (month) =>
      days.map((day) => clampedDate(month, day)),
    );
  }

  const stepMonths = MONTHLY_STEPS[frequency] ?? 1;
  const day = rule.dayOfMonth;
  return firstMatching(
    startDate,
    after,
    (month) => [clampedDate(month, day)],
    stepMonths,
  );
}

/**
 * Occurrence dates of a rule inside the inclusive `[from, to]` window, in
 * ascending order. Expansion starts at the rule's `nextDue`, so occurrences
 * that were already posted are not listed; a window that begins after
 * `nextDue` advances to the first occurrence inside it. Inactive rules expand
 * to nothing, and no occurrence is returned past `endDate`.
 */
export function expand(rule, { from, to }) {
  if (rule.active === false) {
    return [];
  }

  if (rule.frequency === 'once') {
    if (rule.lastPostedDate) {
      return [];
    }
    const date = rule.startDate;
    if (date < from || date > to) {
      return [];
    }
    if (rule.endDate && date > rule.endDate) {
      return [];
    }
    return [date];
  }

  let cursor = rule.nextDue ?? computeNextDue(rule, addDays(from, -1));
  if (cursor < from) {
    cursor = computeNextDue(rule, addDays(from, -1));
  }

  const dates = [];
  let guard = 0;
  while (cursor <= to && guard < MAX_EXPANSIONS) {
    if (rule.endDate && cursor > rule.endDate) {
      break;
    }
    dates.push(cursor);
    cursor = computeNextDue(rule, cursor);
    guard += 1;
  }
  return dates;
}

/**
 * The transaction fields a rule produces on a given occurrence date. Identity
 * (`id`), timestamps and persistence are added by the service. The currency
 * legs are copied from the rule, which stores them from its accounts, so a
 * posted transaction never derives a currency. A variable rule posts as
 * `pending`; every other rule posts as `cleared`.
 */
export function toTransaction(rule, date) {
  const isTransfer = rule.type === 'transfer';
  return {
    date,
    kind:
      rule.type === 'income' ? 'income' : isTransfer ? 'transfer' : 'expense',
    amount: rule.amount,
    currency: rule.currency,
    accountId: rule.accountId,
    paymentMethod: rule.paymentMethod ?? null,
    toAccountId: isTransfer ? rule.toAccountId : null,
    toAmount: isTransfer ? rule.toAmount : null,
    toCurrency: isTransfer ? rule.toCurrency : null,
    categoryId: isTransfer ? null : rule.categoryId,
    payee: rule.payee,
    note: rule.note ?? null,
    status: rule.variable ? 'pending' : 'cleared',
    recurringId: rule.id,
    tags: [],
  };
}

/** Integer division that rounds ties away from zero (half up for positives). */
function divideRound(amount, divisor) {
  const quotient = Math.trunc(amount / divisor);
  const remainder = amount - quotient * divisor;
  return remainder * 2 >= divisor ? quotient + 1 : quotient;
}

/**
 * Estimated monthly cost of a rule in its own currency, in integer minor
 * units. Factors by frequency: weekly 4.345, biweekly 2.175, semimonthly 2,
 * monthly 1, quarterly 1/3 and yearly 1/12; `once` counts as its single
 * amount. Schema version 1 has no daily frequency (a daily factor would be
 * 30.4375 days per month). Fractional products and divisions round half up,
 * so the result is always an integer number of minor units.
 */
export function monthlyEquivalent(rule) {
  const amount = rule.amount;
  switch (rule.frequency) {
    case 'weekly':
      return mulRound('4.345', amount);
    case 'biweekly':
      return mulRound('2.175', amount);
    case 'semimonthly':
      return mulRound('2', amount);
    case 'quarterly':
      return divideRound(amount, 3);
    case 'yearly':
      return divideRound(amount, 12);
    case 'once':
    case 'monthly':
    default:
      return amount;
  }
}

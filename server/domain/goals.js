import {
  addDays,
  diffDays,
  monthOf,
  toDayNumber,
  today as todayOf,
} from './dates.js';
import { toBase } from './money.js';

function round4(value) {
  return Number(value.toFixed(4));
}

function resolveToday(now) {
  if (typeof now === 'function') {
    return todayOf(now());
  }
  if (typeof now === 'string') {
    return now.slice(0, 10);
  }
  return todayOf(now ?? new Date());
}

function goalStartDate(goal) {
  const created =
    typeof goal.createdAt === 'string' ? goal.createdAt.slice(0, 10) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(created) ? created : null;
}

/**
 * Whole calendar months from today to the target date, at least one for a
 * target in the current or a later month and zero for a target already past.
 */
function monthsUntil(todayDate, targetDate) {
  if (targetDate < todayDate) {
    return 0;
  }
  const todayMonth = monthOf(todayDate);
  const targetMonth = monthOf(targetDate);
  const difference =
    (Number(targetMonth.slice(0, 4)) - Number(todayMonth.slice(0, 4))) * 12 +
    (Number(targetMonth.slice(5, 7)) - Number(todayMonth.slice(5, 7)));
  return Math.max(1, difference);
}

/**
 * Share of the goal schedule that has elapsed, from the goal creation date to
 * its target date, clamped to 0..1. Null when the goal has no target date.
 */
export function elapsedFraction(goal, todayDate) {
  if (!goal.targetDate) {
    return null;
  }
  const start = goalStartDate(goal) ?? todayDate;
  const total = toDayNumber(goal.targetDate) - toDayNumber(start);
  if (total <= 0) {
    return 1;
  }
  const elapsed = toDayNumber(todayDate) - toDayNumber(start);
  return Math.min(1, Math.max(0, elapsed / total));
}

/** Sum of the contribution amounts of one goal, in the goal currency. */
export function savedForGoal(contributions, goalId) {
  let total = 0;
  for (const contribution of contributions ?? []) {
    if (contribution.goalId === goalId) {
      total += contribution.amount;
    }
  }
  return total;
}

/** Current installment and contribution state for an optional goal challenge. */
export function challengeStatus(goal, contributions, todayDate) {
  const challenge = goal.challenge;
  if (!challenge) {
    return null;
  }

  let periodsTotal;
  switch (challenge.kind) {
    case 'weekly-52':
      periodsTotal = 52;
      break;
    case 'envelope-100':
      periodsTotal = 100;
      break;
    case 'fixed-weekly':
      periodsTotal = Math.ceil(goal.targetAmount / challenge.amount);
      break;
    default:
      return null;
  }

  const elapsed = diffDays(todayDate, challenge.startDate);
  if (elapsed < 0) {
    return {
      period: 0,
      periodsTotal,
      dueAmount: 0,
      contributed: 0,
      met: true,
    };
  }

  const period = Math.min(periodsTotal, Math.floor(elapsed / 7) + 1);
  const periodStart = addDays(challenge.startDate, 7 * (period - 1));
  const periodEnd = addDays(challenge.startDate, 7 * period - 1);
  const contributed = (contributions ?? []).reduce(
    (total, contribution) =>
      contribution.goalId === goal.id &&
      contribution.date >= periodStart &&
      contribution.date <= periodEnd
        ? total + contribution.amount
        : total,
    0,
  );
  const dueAmount =
    challenge.kind === 'fixed-weekly' ? challenge.amount : 100 * period;

  return {
    period,
    periodsTotal,
    dueAmount,
    contributed,
    met: contributed >= dueAmount,
  };
}

/**
 * Computed figures of one goal, all derived on read.
 *
 * - `saved` is the sum of the goal contributions in the goal currency.
 * - `progress` is `saved / targetAmount` rounded to four decimals.
 * - `remaining` is the target minus saved, floored at zero.
 * - `monthsLeft` is the whole calendar months from today to `targetDate`
 *   (at least one while the target is not past), or null without a target.
 * - `requiredMonthly` is `remaining / monthsLeft` rounded to whole minor
 *   units, or null without a target date or when the target date is past.
 * - `status` is `achieved` once saved reaches the target. Otherwise it is
 *   `behind` when the goal has a target date and saved is below the target
 *   scaled by the elapsed share of the schedule (creation date to target
 *   date), and `on-track` in every other case, including a goal without a
 *   target date, which has no schedule to fall behind.
 * - `targetBase`, `savedBase` and `remainingBase` convert those amounts into
 *   the base currency with the current manual rates.
 */
export function goalMetrics(goal, contributions, settings, now = new Date()) {
  const todayDate = resolveToday(now);
  const saved = savedForGoal(contributions, goal.id);
  const target = goal.targetAmount;
  const remaining = Math.max(0, target - saved);
  const progress = target > 0 ? round4(saved / target) : 0;
  const monthsLeft = goal.targetDate
    ? monthsUntil(todayDate, goal.targetDate)
    : null;
  const requiredMonthly = monthsLeft
    ? Math.round(remaining / monthsLeft)
    : null;
  const weeksLeft = goal.targetDate
    ? Math.max(1, Math.ceil(diffDays(goal.targetDate, todayDate) / 7))
    : null;
  const requiredWeekly =
    weeksLeft === null ? null : Math.ceil(remaining / weeksLeft);
  const qualifyingContributions = (contributions ?? []).filter(
    (contribution) =>
      contribution.goalId === goal.id && contribution.date <= todayDate,
  );
  let predictedDate = null;
  if (saved < target && qualifyingContributions.length >= 3) {
    const savedToDate = qualifyingContributions.reduce(
      (total, contribution) => total + contribution.amount,
      0,
    );
    const earliestDate = qualifyingContributions.reduce(
      (earliest, contribution) =>
        contribution.date < earliest ? contribution.date : earliest,
      qualifyingContributions[0].date,
    );
    const elapsedWeeks = Math.max(1, diffDays(todayDate, earliestDate) / 7);
    const averageWeekly = savedToDate / elapsedWeeks;
    predictedDate = addDays(
      todayDate,
      Math.ceil((remaining / averageWeekly) * 7),
    );
  }
  const fraction = elapsedFraction(goal, todayDate);

  let status;
  if (saved >= target) {
    status = 'achieved';
  } else if (fraction !== null && saved < target * fraction) {
    status = 'behind';
  } else {
    status = 'on-track';
  }

  return {
    saved,
    progress,
    remaining,
    monthsLeft,
    requiredMonthly,
    requiredWeekly,
    predictedDate,
    status,
    targetBase: toBase(target, goal.currency, settings),
    savedBase: toBase(saved, goal.currency, settings),
    remainingBase: toBase(remaining, goal.currency, settings),
  };
}

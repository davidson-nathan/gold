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

function baseAmount(amount, currency, settings) {
  try {
    return toBase(amount, currency, settings);
  } catch {
    return null;
  }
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

/** Net amount saved toward one goal, in the goal currency. */
export function savedForGoal(contributions, goalId) {
  let total = 0;
  for (const contribution of contributions ?? []) {
    if (contribution.goalId === goalId) {
      total +=
        contribution.kind === 'withdrawal'
          ? -contribution.amount
          : contribution.amount;
    }
  }
  return total;
}

export function savingsSchedule(
  goal,
  remaining,
  todayDate,
  plannedMonthly = 0,
) {
  if (!goal.targetDate) {
    let estimatedCompletionMonth = null;
    if (remaining > 0 && plannedMonthly > 0) {
      const [year, month] = todayDate.split('-').map(Number);
      const index = month - 1 + Math.ceil(remaining / plannedMonthly) - 1;
      estimatedCompletionMonth = `${year + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    }
    return {
      suggestedMonthly: null,
      depositDates: [],
      estimatedCompletionMonth,
      overdue: false,
    };
  }
  if (goal.targetDate < todayDate) {
    return {
      suggestedMonthly: null,
      depositDates: [],
      estimatedCompletionMonth: null,
      overdue: remaining > 0,
    };
  }
  if (remaining <= 0) {
    return {
      suggestedMonthly: 0,
      depositDates: [],
      estimatedCompletionMonth: null,
      overdue: false,
    };
  }
  const [todayYear, todayMonth] = todayDate.split('-').map(Number);
  const [targetYear, targetMonth] = goal.targetDate.split('-').map(Number);
  const count = (targetYear - todayYear) * 12 + targetMonth - todayMonth + 1;
  const depositDates = [];
  for (let index = 0; index < count; index += 1) {
    const monthIndex = todayMonth - 1 + index;
    const year = todayYear + Math.floor(monthIndex / 12);
    const month = (monthIndex % 12) + 1;
    const date =
      index === 0 ? todayDate : `${year}-${String(month).padStart(2, '0')}-01`;
    if (date <= goal.targetDate) {
      depositDates.push(date);
    }
  }
  if (depositDates.length === 0) {
    return {
      suggestedMonthly: null,
      depositDates: [],
      estimatedCompletionMonth: null,
      overdue: true,
    };
  }
  const suggestedMonthly = Math.ceil(remaining / depositDates.length);
  let estimatedCompletionMonth = null;
  if (plannedMonthly > 0) {
    const [year, month] = todayDate.split('-').map(Number);
    const projected = Math.ceil(remaining / plannedMonthly) - 1 + month - 1;
    estimatedCompletionMonth = `${year + Math.floor(projected / 12)}-${String((projected % 12) + 1).padStart(2, '0')}`;
  }
  return {
    suggestedMonthly,
    depositDates,
    estimatedCompletionMonth,
    overdue: false,
  };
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
      contribution.kind !== 'withdrawal' &&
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
 * - `saved` is contributions minus withdrawals in the goal currency.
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
  const saved = savedForGoal(
    (contributions ?? []).filter((entry) => entry.date <= todayDate),
    goal.id,
  );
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
  if (
    saved < target &&
    qualifyingContributions.filter(
      (contribution) => contribution.kind !== 'withdrawal',
    ).length >= 3
  ) {
    const savedToDate = qualifyingContributions.reduce(
      (total, contribution) =>
        total +
        (contribution.kind === 'withdrawal'
          ? -contribution.amount
          : contribution.amount),
      0,
    );
    const earliestDate = qualifyingContributions.reduce(
      (earliest, contribution) =>
        contribution.date < earliest ? contribution.date : earliest,
      qualifyingContributions[0].date,
    );
    const elapsedWeeks = Math.max(1, diffDays(todayDate, earliestDate) / 7);
    const averageWeekly = savedToDate / elapsedWeeks;
    if (averageWeekly > 0) {
      predictedDate = addDays(
        todayDate,
        Math.ceil((remaining / averageWeekly) * 7),
      );
    }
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
    targetBase: baseAmount(target, goal.currency, settings),
    savedBase: baseAmount(saved, goal.currency, settings),
    remainingBase: baseAmount(remaining, goal.currency, settings),
  };
}

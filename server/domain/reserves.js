import { addMonths } from './dates.js';
import { savingsSchedule } from './goals.js';
import { expand } from './recurring.js';

/** Always shift from the original anchor, preserving leap days and month ends. */
export function reserveDue(reserve, index) {
  return addMonths(
    reserve.anchor,
    (index - reserve.anchorIndex) * reserve.intervalMonths,
  );
}

export function reserveCycles(goal, contributions, today) {
  if (!goal.reserve) return [];
  let carry = 0;
  return goal.reserve.cycles.map((cycle) => {
    const entries = contributions.filter(
      (c) => c.goalId === goal.id && c.cycleId === cycle.id && c.date <= today,
    );
    const funding = entries.reduce(
      (sum, c) => sum + (c.kind === 'withdrawal' ? -c.amount : c.amount),
      0,
    );
    const available = carry + funding;
    const gap = Math.max(0, cycle.target - available);
    const schedule = savingsSchedule({ targetDate: cycle.dueDate }, gap, today);
    const result = {
      ...cycle,
      carryIn: carry,
      allocated: funding,
      saved: available,
      gap,
      requiredMonthly:
        cycle.state === 'open'
          ? cycle.dueDate < today
            ? gap
            : (schedule.suggestedMonthly ?? 0)
          : 0,
      depositDates: cycle.state === 'open' ? schedule.depositDates : [],
      overdue: cycle.state === 'open' && cycle.dueDate < today,
      unfunded: cycle.settlements.reduce(
        (sum, s) => sum + s.expenseAmount - s.amount,
        0,
      ),
    };
    carry = available;
    return result;
  });
}

/** Expected costs only. Contributions and withdrawals never create forecast expenses. */
export function reserveOccurrences(
  data,
  from,
  to,
  { includeLinked = false } = {},
) {
  const result = [];
  for (const goal of data.goals ?? []) {
    if (!goal.reserve || goal.archived) continue;
    const reserve = goal.reserve;
    const open = reserve.cycles.at(-1);
    for (let offset = 0; offset < 1000; offset++) {
      const index = open.index + offset;
      const date = offset === 0 ? open.dueDate : reserveDue(reserve, index);
      if (date > to) break;
      if (date < from) continue;
      const postedLinked =
        reserve.recurringRuleId &&
        (data.transactions ?? []).some(
          (t) =>
            t.recurringId === reserve.recurringRuleId &&
            t.date === date &&
            t.kind === 'expense' &&
            t.status === 'cleared',
        );
      if (postedLinked && !includeLinked) continue;
      const rule = (data.recurring ?? []).find(
        (r) => r.id === reserve.recurringRuleId && r.active,
      );
      if (
        rule &&
        ['bill', 'subscription'].includes(rule.type) &&
        expand(rule, { from: date, to: date }).includes(date) &&
        !includeLinked
      )
        continue;
      const amount = Math.max(
        0,
        (offset === 0 ? open.target : goal.targetAmount) -
          (offset === 0
            ? open.settlements.reduce((sum, s) => sum + s.expenseAmount, 0)
            : 0),
      );
      if (amount > 0)
        result.push({
          goalId: goal.id,
          name: goal.name,
          date,
          amount,
          currency: goal.currency,
          type: 'reserve',
        });
    }
  }
  return result;
}

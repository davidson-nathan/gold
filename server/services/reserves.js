import { randomUUID } from 'node:crypto';
import { today } from '../domain/dates.js';
import { reserveCycles, reserveDue } from '../domain/reserves.js';
import { AppError, notFound } from '../errors.js';
import {
  validateContribution,
  validateGoal,
  validateStore,
} from '../store/schema.js';
import { rules, validate } from '../validation.js';
import { createTransaction } from './transactions.js';

export const RESERVE_SETTINGS = {
  type: 'object',
  nullable: true,
  schema: {
    anchor: rules.date(),
    intervalMonths: {
      type: 'number',
      required: true,
      int: true,
      min: 1,
      max: 120,
    },
    recurringRuleId: { type: 'uuid', nullable: true },
  },
};
const fail = (message) => new AppError('CONFLICT', 409, message);
const amountRule = rules.money({ min: 0, check: Number.isSafeInteger });
const SETTLE = {
  cycleId: rules.uuid(),
  date: rules.date(),
  expenseId: { type: 'uuid', nullable: true },
  expense: { type: 'object', nullable: true },
  transferToAccountId: { type: 'uuid', nullable: true },
  toAmount: { type: 'number', int: true, min: 1, check: Number.isSafeInteger },
  amount: amountRule,
  close: { type: 'boolean', required: true },
};
const ACTION = { cycleId: rules.uuid() };
const CORRECTION = {
  cycleId: rules.uuid(),
  refundId: rules.uuid(),
  amount: rules.money({ min: 1, check: Number.isSafeInteger }),
};
const EDIT_OPEN = {
  cycleId: rules.uuid(),
  dueDate: rules.date(),
  target: rules.money({ min: 1, check: Number.isSafeInteger }),
};

export function initialReserve(settings, target) {
  return {
    anchor: settings.anchor,
    anchorIndex: 0,
    intervalMonths: settings.intervalMonths,
    recurringRuleId: settings.recurringRuleId ?? null,
    cycles: [
      {
        id: randomUUID(),
        index: 0,
        dueDate: settings.anchor,
        target,
        state: 'open',
        settlements: [],
      },
    ],
  };
}
export function changeReserve(goal, settings) {
  if (settings === null) {
    if (goal.reserve)
      throw fail(
        'A reserve with cycle history cannot be converted to a regular goal.',
      );
    return;
  }
  if (!goal.reserve) {
    goal.reserve = initialReserve(settings, goal.targetAmount);
    return;
  }
  const reserve = goal.reserve;
  const open = reserve.cycles.at(-1);
  if (settings.anchor <= open.dueDate)
    throw fail('The next due date must follow the open cycle.');
  reserve.anchor = settings.anchor;
  reserve.anchorIndex = open.index + 1;
  reserve.intervalMonths = settings.intervalMonths;
  reserve.recurringRuleId = settings.recurringRuleId ?? null;
}
export function currentCycleId(goal) {
  return goal.reserve?.cycles.at(-1)?.id;
}
function find(data, id) {
  const goal = data.goals.find((g) => g.id === id);
  if (!goal?.reserve) throw notFound('Reserve not found.');
  return goal;
}
function openCycle(goal, id) {
  const cycle = goal.reserve.cycles.at(-1);
  if (cycle.id !== id || goal.archived)
    throw fail('The reserve cycle changed or is archived. Refresh the review.');
  return cycle;
}
function advance(goal, cycle, state) {
  cycle.state = state;
  const index = cycle.index + 1;
  const dueDate = reserveDue(goal.reserve, index);
  if (dueDate <= cycle.dueDate)
    throw fail(
      'The next due date must follow this cycle. Update the schedule first.',
    );
  goal.reserve.cycles.push({
    id: randomUUID(),
    index,
    dueDate,
    target: goal.targetAmount,
    state: 'open',
    settlements: [],
  });
}
export function reserveSummary(data, goal, date) {
  const cycles = reserveCycles(goal, data.contributions ?? [], date);
  const open = cycles.at(-1);
  return {
    cycles,
    open,
    nextDueDate: reserveDue(goal.reserve, open.index + 1),
  };
}
export function getReserve({ store, now = () => new Date() }, id) {
  return reserveSummary(store.data, find(store.data, id), today(now()));
}

export async function settleReserve(
  { store, now = () => new Date() },
  id,
  body,
) {
  const input = validate(body, SETTLE);
  if (Boolean(input.expenseId) === Boolean(input.expense))
    throw fail('Choose an existing expense or a new reviewed expense.');
  const timestamp = now().toISOString();
  await store.update(async (draft) => {
    const goal = find(draft, id);
    const cycle = openCycle(goal, input.cycleId);
    if (input.date > today(now()))
      throw fail('Settlement cannot be dated in the future.');
    let expense = draft.transactions.find((t) => t.id === input.expenseId);
    if (input.expense) {
      if (
        input.expense.kind !== 'expense' ||
        input.expense.status === 'pending'
      )
        throw fail('A cleared expense is required.');
      expense = await createTransaction(
        { store: { data: draft, update: async (fn) => fn(draft) }, now },
        input.expense,
      );
    }
    if (
      !expense ||
      expense.kind !== 'expense' ||
      expense.status !== 'cleared' ||
      expense.currency !== goal.currency ||
      expense.date > input.date
    )
      throw fail(
        'Choose a cleared expense in the reserve currency on or before settlement.',
      );
    if (
      draft.goals.some((g) =>
        g.reserve?.cycles.some((c) =>
          c.settlements.some((s) => s.expenseId === expense.id),
        ),
      )
    )
      throw fail('This expense is already settled.');
    const available = reserveCycles(goal, draft.contributions, input.date).at(
      -1,
    ).saved;
    if (input.amount > available || input.amount > expense.amount)
      throw fail('The draw exceeds the available reserve or expense.');
    let withdrawalId = null;
    let transferId = null;
    if (input.transferToAccountId) {
      const source = draft.accounts.find((a) => a.id === goal.linkedAccountId);
      const target = draft.accounts.find(
        (a) => a.id === input.transferToAccountId,
      );
      if (
        !input.amount ||
        !source ||
        !target ||
        !['checking', 'savings', 'cash', 'other'].includes(target.type)
      )
        throw fail(
          'A linked reserve account and liquid destination are required for a transfer.',
        );
      const transfer = await createTransaction(
        { store: { data: draft, update: async (fn) => fn(draft) }, now },
        {
          date: input.date,
          kind: 'transfer',
          accountId: source.id,
          toAccountId: target.id,
          amount: input.amount,
          ...(input.toAmount ? { toAmount: input.toAmount } : {}),
          payee: `Reserve: ${goal.name}`.slice(0, 80),
          status: 'cleared',
        },
      );
      transferId = transfer.id;
    } else if (input.toAmount !== undefined)
      throw fail('A destination amount requires a transfer destination.');
    if (input.amount > 0) {
      withdrawalId = randomUUID();
      draft.contributions.push(
        validateContribution({
          id: withdrawalId,
          goalId: id,
          cycleId: cycle.id,
          date: input.date,
          kind: 'withdrawal',
          amount: input.amount,
          currency: goal.currency,
          note: 'Reserve settlement',
          transactionId: transferId,
          createdAt: timestamp,
          updatedAt: timestamp,
        }),
      );
    }
    cycle.settlements.push({
      id: randomUUID(),
      expenseId: expense.id,
      withdrawalId,
      transferId,
      amount: input.amount,
      expenseAmount: expense.amount,
      date: input.date,
    });
    if (input.close) advance(goal, cycle, 'settled');
    goal.updatedAt = timestamp;
    validateStore(draft);
  });
  return getReserve({ store, now }, id);
}

export async function skipReserve({ store, now = () => new Date() }, id, body) {
  const input = validate(body, ACTION);
  await store.update((draft) => {
    const goal = find(draft, id);
    advance(goal, openCycle(goal, input.cycleId), 'skipped');
    goal.updatedAt = now().toISOString();
    validateStore(draft);
  });
  return getReserve({ store, now }, id);
}

export async function editReserveCycle(
  { store, now = () => new Date() },
  id,
  body,
) {
  const input = validate(body, EDIT_OPEN);
  await store.update((draft) => {
    const goal = find(draft, id);
    const cycle = openCycle(goal, input.cycleId);
    if (
      cycle.index > 0 &&
      input.dueDate <= goal.reserve.cycles[cycle.index - 1].dueDate
    )
      throw fail('Due date must follow the previous cycle.');
    if (input.dueDate >= reserveDue(goal.reserve, cycle.index + 1))
      throw fail('The open due date must precede the next cycle.');
    cycle.dueDate = input.dueDate;
    cycle.target = input.target;
    goal.updatedAt = now().toISOString();
    validateStore(draft);
  });
  return getReserve({ store, now }, id);
}

/** Allocate an already recorded refund explicitly, without creating cash activity. */
export async function correctReserve(
  { store, now = () => new Date() },
  id,
  body,
) {
  const input = validate(body, CORRECTION);
  await store.update((draft) => {
    const goal = find(draft, id);
    if (goal.archived) throw fail('Archived reserves cannot be corrected.');
    const cycle = goal.reserve.cycles.find((c) => c.id === input.cycleId);
    const refund = draft.transactions.find((t) => t.id === input.refundId);
    if (
      !cycle ||
      !refund ||
      refund.kind !== 'income' ||
      refund.status !== 'cleared' ||
      refund.currency !== goal.currency
    )
      throw fail('Choose a cleared refund income in the reserve currency.');
    const used = draft.goals
      .flatMap((g) => g.reserve?.cycles ?? [])
      .flatMap((c) => c.corrections ?? [])
      .filter((c) => c.refundId === refund.id)
      .reduce((sum, c) => sum + c.amount, 0);
    if (input.amount > refund.amount - used)
      throw fail('The correction exceeds the unallocated refund.');
    const contributionId = randomUUID();
    const timestamp = now().toISOString();
    draft.contributions.push(
      validateContribution({
        id: contributionId,
        goalId: id,
        cycleId: cycle.id,
        date: refund.date,
        kind: 'contribution',
        amount: input.amount,
        currency: goal.currency,
        note: 'Refund allocation correction',
        transactionId: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      }),
    );
    (cycle.corrections ??= []).push({
      id: randomUUID(),
      refundId: refund.id,
      contributionId,
      amount: input.amount,
    });
    validateStore(draft);
  });
  return getReserve({ store, now }, id);
}

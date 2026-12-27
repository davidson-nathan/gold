import { randomUUID } from 'node:crypto';
import {
  challengeStatus,
  goalMetrics,
  savingsSchedule,
} from '../domain/goals.js';
import {
  changeReserve,
  currentCycleId,
  initialReserve,
  RESERVE_SETTINGS,
  reserveSummary,
} from './reserves.js';
import { roundUpTotal } from '../domain/roundups.js';
import { today } from '../domain/dates.js';
import { CASH_ACCOUNT_TYPES } from '../domain/ledger.js';
import { AppError, notFound } from '../errors.js';
import {
  CONTRIBUTION_SCHEMA,
  GOAL_SCHEMA,
  validateContribution,
  validateGoal,
  validateStore,
  validateTransaction,
} from '../store/schema.js';
import { validate } from '../validation.js';

const DEFAULT_COLOR = '#c9951b';
const DEFAULT_ICON = 'target';

const CREATE_SCHEMA = Object.freeze({
  reserve: RESERVE_SETTINGS,
  name: GOAL_SCHEMA.name,
  targetAmount: GOAL_SCHEMA.targetAmount,
  currency: { ...GOAL_SCHEMA.currency, required: false },
  targetDate: GOAL_SCHEMA.targetDate,
  linkedAccountId: GOAL_SCHEMA.linkedAccountId,
  roundUpStep: GOAL_SCHEMA.roundUpStep,
  roundUpAccountId: GOAL_SCHEMA.roundUpAccountId,
  challenge: GOAL_SCHEMA.challenge,
  color: { ...GOAL_SCHEMA.color, required: false },
  icon: { ...GOAL_SCHEMA.icon, required: false },
  archived: { type: 'boolean', required: false },
});

const UPDATE_SCHEMA = Object.freeze({
  reserve: RESERVE_SETTINGS,
  name: { ...GOAL_SCHEMA.name, required: false },
  targetAmount: { ...GOAL_SCHEMA.targetAmount, required: false },
  currency: { ...GOAL_SCHEMA.currency, required: false },
  targetDate: GOAL_SCHEMA.targetDate,
  linkedAccountId: GOAL_SCHEMA.linkedAccountId,
  roundUpStep: GOAL_SCHEMA.roundUpStep,
  roundUpAccountId: GOAL_SCHEMA.roundUpAccountId,
  challenge: GOAL_SCHEMA.challenge,
  color: { ...GOAL_SCHEMA.color, required: false },
  icon: { ...GOAL_SCHEMA.icon, required: false },
  archived: { type: 'boolean', required: false },
});

const CONTRIBUTION_BODY_SCHEMA = Object.freeze({
  date: CONTRIBUTION_SCHEMA.date,
  amount: CONTRIBUTION_SCHEMA.amount,
  note: CONTRIBUTION_SCHEMA.note,
  transferFromAccountId: { type: 'uuid', required: false },
  fromAmount: { type: 'number', int: true, min: 1, required: false },
});

const WITHDRAWAL_BODY_SCHEMA = Object.freeze({
  date: CONTRIBUTION_SCHEMA.date,
  amount: CONTRIBUTION_SCHEMA.amount,
  note: CONTRIBUTION_SCHEMA.note,
  transferToAccountId: { type: 'uuid', required: false },
  toAmount: { type: 'number', int: true, min: 1, required: false },
});

const ROUND_UP_BODY_SCHEMA = Object.freeze({
  date: { ...CONTRIBUTION_SCHEMA.date, required: false },
  transferFromAccountId: { type: 'uuid', required: false },
  fromAmount: { type: 'number', int: true, min: 1, required: false },
});

function fieldError(message, field, detailMessage) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detailMessage },
  ]);
}

function findGoal(store, id) {
  const goal = (store.goals ?? []).find((item) => item.id === id);
  if (!goal) {
    throw notFound('Goal not found.');
  }
  return goal;
}

function findAccount(store, id, field) {
  const account = (store.accounts ?? []).find((item) => item.id === id);
  if (!account) {
    throw fieldError('Account is not valid.', field, 'Account does not exist.');
  }
  return account;
}

/**
 * Validates an optional linked account: it must exist and its currency must
 * equal the goal currency, so a contribution transfer never crosses a rate
 * implicitly.
 */
function checkLinkedAccount(draft, goal) {
  if (goal.linkedAccountId === null || goal.linkedAccountId === undefined) {
    return null;
  }
  const account = findAccount(draft, goal.linkedAccountId, 'linkedAccountId');
  if (goal.currency !== account.currency) {
    throw fieldError(
      'Goal is not valid.',
      'currency',
      `Expected the linked account currency (${account.currency}).`,
    );
  }
  return account;
}

function checkRoundUpAccount(draft, goal) {
  if (goal.roundUpAccountId === null || goal.roundUpAccountId === undefined) {
    return null;
  }
  const account = findAccount(draft, goal.roundUpAccountId, 'roundUpAccountId');
  if (goal.currency !== account.currency) {
    throw fieldError(
      'Goal is not valid.',
      'currency',
      `Expected the round-up account currency (${account.currency}).`,
    );
  }
  return account;
}

function goalView(data, goal, now) {
  const instant = typeof now === 'function' ? now() : now;
  const todayDate =
    typeof instant === 'string' ? instant.slice(0, 10) : today(instant);
  const contributions = data.contributions ?? [];
  const metrics = goalMetrics(goal, contributions, data.settings, todayDate);
  const recurringMonthly = (data.recurring ?? []).reduce(
    (total, rule) =>
      total +
      (rule.type === 'income' && rule.frequency === 'monthly'
        ? (rule.allocations ?? []).reduce((allocated, allocation) => {
            if (allocation.goalId !== goal.id) return allocated;
            return (
              allocated +
              (allocation.mode === 'percent'
                ? Math.floor((rule.amount * allocation.value) / 100)
                : allocation.value)
            );
          }, 0)
        : 0),
    0,
  );
  const plannedMonthly =
    data.planSettings?.goalAllocations?.find(
      (allocation) => allocation.goalId === goal.id,
    )?.amount ?? recurringMonthly;
  const schedule = savingsSchedule(
    goal,
    metrics.remaining,
    todayDate,
    plannedMonthly,
  );
  return {
    ...structuredClone(goal),
    ...metrics,
    ...schedule,
    plannedMonthly,
    challengeStatus: challengeStatus(goal, contributions, todayDate),
    ...(goal.reserve
      ? { reserveSummary: reserveSummary(data, goal, todayDate) }
      : {}),
  };
}

function assertNonnegativeGoalHistory(contributions, goalId) {
  const dailyChanges = new Map();
  for (const contribution of contributions ?? []) {
    if (contribution.goalId !== goalId) continue;
    const amount =
      contribution.kind === 'withdrawal'
        ? -contribution.amount
        : contribution.amount;
    dailyChanges.set(
      contribution.date,
      (dailyChanges.get(contribution.date) ?? 0) + amount,
    );
  }

  let balance = 0;
  for (const [date, change] of [...dailyChanges].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    balance += change;
    if (balance < 0) {
      throw new AppError(
        'IN_USE',
        409,
        'Goal history cannot have a negative saved balance.',
        [{ field: 'date', message: `The balance is negative on ${date}.` }],
      );
    }
  }
}

function queryString(value) {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function queryBoolean(value, field) {
  const text = queryString(value);
  if (text === undefined) {
    return undefined;
  }
  if (text === 'true' || text === '1') {
    return true;
  }
  if (text === 'false' || text === '0') {
    return false;
  }
  throw fieldError('Query is not valid.', field, 'Expected true or false.');
}

/**
 * Lists goals with their computed figures. The optional `archived` query flag
 * filters by the archived state (`true` or `false`); without it every goal is
 * returned.
 */
export function listGoals({ store, now = () => new Date() }, query = {}) {
  const archived = queryBoolean(query.archived, 'archived');
  const data = store.data;
  const items = (data.goals ?? [])
    .filter((goal) => archived === undefined || goal.archived === archived)
    .map((goal) => goalView(data, goal, now));
  return { items };
}

/** Returns one goal with its computed figures. */
export function getGoal({ store, now = () => new Date() }, id) {
  return goalView(store.data, findGoal(store.data, id), now);
}

/**
 * Creates a goal. `currency` defaults to the base currency and is stored;
 * `archived` starts false unless it is passed explicitly. A linked account
 * must exist and share the goal currency.
 */
export async function createGoal({ store, now = () => new Date() }, body) {
  const input = validate(body ?? {}, CREATE_SCHEMA);
  const timestamp = now().toISOString();
  let created;

  await store.update((draft) => {
    const goal = {
      id: randomUUID(),
      name: input.name,
      targetAmount: input.targetAmount,
      ...(input.reserve
        ? { reserve: initialReserve(input.reserve, input.targetAmount) }
        : {}),
      currency: input.currency ?? draft.settings.currency,
      targetDate: input.targetDate ?? null,
      linkedAccountId: input.linkedAccountId ?? null,
      roundUpStep: input.roundUpStep ?? null,
      roundUpAccountId: input.roundUpAccountId ?? null,
      challenge: input.challenge ?? null,
      color: input.color ?? DEFAULT_COLOR,
      icon: input.icon ?? DEFAULT_ICON,
      archived: input.archived ?? false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    checkLinkedAccount(draft, goal);
    checkRoundUpAccount(draft, goal);
    created = validateGoal(goal);
    draft.goals.push(structuredClone(created));
    validateStore(draft);
  });

  return goalView(store.data, created, now);
}

/**
 * Updates a goal. Every field is optional; `archived` toggles the archive
 * state. A new linked account or currency is validated against the draft, so
 * a goal whose currency differs from its linked account is rejected.
 */
export async function updateGoal({ store, now = () => new Date() }, id, body) {
  const changes = validate(body ?? {}, UPDATE_SCHEMA);
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    const index = (draft.goals ?? []).findIndex((item) => item.id === id);
    if (index === -1) {
      throw notFound('Goal not found.');
    }
    const next = {
      ...structuredClone(draft.goals[index]),
      ...changes,
      updatedAt: timestamp,
    };
    if (changes.reserve !== undefined) {
      changeReserve(next, changes.reserve);
      if (!draft.goals[index].reserve && next.reserve) {
        for (const contribution of draft.contributions.filter(
          (c) => c.goalId === id,
        ))
          contribution.cycleId = currentCycleId(next);
      }
    }
    if (
      draft.goals[index].reserve &&
      next.currency !== draft.goals[index].currency &&
      (draft.contributions.some((c) => c.goalId === id) ||
        draft.goals[index].reserve.cycles.length > 1 ||
        draft.goals[index].reserve.cycles[0].settlements.length)
    ) {
      throw new AppError(
        'CONFLICT',
        409,
        'Reserve currency cannot change after activity exists.',
      );
    }
    checkLinkedAccount(draft, next);
    checkRoundUpAccount(draft, next);
    updated = validateGoal(next);
    draft.goals[index] = structuredClone(updated);
    validateStore(draft);
  });

  return goalView(store.data, updated, now);
}

/**
 * Deletes a goal and cascades: its contributions go, each linked transfer
 * transaction is deleted (clearing the link on any surviving contribution),
 * and every income allocation that pointed at the goal keeps its bucket with
 * `goalId` set to null. The draft must pass `validateStore` before it commits.
 */
export async function deleteGoal({ store }, id) {
  await store.update((draft) => {
    const index = (draft.goals ?? []).findIndex((item) => item.id === id);
    if (index === -1) {
      throw notFound('Goal not found.');
    }

    const transferIds = new Set(
      (draft.contributions ?? [])
        .filter(
          (contribution) =>
            contribution.goalId === id && contribution.transactionId,
        )
        .map((contribution) => contribution.transactionId),
    );
    if (transferIds.size > 0) {
      draft.transactions = (draft.transactions ?? []).filter(
        (transaction) => !transferIds.has(transaction.id),
      );
      for (const contribution of draft.contributions ?? []) {
        if (transferIds.has(contribution.transactionId)) {
          contribution.transactionId = null;
        }
      }
    }

    draft.contributions = (draft.contributions ?? []).filter(
      (contribution) => contribution.goalId !== id,
    );
    for (const rule of draft.recurring ?? []) {
      for (const allocation of rule.allocations ?? []) {
        if (allocation.goalId === id) {
          allocation.goalId = null;
        }
      }
    }
    draft.goals.splice(index, 1);
    draft.planSettings.goalPriority = draft.planSettings.goalPriority.filter(
      (goalId) => goalId !== id,
    );
    if (draft.planSettings.goalAllocations) {
      draft.planSettings.goalAllocations =
        draft.planSettings.goalAllocations.filter(
          (allocation) => allocation.goalId !== id,
        );
    }
    validateStore(draft);
  });
}

/**
 * Lists the contributions of one goal, newest first by date and creation time.
 * An unknown goal is a 404.
 */
export function listContributions({ store }, goalId) {
  findGoal(store.data, goalId);
  const items = (store.data.contributions ?? [])
    .filter((contribution) => contribution.goalId === goalId)
    .sort((left, right) => {
      if (left.date !== right.date) {
        return left.date < right.date ? 1 : -1;
      }
      if ((left.createdAt ?? '') !== (right.createdAt ?? '')) {
        return (left.createdAt ?? '') < (right.createdAt ?? '') ? 1 : -1;
      }
      return left.id < right.id ? 1 : left.id > right.id ? -1 : 0;
    })
    .map((contribution) => ({
      ...structuredClone(contribution),
      kind: contribution.kind ?? 'contribution',
    }));
  return { items };
}

/**
 * Records a contribution against a goal and, when a source account is given,
 * the matching transfer into the goal's linked account.
 *
 * `amount` is always in the goal currency (the destination leg). A source
 * account in another currency requires an explicit `fromAmount` (the source
 * leg); the transfer then stores `amount = fromAmount` and
 * `toAmount = contribution.amount`, so no exchange rate is assumed. A goal
 * without a linked account rejects a source account, and an archived goal
 * rejects every contribution with 409.
 */
export async function addContribution(
  { store, now = () => new Date() },
  goalId,
  body,
) {
  const input = validate(body ?? {}, CONTRIBUTION_BODY_SCHEMA);
  if (input.note === 'round-up') {
    throw fieldError(
      'Contribution is not valid.',
      'note',
      'The note is reserved for round-up contributions.',
    );
  }
  const timestamp = now().toISOString();
  let created;

  await store.update((draft) => {
    created = writeContribution(draft, goalId, input, timestamp);
  });

  return structuredClone(created);
}

export async function addWithdrawal(
  { store, now = () => new Date() },
  goalId,
  body,
) {
  const input = validate(body ?? {}, WITHDRAWAL_BODY_SCHEMA);
  if (input.toAmount !== undefined && !input.transferToAccountId) {
    throw fieldError(
      'Withdrawal is not valid.',
      'toAmount',
      'A destination amount requires a destination account.',
    );
  }
  const timestamp = now().toISOString();
  let created;

  await store.update((draft) => {
    const goal = findGoal(draft, goalId);
    if (goal.archived) {
      throw new AppError('IN_USE', 409, 'Goal is archived.', [
        { field: 'id', message: 'An archived goal accepts no withdrawals.' },
      ]);
    }

    let transfer = null;
    if (input.transferToAccountId) {
      if (!goal.linkedAccountId) {
        throw fieldError(
          'Withdrawal is not valid.',
          'transferToAccountId',
          'The goal has no linked account to transfer from.',
        );
      }
      const source = findAccount(
        draft,
        goal.linkedAccountId,
        'linkedAccountId',
      );
      const destination = findAccount(
        draft,
        input.transferToAccountId,
        'transferToAccountId',
      );
      if (!CASH_ACCOUNT_TYPES.has(destination.type)) {
        throw fieldError(
          'Withdrawal is not valid.',
          'destinationAccountId',
          'The destination must be a liquid account.',
        );
      }
      let destinationAmount;
      if (source.currency === destination.currency) {
        if (input.toAmount !== undefined && input.toAmount !== input.amount) {
          throw fieldError(
            'Withdrawal is not valid.',
            'toAmount',
            'A same-currency transfer must move the same amount on both legs.',
          );
        }
        destinationAmount = input.amount;
      } else {
        if (input.toAmount === undefined) {
          throw fieldError(
            'Withdrawal is not valid.',
            'toAmount',
            'A destination amount is required when the account currencies differ.',
          );
        }
        destinationAmount = input.toAmount;
      }
      transfer = validateTransaction({
        id: randomUUID(),
        date: input.date,
        kind: 'transfer',
        amount: input.amount,
        currency: source.currency,
        accountId: source.id,
        toAccountId: destination.id,
        toAmount: destinationAmount,
        toCurrency: destination.currency,
        categoryId: null,
        payee: `Goal: ${goal.name}`.slice(0, 80),
        note: input.note ?? null,
        status: 'cleared',
        recurringId: null,
        tags: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      draft.transactions.push(structuredClone(transfer));
    }

    created = validateContribution({
      id: randomUUID(),
      goalId,
      date: input.date,
      kind: 'withdrawal',
      ...(goal.reserve ? { cycleId: currentCycleId(goal) } : {}),
      amount: input.amount,
      currency: goal.currency,
      note: input.note ?? null,
      transactionId: transfer?.id ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    draft.contributions.push(structuredClone(created));
    assertNonnegativeGoalHistory(draft.contributions, goalId);
    validateStore(draft);
  });

  return structuredClone(created);
}

function writeContribution(draft, goalId, input, timestamp) {
  const goal = findGoal(draft, goalId);
  if (goal.archived) {
    throw new AppError('IN_USE', 409, 'Goal is archived.', [
      { field: 'id', message: 'An archived goal accepts no contributions.' },
    ]);
  }

  if (input.fromAmount !== undefined && !input.transferFromAccountId) {
    throw fieldError(
      'Contribution is not valid.',
      'fromAmount',
      'A source amount requires a source account.',
    );
  }

  let transfer = null;
  if (input.transferFromAccountId) {
    if (!goal.linkedAccountId) {
      throw fieldError(
        'Contribution is not valid.',
        'transferFromAccountId',
        'The goal has no linked account to transfer into.',
      );
    }
    const source = findAccount(
      draft,
      input.transferFromAccountId,
      'transferFromAccountId',
    );
    const destination = findAccount(
      draft,
      goal.linkedAccountId,
      'linkedAccountId',
    );

    let sourceAmount;
    if (source.currency === destination.currency) {
      if (input.fromAmount !== undefined && input.fromAmount !== input.amount) {
        throw fieldError(
          'Contribution is not valid.',
          'fromAmount',
          'A same-currency transfer must move the same amount on both legs.',
        );
      }
      sourceAmount = input.amount;
    } else {
      if (input.fromAmount === undefined) {
        throw fieldError(
          'Contribution is not valid.',
          'fromAmount',
          'A source amount is required when the account currencies differ.',
        );
      }
      sourceAmount = input.fromAmount;
    }

    transfer = validateTransaction({
      id: randomUUID(),
      date: input.date,
      kind: 'transfer',
      amount: sourceAmount,
      currency: source.currency,
      accountId: source.id,
      toAccountId: destination.id,
      toAmount: input.amount,
      toCurrency: destination.currency,
      categoryId: null,
      payee: `Goal: ${goal.name}`.slice(0, 80),
      note: input.note ?? null,
      status: 'cleared',
      recurringId: null,
      tags: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    draft.transactions.push(structuredClone(transfer));
  }

  const created = validateContribution({
    id: randomUUID(),
    goalId,
    date: input.date,
    kind: 'contribution',
    ...(goal.reserve ? { cycleId: currentCycleId(goal) } : {}),
    amount: input.amount,
    currency: goal.currency,
    note: input.note ?? null,
    transactionId: transfer ? transfer.id : null,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  draft.contributions.push(structuredClone(created));
  validateStore(draft);
  return created;
}

function roundUpUnavailable() {
  throw new AppError(
    'IN_USE',
    409,
    'Round-ups are not enabled for this goal.',
    [{ field: 'roundUpStep', message: 'The goal has no round-up step.' }],
  );
}

export function getRoundUp({ store, now = () => new Date() }, goalId) {
  const data = store.data;
  const goal = findGoal(data, goalId);
  if (goal.roundUpStep === null || goal.roundUpStep === undefined) {
    roundUpUnavailable();
  }
  return roundUpTotal(data, goal, today(now()));
}

export async function applyRoundUp(
  { store, now = () => new Date() },
  goalId,
  body,
) {
  const input = validate(body ?? {}, ROUND_UP_BODY_SCHEMA);
  const todayDate = today(now());
  const date = input.date ?? todayDate;
  const timestamp = now().toISOString();
  let created;

  await store.update((draft) => {
    const goal = findGoal(draft, goalId);
    if (goal.roundUpStep === null || goal.roundUpStep === undefined) {
      roundUpUnavailable();
    }
    if (goal.archived) {
      throw new AppError('IN_USE', 409, 'Goal is archived.', [
        { field: 'id', message: 'An archived goal accepts no contributions.' },
      ]);
    }
    const total = roundUpTotal(draft, goal, date);
    if (date > todayDate || (total.since !== null && date < total.since)) {
      throw fieldError(
        'Round-up is not valid.',
        'date',
        'The date must be on or after the latest round-up and no later than today.',
      );
    }
    if (total.amount === 0) {
      throw new AppError(
        'IN_USE',
        409,
        'There is no round-up amount to apply.',
        [{ field: 'amount', message: 'The round-up total is zero.' }],
      );
    }
    created = writeContribution(
      draft,
      goalId,
      { ...input, date, amount: total.amount, note: 'round-up' },
      timestamp,
    );
  });

  return structuredClone(created);
}

/**
 * Deletes a contribution and, when it recorded a transfer, that transfer
 * transaction too, clearing the link on any other contribution that pointed
 * at it.
 */
export async function deleteContribution({ store }, id) {
  await store.update((draft) => {
    const contribution = (draft.contributions ?? []).find(
      (item) => item.id === id,
    );
    if (!contribution) {
      throw notFound('Contribution not found.');
    }

    const remaining = (draft.contributions ?? []).filter(
      (item) => item.id !== id,
    );
    assertNonnegativeGoalHistory(remaining, contribution.goalId);

    if (contribution.transactionId) {
      const transactionId = contribution.transactionId;
      draft.transactions = (draft.transactions ?? []).filter(
        (transaction) => transaction.id !== transactionId,
      );
      for (const other of draft.contributions ?? []) {
        if (other.transactionId === transactionId) {
          other.transactionId = null;
        }
      }
    }

    draft.contributions = remaining;
    validateStore(draft);
  });
}

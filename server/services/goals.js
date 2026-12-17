import { randomUUID } from 'node:crypto';
import { goalMetrics } from '../domain/goals.js';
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
  name: GOAL_SCHEMA.name,
  targetAmount: GOAL_SCHEMA.targetAmount,
  currency: { ...GOAL_SCHEMA.currency, required: false },
  targetDate: GOAL_SCHEMA.targetDate,
  linkedAccountId: GOAL_SCHEMA.linkedAccountId,
  color: { ...GOAL_SCHEMA.color, required: false },
  icon: { ...GOAL_SCHEMA.icon, required: false },
  archived: { type: 'boolean', required: false },
});

const UPDATE_SCHEMA = Object.freeze({
  name: { ...GOAL_SCHEMA.name, required: false },
  targetAmount: { ...GOAL_SCHEMA.targetAmount, required: false },
  currency: { ...GOAL_SCHEMA.currency, required: false },
  targetDate: GOAL_SCHEMA.targetDate,
  linkedAccountId: GOAL_SCHEMA.linkedAccountId,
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

function goalView(data, goal, now) {
  return {
    ...structuredClone(goal),
    ...goalMetrics(goal, data.contributions ?? [], data.settings, now),
  };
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
      currency: input.currency ?? draft.settings.currency,
      targetDate: input.targetDate ?? null,
      linkedAccountId: input.linkedAccountId ?? null,
      color: input.color ?? DEFAULT_COLOR,
      icon: input.icon ?? DEFAULT_ICON,
      archived: input.archived ?? false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    checkLinkedAccount(draft, goal);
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
    checkLinkedAccount(draft, next);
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
    .map((contribution) => structuredClone(contribution));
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
  const timestamp = now().toISOString();
  let created;

  await store.update((draft) => {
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
        if (
          input.fromAmount !== undefined &&
          input.fromAmount !== input.amount
        ) {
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

    created = validateContribution({
      id: randomUUID(),
      goalId,
      date: input.date,
      amount: input.amount,
      currency: goal.currency,
      note: input.note ?? null,
      transactionId: transfer ? transfer.id : null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    draft.contributions.push(structuredClone(created));
    validateStore(draft);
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

    draft.contributions = (draft.contributions ?? []).filter(
      (item) => item.id !== id,
    );
    validateStore(draft);
  });
}

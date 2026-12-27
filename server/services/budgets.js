import { randomUUID } from 'node:crypto';
import { evaluateBudgets } from '../domain/budgets.js';
import { addMonths, monthOf, today } from '../domain/dates.js';
import { AppError, notFound } from '../errors.js';
import { validateBudget, validateStore } from '../store/schema.js';
import { isValidMonth, validate } from '../validation.js';

const ITEM_SCHEMA = Object.freeze({
  scopeType: {
    type: 'string',
    required: true,
    enum: ['category', 'group', 'total'],
  },
  scopeId: { type: 'string', maxLength: 60, nullable: true },
  amount: {
    type: 'number',
    required: true,
    int: true,
    min: 0,
    check: (value) => !Number.isInteger(value) || Number.isSafeInteger(value),
  },
  currency: { type: 'currency' },
});

const REPLACE_SCHEMA = Object.freeze({
  items: {
    type: 'array',
    required: true,
    items: { type: 'object', required: true, schema: ITEM_SCHEMA },
  },
});

const MOVE_SCOPE_SCHEMA = Object.freeze({
  scopeType: {
    type: 'string',
    required: true,
    enum: ['category', 'group', 'total'],
  },
  scopeId: { type: 'string', maxLength: 60, nullable: true },
});

const MOVE_SCHEMA = Object.freeze({
  from: { type: 'object', required: true, schema: MOVE_SCOPE_SCHEMA },
  to: { type: 'object', required: true, schema: MOVE_SCOPE_SCHEMA },
  amount: { type: 'number', required: true, int: true, min: 1 },
});

function fieldError(message, field, detail) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detail },
  ]);
}

function monthError(value) {
  return fieldError(
    'Month is not valid.',
    'month',
    `Invalid month: ${String(value)}. Expected YYYY-MM.`,
  );
}

function requireMonth(value) {
  if (!isValidMonth(value)) {
    throw monthError(value);
  }
  return value;
}

function queryString(value) {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function queryMonth(query, now) {
  const text = queryString(query?.month);
  if (text === undefined) {
    return monthOf(today(now()));
  }
  return requireMonth(text);
}

/**
 * Validates one requested budget against the draft store and builds the stored
 * record. Category scopes must name an existing expense category, group scopes
 * an existing group and total scopes carry no id. A repeated scope in the same
 * request is rejected.
 */
function buildBudget(draft, item, index, context) {
  const path = `items[${index}].scopeId`;
  const scopeId = item.scopeId ?? null;

  if (item.scopeType === 'total') {
    if (scopeId !== null) {
      throw fieldError(
        'Budget is not valid.',
        path,
        'A total budget must not carry a scope id.',
      );
    }
  } else {
    if (!scopeId) {
      throw fieldError(
        'Budget is not valid.',
        path,
        'Field is required for a category or group budget.',
      );
    }
    if (item.scopeType === 'category') {
      const category = (draft.categories ?? []).find(
        (entry) => entry.id === scopeId,
      );
      if (!category) {
        throw fieldError(
          'Budget is not valid.',
          path,
          'Category does not exist.',
        );
      }
      if (category.kind !== 'expense') {
        throw fieldError(
          'Budget is not valid.',
          path,
          'A category budget requires an expense category.',
        );
      }
    } else if (
      !(draft.categories ?? []).some((entry) => entry.group === scopeId)
    ) {
      throw fieldError(
        'Budget is not valid.',
        path,
        'Category group does not exist.',
      );
    }
  }

  const key = `${item.scopeType}|${scopeId ?? ''}`;
  if (context.seen.has(key)) {
    throw fieldError(
      'Budget is not valid.',
      path,
      'A budget already exists for this month and scope.',
    );
  }
  context.seen.add(key);

  return validateBudget({
    id: randomUUID(),
    month: context.month,
    scopeType: item.scopeType,
    scopeId,
    amount: item.amount,
    currency: item.currency ?? context.baseCurrency,
    createdAt: context.timestamp,
    updatedAt: context.timestamp,
  });
}

/**
 * Lists the budgets of a month with their computed figures. `month` defaults
 * to the current month and an invalid month is a 400.
 */
export function listBudgets({ store, now = () => new Date() }, query = {}) {
  const month = queryMonth(query, now);
  return evaluateBudgets(store.data, month, store.data.settings, now);
}

/**
 * Replaces the whole budget set of a month. The body is
 * `{ items: [{ scopeType, scopeId?, amount, currency? }] }`; `currency`
 * defaults to the base currency and scopes missing from the new set are
 * removed. Everything happens inside one store update: the records are built,
 * the draft is validated and only then committed, so a rejected request leaves
 * the stored set unchanged.
 */
export async function replaceBudgets(
  { store, now = () => new Date() },
  month,
  body,
) {
  const targetMonth = requireMonth(month);
  const input = validate(body ?? {}, REPLACE_SCHEMA);
  const timestamp = now().toISOString();

  await store.update((draft) => {
    const context = {
      month: targetMonth,
      baseCurrency: draft.settings.currency,
      timestamp,
      seen: new Set(),
    };
    const records = input.items.map((item, index) =>
      buildBudget(draft, item, index, context),
    );
    draft.budgets = [
      ...(draft.budgets ?? []).filter((budget) => budget.month !== targetMonth),
      ...records,
    ];
    validateStore(draft);
  });

  return listBudgets({ store, now }, { month: targetMonth });
}

/**
 * Moves a positive amount between two budgets in the same month and currency.
 * Both adjustments are committed together after the complete store is validated.
 */
export async function moveBudgetAmount(
  { store, now = () => new Date() },
  month,
  body,
) {
  const targetMonth = requireMonth(month);
  const input = validate(body ?? {}, MOVE_SCHEMA);
  const timestamp = now().toISOString();

  await store.update((draft) => {
    const findBudget = (scope) =>
      (draft.budgets ?? []).find(
        (budget) =>
          budget.month === targetMonth &&
          budget.scopeType === scope.scopeType &&
          (budget.scopeId ?? null) === (scope.scopeId ?? null),
      );
    const from = findBudget(input.from);
    const to = findBudget(input.to);

    if (!from || !to) {
      throw notFound('Budget scope does not exist for this month.');
    }
    if (
      from.scopeType === to.scopeType &&
      (from.scopeId ?? null) === (to.scopeId ?? null)
    ) {
      throw fieldError(
        'Budget move is not valid.',
        'to',
        'Source and destination budgets must be different.',
      );
    }
    if (from.currency !== to.currency) {
      throw fieldError(
        'Budget move is not valid.',
        'to',
        'Budgets must use the same currency.',
      );
    }
    if (input.amount >= from.amount) {
      throw fieldError(
        'Budget move is not valid.',
        'amount',
        'The source budget must retain at least one minor unit.',
      );
    }

    from.amount -= input.amount;
    from.updatedAt = timestamp;
    to.amount += input.amount;
    to.updatedAt = timestamp;
    validateStore(draft);
  });

  return listBudgets({ store, now }, { month: targetMonth });
}

/**
 * Replaces a month's budget set with a copy of the previous month's budgets,
 * keeping the scope, amount and currency of each. A previous month without
 * budgets is a 422 UNPROCESSABLE. The copy runs inside one validated store
 * update.
 */
export async function copyPreviousBudgets(
  { store, now = () => new Date() },
  month,
) {
  const targetMonth = requireMonth(month);
  const previousMonth = monthOf(addMonths(`${targetMonth}-01`, -1));
  const timestamp = now().toISOString();

  await store.update((draft) => {
    const previous = (draft.budgets ?? []).filter(
      (budget) => budget.month === previousMonth,
    );
    if (previous.length === 0) {
      throw new AppError(
        'UNPROCESSABLE',
        422,
        `No budgets exist for ${previousMonth}.`,
        [{ field: 'month', message: 'The previous month has no budgets.' }],
      );
    }

    const records = previous.map((budget) =>
      validateBudget({
        id: randomUUID(),
        month: targetMonth,
        scopeType: budget.scopeType,
        scopeId: budget.scopeId ?? null,
        amount: budget.amount,
        currency: budget.currency,
        createdAt: timestamp,
        updatedAt: timestamp,
      }),
    );
    draft.budgets = [
      ...(draft.budgets ?? []).filter((budget) => budget.month !== targetMonth),
      ...records,
    ];
    validateStore(draft);
  });

  return listBudgets({ store, now }, { month: targetMonth });
}

/** Apply one reviewed budget amount using the same store validation as budget edits. */
export async function updateBudgetAmount(
  { store, now = () => new Date(), guard },
  id,
  amount,
) {
  await store.update((draft) => {
    if (guard) guard(draft);
    const budget = draft.budgets.find((b) => b.id === id);
    if (!budget)
      throw fieldError('Budget not found.', 'id', 'Budget does not exist.');
    budget.amount = amount;
    budget.updatedAt = now().toISOString();
    validateBudget(budget);
    validateStore(draft);
  });
}

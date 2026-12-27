import { monthlyPlan } from '../domain/monthly-plan.js';
import { AppError } from '../errors.js';
import { PLAN_SETTINGS_SCHEMA, validateStore } from '../store/schema.js';
import { validate } from '../validation.js';

const settingsSchema = Object.fromEntries(
  Object.entries(PLAN_SETTINGS_SCHEMA)
    .filter(([key]) => key !== 'id')
    .map(([key, rule]) => [key, { ...rule, required: false }]),
);
const previewSchema = {
  ...settingsSchema,
  spendingLimit: { type: 'number', int: true, min: 0 },
  debtPayment: {
    type: 'object',
    schema: {
      accountId: { type: 'uuid', required: true },
      amount: { type: 'number', int: true, min: 0, required: true },
    },
  },
  savingsPayment: {
    type: 'object',
    schema: {
      goalId: { type: 'uuid', required: true },
      amount: { type: 'number', int: true, min: 0, required: true },
    },
  },
};

function previewSettings(data, body = {}) {
  const { spendingLimit, debtPayment, savingsPayment, ...changes } = validate(
    body,
    previewSchema,
  );
  if (
    debtPayment &&
    !data.accounts.some(
      (a) =>
        a.id === debtPayment.accountId && ['credit', 'loan'].includes(a.type),
    )
  ) {
    throw new AppError('VALIDATION_ERROR', 400, 'Select a debt account.');
  }
  if (
    savingsPayment &&
    !data.goals.some((g) => g.id === savingsPayment.goalId && !g.archived)
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      'Select an active savings goal.',
    );
  }
  const settings = { ...data.planSettings, ...changes };
  validateStore({ ...data, planSettings: settings });
  return { settings, spendingLimit, debtPayment, savingsPayment };
}

export function previewMonthlyPlan(
  { store, now = () => new Date() },
  body = {},
) {
  const data = store.data;
  const { settings, spendingLimit, debtPayment, savingsPayment } =
    previewSettings(data, body);
  return monthlyPlan(data, settings, now, {
    spendingLimit,
    debtPayment,
    savingsPayment,
  });
}

export function previewPlanChange({ store, now = () => new Date() }, body) {
  const input = validate(body ?? {}, {
    kind: {
      type: 'string',
      required: true,
      enum: ['spending-limit', 'savings', 'debt'],
    },
    amount: { type: 'number', required: true, int: true, min: 0 },
    goalId: { type: 'uuid' },
    accountId: { type: 'uuid' },
  });
  const data = store.data;
  const settings = structuredClone(data.planSettings);
  const overrides = {};
  if (input.kind === 'spending-limit') overrides.spendingLimit = input.amount;
  if (input.kind === 'savings') {
    if (!(data.goals ?? []).some((g) => g.id === input.goalId && !g.archived)) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'Select an active savings goal.',
      );
    }
    overrides.savingsPayment = { goalId: input.goalId, amount: input.amount };
  }
  if (input.kind === 'debt') {
    if (
      !(data.accounts ?? []).some(
        (a) => a.id === input.accountId && ['credit', 'loan'].includes(a.type),
      )
    ) {
      throw new AppError('VALIDATION_ERROR', 400, 'Select a debt account.');
    }
    overrides.debtPayment = {
      accountId: input.accountId,
      amount: input.amount,
    };
  }
  return {
    before: monthlyPlan(data, data.planSettings, now),
    after: monthlyPlan(data, settings, now, overrides),
  };
}

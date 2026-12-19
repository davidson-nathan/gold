import {
  projectedBudgets,
  projectedExpenses,
  projectedLiquidBalance,
} from '../domain/forecast.js';
import { monthOf, today as todayOf } from '../domain/dates.js';
import { AppError } from '../errors.js';
import { isValidMonth, validate } from '../validation.js';

const WHAT_IF_SCHEMA = Object.freeze({
  amount: { type: 'number', required: true, int: true, min: 1 },
  currency: { type: 'string', required: true, enum: ['USD', 'BRL'] },
  accountId: { type: 'uuid', required: true },
  categoryId: { type: 'uuid', required: true },
  date: { type: 'date', required: true },
});

function fieldError(message, field, detail) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detail },
  ]);
}

function resolveMonth(query, now) {
  const value = Array.isArray(query?.month) ? query.month[0] : query?.month;
  if (value === undefined || value === '') {
    return monthOf(todayOf(now()));
  }
  if (!isValidMonth(value)) {
    throw fieldError(
      'Month is not valid.',
      'month',
      `Invalid month: ${String(value)}. Expected YYYY-MM.`,
    );
  }
  return value;
}

function forecastFor(store, month, settings, now, hypothetical = null) {
  return {
    month,
    currency: settings.currency,
    expenses: projectedExpenses(store, month, settings, now, hypothetical),
    liquid: projectedLiquidBalance(store, month, settings, now, hypothetical),
    budgets: projectedBudgets(store, month, settings, now, hypothetical),
  };
}

/** Returns deterministic month-end projections from the current store snapshot. */
export function getForecast({ store, now = () => new Date() }, query = {}) {
  const month = resolveMonth(query, now);
  const data = store.data;
  return forecastFor(data, month, data.settings, now);
}

/** Computes a hypothetical expense without modifying the store. */
export function whatIf({ store, now = () => new Date() }, query = {}, body) {
  const month = resolveMonth(query, now);
  const input = validate(body ?? {}, WHAT_IF_SCHEMA);
  const data = store.data;
  const account = (data.accounts ?? []).find(
    (item) => item.id === input.accountId,
  );
  if (!account) {
    throw fieldError(
      'Account is not valid.',
      'accountId',
      'Account does not exist.',
    );
  }
  if (account.currency !== input.currency) {
    throw fieldError(
      'Currency is not valid.',
      'currency',
      'Currency must match the account currency.',
    );
  }
  const category = (data.categories ?? []).find(
    (item) => item.id === input.categoryId,
  );
  if (!category || category.kind !== 'expense') {
    throw fieldError(
      'Category is not valid.',
      'categoryId',
      category ? 'Expected an expense category.' : 'Category does not exist.',
    );
  }
  if (input.date.slice(0, 7) !== month) {
    throw fieldError(
      'Date is not valid for the requested month.',
      'date',
      'Date must fall inside the requested month.',
    );
  }

  const before = forecastFor(data, month, data.settings, now);
  const after = forecastFor(data, month, data.settings, now, input);
  return { before, after };
}

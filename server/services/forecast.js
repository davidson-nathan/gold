import {
  projectedBudgets,
  projectedExpenses,
  projectedLiquidBalance,
} from '../domain/forecast.js';
import { monthOf, monthRange, today as todayOf } from '../domain/dates.js';
import { reserveOccurrences } from '../domain/reserves.js';
import { balanceForecast } from '../domain/balance-forecast.js';
import { AppError } from '../errors.js';
import { isValidMonth, isValidUuid, validate } from '../validation.js';

const WHAT_IF_SCHEMA = Object.freeze({
  amount: { type: 'number', required: true, int: true, min: 1 },
  currency: { type: 'string', required: true, enum: ['USD', 'BRL', 'JPY'] },
  accountId: { type: 'uuid', required: true },
  categoryId: { type: 'uuid', required: true },
  date: { type: 'date', required: true },
});
const BALANCE_WHAT_IF_SCHEMA = Object.freeze({
  kind: { type: 'string', required: true, enum: ['expense', 'income'] },
  amount: { type: 'number', required: true, int: true, min: 1 },
  currency: { type: 'string', required: true, enum: ['USD', 'BRL', 'JPY'] },
  accountId: { type: 'uuid', required: true },
  date: { type: 'date', required: true },
  repeat: { type: 'string', required: true, enum: ['once', 'monthly'] },
});

const DEFAULT_BALANCE_DAYS = 90;
const MAX_BALANCE_DAYS = 366;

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

function queryString(value) {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function balanceDays(query) {
  const text = queryString(query?.days);
  if (text === undefined) {
    return DEFAULT_BALANCE_DAYS;
  }
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw fieldError('Query is not valid.', 'days', 'Expected an integer.');
  }
  return Math.min(MAX_BALANCE_DAYS, Math.max(1, Number(text)));
}

function balanceForecastFor(
  data,
  now,
  days,
  accountId = null,
  hypothetical = null,
) {
  return balanceForecast(data, {
    days,
    accountId,
    settings: data.settings,
    now,
    hypothetical,
  });
}

function resolveBalanceAccount(data, accountId) {
  if (!isValidUuid(accountId)) {
    throw fieldError(
      'Account is not valid.',
      'accountId',
      'Expected a valid UUID v4.',
    );
  }
  const account = (data.accounts ?? []).find((item) => item.id === accountId);
  if (!account) {
    throw fieldError(
      'Account is not valid.',
      'accountId',
      'Account does not exist.',
    );
  }
  return account;
}

function forecastFor(store, month, settings, now, hypothetical = null) {
  return {
    month,
    currency: settings.currency,
    reserves: reserveOccurrences(
      store,
      monthRange(month).start,
      monthRange(month).end,
      { includeLinked: true },
    ),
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

/** Returns daily account and liquid balance projections from a store snapshot. */
export function getBalanceForecast(
  { store, now = () => new Date() },
  query = {},
) {
  const days = balanceDays(query);
  const data = store.data;
  const accountId = Array.isArray(query.accountId)
    ? query.accountId[0]
    : query.accountId;
  if (accountId !== undefined) {
    resolveBalanceAccount(data, accountId);
  }
  return balanceForecastFor(
    data,
    now,
    days,
    accountId === undefined ? null : accountId,
  );
}

/** Projects one-off or monthly hypothetical income and expenses without writes. */
export function balanceWhatIf(
  { store, now = () => new Date() },
  query = {},
  body,
) {
  const days = balanceDays(query);
  const input = validate(body ?? {}, BALANCE_WHAT_IF_SCHEMA);
  const data = store.data;
  const account = resolveBalanceAccount(data, input.accountId);
  if (account.currency !== input.currency) {
    throw fieldError(
      'Currency is not valid.',
      'currency',
      'Currency must match the account currency.',
    );
  }

  const before = balanceForecastFor(data, now, days);
  if (input.date < before.from || input.date > before.to) {
    throw fieldError(
      'Date is not valid for the requested forecast.',
      'date',
      'Date must be between today and the forecast end.',
    );
  }

  const after = balanceForecastFor(data, now, days, null, [input]);
  return { before, after };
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

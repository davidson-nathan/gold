import { monthOf, monthRange, today } from '../domain/dates.js';
import { healthScore } from '../domain/health.js';
import { runInsightRules } from '../domain/insights.js';
import {
  cashFlowReport,
  incomeReport,
  netWorthHistory,
  spendingReport,
  spendingTrendReport,
} from '../domain/reports.js';
import { performanceReport } from '../domain/performance.js';
import { AppError } from '../errors.js';
import { isValidDate, isValidUuid } from '../validation.js';

const DEFAULT_MONTHS = 12;
const MIN_MONTHS = 1;
const MAX_MONTHS = 60;
const DEFAULT_TOP = 6;
const MIN_TOP = 1;
const MAX_TOP = 20;
const GROUPS = new Set(['category', 'group']);

function fieldError(message, field, detail) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detail },
  ]);
}

function queryString(value) {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

/** Parses an integer query parameter and clamps it to the given range. */
function boundedInteger(value, field, fallback, min, max) {
  const text = queryString(value);
  if (text === undefined) {
    return fallback;
  }
  if (!/^-?\d+$/.test(text)) {
    throw fieldError('Query is not valid.', field, 'Expected an integer.');
  }
  const parsed = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(parsed)) {
    throw fieldError('Query is not valid.', field, 'Expected an integer.');
  }
  return Math.min(max, Math.max(min, parsed));
}

function parseDate(value, field) {
  const text = queryString(value);
  if (text === undefined) {
    return undefined;
  }
  if (!isValidDate(text)) {
    throw fieldError(
      'Date is not valid.',
      field,
      `Invalid date: ${text}. Expected YYYY-MM-DD.`,
    );
  }
  return text;
}

function parseGroupBy(value) {
  const text = queryString(value);
  if (text === undefined) {
    return 'category';
  }
  if (!GROUPS.has(text)) {
    throw fieldError(
      'Query is not valid.',
      'groupBy',
      'Expected category or group.',
    );
  }
  return text;
}

function monthsQuery(query) {
  return boundedInteger(
    query.months,
    'months',
    DEFAULT_MONTHS,
    MIN_MONTHS,
    MAX_MONTHS,
  );
}

/**
 * Monthly cash flow in the base currency. `months` defaults to 12 and is
 * clamped to 1..60; a non-integer value is a 400.
 */
export function getCashFlow({ store, now = () => new Date() }, query = {}) {
  const months = monthsQuery(query);
  return cashFlowReport(store.data, {
    months,
    now,
    settings: store.data.settings,
  });
}

/**
 * Spending for an inclusive period grouped by category or group. `from`
 * defaults to the first day of the current month and `to` to today; a
 * malformed date or `from` after `to` is a 400.
 */
export function getSpending({ store, now = () => new Date() }, query = {}) {
  const to = parseDate(query.to, 'to') ?? today(now());
  const from = parseDate(query.from, 'from') ?? monthRange(monthOf(to)).start;
  if (from > to) {
    throw fieldError(
      'Date range is not valid.',
      'from',
      'Must not be after to.',
    );
  }
  const groupBy = parseGroupBy(query.groupBy);
  const accountId = queryString(query.accountId) ?? null;
  if (accountId !== null) {
    if (!isValidUuid(accountId)) {
      throw fieldError(
        'Query is not valid.',
        'accountId',
        'Expected a valid UUID v4.',
      );
    }
    if (!store.data.accounts?.some((account) => account.id === accountId)) {
      throw fieldError(
        'Query is not valid.',
        'accountId',
        'Account not found.',
      );
    }
  }
  return spendingReport(store.data, {
    from,
    to,
    groupBy,
    accountId,
    settings: store.data.settings,
  });
}

/**
 * Monthly spending trend for the largest categories. `months` defaults to 6
 * and `top` to 3, both clamped (months 1..60, top 1..20).
 */
export function getSpendingTrend(
  { store, now = () => new Date() },
  query = {},
) {
  const months = monthsQuery(query);
  const top = boundedInteger(query.top, 'top', DEFAULT_TOP, MIN_TOP, MAX_TOP);
  return spendingTrendReport(store.data, {
    months,
    top,
    now,
    settings: store.data.settings,
  });
}

/** Monthly income sources in the base currency for the last `months` months. */
export function getIncome({ store, now = () => new Date() }, query = {}) {
  const months = monthsQuery(query);
  return incomeReport(store.data, {
    months,
    now,
    settings: store.data.settings,
  });
}

/** Month-end net worth history in the base currency. */
export function getNetWorth({ store, now = () => new Date() }, query = {}) {
  const months = monthsQuery(query);
  return netWorthHistory(store.data, {
    months,
    now,
    settings: store.data.settings,
  });
}

/** Portfolio, budget, savings-rate and goal performance for a reporting window. */
export function getPerformance({ store, now = () => new Date() }, query = {}) {
  const months = monthsQuery(query);
  return performanceReport(store.data, {
    months,
    now,
    settings: store.data.settings,
  });
}

/**
 * Insight objects for the current store, severity sorted. The rules live in
 * the pure insights domain module; without a store the list is empty, never
 * null.
 */
export function listInsights({ store, now = () => new Date() } = {}) {
  if (!store) {
    return [];
  }
  return runInsightRules(store.data, store.data.settings, now);
}

/** Health score and its applicable factors for the current store. */
export function getHealth({ store, now = () => new Date() } = {}) {
  if (!store) {
    return { score: null, factors: [] };
  }
  return healthScore(store.data, store.data.settings, now);
}

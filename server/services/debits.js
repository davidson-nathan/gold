import { today, monthRange } from '../domain/dates.js';
import { summarizeDebits } from '../domain/debits.js';
import { AppError } from '../errors.js';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const BANK_ACCOUNT_TYPES = new Set(['checking', 'savings']);

function firstValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

function queryString(value) {
  const text = firstValue(value);
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function invalidQuery(field, message) {
  return new AppError('VALIDATION_ERROR', 422, 'Query is not valid.', [
    { field, message },
  ]);
}

function parseInteger(value, field, minimum) {
  const text = queryString(value);
  if (text === undefined) {
    return undefined;
  }
  if (!/^\d+$/.test(text)) {
    throw invalidQuery(field, 'Expected a positive integer.');
  }
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < minimum) {
    throw invalidQuery(field, `Expected an integer of at least ${minimum}.`);
  }
  return parsed;
}

function parseMonth(value, now) {
  const month = queryString(value) ?? today(now()).slice(0, 7);
  try {
    monthRange(month);
  } catch {
    throw invalidQuery('month', 'Expected a valid month (YYYY-MM).');
  }
  return month;
}

/** Lists monthly bank outflows with summary totals independent of pagination. */
export function listDebits({ store, now = () => new Date() }, query = {}) {
  const data = store.data;
  const month = parseMonth(query.month, now);
  const accountId = queryString(query.accountId) ?? null;
  if (accountId) {
    const account = (data.accounts ?? []).find((item) => item.id === accountId);
    if (!account || !BANK_ACCOUNT_TYPES.has(account.type)) {
      throw invalidQuery(
        'accountId',
        'Expected an existing checking or savings account.',
      );
    }
  }

  const status = queryString(query.status) ?? 'all';
  if (!['all', 'cleared', 'pending'].includes(status)) {
    throw invalidQuery('status', 'Expected all, cleared, or pending.');
  }
  const page = parseInteger(query.page, 'page', 1) ?? 1;
  const requestedPageSize =
    parseInteger(query.pageSize, 'pageSize', 1) ?? DEFAULT_PAGE_SIZE;
  const pageSize = Math.min(requestedPageSize, MAX_PAGE_SIZE);

  const result = summarizeDebits(data, month, accountId);
  const filtered =
    status === 'all'
      ? result.activity
      : result.activity.filter((item) =>
          status === 'pending'
            ? item.status === 'pending'
            : item.status === 'cleared',
        );
  const start = (page - 1) * pageSize;

  return {
    month,
    accountId,
    summary: { byCurrency: result.byCurrency },
    activity: {
      items: filtered.slice(start, start + pageSize),
      page,
      pageSize,
      total: filtered.length,
      totalPages: Math.ceil(filtered.length / pageSize),
    },
  };
}

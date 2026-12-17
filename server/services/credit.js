import {
  CREDIT_PERIOD_LIMITS,
  cardStatements,
  cardSummaries,
} from '../domain/credit.js';
import { today } from '../domain/dates.js';
import { AppError, notFound } from '../errors.js';

function queryString(value) {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function periodsQuery(value) {
  const text = queryString(value);
  if (text === undefined) {
    return CREDIT_PERIOD_LIMITS.default;
  }
  if (!/^-?\d+$/.test(text)) {
    throw new AppError('VALIDATION_ERROR', 400, 'Query is not valid.', [
      { field: 'periods', message: 'Expected an integer.' },
    ]);
  }
  const parsed = Number.parseInt(text, 10);
  return Math.min(
    CREDIT_PERIOD_LIMITS.max,
    Math.max(CREDIT_PERIOD_LIMITS.min, parsed),
  );
}

function findCreditAccount(data, id) {
  const account = (data.accounts ?? []).find((item) => item.id === id);
  if (!account || account.type !== 'credit') {
    throw notFound('Credit account not found.');
  }
  return account;
}

/** Lists the credit cards with their statement, due and payment figures. */
export function listCreditCards({ store, now = () => new Date() }) {
  return { items: cardSummaries(store.data, today(now())) };
}

/**
 * Closed statement periods of one credit card. The period count defaults to 3
 * and is clamped to 1..12; an unknown id or a non-credit account is a 404.
 */
export function getCreditCardStatements(
  { store, now = () => new Date() },
  id,
  query = {},
) {
  const data = store.data;
  const account = findCreditAccount(data, id);
  const periods = periodsQuery(query.periods);
  return {
    items: cardStatements(data, account, today(now()), periods),
  };
}

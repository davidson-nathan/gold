import { randomUUID } from 'node:crypto';
import {
  CREDIT_PERIOD_LIMITS,
  cardStatements,
  cardSummaries,
} from '../domain/credit.js';
import { cardReduction } from '../domain/credit-reduction.js';
import { monthOf, monthRange, today } from '../domain/dates.js';
import { AppError, notFound } from '../errors.js';
import { validateCardReductionPlan, validateStore } from '../store/schema.js';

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

function requireMonth(value) {
  try {
    monthRange(value);
  } catch {
    throw new AppError('VALIDATION_ERROR', 400, 'Month is not valid.', [
      { field: 'month', message: 'Expected a valid month (YYYY-MM).' },
    ]);
  }
  return value;
}

export function getCreditCardReduction(
  { store, now = () => new Date() },
  query = {},
) {
  const data = store.data;
  const date = today(now());
  const month = requireMonth(queryString(query.month) ?? monthOf(date));
  const cards = (data.accounts ?? [])
    .filter((account) => account.type === 'credit' && !account.archived)
    .map((account) => cardReduction(data, account, month, date));
  const byCurrency = [];
  for (const card of cards) {
    let total = byCurrency.find((item) => item.currency === card.currency);
    if (!total) {
      total = {
        currency: card.currency,
        targetMinor: 0,
        combinedUsageMinor: 0,
        remainingMinor: 0,
        paymentsMinor: 0,
        balanceMinor: 0,
      };
      byCurrency.push(total);
    }
    if (card.targetMinor !== null) total.targetMinor += card.targetMinor;
    total.combinedUsageMinor += card.combinedUsageMinor;
    if (card.remainingMinor !== null)
      total.remainingMinor += card.remainingMinor;
    total.paymentsMinor += card.paymentsMinor;
    total.balanceMinor += card.currentBalanceMinor;
  }
  return {
    month,
    today: date,
    isPastMonth: month < monthOf(date),
    cards,
    totals: { byCurrency },
  };
}

export function getCreditCardReductionPlan({ store }, id) {
  const data = store.data;
  const account = findCreditAccount(data, id);
  return {
    cardId: account.id,
    currency: account.currency,
    versions: (data.cardReductionPlans ?? [])
      .filter((plan) => plan.cardId === id)
      .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth)),
  };
}

export async function saveCreditCardReductionPlan(
  { store, now = () => new Date() },
  id,
  body = {},
) {
  const account = findCreditAccount(store.data, id);
  if (account.archived) {
    throw new AppError(
      'VALIDATION_ERROR',
      422,
      'Archived credit cards cannot have reduction plans.',
    );
  }
  const {
    effectiveMonth,
    startMonth,
    startTargetMinor,
    zeroMonth,
    expectedUpdatedAt,
  } = body;
  for (const [field, value] of Object.entries({
    effectiveMonth,
    startMonth,
    zeroMonth,
  })) {
    try {
      monthRange(value);
    } catch {
      throw new AppError(
        'VALIDATION_ERROR',
        422,
        'Reduction plan is not valid.',
        [{ field, message: 'Expected a valid month (YYYY-MM).' }],
      );
    }
  }
  if (!Number.isSafeInteger(startTargetMinor) || startTargetMinor < 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      422,
      'Reduction plan is not valid.',
      [
        {
          field: 'startTargetMinor',
          message: 'Expected a nonnegative safe integer.',
        },
      ],
    );
  }
  const timestamp = now().toISOString();
  let saved;
  await store.update((draft) => {
    const versions = draft.cardReductionPlans ?? [];
    const existing = versions.find(
      (plan) => plan.cardId === id && plan.effectiveMonth === effectiveMonth,
    );
    if (existing && expectedUpdatedAt !== existing.updatedAt) {
      throw new AppError(
        'CONFLICT',
        409,
        'Reduction plan version changed. Reload before saving.',
      );
    }
    const version = validateCardReductionPlan({
      id: existing?.id ?? randomUUID(),
      cardId: id,
      effectiveMonth,
      startMonth,
      startTargetMinor,
      zeroMonth,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    });
    if (existing) {
      draft.cardReductionPlans = versions.map((item) =>
        item.id === existing.id ? version : item,
      );
    } else {
      draft.cardReductionPlans = [...versions, version];
    }
    validateStore(draft);
    saved = version;
  });
  return saved;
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

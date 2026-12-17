import { randomUUID } from 'node:crypto';
import { addMonths, monthOf, monthRange, today } from '../domain/dates.js';
import {
  applyBuy,
  applySell,
  holdingValuation,
  portfolioSummary,
  priceAt,
  quantityAt,
} from '../domain/investments.js';
import { accountBalances } from '../domain/ledger.js';
import { mulRound, toBase } from '../domain/money.js';
import { AppError, notFound } from '../errors.js';
import {
  ACTIVITY_SCHEMA,
  HOLDING_SCHEMA,
  validateActivity,
  validateHolding,
  validateStore,
} from '../store/schema.js';
import { validate } from '../validation.js';

const DEFAULT_HISTORY_MONTHS = 12;
const MAX_HISTORY_MONTHS = 36;

const CREATE_HOLDING_SCHEMA = Object.freeze({
  accountId: HOLDING_SCHEMA.accountId,
  symbol: HOLDING_SCHEMA.symbol,
  name: HOLDING_SCHEMA.name,
  assetClass: HOLDING_SCHEMA.assetClass,
  quantity: HOLDING_SCHEMA.quantity,
  avgCost: HOLDING_SCHEMA.avgCost,
  since: { ...HOLDING_SCHEMA.since, required: false },
  note: HOLDING_SCHEMA.note,
});

const UPDATE_HOLDING_SCHEMA = Object.freeze({
  name: { ...HOLDING_SCHEMA.name, required: false },
  assetClass: { ...HOLDING_SCHEMA.assetClass, required: false },
  note: HOLDING_SCHEMA.note,
});

const ACTIVITY_BODY_SCHEMA = Object.freeze({
  date: { ...ACTIVITY_SCHEMA.date, required: false },
  type: ACTIVITY_SCHEMA.type,
  quantity: ACTIVITY_SCHEMA.quantity,
  price: ACTIVITY_SCHEMA.price,
  fee: { ...ACTIVITY_SCHEMA.fee, required: false },
  note: ACTIVITY_SCHEMA.note,
});

function fieldError(message, field, detailMessage) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detailMessage },
  ]);
}

function insufficientCash() {
  return new AppError('UNPROCESSABLE', 422, 'Insufficient cash.', [
    {
      field: 'amount',
      message: 'INSUFFICIENT_CASH: the account does not have enough cash.',
    },
  ]);
}

/** Uppercases a ticker symbol before it is validated. */
function normalizeSymbol(body) {
  if (body && typeof body === 'object' && typeof body.symbol === 'string') {
    return { ...body, symbol: body.symbol.trim().toUpperCase() };
  }
  return body;
}

function findAccount(store, id) {
  const account = (store.accounts ?? []).find((item) => item.id === id);
  if (!account) {
    throw fieldError(
      'Account is not valid.',
      'accountId',
      'Account does not exist.',
    );
  }
  return account;
}

function findHolding(store, id) {
  const holding = (store.holdings ?? []).find((item) => item.id === id);
  if (!holding) {
    throw notFound('Holding not found.');
  }
  return holding;
}

function holdingView(data, holding) {
  const account = (data.accounts ?? []).find(
    (item) => item.id === holding.accountId,
  );
  const priceEntry = data.prices?.[holding.symbol] ?? null;
  return {
    ...structuredClone(holding),
    accountName: account?.name ?? null,
    ...holdingValuation(holding, priceEntry),
  };
}

function activityView(data, activity) {
  const holding = (data.holdings ?? []).find(
    (item) => item.id === activity.holdingId,
  );
  return {
    ...structuredClone(activity),
    holdingSymbol: holding?.symbol ?? null,
    holdingName: holding?.name ?? null,
  };
}

function firstValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

function queryString(value) {
  const text = firstValue(value);
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function queryMonths(value) {
  const text = queryString(value);
  if (text === undefined) {
    return DEFAULT_HISTORY_MONTHS;
  }
  if (!/^\d+$/.test(text)) {
    throw fieldError('Query is not valid.', 'months', 'Expected an integer.');
  }
  const months = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(months) || months < 1) {
    throw fieldError(
      'Query is not valid.',
      'months',
      'Expected an integer of at least 1.',
    );
  }
  return Math.min(months, MAX_HISTORY_MONTHS);
}

/** Portfolio totals and every holding, in the base currency. */
export function listPortfolio({ store }) {
  return portfolioSummary(store.data, store.data.settings);
}

/**
 * Month-end portfolio history in the base currency. Each point values the
 * holdings as of the month end: the quantity at that date and the latest
 * price history entry on or before it, falling back to the average cost.
 */
export function portfolioHistory(
  { store, now = () => new Date() },
  query = {},
) {
  const months = queryMonths(query.months);
  const data = store.data;
  const settings = data.settings;
  const currentMonth = monthOf(today(now()));
  const items = [];

  for (let offset = months - 1; offset >= 0; offset -= 1) {
    const month = addMonths(`${currentMonth}-01`, -offset).slice(0, 7);
    const { end } = monthRange(month);
    let value = 0;
    let cost = 0;

    for (const holding of data.holdings ?? []) {
      const quantity = quantityAt(holding, end, data.activities ?? []);
      if (quantity === '0') {
        continue;
      }
      const price =
        priceAt(data.prices?.[holding.symbol], end) ?? holding.avgCost;
      value += toBase(mulRound(quantity, price), holding.currency, settings);
      cost += toBase(
        mulRound(quantity, holding.avgCost),
        holding.currency,
        settings,
      );
    }

    items.push({ month, value, cost, gain: value - cost });
  }

  return { currency: settings.currency, months, items };
}

/** Activity ledger, newest first, optionally filtered by account or holding. */
export function listActivities({ store }, query = {}) {
  const accountId = queryString(query.accountId);
  const holdingId = queryString(query.holdingId);
  const items = (store.data.activities ?? [])
    .filter(
      (activity) =>
        (!accountId || activity.accountId === accountId) &&
        (!holdingId || activity.holdingId === holdingId),
    )
    .slice()
    .sort((left, right) => {
      if (left.date !== right.date) {
        return left.date < right.date ? 1 : -1;
      }
      const created = (left.createdAt ?? '').localeCompare(
        right.createdAt ?? '',
      );
      if (created !== 0) {
        return -created;
      }
      return (right.id ?? '').localeCompare(left.id ?? '');
    });

  return { items: items.map((activity) => activityView(store.data, activity)) };
}

/**
 * Creates a holding with an initial position on an investment account. The
 * currency is copied from the account and no cash moves. When the symbol has
 * no price entry yet, one is created at the average cost; an existing entry in
 * another currency is rejected.
 */
export async function createHolding({ store, now = () => new Date() }, body) {
  const input = validate(normalizeSymbol(body ?? {}), CREATE_HOLDING_SCHEMA);
  const timestamp = now().toISOString();
  const since = input.since ?? today(now());
  let created;

  await store.update((draft) => {
    const account = findAccount(draft, input.accountId);
    if (account.type !== 'investment') {
      throw fieldError(
        'Holding is not valid.',
        'accountId',
        'A holding requires an investment account.',
      );
    }

    const existing = draft.prices[input.symbol];
    if (existing && existing.currency !== account.currency) {
      throw fieldError(
        'Holding is not valid.',
        'symbol',
        `Expected a ${account.currency} price entry for ${input.symbol}.`,
      );
    }
    if (!existing) {
      draft.prices[input.symbol] = {
        currency: account.currency,
        price: input.avgCost,
        updatedAt: timestamp,
        source: 'manual',
        history: [{ date: since, price: input.avgCost }],
      };
    }

    created = validateHolding({
      id: randomUUID(),
      accountId: input.accountId,
      currency: account.currency,
      symbol: input.symbol,
      name: input.name,
      assetClass: input.assetClass,
      quantity: input.quantity,
      avgCost: input.avgCost,
      since,
      note: input.note ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    draft.holdings.push(structuredClone(created));
    validateStore(draft);
  });

  return holdingView(store.data, created);
}

/** Edits the name, asset class and note of a holding. */
export async function updateHolding(
  { store, now = () => new Date() },
  id,
  body,
) {
  const changes = validate(body ?? {}, UPDATE_HOLDING_SCHEMA);
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    const current = findHolding(draft, id);
    updated = validateHolding({
      ...structuredClone(current),
      ...changes,
      updatedAt: timestamp,
    });
    const index = draft.holdings.findIndex((item) => item.id === id);
    draft.holdings[index] = structuredClone(updated);
    validateStore(draft);
  });

  return holdingView(store.data, updated);
}

/** Deletes a holding that no activity references. */
export async function deleteHolding({ store }, id) {
  await store.update((draft) => {
    findHolding(draft, id);
    const activities = (draft.activities ?? []).filter(
      (activity) => activity.holdingId === id,
    ).length;
    if (activities > 0) {
      const plural = activities === 1 ? '' : 's';
      throw new AppError('IN_USE', 409, 'Holding is in use.', [
        {
          field: 'activities',
          count: activities,
          message: `Referenced by ${activities} activit${plural === '' ? 'y' : 'ies'}.`,
        },
      ]);
    }
    draft.holdings = draft.holdings.filter((item) => item.id !== id);
    validateStore(draft);
  });
}

/**
 * Records a buy or sell for a holding. A buy needs enough cash on the holding
 * account and raises the quantity and weighted average cost; a sell needs
 * enough held quantity, keeps the average cost and records the realized gain.
 * The account cash moves through the activity ledger effect.
 */
export async function createActivity(
  { store, now = () => new Date() },
  holdingId,
  body,
) {
  const input = validate(body ?? {}, ACTIVITY_BODY_SCHEMA);
  const timestamp = now().toISOString();
  const date = input.date ?? today(now());
  const fee = input.fee ?? 0;
  let created;

  await store.update((draft) => {
    const holding = findHolding(draft, holdingId);
    const account = findAccount(draft, holding.accountId);
    const tradeValue = mulRound(input.quantity, input.price);
    const amount = input.type === 'buy' ? tradeValue + fee : tradeValue - fee;

    if (input.type === 'buy') {
      const balance = accountBalances(draft)[account.id] ?? 0;
      if (balance < amount) {
        throw insufficientCash();
      }
    }

    const trade = {
      quantity: input.quantity,
      price: input.price,
      fee,
      amount,
    };
    const next =
      input.type === 'buy'
        ? applyBuy(holding, trade)
        : applySell(holding, trade);

    created = validateActivity({
      id: randomUUID(),
      holdingId: holding.id,
      accountId: holding.accountId,
      date,
      type: input.type,
      currency: holding.currency,
      quantity: input.quantity,
      price: input.price,
      fee,
      amount,
      realizedGain: input.type === 'sell' ? next.realizedGain : null,
      note: input.note ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    holding.quantity = next.quantity;
    if (input.type === 'buy') {
      holding.avgCost = next.avgCost;
    }
    holding.updatedAt = timestamp;
    validateHolding(holding);
    draft.activities.push(structuredClone(created));
    validateStore(draft);
  });

  return activityView(store.data, created);
}

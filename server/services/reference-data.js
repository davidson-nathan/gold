import { randomUUID } from 'node:crypto';
import { convertHistoricalMinor, convertMinor } from '../domain/money.js';
import { AppError, notFound } from '../errors.js';
import { CURRENCY_CODES, isValidDate, rules, validate } from '../validation.js';
import { FX_OVERRIDE_RULE, validateStore } from '../store/schema.js';

const SOURCES = ['manual', 'official', 'estimated'];
const MAX_RANGE_DAYS = 3660;
const STALE_WINDOWS = Object.freeze({ daily: 7, monthly: 45, custom: 45 });
const INDEX_CADENCE = Object.freeze({
  cdi: 'daily',
  selic: 'daily',
  ipca: 'monthly',
});
const INDEX_BODY = Object.freeze({
  index: rules.text(80, {
    check: (value) => /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/.test(value),
  }),
  date: rules.date(),
  value: {
    type: 'string',
    required: true,
    check: (value) =>
      /^-?\d+(?:\.\d{1,8})?$/.test(value) &&
      Number.isFinite(Number(value)) &&
      Math.abs(Number(value)) <= 1000,
  },
  source: { type: 'string', required: true, enum: SOURCES },
});
const FX_BODY = Object.freeze({
  baseCurrency: { type: 'currency' },
  currency: rules.currency(),
  date: rules.date(),
  rate: {
    type: 'string',
    required: true,
    maxLength: 24,
    check: (value) =>
      /^\d+\.\d{6}$/.test(value) &&
      Number.isFinite(Number(value)) &&
      Number(value) > 0,
  },
  source: { type: 'string', default: 'manual', enum: SOURCES },
});
const DATE_QUERY = {
  from: { type: 'date' },
  to: { type: 'date' },
};

function inputError(field, message) {
  return new AppError('VALIDATION_ERROR', 400, 'Reference data is not valid.', [
    { field, message },
  ]);
}

function queryText(value) {
  return Array.isArray(value) ? value[0] : value;
}

function queryDates(query, asOf) {
  const range = validate({ from: query.from, to: query.to }, DATE_QUERY);
  if (range.from && range.to && range.from > range.to) {
    throw inputError('from', 'Must be on or before to.');
  }
  const from =
    range.from ??
    new Date(
      Date.parse(`${range.to ?? asOf}T00:00:00Z`) - MAX_RANGE_DAYS * 86400000,
    )
      .toISOString()
      .slice(0, 10);
  const to = range.to ?? asOf;
  if (
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86400000 >
    MAX_RANGE_DAYS
  ) {
    throw inputError(
      'to',
      `Query range must not exceed ${MAX_RANGE_DAYS} days.`,
    );
  }
  return { from, to };
}

function checkDateSource(date, source, today) {
  if (date > today && source !== 'estimated') {
    throw inputError('date', 'Future observations must use source estimated.');
  }
}

function validateInput(body, schema, kind, today) {
  const input = validate(body ?? {}, schema);
  checkDateSource(input.date, input.source, today);
  if (kind === 'fx' && input.currency === (input.baseCurrency ?? 'USD')) {
    throw inputError(
      'currency',
      'The currency pair must contain two different currencies.',
    );
  }
  return input;
}

function uniqueness(collection, key, id) {
  if (collection.some((item) => item.id !== id && key(item))) {
    throw new AppError(
      'CONFLICT',
      409,
      'An observation already exists for this date.',
      [
        {
          field: 'date',
          message: 'An observation already exists for this series and date.',
        },
      ],
    );
  }
}

function sortNewest(items) {
  return items
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

function missingDates(items, cadence) {
  if (!cadence || items.length < 2) return null;
  const dates = new Set(items.map((item) => item.date));
  const gaps = [];
  const start = items[0].date;
  const end = items.at(-1).date;
  if (cadence === 'monthly') {
    let cursor = new Date(`${start.slice(0, 7)}-01T00:00:00Z`);
    const last = new Date(`${end.slice(0, 7)}-01T00:00:00Z`);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    while (cursor < last) {
      const month = cursor.toISOString().slice(0, 7);
      if (![...dates].some((date) => date.startsWith(`${month}-`)))
        gaps.push(month);
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  } else {
    const cursor = new Date(`${start}T00:00:00Z`);
    const first = new Date(`${end}T00:00:00Z`);
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    while (cursor > first) {
      if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) {
        const day = cursor.toISOString().slice(0, 10);
        if (!dates.has(day)) gaps.push(day);
      }
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
  }
  return gaps;
}

function freshness(items, cadence, asOf) {
  const latestObservationDate = items[0]?.date ?? null;
  const staleWindowDays = STALE_WINDOWS[cadence ?? 'custom'];
  const age = latestObservationDate
    ? (Date.parse(`${asOf}T00:00:00Z`) -
        Date.parse(`${latestObservationDate}T00:00:00Z`)) /
      86400000
    : null;
  return {
    latestObservationDate,
    asOf,
    staleWindowDays,
    stale: age === null || age > staleWindowDays,
  };
}

function listObservations({ store, now }, kind, query = {}) {
  const asOf = now().toISOString().slice(0, 10);
  const range = queryDates(query, asOf);
  const series = queryText(query[kind === 'index' ? 'index' : 'currency']);
  const items = sortNewest(
    store.data[
      kind === 'index' ? 'indexObservations' : 'fxObservations'
    ].filter(
      (item) =>
        (!series || item[kind] === series) &&
        (!range.from || item.date >= range.from) &&
        (!range.to || item.date <= range.to),
    ),
  );
  const cadence =
    kind === 'index' ? INDEX_CADENCE[series?.toLowerCase()] : 'daily';
  return {
    items: structuredClone(items),
    gaps: {
      cadence: cadence ?? null,
      observedFrom: items.at(-1)?.date ?? null,
      observedTo: items[0]?.date ?? null,
      missing: missingDates(items, cadence),
    },
    freshness: freshness(items, cadence, asOf),
  };
}

export function listIndexObservations(ctx, query) {
  return listObservations(ctx, 'index', query);
}

export function listFxObservations(ctx, query) {
  return listObservations(ctx, 'currency', query);
}

function save(ctx, kind, id, body, isCreate) {
  const isIndex = kind === 'index';
  const collectionName = isIndex ? 'indexObservations' : 'fxObservations';
  const schema = isIndex ? INDEX_BODY : FX_BODY;
  const today = ctx.now().toISOString().slice(0, 10);
  const input = validateInput(body, schema, isIndex ? 'index' : 'fx', today);
  const timestamp = ctx.now().toISOString();
  let result;
  return ctx.store
    .update((draft) => {
      const collection = draft[collectionName];
      const existing = isCreate
        ? null
        : collection.find((item) => item.id === id);
      if (!isCreate && !existing) throw notFound('Observation not found.');
      const recordId = existing?.id ?? randomUUID();
      uniqueness(
        collection,
        (item) =>
          isIndex
            ? item.index === input.index && item.date === input.date
            : item.date === input.date &&
              [item.baseCurrency ?? 'USD', item.currency].sort().join('|') ===
                [input.baseCurrency ?? 'USD', input.currency].sort().join('|'),
        recordId,
      );
      result = {
        ...existing,
        ...input,
        ...(!isIndex && existing?.baseCurrency && !input.baseCurrency
          ? { baseCurrency: 'USD' }
          : {}),
        id: recordId,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
      };
      if (existing) collection[collection.indexOf(existing)] = result;
      else collection.push(result);
      validateStore(draft);
    })
    .then(() => structuredClone(result));
}

export function createIndexObservation(ctx, body) {
  return save(ctx, 'index', null, body, true);
}
export function updateIndexObservation(ctx, id, body) {
  return save(ctx, 'index', id, body, false);
}
export function createFxObservation(ctx, body) {
  return save(ctx, 'fx', null, body, true);
}
export function updateFxObservation(ctx, id, body) {
  return save(ctx, 'fx', id, body, false);
}

export async function deleteObservation({ store }, kind, id) {
  const name = kind === 'index' ? 'indexObservations' : 'fxObservations';
  await store.update((draft) => {
    const items = draft[name];
    if (!items.some((item) => item.id === id))
      throw notFound('Observation not found.');
    draft[name] = items.filter((item) => item.id !== id);
    validateStore(draft);
  });
}

export function resolveFxRate({ store, now = () => new Date() }, query = {}) {
  const currency = queryText(query.currency);
  const date = queryText(query.date);
  if (!CURRENCY_CODES.includes(currency) || currency === 'USD') {
    throw inputError('currency', 'Expected a supported non-USD currency.');
  }
  if (!isValidDate(date))
    throw inputError('date', 'Expected a valid date (YYYY-MM-DD).');
  const observations = store.data.fxObservations
    .filter(
      (item) =>
        (item.baseCurrency ?? 'USD') === 'USD' &&
        item.currency === currency &&
        item.date <= date,
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const observation = observations[0];
  const asOf = now().toISOString().slice(0, 10);
  const freshnessData = freshness(observations, 'daily', asOf);
  if (observation)
    return {
      currency,
      date,
      rate: observation.rate,
      source: observation.source,
      observationDate: observation.date,
      fallback: false,
      freshness: freshnessData,
    };
  const rate = store.data.settings.fxRates[currency];
  if (typeof rate === 'number' && rate > 0)
    return {
      currency,
      date,
      rate: rate.toFixed(6),
      source: 'settings',
      observationDate: null,
      fallback: true,
      freshness: freshnessData,
    };
  throw new AppError(
    'NOT_FOUND',
    404,
    `No exchange rate is available for ${currency} on or before ${date}.`,
  );
}

export function previewFxConversion(ctx, query = {}) {
  const resolved = resolveFxRate(ctx, query);
  const amountMinor = Number(queryText(query.amountMinor));
  if (!Number.isSafeInteger(amountMinor))
    throw inputError(
      'amountMinor',
      'Expected a safe integer minor-unit amount.',
    );
  const settings = ctx.store.data.settings;
  const rates = {
    ...settings.fxRates,
    [resolved.currency]: Number(resolved.rate),
  };
  const convertedMinor = convertMinor(
    amountMinor,
    'USD',
    resolved.currency,
    rates,
  );
  return {
    ...resolved,
    amountMinor,
    convertedMinor,
    rounding: 'half-up to target minor units',
  };
}

export const REFERENCE_DATA_LIMITS = Object.freeze({
  maxRangeDays: MAX_RANGE_DAYS,
  staleWindows: STALE_WINDOWS,
});

/** Preview the same conversion used for a transaction, including an optional override. */
export function previewTransactionFx({ store }, query = {}) {
  const from = queryText(query.from);
  const to = queryText(query.to);
  const date = queryText(query.date);
  const amountText = queryText(query.amountMinor);
  if (!CURRENCY_CODES.includes(from) || !CURRENCY_CODES.includes(to))
    throw inputError('currency', 'Expected supported currencies.');
  if (!isValidDate(date)) throw inputError('date', 'Expected a valid date.');
  if (
    typeof amountText !== 'string' ||
    !/^-?\d+$/.test(amountText) ||
    !Number.isSafeInteger(Number(amountText))
  )
    throw inputError(
      'amountMinor',
      'Expected a safe integer minor-unit amount.',
    );
  const rate = queryText(query.rate);
  const override =
    rate === undefined
      ? null
      : validate(
          { fxOverride: { from, to, rate } },
          { fxOverride: FX_OVERRIDE_RULE },
        ).fxOverride;
  const result = convertHistoricalMinor(Number(amountText), from, to, {
    date,
    observations: store.data.fxObservations ?? [],
    fxRates: store.data.settings.fxRates,
    override,
  });
  return { convertedMinor: result.minor, rate: result.rate };
}

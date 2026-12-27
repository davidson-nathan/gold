import { AppError } from '../errors.js';
import { accountBalances } from './ledger.js';
import { mulRound, toBase } from './money.js';
import { replayHolding } from './investment-portfolio.js';

const QUANTITY_DECIMALS = 8;
const QUANTITY_SCALE = 10n ** BigInt(QUANTITY_DECIMALS);
const QUANTITY_PATTERN = /^\d+(?:\.\d{1,8})?$/;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

function quantityError(message) {
  return new AppError('VALIDATION_ERROR', 400, 'Quantity is not valid.', [
    { field: 'quantity', message },
  ]);
}

/**
 * Parses a decimal quantity string into exact integer units scaled by 1e8.
 * Eight decimal places is the precision the store schema accepts.
 */
function parseQuantity(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!QUANTITY_PATTERN.test(text)) {
    throw quantityError('Expected a positive decimal quantity as a string.');
  }
  const [, fraction = ''] = text.split('.');
  const digits = text.replace('.', '');
  return BigInt(digits) * 10n ** BigInt(QUANTITY_DECIMALS - fraction.length);
}

/** Formats scaled quantity units back to the shortest decimal string. */
function formatQuantity(units) {
  if (units <= 0n) {
    return '0';
  }
  const scaled = units.toString().padStart(QUANTITY_DECIMALS + 1, '0');
  const whole = scaled.slice(0, -QUANTITY_DECIMALS);
  const fraction = scaled.slice(-QUANTITY_DECIMALS).replace(/0+$/, '');
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

/** Integer division of non-negative values, rounding ties up. */
function divideHalfUp(numerator, denominator) {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

function toSafeNumber(value, field) {
  if (value > MAX_SAFE) {
    throw new AppError('VALIDATION_ERROR', 400, 'Value is out of range.', [
      { field, message: 'Value is too large.' },
    ]);
  }
  return Number(value);
}

/** Rounds a ratio to four decimals. */
export function roundRatio(numerator, denominator) {
  if (denominator <= 0) {
    return 0;
  }
  return Math.round((numerator / denominator) * 10000) / 10000;
}

/**
 * Splits a total into weights in basis points that sum to exactly 10000.
 * Every weight is rounded to the nearest basis point and the rounding
 * difference is applied to the largest entry, so the reported weights always
 * add up to one. A zero total yields zero weights.
 */
function allocateWeights(values) {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    return values.map(() => 0);
  }
  const weights = values.map((value) => Math.round((value / total) * 10000));
  const residual = 10000 - weights.reduce((sum, weight) => sum + weight, 0);
  if (residual !== 0) {
    let largest = 0;
    for (let index = 1; index < weights.length; index += 1) {
      if (weights[index] > weights[largest]) {
        largest = index;
      }
    }
    weights[largest] += residual;
  }
  return weights;
}

/**
 * Values one holding in its own currency. The price is the current price of
 * the symbol's price entry, or the holding's average cost when no entry
 * exists. `value` is the rounded quantity times price, `costBasis` the
 * rounded quantity times average cost, `gain` their difference and `gainPct`
 * the gain over the cost basis rounded to four decimals.
 */
export function holdingValuation(holding, priceEntry) {
  const price = priceEntry?.price ?? holding.avgCost;
  const value = holding.valuationMinor ?? mulRound(holding.quantity, price);
  const costBasis =
    holding.costBasisMinor ?? mulRound(holding.quantity, holding.avgCost);
  const gain = value - costBasis;
  return {
    price,
    value,
    costBasis,
    gain,
    gainPct: roundRatio(gain, costBasis),
  };
}

/** Resolves qualified market prices first while retaining legacy symbol keys. */
export function holdingPriceKey(holding, prices = {}) {
  const qualified = holding.market
    ? `${holding.market}:${holding.symbol}`
    : null;
  return qualified && Object.hasOwn(prices, qualified)
    ? qualified
    : holding.symbol;
}

/** Looks up a holding price without invalidating symbol-keyed legacy entries. */
export function priceForHolding(holding, prices = {}) {
  return prices[holdingPriceKey(holding, prices)] ?? null;
}

/** Supplies a product category for legacy holdings without persisting it. */
export function productTypeForHolding(holding) {
  return holding.productType ?? holding.assetClass;
}

/**
 * Applies a buy to a holding. The quantity grows by the traded quantity and
 * the average cost becomes the weighted average of the previous cost basis
 * and the cash paid (trade value plus fee), rounded half-up to whole minor
 * units. Returns the next `{ quantity, avgCost }`.
 */
export function applyBuy(holding, activity) {
  const oldUnits = parseQuantity(holding.quantity);
  const buyUnits = parseQuantity(activity.quantity);
  const nextUnits = oldUnits + buyUnits;
  const costUnits =
    oldUnits * BigInt(holding.avgCost) +
    BigInt(activity.amount) * QUANTITY_SCALE;
  const avgCost = toSafeNumber(divideHalfUp(costUnits, nextUnits), 'avgCost');
  return { quantity: formatQuantity(nextUnits), avgCost };
}

/**
 * Applies a sell to a holding. The average cost is unchanged and the realized
 * gain is the net cash received minus the rounded average cost of the sold
 * quantity. A sell above the held quantity fails with a 422, and a sell that
 * would leave no quantity fails too because a holding must stay positive.
 * Returns `{ quantity, avgCost, realizedGain }`.
 */
export function applySell(holding, activity) {
  const heldUnits = parseQuantity(holding.quantity);
  const sellUnits = parseQuantity(activity.quantity);
  if (sellUnits > heldUnits) {
    throw new AppError('UNPROCESSABLE', 422, 'Insufficient quantity.', [
      {
        field: 'quantity',
        message:
          'INSUFFICIENT_QUANTITY: the holding does not have that many units.',
      },
    ]);
  }
  if (sellUnits === heldUnits) {
    throw new AppError(
      'UNPROCESSABLE',
      422,
      'A sell must leave a positive quantity.',
      [
        {
          field: 'quantity',
          message: 'Selling the whole position is not supported.',
        },
      ],
    );
  }
  return {
    quantity: formatQuantity(heldUnits - sellUnits),
    avgCost: holding.avgCost,
    realizedGain:
      activity.amount - mulRound(activity.quantity, holding.avgCost),
  };
}

/**
 * Holding quantity as of a calendar date. The stored quantity is the current
 * position, so activities dated after the date are undone: a later buy is
 * subtracted and a later sell is added back. A date before the holding's
 * `since` date yields zero. Pass the store activities for a historical view;
 * without them the current quantity is returned.
 */
export function quantityAt(holding, date, activities = [], store = null) {
  if (
    store &&
    (holding.lotAccounting ||
      store.investmentLots?.some((lot) => lot.holdingId === holding.id) ||
      store.investmentEvents?.some((event) => event.holdingId === holding.id))
  ) {
    return replayHolding({
      holding,
      lots: (store.investmentLots ?? []).filter(
        (lot) => lot.holdingId === holding.id,
      ),
      events: (store.investmentEvents ?? []).filter(
        (event) => event.holdingId === holding.id,
      ),
      asOf: date,
    }).remainingQuantity;
  }
  if (holding.since && date < holding.since) {
    return '0';
  }
  let units = parseQuantity(holding.quantity);
  for (const activity of activities) {
    if (activity.holdingId !== holding.id || activity.date <= date) {
      continue;
    }
    const traded = parseQuantity(activity.quantity);
    units = activity.type === 'buy' ? units - traded : units + traded;
  }
  return formatQuantity(units > 0n ? units : 0n);
}

/**
 * Price of a symbol on a calendar date: the latest history entry on or before
 * the date. Returns null when the entry is missing or has no older point, so
 * the caller can fall back to the average cost.
 */
export function priceAt(priceEntry, date) {
  if (!priceEntry) {
    return null;
  }
  let latest = null;
  for (const point of priceEntry.history ?? []) {
    if (point.date <= date && (latest === null || point.date >= latest.date)) {
      latest = point;
    }
  }
  return latest === null ? null : latest.price;
}

function investmentCash(store, settings) {
  const balances = accountBalances(store);
  let cash = 0;
  for (const account of store.accounts ?? []) {
    if (account.type !== 'investment') {
      continue;
    }
    cash += toBase(balances[account.id] ?? 0, account.currency, settings);
  }
  return cash;
}

/**
 * Summarizes the portfolio in the base currency described by settings.
 *
 * Each holding is valued natively (`price`, `value`, `costBasis`, `gain`,
 * `gainPct` in the holding currency) and converted exactly once for the base
 * fields (`valueBase`, `costBasisBase`, `gainBase`) and the weight. Totals
 * (`totalValue`, `totalCost`, `totalGain`, `totalGainPct`) cover the holdings;
 * `cash` is the converted cash balance of the investment accounts. The
 * allocation by asset class and by holding carries weights in basis-point
 * precision that sum to one.
 */
export function portfolioSummary(store, settings = store.settings) {
  const prices = store.prices ?? {};
  const valuations = (store.holdings ?? []).map((holding) => {
    const lots = (store.investmentLots ?? []).filter(
      (lot) => lot.holdingId === holding.id,
    );
    const events = (store.investmentEvents ?? []).filter(
      (event) => event.holdingId === holding.id,
    );
    const costBasisMinor =
      holding.costBasisMinor ??
      (holding.lotAccounting || lots.length || events.length
        ? replayHolding({ holding, lots, events, asOf: '9999-12-31' })
            .remainingCostMinor
        : undefined);
    const valuation = holdingValuation(
      { ...holding, costBasisMinor },
      priceForHolding(holding, prices),
    );
    const valueBase = toBase(valuation.value, holding.currency, settings);
    const costBasisBase = toBase(
      valuation.costBasis,
      holding.currency,
      settings,
    );
    return {
      id: holding.id,
      accountId: holding.accountId,
      symbol: holding.symbol,
      name: holding.name,
      assetClass: holding.assetClass,
      productType: productTypeForHolding(holding),
      currency: holding.currency,
      quantity: holding.quantity,
      avgCost: holding.avgCost,
      since: holding.since,
      ...valuation,
      valueBase,
      costBasisBase,
      gainBase: valueBase - costBasisBase,
    };
  });

  const weights = allocateWeights(valuations.map((item) => item.valueBase));
  valuations.forEach((item, index) => {
    item.weight = weights[index] / 10000;
  });

  const totalValue = valuations.reduce((sum, item) => sum + item.valueBase, 0);
  const totalCost = valuations.reduce(
    (sum, item) => sum + item.costBasisBase,
    0,
  );
  const totalGain = totalValue - totalCost;

  const classValues = new Map();
  for (const item of valuations) {
    classValues.set(
      item.assetClass,
      (classValues.get(item.assetClass) ?? 0) + item.valueBase,
    );
  }
  const classEntries = [...classValues.entries()];
  const classWeights = allocateWeights(classEntries.map(([, value]) => value));

  return {
    currency: settings.currency,
    holdings: valuations,
    totalValue,
    totalCost,
    totalGain,
    totalGainPct: roundRatio(totalGain, totalCost),
    cash: investmentCash(store, settings),
    allocation: {
      byAssetClass: classEntries.map(([assetClass, value], index) => ({
        assetClass,
        value,
        weight: classWeights[index] / 10000,
      })),
      byHolding: valuations.map((item) => ({
        holdingId: item.id,
        symbol: item.symbol,
        name: item.name,
        value: item.valueBase,
        weight: item.weight,
      })),
    },
  };
}

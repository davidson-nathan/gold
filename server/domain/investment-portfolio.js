const QUANTITY_SCALE = 100000000n;
const QUANTITY_PATTERN = /^(\d+)(?:\.(\d{1,8}))?$/;

export class InvestmentReplayError extends Error {
  constructor(message, eventId) {
    super(message);
    this.name = 'InvestmentReplayError';
    this.code = 'INVESTMENT_REPLAY_ERROR';
    this.eventId = eventId ?? null;
  }
}

export function quantityUnits(value, eventId) {
  const match = QUANTITY_PATTERN.exec(String(value ?? ''));
  if (!match) {
    throw new InvestmentReplayError('Invalid investment quantity.', eventId);
  }
  const fraction = (match[2] ?? '').padEnd(8, '0');
  return BigInt(match[1]) * QUANTITY_SCALE + BigInt(fraction || '0');
}

export function quantityString(units) {
  const negative = units < 0n;
  if (negative) units = -units;
  const whole = units / QUANTITY_SCALE;
  const fraction = (units % QUANTITY_SCALE)
    .toString()
    .padStart(8, '0')
    .replace(/0+$/, '');
  const result = fraction ? `${whole}.${fraction}` : String(whole);
  return negative ? `-${result}` : result;
}

function safeMinor(value, eventId) {
  const number = Number(value ?? 0);
  if (!Number.isSafeInteger(number)) {
    throw new InvestmentReplayError(
      'Invalid or out-of-range minor-unit amount.',
      eventId,
    );
  }
  return BigInt(number);
}

function safeNumber(value, eventId) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) {
    throw new InvestmentReplayError(
      'Investment amount exceeds the safe integer range.',
      eventId,
    );
  }
  return number;
}

function compareText(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''));
}

/**
 * Orders events by calendar date, then creation timestamp, then id. The latter
 * two keys make events on the same date deterministic regardless of input order.
 */
export function orderEvents(events) {
  return [...events].sort(
    (a, b) =>
      compareText(a.date, b.date) ||
      compareText(a.createdAt, b.createdAt) ||
      (a.sequence ?? 0) - (b.sequence ?? 0) ||
      compareText(a.id, b.id),
  );
}

function priceAt(prices, date, holding) {
  const keyed =
    (holding.market && prices[`${holding.market}:${holding.symbol}`]) ||
    prices[holding.symbol] ||
    prices[holding.id];
  if (Array.isArray(keyed)) {
    const points = keyed;
    return (
      points
        .filter((point) => point.date <= date)
        .sort((a, b) => compareText(b.date, a.date))[0]?.priceMinor ?? null
    );
  }
  if (keyed && Array.isArray(keyed.history)) {
    return (
      keyed.history
        .filter((point) => point.date <= date)
        .sort((a, b) => compareText(b.date, a.date))[0]?.price ?? null
    );
  }
  if (keyed && keyed.date <= date)
    return keyed.priceMinor ?? keyed.price ?? null;
  return null;
}

function valueFor(event, units) {
  if (event.amountMinor !== undefined)
    return safeMinor(event.amountMinor, event.id);
  if (event.priceMinor === undefined) return 0n;
  return (
    (safeMinor(event.priceMinor, event.id) * units + QUANTITY_SCALE / 2n) /
    QUANTITY_SCALE
  );
}

function eventTargets(events) {
  const replaced = new Set(
    events
      .filter((event) => event.type !== 'reversal')
      .map((event) => event.replacesEventId)
      .filter(Boolean),
  );
  const reversed = new Map();
  for (const event of events) {
    if (event.type === 'reversal' && event.replacesEventId) {
      reversed.set(event.replacesEventId, event);
    }
  }
  return { replaced, reversed };
}

function inverseEvent(target, reversal, holding) {
  if (!target)
    throw new InvestmentReplayError(
      'Reversal target was not found.',
      reversal.id,
    );
  if (target.type === 'buy') {
    return {
      ...target,
      id: reversal.id,
      date: reversal.date,
      type: 'sell',
      amountMinor: 0,
      feeMinor: 0,
    };
  }
  if (target.type === 'sell') {
    const units = quantityUnits(target.quantity, target.id);
    const cost =
      target.priceMinor === undefined
        ? (units * safeMinor(holding.avgCost ?? 0, reversal.id) +
            QUANTITY_SCALE / 2n) /
          QUANTITY_SCALE
        : valueFor({ priceMinor: target.priceMinor }, units);
    return {
      ...target,
      id: reversal.id,
      date: reversal.date,
      type: 'buy',
      amountMinor: safeNumber(cost, reversal.id),
      feeMinor: 0,
    };
  }
  if (target.type === 'split' || target.type === 'adjustment') {
    const units = quantityUnits(target.quantity, target.id);
    return {
      ...target,
      id: reversal.id,
      date: reversal.date,
      type: 'adjustment',
      quantity: quantityString(-units),
    };
  }
  return {
    ...target,
    id: reversal.id,
    date: reversal.date,
    type: 'income',
    amountMinor: -Number(target.amountMinor ?? 0),
    withholdingMinor: -Number(target.withholdingMinor ?? target.taxMinor ?? 0),
    taxMinor: -Number(target.taxMinor ?? target.withholdingMinor ?? 0),
  };
}

function unitsForAdjustment(value, eventId) {
  const match = /^([+-]?)(\d+)(?:\.(\d{1,8}))?$/.exec(String(value ?? ''));
  if (!match)
    throw new InvestmentReplayError('Invalid adjustment quantity.', eventId);
  const fraction = (match[3] ?? '').padEnd(8, '0');
  const magnitude = BigInt(match[2]) * QUANTITY_SCALE + BigInt(fraction || '0');
  return match[1] === '-' ? -magnitude : magnitude;
}

function replayCore({ holding, lots, events, asOf, prices }) {
  const targetMap = new Map(events.map((event) => [event.id, event]));
  const { replaced, reversed } = eventTargets(events);
  const workingLots = lots
    .map((lot) => ({
      id: lot.id,
      acquiredDate: lot.acquiredDate,
      createdAt: lot.createdAt ?? '',
      sequence: 0,
      quantity: quantityUnits(lot.quantity, lot.id),
      cost: safeMinor(lot.costMinor, lot.id),
      opening: lot.origin === 'opening',
    }))
    .filter((lot) => lot.acquiredDate <= asOf);
  const sortLots = () =>
    workingLots.sort(
      (a, b) =>
        compareText(a.acquiredDate, b.acquiredDate) ||
        Number(b.opening) - Number(a.opening) ||
        compareText(a.createdAt, b.createdAt) ||
        (a.sequence ?? 0) - (b.sequence ?? 0) ||
        compareText(a.id, b.id),
    );
  sortLots();
  if (
    !holding.lotAccounting &&
    lots.length === 0 &&
    holding.since <= asOf &&
    workingLots.length === 0 &&
    quantityUnits(holding.quantity, holding.id) > 0n &&
    holding.avgCost !== undefined
  ) {
    const units = quantityUnits(holding.quantity, holding.id);
    workingLots.push({
      id: null,
      acquiredDate: holding.since,
      quantity: units,
      cost:
        (units * safeMinor(holding.avgCost, holding.id) + QUANTITY_SCALE / 2n) /
        QUANTITY_SCALE,
      opening: true,
    });
  }

  let realized = 0n;
  let gross = 0n;
  let withholding = 0n;
  const saleConsumption = new Map();
  const replayList = orderEvents(events).filter(
    (event) =>
      event.date <= asOf &&
      !replaced.has(event.id) &&
      event.type !== 'reversal',
  );
  const replayedEventIds = new Set();
  const reversedEventIds = new Set();
  const reversals = orderEvents(events).filter(
    (event) => event.date <= asOf && event.type === 'reversal',
  );
  const apply = (event) => {
    const id = event.id;
    if (event.type === 'buy') {
      const units = quantityUnits(event.quantity, id);
      const cost = valueFor(event, units) + safeMinor(event.feeMinor, id);
      workingLots.push({
        id: id,
        acquiredDate: event.date,
        createdAt: event.createdAt ?? '',
        sequence: event.sequence ?? 0,
        quantity: units,
        cost,
        opening: false,
      });
      sortLots();
      return;
    }
    if (event.type === 'sell') {
      const wanted = quantityUnits(event.quantity, id);
      const held = workingLots.reduce(
        (sum, lot) =>
          sum + (lot.acquiredDate <= event.date ? lot.quantity : 0n),
        0n,
      );
      if (wanted > held)
        throw new InvestmentReplayError('Sale exceeds the held quantity.', id);
      let remaining = wanted;
      let consumedCost = 0n;
      const consumed = [];
      for (const lot of workingLots) {
        if (remaining === 0n) break;
        if (lot.acquiredDate > event.date) continue;
        const used = lot.quantity < remaining ? lot.quantity : remaining;
        const cost =
          used === lot.quantity
            ? lot.cost
            : (lot.cost * used + lot.quantity / 2n) / lot.quantity;
        lot.quantity -= used;
        lot.cost -= cost;
        remaining -= used;
        consumedCost += cost;
        consumed.push({
          id: lot.id,
          acquiredDate: lot.acquiredDate,
          quantity: used,
          cost,
          opening: lot.opening,
        });
      }
      for (let index = workingLots.length - 1; index >= 0; index -= 1) {
        if (workingLots[index].quantity === 0n) workingLots.splice(index, 1);
      }
      const fee = safeMinor(event.feeMinor, id);
      const proceeds = valueFor(event, wanted) - fee;
      realized += proceeds - consumedCost;
      saleConsumption.set(id, consumed);
      return;
    }
    if (event.type === 'split') {
      const factor = quantityUnits(event.quantity, id);
      for (const lot of workingLots)
        if (lot.acquiredDate <= event.date)
          lot.quantity =
            (lot.quantity * factor + QUANTITY_SCALE / 2n) / QUANTITY_SCALE;
      return;
    }
    if (event.type === 'adjustment') {
      const delta = unitsForAdjustment(event.quantity, id);
      if (
        delta < 0n &&
        -delta > workingLots.reduce((sum, lot) => sum + lot.quantity, 0n)
      ) {
        throw new InvestmentReplayError(
          'Adjustment makes the position negative.',
          id,
        );
      }
      if (delta > 0n)
        workingLots.push({
          id,
          acquiredDate: event.date,
          quantity: delta,
          cost: 0n,
          opening: false,
        });
      else {
        let remaining = -delta;
        for (const lot of workingLots) {
          const used = lot.quantity < remaining ? lot.quantity : remaining;
          const cost =
            used === lot.quantity
              ? lot.cost
              : (lot.cost * used + lot.quantity / 2n) / lot.quantity;
          lot.quantity -= used;
          lot.cost -= cost;
          remaining -= used;
          if (!remaining) break;
        }
        for (let i = workingLots.length - 1; i >= 0; i -= 1)
          if (!workingLots[i].quantity) workingLots.splice(i, 1);
      }
      return;
    }
    if (event.type === 'income') {
      const amount = safeMinor(event.amountMinor, id);
      const tax = safeMinor(event.withholdingMinor ?? event.taxMinor, id);
      gross += amount;
      withholding += tax;
      return;
    }
    if (event.type === 'fee')
      realized -=
        safeMinor(event.amountMinor, id) + safeMinor(event.feeMinor, id);
  };
  for (const event of replayList) {
    apply(event);
    replayedEventIds.add(event.id);
  }
  for (const reversal of reversals) {
    const target = targetMap.get(reversal.replacesEventId);
    if (!target || !replayedEventIds.has(target.id)) {
      throw new InvestmentReplayError(
        'Reversal target was not replayed before its reversal.',
        reversal.id,
      );
    }
    if (reversedEventIds.has(target.id)) {
      throw new InvestmentReplayError(
        'Reversal target was already reversed.',
        reversal.id,
      );
    }
    reversedEventIds.add(target.id);
    if (target?.type === 'sell') {
      const consumed = saleConsumption.get(target.id);
      if (!consumed) {
        throw new InvestmentReplayError(
          'Reversed sale was not replayed before its reversal.',
          reversal.id,
        );
      }
      for (const lot of consumed) {
        workingLots.push({ ...lot });
      }
      const consumedCost = consumed.reduce((sum, lot) => sum + lot.cost, 0n);
      realized -=
        valueFor(target, quantityUnits(target.quantity, target.id)) -
        safeMinor(target.feeMinor, target.id) -
        consumedCost;
      sortLots();
      continue;
    }
    if (target) apply(inverseEvent(target, reversal, holding));
  }

  const quantity = workingLots.reduce((sum, lot) => sum + lot.quantity, 0n);
  if (quantity < 0n)
    throw new InvestmentReplayError(
      'Replay produced a negative position.',
      null,
    );
  const cost = workingLots.reduce((sum, lot) => sum + lot.cost, 0n);
  const price = priceAt(prices, asOf, holding);
  const marketValue =
    price === null ? null : valueFor({ priceMinor: price }, quantity);
  return {
    holdingId: holding.id,
    asOf,
    currency: holding.currency,
    remainingQuantity: quantityString(quantity),
    remainingCostMinor: safeNumber(cost),
    realizedGainMinor: safeNumber(realized),
    incomeGrossMinor: safeNumber(gross),
    incomeWithholdingMinor: safeNumber(withholding),
    incomeNetMinor: safeNumber(gross - withholding),
    unrealizedGainMinor:
      marketValue === null ? null : safeNumber(marketValue - cost),
    unpriced: marketValue === null,
    lots: workingLots.map((lot) => ({
      id: lot.id,
      acquiredDate: lot.acquiredDate,
      quantity: quantityString(lot.quantity),
      costMinor: safeNumber(lot.cost),
      opening: lot.opening,
    })),
  };
}

export function replayHolding({
  holding,
  lots = [],
  events = [],
  asOf,
  prices = {},
}) {
  return replayCore({ holding, lots, events, asOf, prices });
}

/** Returns the before/after quantity and cost impact of appending a correction. */
export function previewCorrection({
  holding,
  events = [],
  lots = [],
  correction,
}) {
  if (!correction || typeof correction !== 'object') {
    throw new InvestmentReplayError('A correction event is required.', null);
  }
  const correctionEvents = Array.isArray(correction.events)
    ? correction.events
    : [correction.event ?? correction];
  const correctionDate = correction.date ?? correctionEvents[0]?.date;
  if (!correctionDate) {
    throw new InvestmentReplayError(
      'The correction date is required.',
      correction.id,
    );
  }
  const before = replayCore({
    holding,
    lots,
    events,
    asOf: correctionDate,
    prices: {},
  });
  const after = replayCore({
    holding,
    lots,
    events: [...events, ...correctionEvents],
    asOf: correctionDate,
    prices: {},
  });
  return {
    before: {
      remainingQuantity: before.remainingQuantity,
      remainingCostMinor: before.remainingCostMinor,
    },
    after: {
      remainingQuantity: after.remainingQuantity,
      remainingCostMinor: after.remainingCostMinor,
    },
    quantityDelta: quantityString(
      quantityUnits(after.remainingQuantity) -
        quantityUnits(before.remainingQuantity),
    ),
    costDeltaMinor: after.remainingCostMinor - before.remainingCostMinor,
  };
}

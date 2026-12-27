import { mulRound } from './money.js';
import {
  quantityString,
  quantityUnits,
  replayHolding,
} from './investment-portfolio.js';

/**
 * Preserve the original cash activities and represent their position effects
 * as events. The old weighted average is the best available opening cost.
 * Identifiers are reused across collections to make the conversion repeatable.
 */
export function initializeLotAccounting(data, holding) {
  if (holding.lotAccounting) return;
  const lots = (data.investmentLots ??= []);
  const events = (data.investmentEvents ??= []);
  const activities = (data.activities ?? [])
    .filter((activity) => activity.holdingId === holding.id)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
  const existingLots = lots.filter((lot) => lot.holdingId === holding.id);
  const existingEvents = events.filter(
    (event) => event.holdingId === holding.id,
  );
  if (existingLots.length || existingEvents.length) {
    // Older versions could mix the activity and event APIs. Convert only
    // unlinked activities after the opening snapshot when replay needs them.
    const expected = quantityUnits(holding.quantity);
    const matches = () => {
      try {
        return (
          quantityUnits(
            replayHolding({
              holding,
              lots: existingLots,
              events: events.filter((event) => event.holdingId === holding.id),
              asOf: '9999-12-31',
            }).remainingQuantity,
          ) === expected
        );
      } catch {
        return false;
      }
    };
    if (!matches() && existingLots.length) {
      const snapshot = existingLots.map((lot) => lot.createdAt).sort()[0];
      for (const activity of activities) {
        if (
          activity.createdAt < snapshot ||
          existingEvents.some((event) => event.activityId === activity.id)
        )
          continue;
        events.push(activityEvent(holding, activity));
      }
    }
    if (!matches())
      throw new Error(
        'Legacy investment history cannot be reconciled with its opening position.',
      );
    for (const lot of existingLots) lot.origin ??= 'opening';
    recordSampleOwnership(data, holding, lots, events);
    holding.lotAccounting = true;
    return;
  }
  let opening = holding.quantity === '0' ? 0n : quantityUnits(holding.quantity);
  for (const activity of activities) {
    const units = quantityUnits(activity.quantity);
    opening += activity.type === 'buy' ? -units : units;
  }
  if (opening < 0n)
    throw new Error(
      'Legacy investment history has a negative opening quantity.',
    );
  if (opening > 0n) {
    const quantity = quantityString(opening);
    lots.push({
      id: holding.id,
      holdingId: holding.id,
      accountId: holding.accountId,
      acquiredDate: [holding.since, ...activities.map((a) => a.date)].sort()[0],
      quantity,
      costMinor: mulRound(quantity, holding.avgCost),
      currency: holding.currency,
      origin: 'opening',
      note: 'Opening position. Legacy weighted-average cost used where original lots are unavailable.',
      createdAt: holding.createdAt,
      updatedAt: holding.updatedAt,
    });
  }
  for (const activity of activities) {
    events.push(activityEvent(holding, activity));
  }
  recordSampleOwnership(data, holding, lots, events);
  holding.lotAccounting = true;
}

function recordSampleOwnership(data, holding, lots, events) {
  // Keep sample ownership aligned with the converted records.
  for (const batch of data.sampleBatches ?? []) {
    if (!batch.records.holdings.includes(holding.id)) continue;
    batch.records.investmentLots ??= [];
    batch.records.investmentEvents ??= [];
    for (const lot of lots.filter((item) => item.holdingId === holding.id))
      if (!batch.records.investmentLots.includes(lot.id))
        batch.records.investmentLots.push(lot.id);
    for (const event of events.filter((item) => item.holdingId === holding.id))
      if (
        batch.records.activities.includes(event.activityId) &&
        !batch.records.investmentEvents.includes(event.id)
      )
        batch.records.investmentEvents.push(event.id);
  }
}

function activityEvent(holding, activity) {
  return {
    id: activity.id,
    holdingId: holding.id,
    accountId: holding.accountId,
    date: activity.date,
    type: activity.type,
    quantity: activity.quantity,
    priceMinor: activity.price,
    amountMinor:
      activity.type === 'buy'
        ? activity.amount - activity.fee
        : activity.amount + activity.fee,
    feeMinor: activity.fee,
    taxMinor: 0,
    withholdingMinor: 0,
    currency: holding.currency,
    activityId: activity.id,
    managedCash: true,
    createdAt: activity.createdAt,
    updatedAt: activity.updatedAt,
  };
}

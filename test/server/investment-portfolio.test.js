import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  orderEvents,
  previewCorrection,
  replayHolding,
} from '../../server/domain/investment-portfolio.js';

const holding = (overrides = {}) => ({
  id: 'holding-1',
  symbol: 'ABC',
  currency: 'USD',
  quantity: '10',
  avgCost: 100,
  since: '2025-01-01',
  ...overrides,
});
const lot = (id, acquiredDate, quantity, costMinor) => ({
  id,
  acquiredDate,
  quantity,
  costMinor,
});
const event = (id, date, type, fields = {}) => ({
  id,
  date,
  createdAt: `${date}T00:00:00.000Z`,
  type,
  amountMinor: 0,
  feeMinor: 0,
  taxMinor: 0,
  withholdingMinor: 0,
  ...fields,
});
const replay = (options = {}) =>
  replayHolding({
    holding: holding(),
    asOf: '2025-12-31',
    ...options,
  });

describe('investment portfolio replay', () => {
  it('represents a legacy average-cost holding as a synthetic opening lot', () => {
    const result = replay();
    assert.deepEqual(result.lots, [
      {
        id: null,
        acquiredDate: '2025-01-01',
        quantity: '10',
        costMinor: 1000,
        opening: true,
      },
    ]);
    assert.equal(result.remainingCostMinor, 1000);
  });

  it('consumes partial sales from two buys in FIFO order', () => {
    const result = replay({
      lots: [lot('first', '2025-01-01', '10', 1000)],
      events: [
        event('buy-2', '2025-02-01', 'buy', {
          quantity: '5',
          amountMinor: 750,
        }),
        event('sale', '2025-03-01', 'sell', {
          quantity: '12',
          amountMinor: 1800,
        }),
      ],
    });
    assert.deepEqual(
      result.lots.map(({ id, quantity, costMinor }) => ({
        id,
        quantity,
        costMinor,
      })),
      [{ id: 'buy-2', quantity: '3', costMinor: 450 }],
    );
    assert.equal(result.remainingCostMinor, 450);
    assert.equal(result.realizedGainMinor, 500);
  });

  it('applies sale fees to proceeds when the entire position is redeemed', () => {
    const result = replay({
      events: [
        event('redeem', '2025-02-01', 'sell', {
          quantity: '10',
          amountMinor: 1200,
          feeMinor: 100,
        }),
      ],
    });
    assert.equal(result.remainingQuantity, '0');
    assert.equal(result.remainingCostMinor, 0);
    assert.equal(result.realizedGainMinor, 100);
  });

  it('changes units but preserves aggregate cost through splits', () => {
    const result = replay({
      events: [
        event('split', '2025-02-01', 'split', { quantity: '2' }),
        event('sale', '2025-03-01', 'sell', {
          quantity: '1',
          amountMinor: 100,
        }),
      ],
    });
    assert.equal(result.remainingQuantity, '19');
    assert.equal(result.remainingCostMinor, 950);
    assert.equal(result.realizedGainMinor, 50);
  });

  it('records withholding once for income and linked reinvestment', () => {
    const result = replay({
      events: [
        event('coupon', '2025-02-01', 'income', {
          amountMinor: 100,
          withholdingMinor: 15,
        }),
        event('reinvest', '2025-02-01', 'buy', {
          quantity: '1',
          amountMinor: 85,
          reinvestmentOfEventId: 'coupon',
        }),
      ],
    });
    assert.equal(result.incomeGrossMinor, 100);
    assert.equal(result.incomeWithholdingMinor, 15);
    assert.equal(result.incomeNetMinor, 85);
    assert.equal(result.remainingCostMinor, 1085);
  });

  it('reverses income gross and withholding amounts exactly once', () => {
    const result = replay({
      events: [
        event('income', '2025-02-01', 'income', {
          amountMinor: 100,
          withholdingMinor: 15,
          taxMinor: 15,
        }),
        event('income-reversal', '2025-03-01', 'reversal', {
          replacesEventId: 'income',
        }),
      ],
    });
    assert.equal(result.incomeGrossMinor, 0);
    assert.equal(result.incomeWithholdingMinor, 0);
    assert.equal(result.incomeNetMinor, 0);
  });

  it('rejects a reversal whose target was not replayed', () => {
    assert.throws(
      () =>
        replay({
          events: [
            event('future-income', '2026-01-01', 'income', {
              amountMinor: 100,
            }),
            event('reversal', '2025-02-01', 'reversal', {
              replacesEventId: 'future-income',
            }),
          ],
        }),
      (error) => error.code === 'INVESTMENT_REPLAY_ERROR',
    );
  });

  it('reverses a sale and replaces a mispriced buy without mutating input', () => {
    const original = event('sale', '2025-02-01', 'sell', {
      quantity: '2',
      amountMinor: 250,
    });
    const inputEvents = [
      original,
      event('undo-sale', '2025-03-01', 'reversal', { replacesEventId: 'sale' }),
      event('old-buy', '2025-04-01', 'buy', {
        quantity: '1',
        amountMinor: 900,
      }),
      event('fixed-buy', '2025-04-02', 'buy', {
        quantity: '1',
        amountMinor: 700,
        replacesEventId: 'old-buy',
      }),
    ];
    const before = structuredClone(inputEvents);
    const result = replay({ events: inputEvents });
    assert.equal(result.remainingQuantity, '11');
    assert.equal(result.remainingCostMinor, 1700);
    assert.deepEqual(inputEvents, before);
  });

  it('rejects a correction that would make the position negative', () => {
    assert.throws(
      () =>
        previewCorrection({
          holding: holding(),
          events: [],
          correction: event('oversell', '2025-02-01', 'sell', {
            quantity: '11',
            amountMinor: 1100,
          }),
        }),
      (error) => error.eventId === 'oversell',
    );
  });

  it('produces identical results for out-of-order and ordered events', () => {
    const events = [
      event('buy-b', '2025-02-01', 'buy', { quantity: '2', amountMinor: 260 }),
      event('buy-a', '2025-01-01', 'buy', { quantity: '1', amountMinor: 110 }),
    ];
    assert.deepEqual(
      replay({ events }),
      replay({ events: orderEvents(events) }),
    );
  });

  it('rejects sales above available units and identifies the event', () => {
    assert.throws(
      () =>
        replay({
          events: [
            event('too-large', '2025-02-01', 'sell', {
              quantity: '11',
              amountMinor: 1100,
            }),
          ],
        }),
      (error) => error.eventId === 'too-large',
    );
  });

  it('handles fractional units and zero-decimal JPY minor units', () => {
    const result = replay({
      holding: holding({ currency: 'JPY', quantity: '1.25', avgCost: 80 }),
      events: [
        event('fractional-sale', '2025-02-01', 'sell', {
          quantity: '0.25',
          amountMinor: 30,
        }),
      ],
    });
    assert.equal(result.remainingQuantity, '1');
    assert.equal(result.remainingCostMinor, 80);
    assert.equal(result.realizedGainMinor, 10);
  });
});

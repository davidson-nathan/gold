import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  priceForHolding,
  holdingPriceKey,
} from '../../server/domain/investments.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { deleteHolding } from '../../server/services/investments.js';

const id = (tail) => `00000000-0000-4000-8000-${tail}`;
const stamp = '2026-06-15T12:00:00.000Z';

function modelStore() {
  const store = createEmptyStore();
  const accountId = id('000000000001');
  const holdingId = id('000000000002');
  store.accounts.push({
    id: accountId,
    name: 'Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 0,
    color: '#123456',
    note: null,
    archived: false,
    createdAt: stamp,
    updatedAt: stamp,
  });
  store.holdings.push({
    id: holdingId,
    accountId,
    currency: 'USD',
    symbol: 'ABC',
    name: 'Example',
    assetClass: 'stock',
    quantity: '1',
    avgCost: 100,
    since: '2026-01-01',
    note: null,
    createdAt: stamp,
    updatedAt: stamp,
  });
  store.prices.ABC = {
    currency: 'USD',
    price: 100,
    updatedAt: stamp,
    source: 'manual',
    history: [{ date: '2026-01-01', price: 100 }],
  };
  return { store, accountId, holdingId };
}

function record(kind, holdingId, accountId, changes = {}) {
  const shared = {
    id: id(
      kind === 'lot'
        ? '000000000003'
        : kind === 'event'
          ? '000000000004'
          : '000000000005',
    ),
    holdingId,
    currency: 'USD',
    createdAt: stamp,
    updatedAt: stamp,
  };
  if (kind === 'lot')
    return {
      ...shared,
      accountId,
      acquiredDate: '2026-01-01',
      quantity: '1',
      costMinor: 100,
      ...changes,
    };
  if (kind === 'event')
    return {
      ...shared,
      accountId,
      date: '2026-01-01',
      type: 'buy',
      quantity: '1',
      priceMinor: 100,
      amountMinor: 100,
      feeMinor: 0,
      taxMinor: 0,
      withholdingMinor: 0,
      lotId: null,
      replacesEventId: null,
      ...changes,
    };
  return {
    ...shared,
    date: '2026-01-01',
    valueMinor: 100,
    source: 'manual',
    ...changes,
  };
}

function expectInvalid(store, field) {
  assert.throws(
    () => validateStore(store),
    (error) =>
      error.code === 'UNPROCESSABLE' &&
      error.details.some((item) => item.field === field),
  );
}

describe('investment data model', () => {
  it('validates the five empty book-scoped collections', () => {
    assert.deepEqual(validateStore(createEmptyStore()).investmentLots, []);
  });

  it('validates lots, events, valuations and dated observations', () => {
    const { store, accountId, holdingId } = modelStore();
    store.investmentLots.push({
      id: id('000000000003'),
      holdingId,
      accountId,
      acquiredDate: '2026-01-01',
      quantity: '1.25',
      costMinor: 100,
      currency: 'USD',
      createdAt: stamp,
      updatedAt: stamp,
    });
    store.investmentEvents.push({
      id: id('000000000004'),
      holdingId,
      accountId,
      date: '2026-01-01',
      type: 'buy',
      quantity: '1.25',
      priceMinor: 80,
      amountMinor: 100,
      currency: 'USD',
      feeMinor: 0,
      taxMinor: 0,
      withholdingMinor: 0,
      lotId: id('000000000003'),
      replacesEventId: null,
      createdAt: stamp,
      updatedAt: stamp,
    });
    store.investmentValuations.push({
      id: id('000000000005'),
      holdingId,
      accountId,
      date: '2026-01-01',
      valueMinor: 120,
      currency: 'USD',
      source: 'manual',
      createdAt: stamp,
      updatedAt: stamp,
    });
    store.indexObservations.push({
      id: id('000000000006'),
      index: 'CDI',
      date: '2026-01-01',
      value: '1.05',
      source: 'official',
      createdAt: stamp,
      updatedAt: stamp,
    });
    store.fxObservations.push({
      id: id('000000000007'),
      currency: 'BRL',
      date: '2026-01-01',
      rate: '5.400000',
      source: 'official',
      createdAt: stamp,
      updatedAt: stamp,
    });
    assert.equal(validateStore(store), store);
  });

  it('resolves a market-qualified price before the legacy symbol key', () => {
    const holding = { symbol: 'ABC', market: 'NYSE' };
    const prices = { ABC: { price: 1 }, 'NYSE:ABC': { price: 2 } };
    assert.equal(holdingPriceKey(holding, prices), 'NYSE:ABC');
    assert.equal(priceForHolding(holding, prices).price, 2);
  });

  it('rejects dangling holdings, wrong accounts and mismatched currencies', () => {
    for (const collection of [
      'investmentLots',
      'investmentEvents',
      'investmentValuations',
    ]) {
      const { store, accountId, holdingId } = modelStore();
      const item = record(
        collection === 'investmentLots'
          ? 'lot'
          : collection === 'investmentEvents'
            ? 'event'
            : 'valuation',
        holdingId,
        accountId,
      );
      store[collection].push({ ...item, holdingId: id('000000000099') });
      expectInvalid(store, `${collection}[0].holdingId`);

      const wrongAccount = modelStore();
      wrongAccount.store.accounts.push({
        ...wrongAccount.store.accounts[0],
        id: id('000000000008'),
        currency: 'BRL',
      });
      wrongAccount.store[collection].push({
        ...record(
          collection === 'investmentLots'
            ? 'lot'
            : collection === 'investmentEvents'
              ? 'event'
              : 'valuation',
          holdingId,
          accountId,
        ),
        accountId: id('000000000008'),
      });
      expectInvalid(wrongAccount.store, `${collection}[0].accountId`);

      const wrongCurrency = modelStore();
      wrongCurrency.store[collection].push({
        ...record(
          collection === 'investmentLots'
            ? 'lot'
            : collection === 'investmentEvents'
              ? 'event'
              : 'valuation',
          holdingId,
          accountId,
        ),
        currency: 'BRL',
      });
      expectInvalid(wrongCurrency.store, `${collection}[0].currency`);
    }
  });

  it('rejects dangling lot and replacement-event references', () => {
    for (const field of ['lotId', 'replacesEventId']) {
      const { store, accountId, holdingId } = modelStore();
      store.investmentEvents.push(
        record('event', holdingId, accountId, { [field]: id('000000000099') }),
      );
      expectInvalid(store, `investmentEvents[0].${field}`);
    }
  });

  it('rejects duplicate dated observations and valuations and invalid FX currencies', () => {
    for (const [collection, item, field] of [
      [
        'investmentValuations',
        {
          id: id('000000000005'),
          holdingId: id('000000000002'),
          date: '2026-01-01',
          valueMinor: 100,
          currency: 'USD',
          source: 'manual',
          createdAt: stamp,
          updatedAt: stamp,
        },
        'investmentValuations[1].date',
      ],
      [
        'indexObservations',
        {
          id: id('000000000006'),
          index: 'CDI',
          date: '2026-01-01',
          value: '1.05',
          source: 'official',
          createdAt: stamp,
          updatedAt: stamp,
        },
        'indexObservations[1].date',
      ],
      [
        'fxObservations',
        {
          id: id('000000000007'),
          currency: 'BRL',
          date: '2026-01-01',
          rate: '5.400000',
          source: 'official',
          createdAt: stamp,
          updatedAt: stamp,
        },
        'fxObservations[1].date',
      ],
    ]) {
      const { store } = modelStore();
      store[collection].push(item);
      store[collection].push({ ...item, id: id('000000000008') });
      expectInvalid(store, field);
    }
    for (const currency of ['USD', 'XXX']) {
      const { store } = modelStore();
      store.fxObservations.push({
        id: id('000000000007'),
        currency,
        date: '2026-01-01',
        rate: '1.000000',
        source: 'manual',
        createdAt: stamp,
        updatedAt: stamp,
      });
      expectInvalid(store, 'fxObservations[0].currency');
    }
  });

  it('blocks holding deletion while any new holding record references it', async () => {
    for (const [collection, kind] of [
      ['investmentLots', 'lot'],
      ['investmentEvents', 'event'],
      ['investmentValuations', 'valuation'],
    ]) {
      const { store, accountId, holdingId } = modelStore();
      store[collection].push(record(kind, holdingId, accountId));
      await assert.rejects(
        deleteHolding(
          { store: { data: store, update: async (mutate) => mutate(store) } },
          holdingId,
        ),
        { code: 'IN_USE' },
      );
    }
  });

  it('rejects holdings with different currencies resolving to one price key', () => {
    const { store, holdingId } = modelStore();
    const otherAccountId = id('000000000008');
    store.accounts.push({
      ...store.accounts[0],
      id: otherAccountId,
      currency: 'BRL',
    });
    store.holdings.push({
      ...store.holdings[0],
      id: id('000000000009'),
      accountId: otherAccountId,
      currency: 'BRL',
    });
    store.prices.ABC = {
      currency: 'USD',
      price: 100,
      updatedAt: stamp,
      source: 'manual',
      history: [{ date: '2026-01-01', price: 100 }],
    };
    store.holdings[0].market = undefined;
    store.holdings[1].market = undefined;
    assert.ok(holdingId);
    expectInvalid(store, 'holdings[1].currency');
  });
});

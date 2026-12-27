import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accountBalances } from '../../server/domain/ledger.js';
import { replayHolding } from '../../server/domain/investment-portfolio.js';
import {
  createActivity,
  createDividend,
  createHolding,
  deleteManagedEvent,
  holdingDetail,
  updateManagedEvent,
} from '../../server/services/investments.js';
import { exportData, importData } from '../../server/services/data.js';
import { investmentsCsv } from '../../server/services/export.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { migrateStore } from '../../server/store/migrations.js';
import { validateStore } from '../../server/store/schema.js';

const accountId = '44444444-4444-4444-8444-444444444444';
const holdingId = '77777777-7777-4777-8777-777777777777';
const stamp = '2026-01-01T00:00:00.000Z';
const now = () => new Date('2026-06-15T12:00:00.000Z');
function makeStore() {
  const data = createEmptyStore();
  data.accounts.push({
    id: accountId,
    name: 'Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 100000,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: stamp,
    updatedAt: stamp,
  });
  data.prices.ABC = {
    currency: 'USD',
    price: 100,
    source: 'manual',
    updatedAt: stamp,
    history: [{ date: '2026-01-01', price: 100 }],
  };
  data.holdings.push({
    id: holdingId,
    accountId,
    currency: 'USD',
    symbol: 'ABC',
    name: 'ABC Fund',
    assetClass: 'etf',
    quantity: '10',
    avgCost: 100,
    since: '2026-01-01',
    note: null,
    createdAt: stamp,
    updatedAt: stamp,
  });
  return {
    data,
    async update(fn) {
      const draft = structuredClone(this.data);
      await fn(draft);
      this.data = validateStore(draft);
    },
    async replace(data) {
      this.data = validateStore(data);
    },
  };
}
function replay(store, date = '2026-06-15') {
  return replayHolding({
    holding: store.data.holdings[0],
    lots: store.data.investmentLots,
    events: store.data.investmentEvents,
    asOf: date,
  });
}
const trade = (store, type, quantity, price, date, fee = 0) =>
  createActivity({ store, now }, holdingId, {
    type,
    quantity,
    price,
    date,
    fee,
  });

describe('investment purchase tracking', () => {
  it('consumes FIFO lots with fees and fractional units through full liquidation', async () => {
    const store = makeStore();
    await trade(store, 'buy', '5.5', 200, '2026-02-01', 11);
    await trade(store, 'buy', '2', 300, '2026-02-02');
    const sale = await trade(store, 'sell', '12.5', 300, '2026-03-01', 25);
    assert.equal(sale.realizedGain, 3750 - 25 - 1000 - 505);
    assert.equal(replay(store).remainingQuantity, '5');
    assert.equal(replay(store).remainingCostMinor, 1206);
    assert.equal(
      accountBalances(store.data)[accountId],
      100000 - 1111 - 600 + 3725,
    );
    await trade(store, 'sell', '5', 250, '2026-04-01');
    assert.equal(replay(store).remainingCostMinor, 0);
    assert.equal(store.data.holdings[0].archivedAt, '2026-04-01');
    assert.equal(
      holdingDetail({ store, now }, holdingId).realizedGainMinor,
      2264,
    );
  });

  it('orders same-day trades and rejects historical overselling atomically', async () => {
    const store = makeStore();
    await trade(store, 'buy', '0.00000001', 100000000, '2026-02-01');
    await trade(store, 'sell', '10.00000001', 100000000, '2026-02-01');
    assert.equal(replay(store).remainingQuantity, '0');
    const before = structuredClone(store.data);
    await assert.rejects(trade(store, 'sell', '1', 100, '2026-01-02'), {
      status: 422,
    });
    assert.deepEqual(store.data, before);
  });

  it('replays edits and deletes and rejects changes that invalidate later sales', async () => {
    const store = makeStore();
    await trade(store, 'buy', '5', 200, '2026-02-01');
    const buy = store.data.investmentEvents.find((e) => e.type === 'buy');
    await trade(store, 'sell', '14', 300, '2026-03-01');
    const before = structuredClone(store.data);
    await assert.rejects(
      deleteManagedEvent({ store, now }, holdingId, buy.id),
      { status: 422 },
    );
    await assert.rejects(
      updateManagedEvent({ store, now }, holdingId, buy.id, {
        date: '2026-02-01',
        quantity: '2',
        price: 200,
      }),
      { status: 422 },
    );
    assert.deepEqual(store.data, before);
    await updateManagedEvent({ store, now }, holdingId, buy.id, {
      date: '2026-02-01',
      quantity: '5',
      price: 250,
    });
    assert.equal(replay(store).remainingCostMinor, 250);
    assert.equal(replay(store).realizedGainMinor, 2200);
    assert.equal(
      store.data.activities.find((a) => a.type === 'sell').realizedGain,
      2200,
    );
  });

  it('posts dividends and linked reinvestments exactly once and exports them', async () => {
    const store = makeStore();
    const { event, purchase } = await createDividend(
      { store, now },
      holdingId,
      {
        date: '2026-03-01',
        amountMinor: 1000,
        withholdingMinor: 150,
        reinvest: { quantity: '4', price: 200, fee: 10 },
      },
    );
    assert.equal(purchase.reinvestmentOfEventId, event.id);
    assert.equal(accountBalances(store.data)[accountId], 100040);
    assert.equal(replay(store).incomeNetMinor, 850);
    assert.equal(replay(store).remainingCostMinor, 1810);
    assert.match(investmentsCsv(store, now).content, /income/);
    const copy = makeStore();
    await importData({ store: copy }, exportData({ store, now }));
    assert.deepEqual(copy.data, store.data);
    await deleteManagedEvent({ store, now }, holdingId, event.id);
    assert.equal(accountBalances(store.data)[accountId], 100000);
    assert.equal(replay(store).remainingQuantity, '10');
    assert.equal(replay(store).incomeNetMinor, 0);
  });

  it('migrates legacy activities without changing cash or original records', () => {
    const store = makeStore();
    store.data.holdings[0].quantity = '12';
    store.data.activities.push({
      id: '88888888-8888-4888-8888-888888888888',
      holdingId,
      accountId,
      date: '2026-02-01',
      type: 'buy',
      currency: 'USD',
      quantity: '2',
      price: 100,
      fee: 10,
      amount: 210,
      realizedGain: null,
      note: null,
      createdAt: stamp,
      updatedAt: stamp,
    });
    const old = structuredClone(store.data);
    const upgraded = migrateStore(old, 3);
    assert.deepEqual(upgraded.activities, old.activities);
    assert.deepEqual(accountBalances(upgraded), accountBalances(old));
    assert.equal(upgraded.investmentLots[0].origin, 'opening');
    assert.equal(
      replayHolding({
        holding: upgraded.holdings[0],
        lots: upgraded.investmentLots,
        events: upgraded.investmentEvents,
        asOf: '2026-06-15',
      }).remainingCostMinor,
      1210,
    );
    assert.deepEqual(migrateStore(upgraded, 4), upgraded);
  });

  it('creates an explicit opening position without moving cash', async () => {
    const store = makeStore();
    await createHolding(
      { store, now },
      {
        accountId,
        symbol: 'XYZ',
        name: 'XYZ',
        assetClass: 'stock',
        quantity: '1.25',
        avgCost: 100,
        since: '2026-01-01',
      },
    );
    assert.equal(store.data.investmentLots[0].origin, 'opening');
    assert.equal(accountBalances(store.data)[accountId], 100000);
  });
});

it('keeps investment balances isolated when switching books', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createBookManager } = await import('../../server/store/books.js');
  const directory = await mkdtemp(join(tmpdir(), 'gold-investment-books-'));
  const manager = createBookManager({ dataDir: directory, now });
  t.after(async () => {
    await manager.shutdown();
    await rm(directory, { recursive: true, force: true });
  });
  await manager.initialize();
  const first = await manager.create({
    source: { type: 'empty' },
    currency: 'USD',
  });
  await manager.open(first.id);
  await manager.replace(makeStore().data);
  await trade(manager, 'buy', '2', 200, '2026-02-01');
  await createDividend({ store: manager, now }, holdingId, {
    date: '2026-03-01',
    amountMinor: 100,
    withholdingMinor: 10,
  });
  const expected = structuredClone(manager.data);
  const other = await manager.create({
    source: { type: 'empty' },
    currency: 'USD',
  });
  await manager.open(other.id);
  assert.equal(manager.data.investmentEvents.length, 0);
  await manager.open(first.id);
  assert.deepEqual(manager.data, expected);
  assert.equal(accountBalances(manager.data)[accountId], 99690);
  assert.equal(
    replayHolding({
      holding: manager.data.holdings[0],
      lots: manager.data.investmentLots,
      events: manager.data.investmentEvents,
      asOf: '2026-06-15',
    }).remainingQuantity,
    '12',
  );
});

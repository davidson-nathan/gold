import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import {
  createHoldingValuation,
  createInvestmentEvent,
  updateHoldingTerms,
} from '../../server/services/investments.js';
import { startTestServer } from '../helpers.js';

const ACCOUNT_ID = '44444444-4444-4444-8444-444444444444';
const HOLDING_ID = '77777777-7777-4777-8777-777777777777';
const OTHER_ACCOUNT_ID = '44444444-4444-4444-8444-444444444445';
const OTHER_HOLDING_ID = '77777777-7777-4777-8777-777777777778';
const ACTIVITY_ID = '88888888-8888-4888-8888-888888888888';
const CATEGORY_ID = '66666666-6666-4666-8666-666666666666';
const TRANSACTION_ID = '99999999-9999-4999-8999-999999999999';
const STAMP = '2026-01-01T00:00:00.000Z';
const NOW = () => new Date('2026-06-15T12:00:00.000Z');

function dataset() {
  const data = createEmptyStore();
  data.accounts.push({
    id: ACCOUNT_ID,
    name: 'Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 0,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  data.holdings.push({
    id: HOLDING_ID,
    accountId: ACCOUNT_ID,
    currency: 'USD',
    symbol: 'AAPL',
    name: 'Arcadia Computing',
    assetClass: 'stock',
    quantity: '10',
    avgCost: 1000,
    since: '2026-01-01',
    note: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  data.prices.AAPL = {
    currency: 'USD',
    price: 1000,
    updatedAt: STAMP,
    source: 'manual',
    history: [{ date: '2026-01-01', price: 1000 }],
  };
  return data;
}

function dataWithOtherAccount() {
  const data = dataset();
  data.accounts.push({
    id: OTHER_ACCOUNT_ID,
    name: 'Other Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 0,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  data.holdings.push({
    id: OTHER_HOLDING_ID,
    accountId: OTHER_ACCOUNT_ID,
    currency: 'USD',
    symbol: 'MSFT',
    name: 'Other Company',
    assetClass: 'stock',
    quantity: '1',
    avgCost: 1000,
    since: '2026-01-01',
    note: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  data.prices.MSFT = {
    currency: 'USD',
    price: 1000,
    updatedAt: STAMP,
    source: 'manual',
    history: [{ date: '2026-01-01', price: 1000 }],
  };
  data.activities.push({
    id: ACTIVITY_ID,
    holdingId: OTHER_HOLDING_ID,
    accountId: OTHER_ACCOUNT_ID,
    date: '2026-05-01',
    type: 'buy',
    currency: 'USD',
    quantity: '1',
    price: 1000,
    fee: 0,
    amount: 1000,
    realizedGain: null,
    note: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  data.categories.push({
    id: CATEGORY_ID,
    name: 'General',
    kind: 'expense',
    group: 'Living',
    color: '#c9951b',
    icon: 'circle',
    archived: false,
    isDefault: true,
    essential: false,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  data.transactions.push({
    id: TRANSACTION_ID,
    date: '2026-05-01',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: OTHER_ACCOUNT_ID,
    paymentMethod: null,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: CATEGORY_ID,
    payee: 'Other account',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  return data;
}

describe('investment write endpoints', () => {
  it('updates terms with optimistic concurrency and clears them', async () => {
    const server = await startTestServer({ dataset: dataset(), now: NOW });
    try {
      const terms = { valuationMode: 'market-price' };
      const updated = await server.api(`/api/holdings/${HOLDING_ID}/terms`, {
        method: 'PUT',
        body: { terms, expectedUpdatedAt: STAMP },
      });
      assert.equal(updated.status, 200);
      const stale = await server.api(`/api/holdings/${HOLDING_ID}/terms`, {
        method: 'PUT',
        body: { terms: null, expectedUpdatedAt: STAMP },
      });
      assert.equal(stale.status, 409);
      const cleared = await server.api(`/api/holdings/${HOLDING_ID}/terms`, {
        method: 'PUT',
        body: { terms: null, expectedUpdatedAt: updated.body.updatedAt },
      });
      assert.equal(cleared.status, 200);
      assert.equal(cleared.body.terms, undefined);
    } finally {
      await server.close();
    }
  });

  it('creates a dated valuation and a replayed event without moving cash', async () => {
    const server = await startTestServer({ dataset: dataset(), now: NOW });
    try {
      const valuation = await server.api(
        `/api/holdings/${HOLDING_ID}/valuations`,
        {
          method: 'POST',
          body: {
            date: '2026-06-01',
            valueMinor: 12000,
            currency: 'USD',
            source: 'manual',
          },
        },
      );
      assert.equal(valuation.status, 201);
      assert.equal(valuation.body.basis.basis, 'actual');
      const event = await server.api(`/api/holdings/${HOLDING_ID}/events`, {
        method: 'POST',
        body: {
          date: '2026-06-02',
          type: 'buy',
          quantity: '2',
          priceMinor: 1000,
          amountMinor: 2000,
        },
      });
      assert.equal(event.status, 201);
      assert.equal(event.body.cashEffect, 'none');
      const detail = await server.api(`/api/holdings/${HOLDING_ID}`);
      assert.equal(detail.body.quantity, '12');
    } finally {
      await server.close();
    }
  });

  it('redeems the full position, archives it, and retains detail', async () => {
    const server = await startTestServer({ dataset: dataset(), now: NOW });
    try {
      const result = await server.api(`/api/holdings/${HOLDING_ID}/redeem`, {
        method: 'POST',
        body: {},
      });
      assert.equal(result.status, 201);
      assert.equal(result.body.remainingQuantity, '0');
      assert.equal(result.body.archived, true);
      const portfolio = await server.api('/api/portfolio');
      assert.equal(portfolio.body.holdings.length, 0);
      assert.equal(portfolio.body.totalValue, 0);
      assert.equal(portfolio.body.archived.length, 1);
      const detail = await server.api(`/api/holdings/${HOLDING_ID}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.archivedAt, '2026-06-15');
      assert.equal(detail.body.history.length, 12);
      assert.equal(portfolio.body.allocation.byHolding.length, 0);
    } finally {
      await server.close();
    }
  });

  it('rejects invalid terms, currency changes, and stale writes without mutation', async () => {
    const data = dataset();
    const store = atomicStore(data);
    const before = structuredClone(data);
    await assert.rejects(
      updateHoldingTerms({ store, now: NOW }, HOLDING_ID, {
        terms: { valuationMode: 'cdi', index: 'IPCA' },
        expectedUpdatedAt: STAMP,
      }),
    );
    await assert.rejects(
      updateHoldingTerms({ store, now: NOW }, HOLDING_ID, {
        currency: 'EUR',
        expectedUpdatedAt: STAMP,
      }),
    );
    await assert.rejects(
      updateHoldingTerms({ store, now: NOW }, HOLDING_ID, {
        terms: null,
        expectedUpdatedAt: '2026-01-02T00:00:00.000Z',
      }),
    );
    assert.deepEqual(store.data, before);
  });

  it('rejects future, wrong-currency, and duplicate valuations atomically', async () => {
    const data = dataset();
    const store = atomicStore(data);
    const before = structuredClone(data);
    const ctx = { store, now: NOW };
    await assert.rejects(
      createHoldingValuation(ctx, HOLDING_ID, {
        date: '2026-06-16',
        valueMinor: 1000,
        currency: 'USD',
        source: 'manual',
      }),
    );
    await assert.rejects(
      createHoldingValuation(ctx, HOLDING_ID, {
        date: '2026-06-01',
        valueMinor: 1000,
        currency: 'EUR',
        source: 'manual',
      }),
    );
    await createHoldingValuation(ctx, HOLDING_ID, {
      date: '2026-06-01',
      valueMinor: 1000,
      currency: 'USD',
      source: 'manual',
    });
    const afterCreate = structuredClone(store.data);
    await assert.rejects(
      createHoldingValuation(ctx, HOLDING_ID, {
        date: '2026-06-01',
        valueMinor: 2000,
        currency: 'USD',
        source: 'manual',
      }),
    );
    assert.deepEqual(store.data, afterCreate);
    assert.equal(before.investmentValuations.length, 0);
  });

  it('corrects a sale by replacement and reverses the corrected sale', async () => {
    const server = await startTestServer({ dataset: dataset(), now: NOW });
    try {
      const sale = await server.api(`/api/holdings/${HOLDING_ID}/events`, {
        method: 'POST',
        body: {
          date: '2026-06-01',
          type: 'sell',
          quantity: '5',
          priceMinor: 1500,
          amountMinor: 7500,
        },
      });
      assert.equal(sale.status, 201);
      const corrected = await server.api(`/api/holdings/${HOLDING_ID}/events`, {
        method: 'POST',
        body: {
          date: '2026-06-02',
          type: 'sell',
          quantity: '4',
          priceMinor: 1500,
          amountMinor: 6000,
          replacesEventId: sale.body.id,
        },
      });
      assert.equal(corrected.status, 201);
      let detail = await server.api(`/api/holdings/${HOLDING_ID}`);
      assert.equal(detail.body.quantity, '6');
      assert.equal(detail.body.realizedGainMinor, 2000);
      const reversal = await server.api(`/api/holdings/${HOLDING_ID}/events`, {
        method: 'POST',
        body: {
          date: '2026-06-03',
          type: 'reversal',
          quantity: '1',
          amountMinor: 0,
          replacesEventId: corrected.body.id,
        },
      });
      assert.equal(reversal.status, 201);
      detail = await server.api(`/api/holdings/${HOLDING_ID}`);
      assert.equal(detail.body.quantity, '10');
      assert.equal(detail.body.realizedGainMinor, 0);
    } finally {
      await server.close();
    }
  });

  it('rejects oversells and invalid event references without changing the store', async () => {
    const data = dataset();
    const store = atomicStore(data);
    const before = structuredClone(data);
    const ctx = { store, now: NOW };
    const event = (fields) =>
      createInvestmentEvent(ctx, HOLDING_ID, {
        date: '2026-06-01',
        type: 'sell',
        quantity: '11',
        priceMinor: 1000,
        amountMinor: 11000,
        ...fields,
      });
    let oversellError;
    try {
      await event({});
    } catch (error) {
      oversellError = error;
    }
    assert.ok(oversellError);
    assert.match(oversellError.details[0].eventId, /^[0-9a-f-]{36}$/i);
    assert.deepEqual(store.data, before);
    await assert.rejects(
      event({ lotId: '99999999-9999-4999-8999-999999999999' }),
    );
    await assert.rejects(
      createInvestmentEvent(ctx, '99999999-9999-4999-8999-999999999998', {
        date: '2026-06-01',
        type: 'income',
        amountMinor: 100,
      }),
    );
    assert.deepEqual(store.data, before);
    store.data.investmentEvents.push({
      id: '99999999-9999-4999-8999-999999999997',
      holdingId: OTHER_HOLDING_ID,
      accountId: OTHER_ACCOUNT_ID,
      date: '2026-05-01',
      type: 'income',
      amountMinor: 100,
      currency: 'USD',
      feeMinor: 0,
      taxMinor: 0,
      withholdingMinor: 0,
      lotId: null,
      replacesEventId: null,
      activityId: null,
      transactionId: null,
      note: null,
      createdAt: STAMP,
      updatedAt: STAMP,
    });
    const withForeignEvent = structuredClone(store.data);
    await assert.rejects(
      event({ replacesEventId: '99999999-9999-4999-8999-999999999997' }),
    );
    assert.deepEqual(store.data, withForeignEvent);
  });

  it('rejects cash links from another account and duplicate event links', async () => {
    const server = await startTestServer({
      dataset: dataWithOtherAccount(),
      now: NOW,
    });
    try {
      const foreign = await server.api(`/api/holdings/${HOLDING_ID}/events`, {
        method: 'POST',
        body: {
          date: '2026-06-01',
          type: 'income',
          amountMinor: 100,
          activityId: ACTIVITY_ID,
        },
      });
      assert.equal(foreign.status, 400);
      const foreignTransaction = await server.api(
        `/api/holdings/${HOLDING_ID}/events`,
        {
          method: 'POST',
          body: {
            date: '2026-06-01',
            type: 'income',
            amountMinor: 100,
            transactionId: TRANSACTION_ID,
          },
        },
      );
      assert.equal(foreignTransaction.status, 400);
      const activity = {
        id: '88888888-8888-4888-8888-888888888889',
        holdingId: HOLDING_ID,
        accountId: ACCOUNT_ID,
        date: '2026-05-01',
        type: 'buy',
        currency: 'USD',
        quantity: '1',
        price: 1000,
        fee: 0,
        amount: 1000,
        realizedGain: null,
        note: null,
        createdAt: STAMP,
        updatedAt: STAMP,
      };
      const linkedData = dataset();
      linkedData.activities.push(activity);
      linkedData.categories.push({
        id: CATEGORY_ID,
        name: 'General',
        kind: 'expense',
        group: 'Living',
        color: '#c9951b',
        icon: 'circle',
        archived: false,
        isDefault: true,
        essential: false,
        createdAt: STAMP,
        updatedAt: STAMP,
      });
      linkedData.transactions.push({
        id: TRANSACTION_ID,
        date: '2026-05-01',
        kind: 'expense',
        amount: 1000,
        currency: 'USD',
        accountId: ACCOUNT_ID,
        paymentMethod: null,
        toAccountId: null,
        toAmount: null,
        toCurrency: null,
        categoryId: CATEGORY_ID,
        payee: 'Investment cash',
        note: null,
        status: 'cleared',
        recurringId: null,
        tags: [],
        createdAt: STAMP,
        updatedAt: STAMP,
      });
      const linked = await startTestServer({ dataset: linkedData, now: NOW });
      try {
        const first = await linked.api(`/api/holdings/${HOLDING_ID}/events`, {
          method: 'POST',
          body: {
            date: '2026-06-01',
            type: 'income',
            amountMinor: 100,
            activityId: activity.id,
          },
        });
        assert.equal(first.status, 409);
        const duplicate = await linked.api(
          `/api/holdings/${HOLDING_ID}/events`,
          {
            method: 'POST',
            body: {
              date: '2026-06-02',
              type: 'income',
              amountMinor: 100,
              activityId: activity.id,
            },
          },
        );
        assert.equal(duplicate.status, 409);
        const transactionLink = await linked.api(
          `/api/holdings/${HOLDING_ID}/events`,
          {
            method: 'POST',
            body: {
              date: '2026-06-03',
              type: 'income',
              amountMinor: 100,
              transactionId: TRANSACTION_ID,
            },
          },
        );
        assert.equal(transactionLink.status, 201);
        const repeatedTransaction = await linked.api(
          `/api/holdings/${HOLDING_ID}/events`,
          {
            method: 'POST',
            body: {
              date: '2026-06-04',
              type: 'income',
              amountMinor: 100,
              transactionId: TRANSACTION_ID,
            },
          },
        );
        assert.equal(repeatedTransaction.status, 409);
      } finally {
        await linked.close();
      }
    } finally {
      await server.close();
    }
  });

  it('persists terms, valuations, and events after reopening the store', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'investment-write-reopen-'));
    try {
      const server = await startTestServer({
        dataDir,
        dataset: dataset(),
        now: NOW,
      });
      const terms = await server.api(`/api/holdings/${HOLDING_ID}/terms`, {
        method: 'PUT',
        body: {
          terms: { valuationMode: 'market-price' },
          expectedUpdatedAt: STAMP,
        },
      });
      assert.equal(terms.status, 200);
      await server.api(`/api/holdings/${HOLDING_ID}/valuations`, {
        method: 'POST',
        body: {
          date: '2026-06-01',
          valueMinor: 11000,
          currency: 'USD',
          source: 'manual',
        },
      });
      await server.api(`/api/holdings/${HOLDING_ID}/events`, {
        method: 'POST',
        body: { date: '2026-06-02', type: 'income', amountMinor: 300 },
      });
      await server.close();
      const reopened = await startTestServer({
        dataDir,
        writeDataset: false,
        now: NOW,
      });
      try {
        const detail = await reopened.api(`/api/holdings/${HOLDING_ID}`);
        assert.equal(detail.body.terms.valuationMode, 'market-price');
        assert.equal(detail.body.valuations.length, 1);
        assert.equal(detail.body.events.length, 1);
      } finally {
        await reopened.close();
      }
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

function atomicStore(initialData) {
  const store = { data: structuredClone(initialData) };
  store.update = async (mutate) => {
    const draft = structuredClone(store.data);
    await mutate(draft);
    store.data = draft;
  };
  return store;
}

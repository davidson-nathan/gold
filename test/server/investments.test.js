import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  applyBuy,
  applySell,
  holdingValuation,
  priceAt,
  quantityAt,
} from '../../server/domain/investments.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import {
  fxDecomposition,
  moneyWeightedReturn,
  periodEconomicGain,
  timeWeightedReturn,
} from '../../server/domain/investment-returns.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const ISO_NOW = NOW().toISOString();

const INVESTMENT_ID = '44444444-4444-4444-8444-444444444444';
const BRL_INVESTMENT_ID = '44444444-4444-4444-8444-444444444445';
const HOLDING_ID = '77777777-7777-4777-8777-777777777777';
const BRL_HOLDING_ID = '77777777-7777-4777-8777-777777777778';
const ACTIVITY_ID = '88888888-8888-4888-8888-888888888888';
const UNKNOWN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function storeWith(mutator) {
  const data = createEmptyStore();
  mutator(data);
  return data;
}

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

function detailFields(response) {
  return response.body.error.details.map((detail) => detail.field);
}

function investmentAccount(overrides = {}) {
  return {
    id: INVESTMENT_ID,
    name: 'Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 0,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function holdingFor(overrides = {}) {
  return {
    id: HOLDING_ID,
    accountId: INVESTMENT_ID,
    currency: 'USD',
    symbol: 'AAPL',
    name: 'Arcadia Computing',
    assetClass: 'stock',
    quantity: '10',
    avgCost: 1000,
    since: '2026-01-01',
    note: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function priceFor(overrides = {}) {
  return {
    currency: 'USD',
    price: 1200,
    updatedAt: TIMESTAMP,
    source: 'manual',
    history: [{ date: '2026-01-01', price: 1200 }],
    ...overrides,
  };
}

function activityFor(overrides = {}) {
  return {
    id: ACTIVITY_ID,
    holdingId: HOLDING_ID,
    accountId: INVESTMENT_ID,
    date: '2026-05-10',
    type: 'buy',
    currency: 'USD',
    quantity: '5',
    price: 1000,
    fee: 0,
    amount: 5000,
    realizedGain: null,
    note: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

async function createInvestmentAccount(api, overrides = {}) {
  const response = await api('/api/accounts', {
    method: 'POST',
    body: {
      name: 'Brokerage',
      type: 'investment',
      initialBalance: 50000,
      ...overrides,
    },
  });
  assert.equal(response.status, 201);
  return response.body;
}

async function createHolding(api, accountId, overrides = {}) {
  const response = await api('/api/holdings', {
    method: 'POST',
    body: {
      accountId,
      symbol: 'AAPL',
      name: 'Arcadia Computing',
      assetClass: 'stock',
      quantity: '10',
      avgCost: 1000,
      since: '2026-01-01',
      ...overrides,
    },
  });
  assert.equal(response.status, 201);
  return response.body;
}

describe('investments domain', () => {
  it('calculates economic gain after contributions and withdrawals', () => {
    assert.equal(
      periodEconomicGain({
        startValueMinor: 10000,
        endValueMinor: 15000,
        externalContributionsMinor: 8000,
        externalWithdrawalsMinor: 3000,
        distributionsMinor: 0,
      }).economicGainMinor,
      0,
    );
  });

  it('requires every external flow to align with a valuation boundary for TWR', () => {
    const valuations = [
      { date: '2026-01-31', valueMinor: 10000 },
      { date: '2026-02-28', valueMinor: 12000 },
      { date: '2026-03-31', valueMinor: 15000 },
    ];
    assert.equal(
      timeWeightedReturn({
        valuations,
        flows: [{ date: '2026-02-28', amountMinor: 2000 }],
      }).available,
      true,
    );
    const unavailable = timeWeightedReturn({
      valuations,
      flows: [{ date: '2026-02-15', amountMinor: 2000 }],
    });
    assert.equal(unavailable.available, false);
    assert.match(unavailable.reason, /Missing valuation/);
  });

  it('calculates dated MWR and reports missing sign change', () => {
    const result = moneyWeightedReturn({
      cashFlows: [
        { date: '2026-01-01', amountMinor: -10000 },
        { date: '2027-01-01', amountMinor: 11000 },
      ],
      startDate: '2026-01-01',
      endDate: '2027-01-01',
    });
    assert.equal(result.available, true);
    assert.ok(Math.abs(result.returnDecimal - 0.1) < 0.001);
    const unavailable = moneyWeightedReturn({
      cashFlows: [
        { date: '2026-01-01', amountMinor: 10000 },
        { date: '2027-01-01', amountMinor: 11000 },
      ],
      startDate: '2026-01-01',
      endDate: '2027-01-01',
    });
    assert.equal(unavailable.available, false);
    assert.match(unavailable.reason, /sign change/);
  });

  it('decomposes an FX effect from dated rates', () => {
    const result = fxDecomposition({
      startValueLocalMinor: 10000,
      endValueLocalMinor: 11000,
      startRate: '5.000000',
      endRate: '4.500000',
      flowsMinor: 0,
      localCurrency: 'BRL',
    });
    assert.equal(result.available, true);
    assert.equal(
      result.totalBaseGainMinor,
      result.assetLocalGainMinor + result.fxImpactMinor + result.crossTermMinor,
    );
  });

  it('applies a buy with a weighted average cost', () => {
    const holding = holdingFor({ quantity: '10', avgCost: 1000 });
    const next = applyBuy(holding, {
      quantity: '5',
      price: 2000,
      fee: 0,
      amount: 10000,
    });

    assert.deepEqual(next, { quantity: '15', avgCost: 1333 });
  });

  it('applies a sell keeping the average cost and the realized gain', () => {
    const holding = holdingFor({ quantity: '10', avgCost: 1000 });
    const next = applySell(holding, {
      quantity: '4',
      price: 1500,
      fee: 0,
      amount: 6000,
    });

    assert.deepEqual(next, {
      quantity: '6',
      avgCost: 1000,
      realizedGain: 2000,
    });
  });

  it('rejects a sell above the held quantity', () => {
    const holding = holdingFor({ quantity: '10', avgCost: 1000 });

    assert.throws(
      () =>
        applySell(holding, {
          quantity: '11',
          price: 1000,
          fee: 0,
          amount: 11000,
        }),
      (error) => error.code === 'UNPROCESSABLE' && error.status === 422,
    );
  });

  it('values a holding at average cost without a price entry', () => {
    const holding = holdingFor({ quantity: '3', avgCost: 9000 });

    assert.deepEqual(holdingValuation(holding, null), {
      price: 9000,
      value: 27000,
      costBasis: 27000,
      gain: 0,
      gainPct: 0,
    });
  });

  it('picks the latest price history point on or before a date', () => {
    const entry = priceFor({
      price: 300,
      history: [
        { date: '2026-01-31', price: 100 },
        { date: '2026-03-31', price: 200 },
        { date: '2026-05-31', price: 300 },
      ],
    });

    assert.equal(priceAt(entry, '2026-04-15'), 200);
    assert.equal(priceAt(entry, '2026-05-31'), 300);
    assert.equal(priceAt(entry, '2025-12-31'), null);
    assert.equal(priceAt(null, '2026-04-15'), null);
  });

  it('derives the quantity at a date by undoing later activities', () => {
    const holding = holdingFor({ quantity: '10', since: '2026-01-01' });
    const activities = [
      {
        holdingId: HOLDING_ID,
        date: '2026-05-10',
        type: 'buy',
        quantity: '5',
      },
      {
        holdingId: HOLDING_ID,
        date: '2026-06-01',
        type: 'sell',
        quantity: '2',
      },
    ];

    assert.equal(quantityAt(holding, '2026-04-30', activities), '7');
    assert.equal(quantityAt(holding, '2026-05-31', activities), '12');
    assert.equal(quantityAt(holding, '2026-06-30', activities), '10');
    assert.equal(quantityAt(holding, '2025-12-31', activities), '0');
  });
});

describe('holdings API', () => {
  it('creates a holding in the account currency without moving cash', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api, {
        initialBalance: 50000,
      });
      const response = await server.api('/api/holdings', {
        method: 'POST',
        body: {
          accountId: account.id,
          symbol: 'VTI',
          name: 'Total Market ETF',
          assetClass: 'etf',
          quantity: '2',
          avgCost: 10000,
        },
      });

      assert.equal(response.status, 201);
      assert.equal(response.body.currency, 'USD');

      const current = await server.api(`/api/accounts/${account.id}`);
      assert.equal(current.body.balance, 50000);
      assert.equal(current.body.holdingsValue, 20000);
    });
  });

  it('rejects a holding on a non-investment account', async () => {
    await withServer(undefined, async (server) => {
      const account = await server.api('/api/accounts', {
        method: 'POST',
        body: { name: 'Checking', type: 'checking' },
      });
      const response = await server.api('/api/holdings', {
        method: 'POST',
        body: {
          accountId: account.body.id,
          symbol: 'VTI',
          name: 'Total Market ETF',
          assetClass: 'etf',
          quantity: '1',
          avgCost: 10000,
        },
      });

      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['accountId']);
    });
  });

  it('rejects a holding whose symbol price uses another currency', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api, {
        name: 'BR Brokerage',
        currency: 'BRL',
      });
      const stored = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'VTI', price: 10000, currency: 'USD' },
      });
      assert.equal(stored.status, 200);

      const response = await server.api('/api/holdings', {
        method: 'POST',
        body: {
          accountId: account.id,
          symbol: 'VTI',
          name: 'Total Market ETF',
          assetClass: 'etf',
          quantity: '1',
          avgCost: 10000,
        },
      });

      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['symbol']);
    });
  });

  it('edits the name, asset class and note', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api);
      const holding = await createHolding(server.api, account.id);

      const response = await server.api(`/api/holdings/${holding.id}`, {
        method: 'PUT',
        body: {
          name: 'Renamed Holding',
          assetClass: 'etf',
          note: 'Long term',
        },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.name, 'Renamed Holding');
      assert.equal(response.body.assetClass, 'etf');
      assert.equal(response.body.note, 'Long term');

      const portfolio = await server.api('/api/portfolio');
      assert.equal(portfolio.body.holdings[0].name, 'Renamed Holding');
    });
  });

  it('rejects deleting a holding with activities', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api);
      const holding = await createHolding(server.api, account.id);
      await server.api(`/api/holdings/${holding.id}/activity`, {
        method: 'POST',
        body: { date: '2026-06-10', type: 'buy', quantity: '1', price: 1000 },
      });

      const response = await server.api(`/api/holdings/${holding.id}`, {
        method: 'DELETE',
      });

      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
      assert.equal(response.body.error.details[0].field, 'activities');
      assert.equal(response.body.error.details[0].count, 1);
    });
  });

  it('deletes a holding without activities', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api);
      const holding = await createHolding(server.api, account.id);

      const response = await server.api(`/api/holdings/${holding.id}`, {
        method: 'DELETE',
      });

      assert.equal(response.status, 204);
      assert.equal(response.text, '');

      const portfolio = await server.api('/api/portfolio');
      assert.equal(portfolio.body.holdings.length, 0);
    });
  });
});

describe('activities API', () => {
  it('records a buy that raises quantity and weighted cost and spends cash', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api, {
        initialBalance: 50000,
      });
      const holding = await createHolding(server.api, account.id);

      const response = await server.api(
        `/api/holdings/${holding.id}/activity`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            type: 'buy',
            quantity: '5',
            price: 2000,
          },
        },
      );

      assert.equal(response.status, 201);
      assert.equal(response.body.type, 'buy');
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.amount, 10000);

      const portfolio = await server.api('/api/portfolio');
      assert.equal(portfolio.body.holdings[0].quantity, '15');
      assert.equal(portfolio.body.holdings[0].avgCost, 1333);

      const current = await server.api(`/api/accounts/${account.id}`);
      assert.equal(current.body.balance, 40000);
    });
  });

  it('rejects a buy above the account cash without changing state', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api, {
        initialBalance: 1000,
      });
      const holding = await createHolding(server.api, account.id);

      const response = await server.api(
        `/api/holdings/${holding.id}/activity`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            type: 'buy',
            quantity: '5',
            price: 2000,
          },
        },
      );

      assert.equal(response.status, 422);
      assert.equal(response.body.error.code, 'UNPROCESSABLE');
      assert.match(response.body.error.details[0].message, /INSUFFICIENT_CASH/);

      const portfolio = await server.api('/api/portfolio');
      assert.equal(portfolio.body.holdings[0].quantity, '10');
      assert.equal(portfolio.body.holdings[0].avgCost, 1000);

      const activities = await server.api('/api/activities');
      assert.equal(activities.body.items.length, 0);

      const current = await server.api(`/api/accounts/${account.id}`);
      assert.equal(current.body.balance, 1000);
    });
  });

  it('records a sell that reduces quantity, keeps cost and adds cash', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api, {
        initialBalance: 0,
      });
      const holding = await createHolding(server.api, account.id);

      const response = await server.api(
        `/api/holdings/${holding.id}/activity`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            type: 'sell',
            quantity: '4',
            price: 1500,
          },
        },
      );

      assert.equal(response.status, 201);
      assert.equal(response.body.amount, 6000);
      assert.equal(response.body.realizedGain, 2000);

      const portfolio = await server.api('/api/portfolio');
      assert.equal(portfolio.body.holdings[0].quantity, '6');
      assert.equal(portfolio.body.holdings[0].avgCost, 1000);

      const current = await server.api(`/api/accounts/${account.id}`);
      assert.equal(current.body.balance, 6000);
    });
  });

  it('rejects a sell above the held quantity', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api);
      const holding = await createHolding(server.api, account.id);

      const response = await server.api(
        `/api/holdings/${holding.id}/activity`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            type: 'sell',
            quantity: '11',
            price: 1000,
          },
        },
      );

      assert.equal(response.status, 422);
      assert.match(
        response.body.error.details[0].message,
        /INSUFFICIENT_QUANTITY/,
      );

      const portfolio = await server.api('/api/portfolio');
      assert.equal(portfolio.body.holdings[0].quantity, '10');
    });
  });

  it('rejects a zero quantity', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api);
      const holding = await createHolding(server.api, account.id);

      const response = await server.api(
        `/api/holdings/${holding.id}/activity`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            type: 'buy',
            quantity: '0',
            price: 1000,
          },
        },
      );

      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['quantity']);
    });
  });

  it('rejects a negative price', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api);
      const holding = await createHolding(server.api, account.id);

      const response = await server.api(
        `/api/holdings/${holding.id}/activity`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            type: 'buy',
            quantity: '1',
            price: -100,
          },
        },
      );

      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['price']);
    });
  });

  it('lists the activity ledger newest first', async () => {
    await withServer(undefined, async (server) => {
      const account = await createInvestmentAccount(server.api, {
        initialBalance: 100000,
      });
      const holding = await createHolding(server.api, account.id);
      for (const date of ['2026-06-10', '2026-06-12']) {
        const response = await server.api(
          `/api/holdings/${holding.id}/activity`,
          {
            method: 'POST',
            body: { date, type: 'buy', quantity: '1', price: 1000 },
          },
        );
        assert.equal(response.status, 201);
      }

      const response = await server.api('/api/activities', {
        query: { accountId: account.id },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.items.length, 2);
      assert.equal(response.body.items[0].date, '2026-06-12');
      assert.equal(response.body.items[1].date, '2026-06-10');
    });
  });
});

describe('portfolio API', () => {
  it('keeps multi-currency holdings and cash consistent across investment views', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount({ initialBalance: 5000 }));
      data.accounts.push(
        investmentAccount({
          id: BRL_INVESTMENT_ID,
          name: 'BR Brokerage',
          currency: 'BRL',
          initialBalance: 10000,
        }),
      );
      data.holdings.push(holdingFor({ quantity: '2', avgCost: 10000 }));
      data.holdings.push(
        holdingFor({
          id: BRL_HOLDING_ID,
          accountId: BRL_INVESTMENT_ID,
          currency: 'BRL',
          symbol: 'BBB',
          quantity: '1',
          avgCost: 5000,
        }),
      );
      data.holdings.push(
        holdingFor({
          id: UNKNOWN_ID,
          symbol: 'OLD',
          quantity: '0',
          archivedAt: '2026-05-01',
        }),
      );
      data.prices.AAPL = priceFor({
        price: 12000,
        history: [{ date: '2026-01-01', price: 12000 }],
      });
      data.prices.BBB = priceFor({
        currency: 'BRL',
        price: 6000,
        history: [{ date: '2026-01-01', price: 6000 }],
      });
      data.prices.OLD = priceFor();
      data.fxObservations.push({
        id: '99999999-9999-4999-8999-999999999991',
        currency: 'BRL',
        date: '2026-01-31',
        rate: '5.000000',
        source: 'official',
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      });
      data.fxObservations.push({
        id: '99999999-9999-4999-8999-999999999992',
        currency: 'BRL',
        date: '2026-06-01',
        rate: '4.000000',
        source: 'official',
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      });
      data.fxObservations.push({
        id: '99999999-9999-4999-8999-999999999993',
        currency: 'BRL',
        date: '2026-06-16',
        rate: '3.000000',
        source: 'official',
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      });
    });
    await withServer(dataset, async (server) => {
      const portfolio = await server.api('/api/portfolio?asOf=2026-06-15');
      const accounts = await server.api('/api/accounts');
      const dashboard = await server.api('/api/dashboard');
      const investmentAccounts = accounts.body.items.filter(
        (account) => account.type === 'investment',
      );
      const accountTotal = investmentAccounts.reduce(
        (sum, account) => sum + account.holdingsValueBase + account.cashBase,
        0,
      );
      assert.equal(portfolio.body.archived.length, 1);
      assert.equal(portfolio.body.holdings.length, 2);
      assert.equal(
        portfolio.body.totalValue + portfolio.body.cash,
        accountTotal,
      );
      assert.equal(
        portfolio.body.totalValue + portfolio.body.cash,
        dashboard.body.groups.investments,
      );
      const brlEffect = portfolio.body.fxEffects.items.find(
        (item) => item.currency === 'BRL',
      );
      assert.equal(brlEffect.observationDate, '2026-06-01');
      assert.equal(brlEffect.rate, 4);
      assert.equal(brlEffect.effect.available, false);
    });
  });

  it('reports per-holding valuation fields and totals', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(
        holdingFor({
          quantity: '2',
          avgCost: 9000,
          since: '2025-01-01',
        }),
      );
      data.prices.AAPL = priceFor({
        price: 10000,
        history: [{ date: '2026-01-01', price: 10000 }],
      });
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/portfolio');

      assert.equal(response.status, 200);
      assert.equal(response.body.currency, 'USD');
      const [holding] = response.body.holdings;
      assert.equal(holding.currency, 'USD');
      assert.equal(holding.price, 10000);
      assert.equal(holding.value, 20000);
      assert.equal(holding.costBasis, 18000);
      assert.equal(holding.gain, 2000);
      assert.equal(holding.gainPct, 0.1111);
      assert.equal(holding.valueBase, 20000);
      assert.equal(holding.costBasisBase, 18000);
      assert.equal(holding.gainBase, 2000);
      assert.equal(holding.weight, 1);

      assert.equal(response.body.totalValue, 20000);
      assert.equal(response.body.totalCost, 18000);
      assert.equal(response.body.totalGain, 2000);
      assert.equal(response.body.totalGainPct, 0.1111);
      assert.equal(response.body.cash, 0);

      const byHoldingWeight = response.body.allocation.byHolding.reduce(
        (sum, item) => sum + item.weight,
        0,
      );
      const byClassWeight = response.body.allocation.byAssetClass.reduce(
        (sum, item) => sum + item.weight,
        0,
      );
      assert.equal(Math.round(byHoldingWeight * 10000), 10000);
      assert.equal(Math.round(byClassWeight * 10000), 10000);
    });
  });

  it('converts each holding once for totals and weights', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.accounts.push(
        investmentAccount({
          id: BRL_INVESTMENT_ID,
          name: 'BR Brokerage',
          currency: 'BRL',
        }),
      );
      data.holdings.push(
        holdingFor({
          id: HOLDING_ID,
          symbol: 'AAA',
          quantity: '1',
          avgCost: 10000,
        }),
      );
      data.holdings.push(
        holdingFor({
          id: BRL_HOLDING_ID,
          accountId: BRL_INVESTMENT_ID,
          currency: 'BRL',
          symbol: 'BBB',
          assetClass: 'etf',
          quantity: '1',
          avgCost: 5400,
        }),
      );
      data.prices.AAA = priceFor({
        price: 10000,
        history: [{ date: '2026-01-01', price: 10000 }],
      });
      data.prices.BBB = priceFor({
        currency: 'BRL',
        price: 5400,
        history: [{ date: '2026-01-01', price: 5400 }],
      });
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/portfolio');

      assert.equal(response.body.totalValue, 11000);
      assert.equal(response.body.totalCost, 11000);

      const usd = response.body.holdings.find((item) => item.id === HOLDING_ID);
      const brl = response.body.holdings.find(
        (item) => item.id === BRL_HOLDING_ID,
      );
      assert.equal(usd.valueBase, 10000);
      assert.equal(brl.valueBase, 1000);
      assert.equal(usd.weight, 0.9091);
      assert.equal(brl.weight, 0.0909);

      const weights = response.body.allocation.byAssetClass.reduce(
        (sum, item) => sum + item.weight,
        0,
      );
      assert.equal(Math.round(weights * 10000), 10000);
    });
  });

  it('returns 12 month-end points with price history and quantities', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount({ initialBalance: 10000 }));
      data.holdings.push(holdingFor({ quantity: '10', since: '2025-01-01' }));
      data.prices.AAPL = priceFor({
        price: 1300,
        history: [
          { date: '2025-12-31', price: 900 },
          { date: '2026-03-31', price: 1100 },
          { date: '2026-05-31', price: 1300 },
        ],
      });
      data.activities.push(activityFor({ date: '2026-05-10' }));
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/portfolio/history', {
        query: { months: 12 },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.items.length, 12);
      assert.equal(response.body.items[0].month, '2025-07');
      assert.equal(response.body.items[11].month, '2026-06');

      const byMonth = new Map(
        response.body.items.map((item) => [item.month, item]),
      );
      assert.deepEqual(byMonth.get('2025-07'), {
        month: '2025-07',
        value: 5000,
        cost: 5000,
        gain: 0,
        basis: 'estimated',
      });
      assert.deepEqual(byMonth.get('2025-12'), {
        month: '2025-12',
        value: 4500,
        cost: 5000,
        gain: -500,
        basis: 'actual',
      });
      assert.deepEqual(byMonth.get('2026-04'), {
        month: '2026-04',
        value: 5500,
        cost: 5000,
        gain: 500,
        basis: 'actual',
      });
      assert.deepEqual(byMonth.get('2026-06'), {
        month: '2026-06',
        value: 13000,
        cost: 10000,
        gain: 3000,
        basis: 'actual',
      });
    });
  });

  it('rejects an invalid months query', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/portfolio/history', {
        query: { months: 'many' },
      });

      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['months']);
    });
  });

  it('adds explicit as-of valuation fields while preserving legacy totals', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(holdingFor({ quantity: '2', avgCost: 9000 }));
      data.prices.AAPL = priceFor({
        price: 10000,
        history: [{ date: '2026-01-01', price: 10000 }],
      });
    });
    await withServer(dataset, async (server) => {
      const response = await server.api('/api/portfolio?asOf=2026-06-01');
      assert.equal(response.status, 200);
      assert.equal(response.body.asOf, '2026-06-01');
      assert.equal(response.body.totalValue, 20000);
      assert.equal(response.body.holdings[0].valueMinor, 20000);
      assert.equal(response.body.holdings[0].basis, 'actual');
      assert.deepEqual(response.body.basisSummary, {
        actual: 1,
        estimated: 0,
        unavailable: 0,
      });
    });
  });

  it('values a mid-month return boundary for time-weighted return', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(
        holdingFor({
          quantity: '2',
          avgCost: 9000,
          since: '2025-01-01',
        }),
      );
      data.prices.AAPL = priceFor({
        price: 10000,
        history: [{ date: '2025-06-30', price: 9000 }],
      });
    });
    await withServer(dataset, async (server) => {
      const response = await server.api('/api/portfolio?asOf=2026-06-15');
      assert.equal(response.status, 200);
      assert.equal(response.body.returns.timeWeighted.available, true);
    });
  });

  it('reports the date when a required return valuation is unavailable', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(
        holdingFor({
          terms: {
            valuationMode: 'cdi',
            principalMinor: 10000,
            applicationDate: '2025-01-01',
            annualRate: '0',
            indexMultiplier: '100',
            rateType: 'compound',
            dayCount: '252',
          },
        }),
      );
    });
    await withServer(dataset, async (server) => {
      const response = await server.api('/api/portfolio?asOf=2026-06-15');
      assert.equal(response.status, 200);
      assert.equal(response.body.returns.timeWeighted.available, false);
      assert.match(
        response.body.returns.timeWeighted.reason,
        /valuation is unavailable at/,
      );
    });
  });

  it('treats investment income as internal and values dated external transfers', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.accounts.push({
        ...investmentAccount({
          id: '55555555-5555-4555-8555-555555555555',
          name: 'Checking',
          type: 'checking',
        }),
      });
      data.holdings.push(
        holdingFor({
          quantity: '2',
          avgCost: 9000,
          since: '2025-01-01',
        }),
      );
      data.prices.AAPL = priceFor({
        price: 10000,
        history: [{ date: '2025-06-30', price: 9000 }],
      });
      const transaction = (id, kind, date, fields = {}) => ({
        id,
        date,
        kind,
        amount: 1000,
        currency: 'USD',
        accountId: INVESTMENT_ID,
        paymentMethod: null,
        toAccountId: null,
        toAmount: null,
        toCurrency: null,
        categoryId: null,
        payee: 'Investment activity',
        note: null,
        status: 'cleared',
        recurringId: null,
        tags: [],
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
        ...fields,
      });
      data.transactions.push(
        transaction(
          '99999999-9999-4999-8999-999999999991',
          'income',
          '2026-02-10',
        ),
        transaction(
          '99999999-9999-4999-8999-999999999992',
          'transfer',
          '2026-03-15',
          {
            accountId: '55555555-5555-4555-8555-555555555555',
            toAccountId: INVESTMENT_ID,
            toAmount: 1000,
            toCurrency: 'USD',
          },
        ),
      );
    });
    await withServer(dataset, async (server) => {
      const response = await server.api('/api/portfolio?asOf=2026-06-15');
      assert.equal(response.status, 200);
      assert.equal(response.body.returns.netExternalFlowsMinor, 1000);
      assert.equal(response.body.returns.timeWeighted.available, true);
      assert.match(
        response.body.returns.boundary,
        /income and expenses.*internal/,
      );
    });
  });

  it('rejects future and malformed as-of dates', async () => {
    await withServer(undefined, async (server) => {
      for (const asOf of ['2026-06-16', '2026-02-30']) {
        const response = await server.api(`/api/portfolio?asOf=${asOf}`);
        assert.equal(response.status, 400);
        assert.deepEqual(detailFields(response), ['asOf']);
      }
    });
  });

  it('returns a terms-based detail valuation and a 12-month history', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(
        holdingFor({
          terms: {
            valuationMode: 'fixed-rate',
            principalMinor: 10000,
            applicationDate: '2026-01-01',
            annualRate: '0.1',
            rateType: 'compound',
            dayCount: '365',
          },
        }),
      );
    });
    await withServer(dataset, async (server) => {
      const response = await server.api(
        `/api/holdings/${HOLDING_ID}?asOf=2026-06-01`,
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.calculation.basis, 'estimated');
      assert.ok(response.body.calculation.explanation.length > 0);
      assert.equal(response.body.history.length, 12);
    });
  });

  it('uses remaining replayed lot cost as fixed-income principal basis', async () => {
    const eventRecord = (id, date, type, fields) => ({
      id,
      holdingId: HOLDING_ID,
      accountId: INVESTMENT_ID,
      date,
      type,
      quantity: null,
      priceMinor: null,
      amountMinor: 10000,
      currency: 'USD',
      feeMinor: 0,
      taxMinor: 0,
      withholdingMinor: 0,
      lotId: null,
      replacesEventId: null,
      activityId: null,
      transactionId: null,
      note: null,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      ...fields,
    });
    const fixedHolding = holdingFor({
      quantity: '1',
      avgCost: 10000,
      terms: {
        valuationMode: 'fixed-rate',
        principalMinor: 10000,
        applicationDate: '2026-01-01',
        annualRate: '0',
        rateType: 'compound',
        dayCount: '365',
      },
    });
    const withoutEvents = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(fixedHolding);
    });
    const addedLot = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(fixedHolding);
      data.investmentEvents.push(
        eventRecord(
          '99999999-9999-4999-8999-999999999991',
          '2026-02-01',
          'buy',
          {
            quantity: '1',
          },
        ),
      );
    });
    const partialRedemption = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(fixedHolding);
      data.investmentEvents.push(
        eventRecord(
          '99999999-9999-4999-8999-999999999992',
          '2026-02-01',
          'sell',
          {
            quantity: '0.5',
          },
        ),
      );
    });
    for (const [dataset, expected] of [
      [withoutEvents, 10000],
      [addedLot, 20000],
      [partialRedemption, 5000],
    ]) {
      await withServer(dataset, async (server) => {
        const response = await server.api(
          `/api/holdings/${HOLDING_ID}?asOf=2026-06-01`,
        );
        assert.equal(response.status, 200);
        assert.equal(response.body.calculation.grossMinor, expected);
      });
    }
  });

  it('uses the latest dated manual valuation before a terms estimate', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(
        holdingFor({
          terms: {
            valuationMode: 'fixed-rate',
            principalMinor: 10000,
            applicationDate: '2026-01-01',
            annualRate: '0.1',
            rateType: 'compound',
            dayCount: '365',
          },
        }),
      );
      data.investmentValuations.push({
        id: '99999999-9999-4999-8999-999999999999',
        holdingId: HOLDING_ID,
        accountId: INVESTMENT_ID,
        date: '2026-05-01',
        valueMinor: 12345,
        currency: 'USD',
        source: 'manual',
        note: null,
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      });
    });
    await withServer(dataset, async (server) => {
      const response = await server.api(
        `/api/holdings/${HOLDING_ID}?asOf=2026-06-01`,
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.calculation.basis, 'actual');
      assert.equal(response.body.history.at(-1).valueMinor, 12345);
      assert.match(response.body.calculation.explanation[0], /2026-05-01/);
    });
  });
});

describe('prices first version', () => {
  it('updates a price, appends history and moves the portfolio value', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(holdingFor());
      data.prices.AAPL = priceFor();
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'AAPL', price: 1500, currency: 'USD' },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.price, 1500);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.source, 'manual');
      assert.equal(response.body.updatedAt, ISO_NOW);
      assert.equal(response.body.history.length, 2);

      const portfolio = await server.api('/api/portfolio');
      assert.equal(portfolio.body.holdings[0].price, 1500);
      assert.equal(portfolio.body.holdings[0].value, 15000);
    });
  });

  it('rejects a currency change and keeps the entry', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(investmentAccount());
      data.holdings.push(holdingFor());
      data.prices.AAPL = priceFor();
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'AAPL', price: 1500, currency: 'BRL' },
      });

      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['currency']);

      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.prices.AAPL.price, 1200);
      assert.equal(exported.body.data.prices.AAPL.history.length, 1);
    });
  });

  it('stores a price for a symbol no holding uses', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'msft', price: 5000, currency: 'USD' },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.currency, 'USD');

      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.prices.MSFT.price, 5000);
      assert.equal(exported.body.data.prices.MSFT.source, 'manual');
    });
  });

  it('answers 404 for an unknown holding', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api(`/api/holdings/${UNKNOWN_ID}`, {
        method: 'PUT',
        body: { name: 'Missing' },
      });

      assert.equal(response.status, 404);
      assert.equal(response.body.error.code, 'NOT_FOUND');
    });
  });
});

describe('investments persistence', () => {
  it('reopens with the state committed by every mutating call', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-investments-persist-'));
    const server = await startTestServer({ dataDir, now: NOW });
    let expected;
    try {
      const account = await createInvestmentAccount(server.api, {
        initialBalance: 50000,
      });
      const holding = await createHolding(server.api, account.id);
      const buy = await server.api(`/api/holdings/${holding.id}/activity`, {
        method: 'POST',
        body: {
          date: '2026-06-10',
          type: 'buy',
          quantity: '2',
          price: 1500,
        },
      });
      assert.equal(buy.status, 201);
      const price = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'AAPL', price: 1800, currency: 'USD' },
      });
      assert.equal(price.status, 200);
      expected = (await server.api('/api/export')).body.data;
    } finally {
      await server.close();
    }

    const reopened = await openStore({ dataDir, now: NOW });
    try {
      assert.deepEqual(reopened.data, expected);
      assert.doesNotThrow(() => validateStore(reopened.data));
    } finally {
      await reopened.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

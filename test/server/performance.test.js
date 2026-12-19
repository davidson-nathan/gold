import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  budgetAdherence,
  goalPlan,
  portfolioPerformance,
  savingsRateSummary,
} from '../../server/domain/performance.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const TODAY = '2026-06-15';
const NOW = () => new Date(`${TODAY}T12:00:00.000Z`);
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const CHECKING_ID = '11111111-1111-4111-8111-111111111111';
const INVESTMENT_ID = '22222222-2222-4222-8222-222222222222';
const HOLDING_ID = '33333333-3333-4333-8333-333333333333';

function makeStore(mutator = () => {}) {
  const store = createEmptyStore();
  store.accounts.push(account(CHECKING_ID, 'checking'));
  store.accounts.push(account(INVESTMENT_ID, 'investment'));
  mutator(store);
  return store;
}

function account(id, type, overrides = {}) {
  return {
    id,
    name: type === 'investment' ? 'Brokerage' : 'Checking',
    type,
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

function transaction(overrides = {}) {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    date: '2026-06-10',
    kind: 'transfer',
    amount: 0,
    currency: 'USD',
    accountId: CHECKING_ID,
    toAccountId: INVESTMENT_ID,
    toAmount: 0,
    toCurrency: 'USD',
    categoryId: null,
    payee: 'Transfer',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function holding(overrides = {}) {
  return {
    id: HOLDING_ID,
    accountId: INVESTMENT_ID,
    currency: 'USD',
    symbol: 'ABC',
    name: 'Example holding',
    assetClass: 'stock',
    quantity: '10',
    avgCost: 10000,
    since: '2026-01-05',
    note: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function budgetStore() {
  const store = makeStore();
  const groceries = store.categories.find(
    (category) => category.name === 'Groceries',
  );
  for (const [month, amount] of [
    ['2026-04', 8000],
    ['2026-05', 12000],
    ['2026-06', 5000],
  ]) {
    store.budgets.push({
      id: `${month}-budget`,
      month,
      scopeType: 'category',
      scopeId: groceries.id,
      amount: 10000,
      currency: 'USD',
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    store.transactions.push(
      transaction({
        id: `${month}-expense`,
        date: `${month}-10`,
        kind: 'expense',
        amount,
        accountId: CHECKING_ID,
        toAccountId: null,
        toAmount: null,
        toCurrency: null,
        categoryId: groceries.id,
      }),
    );
  }
  return store;
}

describe('performance domain', () => {
  it('measures gains separately from external contributions', () => {
    const store = makeStore((data) => {
      data.holdings.push(holding());
      data.activities.push({
        id: '55555555-5555-4555-8555-555555555555',
        holdingId: HOLDING_ID,
        accountId: INVESTMENT_ID,
        date: '2026-01-05',
        type: 'buy',
        currency: 'USD',
        quantity: '10',
        price: 10000,
        fee: 0,
        amount: 100000,
        realizedGain: null,
        note: null,
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      });
      data.transactions.push(
        transaction({
          date: '2026-01-05',
          amount: 100000,
          toAmount: 100000,
        }),
      );
      data.prices.ABC = {
        currency: 'USD',
        price: 11000,
        updatedAt: TIMESTAMP,
        source: 'manual',
        history: [
          { date: '2026-01-05', price: 10000 },
          { date: '2026-06-10', price: 11000 },
        ],
      };
    });
    const result = portfolioPerformance(store, {
      months: 6,
      now: NOW,
      settings: store.settings,
    });
    assert.equal(result.gain, 10000);
    assert.equal(result.return, 0.1);
    assert.equal(result.netFlows, 0);
    assert.equal(result.annualized, null);
  });

  it('weights a current-month contribution by its posting date', () => {
    const store = makeStore((data) => {
      data.holdings.push(holding());
      data.prices.ABC = {
        currency: 'USD',
        price: 10000,
        history: [{ date: '2026-01-01', price: 10000 }],
      };
      data.transactions.push(transaction({ amount: 50000, toAmount: 50000 }));
    });
    const result = portfolioPerformance(store, {
      months: 6,
      now: NOW,
      settings: store.settings,
    });
    const june = result.items.at(-1);
    assert.equal(june.flows, 50000);
    assert.equal(june.gain, 0);
    assert.equal(june.return, 0);
  });

  it('returns zero when a contribution and valuation occur on the same day', () => {
    const store = makeStore((data) => {
      data.transactions.push(
        transaction({ amount: 10000, toAmount: 10000, date: TODAY }),
      );
    });
    assert.equal(
      portfolioPerformance(store, {
        months: 1,
        now: NOW,
        settings: store.settings,
      }).return,
      0,
    );
  });

  it('counts investment-account income as portfolio gain, not an external flow', () => {
    const store = makeStore((data) => {
      data.transactions.push(
        transaction({
          kind: 'income',
          amount: 5000,
          accountId: INVESTMENT_ID,
          toAccountId: null,
          toAmount: null,
          toCurrency: null,
        }),
      );
    });
    const result = portfolioPerformance(store, {
      months: 6,
      now: NOW,
      settings: store.settings,
    });
    assert.equal(result.gain, 5000);
    assert.equal(result.netFlows, 0);
  });

  it('annualizes a return across the exact valuation dates', () => {
    const store = makeStore((data) => {
      data.holdings.push(
        holding({
          quantity: '1',
          avgCost: 10000,
          since: '2025-05-01',
        }),
      );
      data.prices.ABC = {
        currency: 'USD',
        price: 11000,
        history: [
          { date: '2025-05-01', price: 10000 },
          { date: '2026-06-10', price: 11000 },
        ],
      };
    });
    const result = portfolioPerformance(store, {
      months: 14,
      now: NOW,
      settings: store.settings,
    });
    assert.equal(
      result.annualized,
      Number((1.1 ** (365 / 380) - 1).toFixed(4)),
    );
  });

  it('reports missing price history and handles an empty portfolio', () => {
    const store = makeStore((data) => {
      data.holdings.push(holding());
      data.prices = {};
    });
    const result = portfolioPerformance(store, {
      months: 1,
      now: NOW,
      settings: store.settings,
    });
    assert.equal(result.unpricedHoldings, 1);
    assert.equal(result.lastPriceDate, null);

    const empty = createEmptyStore();
    const emptyResult = portfolioPerformance(empty, {
      months: 1,
      now: NOW,
      settings: empty.settings,
    });
    assert.equal(emptyResult.return, 0);
    assert.equal(emptyResult.gain, 0);
    assert.equal(emptyResult.netFlows, 0);
    assert.equal(emptyResult.annualized, null);
  });

  it('summarizes monthly budget overruns and the worst overrun', () => {
    const result = budgetAdherence(budgetStore(), {
      months: 3,
      now: NOW,
      settings: createEmptyStore().settings,
    });
    assert.deepEqual(
      result.items.map((item) => item.over),
      [0, 1, 0],
    );
    assert.equal(result.monthsWithBudgets, 3);
    assert.equal(result.monthsOnBudget, 2);
    assert.deepEqual(result.items[1].worst, {
      scopeName: 'Groceries',
      amountBase: 2000,
    });
    assert.deepEqual(
      result.items.filter((item) => item.current).map((item) => item.month),
      ['2026-06'],
    );
  });

  it('averages savings rates across months with income', () => {
    const store = makeStore((data) => {
      for (const [month, income, expenses] of [
        ['2026-04', 1000000, 800000],
        ['2026-05', 0, 500000],
        ['2026-06', 2000000, 1000000],
      ]) {
        data.transactions.push(
          transaction({
            id: `${month}-income`,
            date: `${month}-10`,
            kind: 'income',
            amount: income,
            accountId: CHECKING_ID,
            toAccountId: null,
            toAmount: null,
            toCurrency: null,
          }),
          transaction({
            id: `${month}-expense`,
            date: `${month}-11`,
            kind: 'expense',
            amount: expenses,
            accountId: CHECKING_ID,
            toAccountId: null,
            toAmount: null,
            toCurrency: null,
          }),
        );
      }
    });
    const result = savingsRateSummary(store, {
      months: 3,
      now: NOW,
      settings: store.settings,
    });
    assert.equal(result.average, 0.4);
    assert.equal(result.latest, 0.5);
  });

  it('compares goal progress to schedule and excludes archived goals', () => {
    const store = createEmptyStore();
    const target = {
      name: 'Vacation',
      targetAmount: 10000,
      currency: 'USD',
      targetDate: '2027-01-01',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    store.goals.push(
      { id: 'goal-on-track', archived: false, ...target },
      { id: 'goal-behind', archived: false, ...target, name: 'House' },
      { id: 'goal-archived', archived: true, ...target, name: 'Archived' },
    );
    store.contributions.push(
      {
        id: 'contribution-on-track',
        goalId: 'goal-on-track',
        date: '2026-06-01',
        amount: 5000,
        currency: 'USD',
      },
      {
        id: 'contribution-behind',
        goalId: 'goal-behind',
        date: '2026-06-01',
        amount: 2000,
        currency: 'USD',
      },
    );
    const result = goalPlan(store, {
      now: NOW,
      settings: store.settings,
    });
    assert.equal(result.total, 2);
    assert.equal(result.items[0].expectedProgress, 0.4521);
    assert.equal(
      result.items.find((item) => item.id === 'goal-on-track').status,
      'on-track',
    );
    assert.equal(
      result.items.find((item) => item.id === 'goal-behind').status,
      'behind',
    );
  });
});

describe('performance report route', () => {
  async function withServer(run) {
    const server = await startTestServer({
      dataset: createEmptyStore(),
      now: NOW,
    });
    try {
      await run(server);
    } finally {
      await server.close();
    }
  }

  it('returns the performance report and defaults to twelve months', async () => {
    await withServer(async (server) => {
      const response = await server.api('/api/reports/performance');

      assert.equal(response.status, 200);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.months, 12);
      assert.equal(response.body.from, '2025-07');
      assert.equal(response.body.to, '2026-06');
      assert.ok(response.body.portfolio);
      assert.ok(response.body.budgets);
      assert.ok(response.body.savingsRate);
      assert.ok(response.body.goals);
    });
  });

  it('validates and clamps the requested month window', async () => {
    await withServer(async (server) => {
      const invalid = await server.api('/api/reports/performance', {
        query: { months: 'abc' },
      });
      const tooMany = await server.api('/api/reports/performance', {
        query: { months: 99 },
      });

      assert.equal(invalid.status, 400);
      assert.ok(
        invalid.body.error.details.some((detail) => detail.field === 'months'),
      );
      assert.equal(tooMany.status, 200);
      assert.equal(tooMany.body.months, 60);
    });
  });

  it('returns zero figures and no savings rate for an empty store', async () => {
    await withServer(async (server) => {
      const response = await server.api('/api/reports/performance');
      const { portfolio, budgets, savingsRate, goals } = response.body;

      assert.equal(portfolio.return, 0);
      assert.equal(portfolio.gain, 0);
      assert.equal(portfolio.netFlows, 0);
      assert.equal(savingsRate.average, null);
      assert.equal(budgets.monthsOnBudget, 0);
      assert.equal(budgets.monthsWithBudgets, 0);
      assert.equal(goals.total, 0);
    });
  });
});

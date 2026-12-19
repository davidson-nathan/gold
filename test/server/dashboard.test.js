import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toBase } from '../../server/domain/money.js';
import { today } from '../../server/domain/dates.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { createDemoData } from '../../server/store/seed.js';
import { startTestServer } from '../helpers.js';

const TODAY = '2026-06-15';
const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const JUNE = '2026-06';

const USD_CHECKING = '11111111-1111-4111-8111-111111111111';
const BRL_CHECKING = '33333333-3333-4333-8333-333333333333';
const CREDIT_CARD = '22222222-2222-4222-8222-222222222222';
const GOAL_ID = '55555555-5555-4555-8555-555555555555';
const BUDGET_ID = '66666666-6666-4666-8666-666666666666';
const RULE_ID = '77777777-7777-4777-8777-777777777777';
const CONTRIBUTION_ID = '88888888-8888-4888-8888-888888888888';

const SEEDED = createEmptyStore();

function categoryByName(name) {
  const category = SEEDED.categories.find((item) => item.name === name);
  if (!category) {
    throw new Error(`Missing seeded category: ${name}`);
  }
  return category;
}

const GROCERIES = categoryByName('Groceries');
const RENT = categoryByName('Rent');

let idCounter = 0;
function nextId() {
  idCounter += 1;
  return `bbbbbbbb-bbbb-4bbb-8bbb-${String(idCounter).padStart(12, '0')}`;
}

function cardId(index) {
  return `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`;
}

function account(overrides = {}) {
  return {
    id: USD_CHECKING,
    name: 'Everyday Checking',
    type: 'checking',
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
    id: nextId(),
    date: '2026-06-05',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: GROCERIES.id,
    payee: 'Store',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function recurring(overrides = {}) {
  return {
    id: RULE_ID,
    type: 'bill',
    name: 'Rent',
    amount: 5000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-01',
    dayOfMonth: 16,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: true,
    notifyDaysBefore: 3,
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: RENT.id,
    payee: 'Landlord',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-01', amount: 5000 }],
    nextDue: '2026-06-16',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function goal(overrides = {}) {
  return {
    id: GOAL_ID,
    name: 'Emergency fund',
    targetAmount: 10000,
    currency: 'USD',
    targetDate: '2026-12-31',
    linkedAccountId: null,
    color: '#1f9d6a',
    icon: 'shield-check',
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function contribution(overrides = {}) {
  return {
    id: CONTRIBUTION_ID,
    goalId: GOAL_ID,
    date: '2026-02-01',
    amount: 100,
    currency: 'USD',
    note: null,
    transactionId: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function mixedStore() {
  const data = createEmptyStore();
  data.accounts.push(account({ initialBalance: 10000 }));
  data.accounts.push(
    account({
      id: BRL_CHECKING,
      name: 'BRL Checking',
      currency: 'BRL',
      initialBalance: 54000,
    }),
  );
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

function collectNumbers(value, found = []) {
  if (typeof value === 'number') {
    found.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectNumbers(item, found);
    }
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) {
      collectNumbers(item, found);
    }
  }
  return found;
}

function insightById(insights, id) {
  return insights.find((item) => item.id === id);
}

const SEVERITY_RANK = { alert: 0, warning: 1, info: 2 };

describe('dashboard aggregate', () => {
  it('reports the base currency net worth of mixed-currency accounts', async () => {
    await withServer(mixedStore(), async (server) => {
      const response = await server.api('/api/dashboard');

      assert.equal(response.status, 200);
      assert.equal(response.body.asOf, today(NOW()));
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.netWorth, 20000);
      assert.equal(response.body.assets, 20000);
      assert.equal(response.body.liabilities, 0);
      assert.equal(
        response.body.groups.cash +
          response.body.groups.investments -
          response.body.groups.debt,
        response.body.netWorth,
      );
    });
  });

  it('reports the same store in BRL after the base currency changes', async () => {
    await withServer(mixedStore(), async (server) => {
      const updated = await server.api('/api/settings', {
        method: 'PUT',
        body: { currency: 'BRL' },
      });
      assert.equal(updated.status, 200);

      const response = await server.api('/api/dashboard');
      assert.equal(response.body.currency, 'BRL');
      assert.equal(response.body.netWorth, 108000);
    });
  });

  it('converts the BRL account with a custom exchange rate', async () => {
    await withServer(mixedStore(), async (server) => {
      await server.api('/api/settings', {
        method: 'PUT',
        body: { fxRates: { USD: 1, BRL: 5 } },
      });

      const response = await server.api('/api/dashboard');
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.byCurrency.BRL.assets, 54000);
      assert.equal(
        toBase(response.body.byCurrency.BRL.assets, 'BRL', {
          currency: 'USD',
          fxRates: { USD: 1, BRL: 5 },
        }),
        10800,
      );
      assert.equal(response.body.netWorth, 20800);
    });
  });

  it('reports one byCurrency entry per currency whose converted net worth adds up', async () => {
    await withServer(mixedStore(), async (server) => {
      const response = await server.api('/api/dashboard');
      const settings = (await server.api('/api/settings')).body;
      const byCurrency = response.body.byCurrency;

      assert.deepEqual(Object.keys(byCurrency).sort(), ['BRL', 'USD']);
      for (const bucket of Object.values(byCurrency)) {
        assert.equal(typeof bucket.assets, 'number');
        assert.equal(typeof bucket.liabilities, 'number');
        assert.equal(bucket.netWorth, bucket.assets - bucket.liabilities);
      }

      const converted = Object.entries(byCurrency).reduce(
        (sum, [currency, bucket]) =>
          sum + toBase(bucket.netWorth, currency, settings),
        0,
      );
      assert.equal(converted, response.body.netWorth);
    });
  });

  it('returns every dashboard field for the demo dataset', async () => {
    const demo = createDemoData({ today: TODAY, seed: 1 });
    await withServer(demo, async (server) => {
      const { body } = await server.api('/api/dashboard');

      for (const field of [
        'asOf',
        'currency',
        'netWorth',
        'netWorthChange30d',
        'assets',
        'liabilities',
        'byCurrency',
        'groups',
        'month',
        'recentTransactions',
        'upcoming',
        'goals',
        'budgetsNearLimit',
        'insights',
        'netWorthHistory',
      ]) {
        assert.ok(field in body, `Expected ${field}.`);
      }
      assert.deepEqual(Object.keys(body.groups).sort(), [
        'cash',
        'debt',
        'investments',
      ]);
      assert.deepEqual(Object.keys(body.month).sort(), [
        'budgetSpent',
        'budgetTotal',
        'expenses',
        'income',
        'savingsRate',
      ]);
    });
  });

  it('keeps every demo number finite and net worth equal to assets minus liabilities', async () => {
    const demo = createDemoData({ today: TODAY, seed: 1 });
    await withServer(demo, async (server) => {
      const { body } = await server.api('/api/dashboard');

      for (const value of collectNumbers(body)) {
        assert.ok(
          Number.isFinite(value),
          `Expected a finite number, got ${value}.`,
        );
      }
      assert.equal(body.netWorth, body.assets - body.liabilities);
    });
  });

  it('caps and orders the demo collections', async () => {
    const demo = createDemoData({ today: TODAY, seed: 1 });
    await withServer(demo, async (server) => {
      const { body } = await server.api('/api/dashboard');

      assert.ok(body.recentTransactions.length <= 8);
      for (let index = 1; index < body.recentTransactions.length; index += 1) {
        assert.ok(
          body.recentTransactions[index - 1].date >=
            body.recentTransactions[index].date,
        );
      }
      for (const item of body.recentTransactions) {
        assert.equal(typeof item.currency, 'string');
      }

      for (let index = 1; index < body.upcoming.length; index += 1) {
        assert.ok(body.upcoming[index - 1].date <= body.upcoming[index].date);
      }
      for (const item of body.upcoming) {
        assert.ok(item.daysUntil >= 0 && item.daysUntil <= 13);
        assert.equal(typeof item.currency, 'string');
      }

      for (const item of body.goals) {
        assert.equal(item.archived, false);
        assert.equal(typeof item.progress, 'number');
        assert.equal(typeof item.status, 'string');
      }

      assert.ok(body.budgetsNearLimit.length <= 4);
      for (let index = 1; index < body.budgetsNearLimit.length; index += 1) {
        assert.ok(
          body.budgetsNearLimit[index - 1].progress >=
            body.budgetsNearLimit[index].progress,
        );
      }

      assert.ok(body.insights.length <= 5);
      for (let index = 1; index < body.insights.length; index += 1) {
        assert.ok(
          SEVERITY_RANK[body.insights[index - 1].severity] <=
            SEVERITY_RANK[body.insights[index].severity],
        );
      }

      assert.equal(body.netWorthHistory.length, 12);
      for (const point of body.netWorthHistory) {
        assert.equal(typeof point.month, 'string');
        assert.equal(typeof point.netWorth, 'number');
      }
    });
  });

  it('returns a zero-filled payload for the empty store', async () => {
    await withServer(undefined, async (server) => {
      const { body } = await server.api('/api/dashboard');

      assert.equal(body.netWorth, 0);
      assert.equal(body.netWorthChange30d, 0);
      assert.equal(body.assets, 0);
      assert.equal(body.liabilities, 0);
      assert.deepEqual(body.byCurrency, {});
      assert.deepEqual(body.groups, { cash: 0, investments: 0, debt: 0 });
      assert.equal(body.month.income, 0);
      assert.equal(body.month.expenses, 0);
      assert.equal(body.month.budgetTotal, 0);
      assert.equal(body.month.budgetSpent, 0);
      assert.equal(body.month.savingsRate, null);
      assert.deepEqual(body.recentTransactions, []);
      assert.deepEqual(body.upcoming, []);
      assert.deepEqual(body.goals, []);
      assert.deepEqual(body.budgetsNearLimit, []);
      assert.deepEqual(body.insights, []);
      assert.equal(body.netWorthHistory.length, 12);
      for (const point of body.netWorthHistory) {
        assert.equal(point.netWorth, 0);
      }
    });
  });

  it('serves the dashboard insights from the same rules as /api/insights', async () => {
    const data = createEmptyStore();
    for (let index = 0; index < 3; index += 1) {
      data.accounts.push(
        account({
          id: cardId(index),
          name: `Card ${index}`,
          type: 'credit',
          initialBalance: -95000,
          creditLimit: 100000,
          statementDay: 5,
          dueDay: 25,
          minPaymentRate: 0.02,
          minPaymentFloor: 2500,
        }),
      );
    }
    data.accounts.push(account({ initialBalance: 10000 }));
    data.budgets.push({
      id: BUDGET_ID,
      month: JUNE,
      scopeType: 'category',
      scopeId: GROCERIES.id,
      amount: 5000,
      currency: 'USD',
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    data.transactions.push(transaction({ amount: 6000 }));
    data.goals.push(goal({ targetAmount: 100 }));
    data.contributions.push(contribution({ amount: 100 }));

    await withServer(data, async (server) => {
      const standalone = await server.api('/api/insights');
      const dashboard = await server.api('/api/dashboard');

      assert.ok(standalone.body.length > 5);
      assert.equal(dashboard.body.insights.length, 5);
      assert.deepEqual(dashboard.body.insights, standalone.body.slice(0, 5));
      assert.ok(
        dashboard.body.insights.some(
          (item) => item.id === 'forecast-overspend',
        ),
      );
    });
  });

  it('leaves the store unchanged', async () => {
    const dataset = createDemoData({ today: TODAY, seed: 1 });
    await withServer(dataset, async (server) => {
      const before = await server.api('/api/export');
      const response = await server.api('/api/dashboard');
      const after = await server.api('/api/export');

      assert.equal(response.status, 200);
      assert.deepEqual(after.body.data, before.body.data);
    });
  });
});

describe('insight rules', () => {
  it('warns for liquid shortfalls only with at least 30 days of history', async () => {
    const enoughHistory = createEmptyStore();
    enoughHistory.accounts.push(account({ initialBalance: 100000 }));
    enoughHistory.transactions.push(
      transaction({ date: '2026-05-01', amount: 2000000 }),
    );

    await withServer(enoughHistory, async (server) => {
      const { body } = await server.api('/api/insights');
      const warnings = body.filter((item) => item.id === 'balance-shortfall');

      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].severity, 'warning');
      assert.match(warnings[0].title, /Everyday Checking/);
      assert.match(warnings[0].message, /USD/);
      assert.match(warnings[0].message, /2026-/);
      assert.deepEqual(warnings[0].action, {
        label: 'View forecast',
        route: `/reports?tab=forecast&accountId=${USD_CHECKING}`,
      });
    });

    const shortHistory = createEmptyStore();
    shortHistory.accounts.push(account({ initialBalance: 100000 }));
    shortHistory.transactions.push(
      transaction({ date: '2026-06-06', amount: 2000000 }),
    );
    await withServer(shortHistory, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(
        body.filter((item) => item.id === 'balance-shortfall').length,
        0,
      );
    });
  });

  it('does not report a credit card projected beyond its limit as a cash shortfall', async () => {
    const data = createEmptyStore();
    data.accounts.push(
      account({
        id: CREDIT_CARD,
        name: 'Rewards Card',
        type: 'credit',
        initialBalance: -100000,
        creditLimit: 50000,
        statementDay: 5,
        dueDay: 25,
      }),
    );
    data.transactions.push(
      transaction({
        date: '2026-05-01',
        amount: 200000,
        accountId: CREDIT_CARD,
      }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(
        body.filter((item) => item.id === 'balance-shortfall').length,
        0,
      );
    });
  });

  it('warns once for each budget projected below zero', async () => {
    const data = createEmptyStore();
    data.accounts.push(account({ initialBalance: 100000 }));
    data.budgets.push({
      id: BUDGET_ID,
      month: JUNE,
      scopeType: 'category',
      scopeId: GROCERIES.id,
      amount: 5000,
      currency: 'USD',
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    data.transactions.push(transaction({ amount: 6000 }));

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      const forecasts = body.filter((item) => item.id === 'forecast-overspend');

      assert.equal(forecasts.length, 1);
      assert.equal(forecasts[0].severity, 'warning');
      assert.deepEqual(forecasts[0].action, {
        label: 'View budgets',
        route: '/budgets',
      });
    });
  });

  it('warns when card utilization is above 30 percent', async () => {
    const data = createEmptyStore();
    data.accounts.push(
      account({
        id: CREDIT_CARD,
        name: 'Rewards Card',
        type: 'credit',
        initialBalance: -31000,
        creditLimit: 100000,
        statementDay: 5,
        dueDay: 25,
      }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      const item = insightById(body, 'card-utilization');

      assert.ok(item);
      assert.equal(item.severity, 'warning');
      assert.equal(typeof item.title, 'string');
      assert.equal(typeof item.message, 'string');
      assert.equal(item.action.route, '/cards');
    });
  });

  it('alerts when card utilization is above 90 percent', async () => {
    const data = createEmptyStore();
    data.accounts.push(
      account({
        id: CREDIT_CARD,
        name: 'Rewards Card',
        type: 'credit',
        initialBalance: -91000,
        creditLimit: 100000,
        statementDay: 5,
        dueDay: 25,
      }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(insightById(body, 'card-utilization').severity, 'alert');
    });
  });

  it('stays silent when card utilization is low', async () => {
    const data = createEmptyStore();
    data.accounts.push(
      account({
        id: CREDIT_CARD,
        name: 'Rewards Card',
        type: 'credit',
        initialBalance: -10000,
        creditLimit: 100000,
        statementDay: 5,
        dueDay: 25,
      }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(insightById(body, 'card-utilization'), undefined);
    });
  });

  it('warns when bills due soon exceed checking and savings', async () => {
    const data = createEmptyStore();
    data.accounts.push(account({ initialBalance: 1000 }));
    data.recurring.push(recurring({ amount: 5000 }));

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      const item = insightById(body, 'bills-exceed-balances');

      assert.ok(item);
      assert.equal(item.severity, 'warning');
      assert.equal(item.action.route, '/recurring');
    });
  });

  it('stays silent when balances cover the bills', async () => {
    const data = createEmptyStore();
    data.accounts.push(account({ initialBalance: 100000 }));
    data.recurring.push(recurring({ amount: 5000 }));

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(insightById(body, 'bills-exceed-balances'), undefined);
    });
  });

  it('converts a BRL bill before comparing it with USD balances', async () => {
    const data = createEmptyStore();
    data.accounts.push(account({ initialBalance: 15000 }));
    data.accounts.push(
      account({
        id: BRL_CHECKING,
        name: 'BRL Checking',
        currency: 'BRL',
        initialBalance: 0,
      }),
    );
    data.recurring.push(
      recurring({
        amount: 54000,
        currency: 'BRL',
        accountId: BRL_CHECKING,
        categoryId: RENT.id,
      }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(insightById(body, 'bills-exceed-balances'), undefined);
    });
  });

  it('fires when the converted BRL bill exceeds the USD balances', async () => {
    const data = createEmptyStore();
    data.accounts.push(account({ initialBalance: 15000 }));
    data.accounts.push(
      account({
        id: BRL_CHECKING,
        name: 'BRL Checking',
        currency: 'BRL',
        initialBalance: 0,
      }),
    );
    data.recurring.push(
      recurring({
        amount: 108000,
        currency: 'BRL',
        accountId: BRL_CHECKING,
        categoryId: RENT.id,
      }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(
        insightById(body, 'bills-exceed-balances').severity,
        'warning',
      );
    });
  });

  it('warns when an over budget is projected past its limit', async () => {
    const data = createEmptyStore();
    data.accounts.push(account({ initialBalance: 100000 }));
    data.budgets.push({
      id: BUDGET_ID,
      month: JUNE,
      scopeType: 'category',
      scopeId: GROCERIES.id,
      amount: 10000,
      currency: 'USD',
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    data.transactions.push(transaction({ date: '2026-06-05', amount: 6000 }));

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      const item = insightById(body, 'budget-projection');

      assert.ok(item);
      assert.equal(item.severity, 'warning');
      assert.equal(item.action.route, '/budgets');
    });
  });

  it('stays silent when the budget is not over pace', async () => {
    const data = createEmptyStore();
    data.accounts.push(account({ initialBalance: 100000 }));
    data.budgets.push({
      id: BUDGET_ID,
      month: JUNE,
      scopeType: 'category',
      scopeId: GROCERIES.id,
      amount: 50000,
      currency: 'USD',
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    data.transactions.push(transaction({ date: '2026-06-05', amount: 6000 }));

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(insightById(body, 'budget-projection'), undefined);
    });
  });

  it('warns when a subscription amount increased', async () => {
    const data = createEmptyStore();
    data.accounts.push(account());
    data.recurring.push(
      recurring({
        type: 'subscription',
        name: 'Streaming video',
        amount: 2000,
        amountHistory: [{ date: '2026-01-01', amount: 1500 }],
      }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      const item = insightById(body, 'subscription-increase');

      assert.ok(item);
      assert.equal(item.severity, 'warning');
    });
  });

  it('stays silent when a subscription amount did not increase', async () => {
    const data = createEmptyStore();
    data.accounts.push(account());
    data.recurring.push(
      recurring({
        type: 'subscription',
        name: 'Streaming video',
        amount: 2000,
        amountHistory: [{ date: '2026-01-01', amount: 2000 }],
      }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(insightById(body, 'subscription-increase'), undefined);
    });
  });

  it('warns for a goal behind schedule', async () => {
    const data = createEmptyStore();
    data.goals.push(goal());
    data.contributions.push(contribution({ amount: 100 }));

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      const item = insightById(body, 'goal-behind');

      assert.ok(item);
      assert.equal(item.severity, 'warning');
      assert.equal(item.action.route, '/goals');
      assert.equal(item.message, 'Saved 1.00 of 100.00 USD.');
    });
  });

  it('reports an achieved goal as info', async () => {
    const data = createEmptyStore();
    data.goals.push(goal({ targetAmount: 1000 }));
    data.contributions.push(contribution({ amount: 1000 }));

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      const item = insightById(body, 'goal-achieved');

      assert.ok(item);
      assert.equal(item.severity, 'info');
      assert.equal(item.message, 'Saved the full 10.00 USD.');
    });
  });

  it('warns about duplicate transactions within three days', async () => {
    const data = createEmptyStore();
    data.accounts.push(account());
    data.transactions.push(
      transaction({ date: '2026-06-10', amount: 1000, payee: 'Store' }),
      transaction({ date: '2026-06-12', amount: 1000, payee: 'Store' }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      const item = insightById(body, 'duplicate-transactions');

      assert.ok(item);
      assert.equal(item.severity, 'warning');
      assert.equal(item.action.route, '/transactions');
      assert.equal(
        item.message,
        '2 transactions of 10.00 USD on the same account within 3 days.',
      );
    });
  });

  it('stays silent when matching transactions are far apart', async () => {
    const data = createEmptyStore();
    data.accounts.push(account());
    data.transactions.push(
      transaction({ date: '2026-06-01', amount: 1000, payee: 'Store' }),
      transaction({ date: '2026-06-10', amount: 1000, payee: 'Store' }),
    );

    await withServer(data, async (server) => {
      const { body } = await server.api('/api/insights');
      assert.equal(insightById(body, 'duplicate-transactions'), undefined);
    });
  });
});

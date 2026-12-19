import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const JUNE = '2026-06';

const USD_CHECKING = '11111111-1111-4111-8111-111111111111';
const USD_CREDIT = '22222222-2222-4222-8222-222222222222';
const BRL_CHECKING = '33333333-3333-4333-8333-333333333333';
const USD_INVESTMENT = '44444444-4444-4444-8444-444444444444';
const HOLDING_ID = '77777777-7777-4777-8777-777777777777';

const SEEDED = createEmptyStore();

function categoryByName(name) {
  const category = SEEDED.categories.find((item) => item.name === name);
  if (!category) {
    throw new Error(`Missing seeded category: ${name}`);
  }
  return category;
}

const GROCERIES = categoryByName('Groceries');
const DINING = categoryByName('Dining');
const COFFEE = categoryByName('Coffee');
const RENT = categoryByName('Rent');
const SALARY = categoryByName('Salary');
const FREELANCE = categoryByName('Freelance');

let idCounter = 0;
function nextId() {
  idCounter += 1;
  return `bbbbbbbb-bbbb-4bbb-8bbb-${String(idCounter).padStart(12, '0')}`;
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

function budget(overrides = {}) {
  return {
    id: nextId(),
    month: JUNE,
    scopeType: 'category',
    scopeId: GROCERIES.id,
    amount: 10000,
    currency: 'USD',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function recurring(overrides = {}) {
  return {
    id: nextId(),
    type: 'bill',
    name: 'Internet',
    amount: 2000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-01',
    dayOfMonth: 1,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: true,
    notifyDaysBefore: 3,
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: GROCERIES.id,
    payee: 'Internet',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-01', amount: 2000 }],
    nextDue: '2026-07-01',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function baseStore(mutator = () => {}) {
  const data = createEmptyStore();
  data.accounts.push(account());
  data.accounts.push(
    account({ id: BRL_CHECKING, name: 'BRL Checking', currency: 'BRL' }),
  );
  data.accounts.push(
    account({
      id: USD_CREDIT,
      name: 'Rewards Card',
      type: 'credit',
      creditLimit: 500000,
      statementDay: 5,
      dueDay: 25,
      minPaymentRate: 0.02,
      minPaymentFloor: 2500,
    }),
  );
  mutator(data);
  return data;
}

function detailFields(response) {
  return response.body.error.details.map((detail) => detail.field);
}

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

function itemByMonth(items, month) {
  const item = items.find((entry) => entry.month === month);
  assert.ok(item, `Expected an item for ${month}.`);
  return item;
}

describe('cash-flow report', () => {
  it('returns 12 months ending with the current month', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({ date: '2026-06-05', amount: 5000 }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/cash-flow', {
          query: { months: 12 },
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.currency, 'USD');
        assert.equal(response.body.items.length, 12);
        assert.equal(response.body.items[0].month, '2025-07');
        assert.equal(response.body.items[11].month, JUNE);
        assert.deepEqual(response.body.items[11], {
          month: JUNE,
          income: 0,
          expenses: 5000,
          net: -5000,
          savingsRate: null,
        });
        for (const item of response.body.items.slice(0, 11)) {
          assert.equal(item.income, 0);
          assert.equal(item.expenses, 0);
          assert.equal(item.net, 0);
          assert.equal(item.savingsRate, null);
        }
      },
    );
  });

  it('converts BRL amounts into a USD base', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-10',
            kind: 'income',
            amount: 54000,
            currency: 'BRL',
            accountId: BRL_CHECKING,
            categoryId: SALARY.id,
          }),
          transaction({
            date: '2026-06-12',
            amount: 54000,
            currency: 'BRL',
            accountId: BRL_CHECKING,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/cash-flow');

        const june = itemByMonth(response.body.items, JUNE);
        assert.equal(june.income, 10000);
        assert.equal(june.expenses, 10000);
        assert.equal(june.net, 0);
        assert.equal(june.savingsRate, 0);
      },
    );
  });

  it('excludes transfers, pending and future records but counts card charges', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-08',
            amount: 2500,
            accountId: USD_CREDIT,
          }),
          transaction({ date: '2026-06-06', amount: 1000, status: 'pending' }),
          transaction({ date: '2026-06-20', amount: 3000 }),
          transaction({
            date: '2026-06-11',
            kind: 'transfer',
            amount: 3000,
            categoryId: null,
            toAccountId: BRL_CHECKING,
            toAmount: 16200,
            toCurrency: 'BRL',
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/cash-flow');

        const june = itemByMonth(response.body.items, JUNE);
        assert.equal(june.expenses, 2500);
        assert.equal(june.income, 0);
      },
    );
  });

  it('rounds the savings rate to four decimals', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-03',
            kind: 'income',
            amount: 30000,
            categoryId: SALARY.id,
          }),
          transaction({ date: '2026-06-04', amount: 10000 }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/cash-flow');

        const june = itemByMonth(response.body.items, JUNE);
        assert.equal(june.net, 20000);
        assert.equal(june.savingsRate, 0.6667);
      },
    );
  });

  it('clamps months to 1..60 and rejects a malformed value', async () => {
    await withServer(undefined, async (server) => {
      const one = await server.api('/api/reports/cash-flow', {
        query: { months: 0 },
      });
      assert.equal(one.body.items.length, 1);
      assert.equal(one.body.items[0].month, JUNE);

      const sixty = await server.api('/api/reports/cash-flow', {
        query: { months: 999 },
      });
      assert.equal(sixty.body.items.length, 60);
      assert.equal(sixty.body.items[0].month, '2021-07');

      const invalid = await server.api('/api/reports/cash-flow', {
        query: { months: 'many' },
      });
      assert.equal(invalid.status, 400);
      assert.deepEqual(detailFields(invalid), ['months']);
    });
  });
});

describe('spending report', () => {
  function spendingStore() {
    return baseStore((data) => {
      data.transactions.push(
        transaction({ date: '2026-06-05', amount: 4000 }),
        transaction({ date: '2026-06-09', amount: 1000 }),
        transaction({
          date: '2026-06-10',
          amount: 6000,
          categoryId: DINING.id,
        }),
        transaction({ date: '2026-05-10', amount: 2000 }),
        transaction({
          date: '2026-05-12',
          amount: 1000,
          categoryId: DINING.id,
        }),
        transaction({ date: '2026-06-08', amount: 7000, status: 'pending' }),
      );
    });
  }

  it('totals the period and the previous period per category', async () => {
    await withServer(spendingStore(), async (server) => {
      const response = await server.api('/api/reports/spending', {
        query: { from: '2026-06-01', to: '2026-06-30' },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.groupBy, 'category');
      assert.equal(response.body.accountId, null);
      assert.equal(response.body.total, 11000);
      assert.equal(response.body.previousTotal, 3000);
      assert.equal(response.body.items.length, 2);

      const [first, second] = response.body.items;
      assert.equal(first.name, 'Dining');
      assert.equal(first.amount, 6000);
      assert.equal(first.pct, 0.5455);
      assert.equal(first.previousAmount, 1000);
      assert.equal(first.changePct, 5);

      assert.equal(second.name, 'Groceries');
      assert.equal(second.amount, 5000);
      assert.equal(second.pct, 0.4545);
      assert.equal(second.previousAmount, 2000);
      assert.equal(second.changePct, 1.5);
    });
  });

  it('filters current and previous totals by account and validates the account id', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-12',
            amount: 6000,
            accountId: USD_CHECKING,
          }),
          transaction({
            date: '2026-06-20',
            amount: 5000,
            accountId: USD_CHECKING,
          }),
          transaction({
            date: '2026-05-12',
            amount: 1000,
            accountId: USD_CHECKING,
          }),
          transaction({
            date: '2026-05-20',
            amount: 2000,
            accountId: USD_CHECKING,
          }),
          transaction({
            date: '2026-06-12',
            amount: 9000,
            accountId: USD_CREDIT,
          }),
          transaction({
            date: '2026-05-12',
            amount: 8000,
            accountId: USD_CREDIT,
          }),
        );
      }),
      async (server) => {
        const filtered = await server.api('/api/reports/spending', {
          query: {
            from: '2026-06-01',
            to: '2026-06-30',
            accountId: USD_CHECKING,
          },
        });
        assert.equal(filtered.status, 200);
        assert.equal(filtered.body.accountId, USD_CHECKING);
        assert.equal(filtered.body.total, 11000);
        assert.equal(filtered.body.previousTotal, 3000);

        const unknown = await server.api('/api/reports/spending', {
          query: {
            from: '2026-06-01',
            to: '2026-06-30',
            accountId: '55555555-5555-4555-8555-555555555555',
          },
        });
        assert.equal(unknown.status, 400);
        assert.deepEqual(detailFields(unknown), ['accountId']);

        const malformed = await server.api('/api/reports/spending', {
          query: {
            from: '2026-06-01',
            to: '2026-06-30',
            accountId: 'not-a-uuid',
          },
        });
        assert.equal(malformed.status, 400);
        assert.deepEqual(detailFields(malformed), ['accountId']);
      },
    );
  });

  it('reports a null change when the previous amount is zero', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-05',
            amount: 500,
            categoryId: COFFEE.id,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/spending', {
          query: { from: '2026-06-01', to: '2026-06-30' },
        });

        const coffee = response.body.items[0];
        assert.equal(coffee.name, 'Coffee');
        assert.equal(coffee.previousAmount, 0);
        assert.equal(coffee.changePct, null);
      },
    );
  });

  it('aggregates categories by group', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({ date: '2026-06-02', amount: 4000 }),
          transaction({
            date: '2026-06-03',
            amount: 6000,
            categoryId: DINING.id,
          }),
          transaction({
            date: '2026-06-04',
            amount: 500,
            categoryId: COFFEE.id,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/spending', {
          query: { from: '2026-06-01', to: '2026-06-30', groupBy: 'group' },
        });

        assert.equal(response.body.items.length, 2);
        assert.deepEqual(
          response.body.items.map((item) => [item.id, item.amount]),
          [
            ['Dining', 6500],
            ['Groceries', 4000],
          ],
        );
      },
    );
  });

  it('converts each expense from its account currency', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-07',
            amount: 54000,
            currency: 'BRL',
            accountId: BRL_CHECKING,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/spending', {
          query: { from: '2026-06-01', to: '2026-06-30' },
        });

        assert.equal(response.body.total, 10000);
        assert.equal(response.body.items[0].amount, 10000);
      },
    );
  });

  it('rejects an inverted range, malformed dates and an unknown grouping', async () => {
    await withServer(undefined, async (server) => {
      const inverted = await server.api('/api/reports/spending', {
        query: { from: '2026-06-30', to: '2026-06-01' },
      });
      assert.equal(inverted.status, 400);
      assert.deepEqual(detailFields(inverted), ['from']);

      const badFrom = await server.api('/api/reports/spending', {
        query: { from: 'nope', to: '2026-06-30' },
      });
      assert.equal(badFrom.status, 400);
      assert.deepEqual(detailFields(badFrom), ['from']);

      const badTo = await server.api('/api/reports/spending', {
        query: { from: '2026-06-01', to: '2026-02-30' },
      });
      assert.equal(badTo.status, 400);
      assert.deepEqual(detailFields(badTo), ['to']);

      const badGroup = await server.api('/api/reports/spending', {
        query: { groupBy: 'payee' },
      });
      assert.equal(badGroup.status, 400);
      assert.deepEqual(detailFields(badGroup), ['groupBy']);
    });
  });
});

describe('spending trend report', () => {
  function trendStore() {
    return baseStore((data) => {
      const monthly = [1000, 2000, 3000, 4000, 5000, 6000];
      monthly.forEach((amount, index) => {
        const month = String(index + 1).padStart(2, '0');
        data.transactions.push(
          transaction({ date: `2026-${month}-05`, amount }),
          transaction({
            date: `2026-${month}-06`,
            amount: 1000,
            categoryId: DINING.id,
          }),
        );
      });
      data.transactions.push(
        transaction({ date: '2026-02-01', amount: 20000, categoryId: RENT.id }),
        transaction({ date: '2026-03-01', amount: 100, categoryId: COFFEE.id }),
      );
    });
  }

  it('keeps a monthly series for the three largest categories', async () => {
    await withServer(trendStore(), async (server) => {
      const response = await server.api('/api/reports/spending/trend', {
        query: { months: 6, top: 3 },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.months, 6);
      assert.equal(response.body.top, 3);
      assert.equal(response.body.series.length, 3);
      assert.deepEqual(
        response.body.series.map((item) => item.name),
        ['Groceries', 'Rent', 'Dining'],
      );

      const groceries = response.body.series[0];
      assert.equal(groceries.total, 21000);
      assert.equal(groceries.points.length, 6);
      assert.deepEqual(groceries.points[0], { month: '2026-01', amount: 1000 });
      assert.deepEqual(groceries.points[5], { month: JUNE, amount: 6000 });

      const rent = response.body.series[1];
      assert.deepEqual(rent.points[1], { month: '2026-02', amount: 20000 });
      assert.equal(rent.points[0].amount, 0);
    });
  });

  it('clamps top and rejects a malformed top', async () => {
    await withServer(trendStore(), async (server) => {
      const clamped = await server.api('/api/reports/spending/trend', {
        query: { top: 0 },
      });
      assert.equal(clamped.body.series.length, 1);

      const invalid = await server.api('/api/reports/spending/trend', {
        query: { top: 'many' },
      });
      assert.equal(invalid.status, 400);
      assert.deepEqual(detailFields(invalid), ['top']);
    });
  });
});

describe('income report', () => {
  it('lists each month total and its sources sorted by amount', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-10',
            kind: 'income',
            amount: 10000,
            categoryId: SALARY.id,
          }),
          transaction({
            date: '2026-06-12',
            kind: 'income',
            amount: 5000,
            categoryId: FREELANCE.id,
          }),
          transaction({
            date: '2026-05-10',
            kind: 'income',
            amount: 7000,
            categoryId: SALARY.id,
          }),
          transaction({
            date: '2026-04-10',
            kind: 'income',
            amount: 1000,
            status: 'pending',
            categoryId: SALARY.id,
          }),
          transaction({
            date: '2026-03-10',
            kind: 'income',
            amount: 9000,
            categoryId: SALARY.id,
          }),
          transaction({ date: '2026-06-11', amount: 3000 }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/income', {
          query: { months: 3 },
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.currency, 'USD');
        assert.equal(response.body.items.length, 3);
        assert.deepEqual(
          response.body.items.map((item) => item.month),
          ['2026-04', '2026-05', JUNE],
        );
        assert.equal(response.body.items[0].total, 0);
        assert.equal(response.body.items[1].total, 7000);

        const june = response.body.items[2];
        assert.equal(june.total, 15000);
        assert.deepEqual(june.bySource, [
          {
            categoryId: SALARY.id,
            name: 'Salary',
            amount: 10000,
            previousAmount: 7000,
            changePct: 0.4286,
          },
          {
            categoryId: FREELANCE.id,
            name: 'Freelance',
            amount: 5000,
            previousAmount: 0,
            changePct: null,
          },
        ]);
      },
    );
  });

  it('compares totals and sources with the month before the visible window', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-03-10',
            kind: 'income',
            amount: 80000,
            categoryId: SALARY.id,
          }),
          transaction({
            date: '2026-04-10',
            kind: 'income',
            amount: 10000,
            categoryId: SALARY.id,
          }),
          transaction({
            date: '2026-05-10',
            kind: 'income',
            amount: 40000,
            categoryId: SALARY.id,
          }),
          transaction({
            date: '2026-06-10',
            kind: 'income',
            amount: 55000,
            categoryId: SALARY.id,
          }),
          transaction({
            date: '2026-06-11',
            kind: 'income',
            amount: 5000,
            categoryId: FREELANCE.id,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/income', {
          query: { months: 3 },
        });
        assert.deepEqual(
          response.body.items.map((item) => item.month),
          ['2026-04', '2026-05', JUNE],
        );
        assert.equal(response.body.items[0].previousTotal, 80000);
        assert.equal(response.body.items[1].total, 40000);
        assert.equal(response.body.items[2].total, 60000);
        assert.equal(response.body.items[2].previousTotal, 40000);
        assert.equal(response.body.items[2].changePct, 0.5);
        assert.equal(response.body.items[2].bySource[1].changePct, null);
      },
    );
  });
  it('converts a BRL income into the base currency', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-10',
            kind: 'income',
            amount: 54000,
            currency: 'BRL',
            accountId: BRL_CHECKING,
            categoryId: SALARY.id,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/income', {
          query: { months: 1 },
        });

        assert.equal(response.body.items[0].total, 10000);
        assert.equal(response.body.items[0].bySource[0].amount, 10000);
      },
    );
  });
});

describe('net worth history', () => {
  it('reports month-end points of native balances in the base currency', async () => {
    await withServer(
      baseStore((data) => {
        data.accounts[0].initialBalance = 10000;
        data.accounts[1].initialBalance = 54000;
        data.accounts[2].initialBalance = -2000;
      }),
      async (server) => {
        const response = await server.api('/api/reports/net-worth', {
          query: { months: 12 },
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.currency, 'USD');
        assert.equal(response.body.items.length, 12);
        assert.equal(response.body.items[0].month, '2025-07');
        assert.equal(response.body.items[11].month, JUNE);
        assert.equal(response.body.since, '2025-07');
        assert.equal(response.body.change, 0);
        assert.equal(response.body.changePct, 0);
        assert.equal(response.body.previousChange, 0);
        assert.equal(response.body.previousChangePct, 0);
        for (const item of response.body.items) {
          assert.equal(item.assets, 20000);
          assert.equal(item.liabilities, 2000);
          assert.equal(item.netWorth, 18000);
        }
      },
    );
  });

  it('walks posted transactions forward and ignores pending and future ones', async () => {
    await withServer(
      baseStore((data) => {
        data.accounts[0].initialBalance = 10000;
        data.transactions.push(
          transaction({
            date: '2026-03-10',
            kind: 'income',
            amount: 5000,
            categoryId: SALARY.id,
          }),
          transaction({ date: '2026-05-05', amount: 2000 }),
          transaction({ date: '2026-04-01', amount: 9999, status: 'pending' }),
          transaction({ date: '2026-06-20', amount: 1000 }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/net-worth');
        const byMonth = new Map(
          response.body.items.map((item) => [item.month, item.netWorth]),
        );

        assert.equal(byMonth.get('2026-02'), 10000);
        assert.equal(byMonth.get('2026-03'), 15000);
        assert.equal(byMonth.get('2026-04'), 15000);
        assert.equal(byMonth.get('2026-05'), 13000);
        assert.equal(byMonth.get('2026-06'), 13000);
        assert.equal(byMonth.get('2025-07'), 10000);
      },
    );
  });

  it('values holdings at each month end with price history and quantity', async () => {
    await withServer(
      baseStore((data) => {
        data.accounts.push(
          account({
            id: USD_INVESTMENT,
            name: 'Brokerage',
            type: 'investment',
            initialBalance: 10000,
          }),
        );
        data.holdings.push({
          id: HOLDING_ID,
          accountId: USD_INVESTMENT,
          currency: 'USD',
          symbol: 'AAPL',
          name: 'Arcadia Computing',
          assetClass: 'stock',
          quantity: '15',
          avgCost: 1000,
          since: '2025-01-01',
          note: null,
          createdAt: TIMESTAMP,
          updatedAt: TIMESTAMP,
        });
        data.prices.AAPL = {
          currency: 'USD',
          price: 1500,
          updatedAt: TIMESTAMP,
          source: 'manual',
          history: [
            { date: '2025-12-31', price: 1200 },
            { date: '2026-03-31', price: 1500 },
          ],
        };
        data.activities.push({
          id: '88888888-8888-4888-8888-888888888888',
          holdingId: HOLDING_ID,
          accountId: USD_INVESTMENT,
          date: '2026-03-15',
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
        });
      }),
      async (server) => {
        const response = await server.api('/api/reports/net-worth');
        const byMonth = new Map(
          response.body.items.map((item) => [item.month, item]),
        );

        // No price history yet: the average cost values the holding.
        assert.equal(byMonth.get('2025-11').assets, 20000);
        // The latest history entry on or before the month end is used.
        assert.equal(byMonth.get('2025-12').assets, 22000);
        assert.equal(byMonth.get('2026-02').assets, 22000);
        // The later buy raises the quantity and the account cash falls.
        assert.equal(byMonth.get('2026-03').assets, 27500);
        assert.equal(byMonth.get('2026-04').assets, 27500);
        assert.equal(byMonth.get('2026-04').netWorth, 27500);
        assert.equal(byMonth.get('2026-04').liabilities, 0);
      },
    );
  });

  it('reports the base currency after a settings switch', async () => {
    await withServer(
      baseStore((data) => {
        data.settings.currency = 'BRL';
        data.accounts[0].initialBalance = 10000;
        data.transactions.push(
          transaction({
            date: '2026-06-05',
            kind: 'income',
            amount: 1000,
            categoryId: SALARY.id,
          }),
        );
      }),
      async (server) => {
        const netWorth = await server.api('/api/reports/net-worth');
        assert.equal(netWorth.body.currency, 'BRL');
        assert.equal(netWorth.body.items[11].netWorth, 59400);

        const cashFlow = await server.api('/api/reports/cash-flow');
        assert.equal(cashFlow.body.currency, 'BRL');
        assert.equal(cashFlow.body.items[11].income, 5400);

        const spending = await server.api('/api/reports/spending');
        assert.equal(spending.body.currency, 'BRL');
      },
    );
  });
});

describe('insights route', () => {
  it('returns an array of insight objects', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/insights');

      assert.equal(response.status, 200);
      assert.ok(Array.isArray(response.body));
      assert.deepEqual(response.body, []);
    });
  });

  it('reports window changes and handles single-month or zero starting values', async () => {
    await withServer(
      baseStore((data) => {
        data.accounts[0].initialBalance = 10000;
        data.transactions.push(
          transaction({
            date: '2026-06-10',
            kind: 'income',
            amount: 5000,
            categoryId: SALARY.id,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/net-worth', {
          query: { months: 3 },
        });
        assert.equal(response.body.change, 5000);
        assert.equal(response.body.changePct, 0.5);
      },
    );

    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            date: '2026-06-10',
            kind: 'income',
            amount: 10000,
            categoryId: SALARY.id,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/net-worth', {
          query: { months: 3 },
        });
        const first = response.body.items[0];
        const last = response.body.items.at(-1);
        assert.equal(response.body.since, first.month);
        assert.equal(response.body.change, last.netWorth - first.netWorth);
        assert.equal(response.body.changePct, null);

        const single = await server.api('/api/reports/net-worth', {
          query: { months: 1 },
        });
        assert.equal(single.body.previousChange, 0);
        assert.equal(single.body.previousChangePct, null);

        const zeroStart = await server.api('/api/reports/net-worth', {
          query: { months: 3 },
        });
        assert.equal(zeroStart.body.items[0].netWorth, 0);
        assert.equal(zeroStart.body.changePct, null);
      },
    );
  });

  it('flags an expense outside the category spending pattern', async () => {
    const unusualTransactionId = nextId();
    const dataset = baseStore((data) => {
      for (let index = 0; index < 6; index += 1) {
        data.transactions.push(
          transaction({
            id: nextId(),
            date: `2026-06-${String(index + 1).padStart(2, '0')}`,
            amount: 2000,
          }),
        );
      }
      const unusual = transaction({
        id: unusualTransactionId,
        date: '2026-06-10',
        amount: 20000,
      });
      data.transactions.push(unusual);
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/insights');
      const unusual = response.body.filter(
        (item) => item.id === 'unusual-spending',
      );

      assert.equal(unusual.length, 1);
      assert.equal(
        unusual[0].action.route,
        `/transactions/${unusualTransactionId}`,
      );
    });
  });

  it('does not flag a category with only five posted expenses', async () => {
    await withServer(
      baseStore((data) => {
        for (let index = 0; index < 5; index += 1) {
          data.transactions.push(
            transaction({
              date: `2026-06-${String(index + 1).padStart(2, '0')}`,
              amount: 20000,
            }),
          );
        }
      }),
      async (server) => {
        const response = await server.api('/api/insights');
        assert.equal(
          response.body.some((item) => item.id === 'unusual-spending'),
          false,
        );
      },
    );
  });

  it('flags a fixed recurring charge above its amount, not a variable charge', async () => {
    await withServer(
      baseStore((data) => {
        const fixed = recurring();
        const variable = recurring({
          id: nextId(),
          name: 'Variable power',
          variable: true,
        });
        data.recurring.push(fixed, variable);
        data.transactions.push(
          transaction({
            amount: 2500,
            recurringId: fixed.id,
            payee: fixed.name,
          }),
          transaction({
            amount: 2500,
            recurringId: variable.id,
            payee: variable.name,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/insights');
        const charges = response.body.filter(
          (item) => item.id === 'unusual-charge',
        );

        assert.equal(charges.length, 1);
        assert.match(charges[0].title, /Internet/);
      },
    );
  });

  it('places info insights after alert and warning insights', async () => {
    await withServer(
      baseStore((data) => {
        data.accounts.push(
          account({
            id: USD_CREDIT,
            name: 'Credit card',
            type: 'credit',
            creditLimit: 10000,
            statementDay: 5,
            dueDay: 25,
            minPaymentRate: 0.02,
            minPaymentFloor: 2500,
          }),
        );
        data.budgets.push(budget({ amount: 20000 }));
        data.transactions.push(
          transaction({
            date: '2026-06-01',
            amount: 9500,
            accountId: USD_CREDIT,
          }),
          transaction({
            date: '2026-06-05',
            amount: 1000,
            payee: 'Same store',
          }),
          transaction({
            date: '2026-06-06',
            amount: 1000,
            payee: 'Same store',
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/insights');
        const alertIndex = response.body.findIndex(
          (item) => item.severity === 'alert',
        );
        const warningIndex = response.body.findIndex(
          (item) => item.severity === 'warning',
        );
        const infoIndex = response.body.findIndex(
          (item) => item.severity === 'info',
        );

        assert.ok(alertIndex >= 0);
        assert.ok(warningIndex > alertIndex);
        assert.ok(infoIndex > warningIndex);
      },
    );
  });

  it('recommends unused budget room and includes its amount', async () => {
    await withServer(
      baseStore((data) => {
        data.budgets.push(budget());
        data.transactions.push(transaction({ amount: 2500 }));
      }),
      async (server) => {
        const response = await server.api('/api/insights');
        const recommendation = response.body.find(
          (item) => item.id === 'recommendation',
        );

        assert.ok(recommendation);
        assert.match(recommendation.message, /75\.00 USD/);
        assert.equal(recommendation.action.route, '/budgets');
      },
    );
  });

  it('does not recommend unused room for a fully spent budget', async () => {
    await withServer(
      baseStore((data) => {
        data.budgets.push(budget());
        data.transactions.push(transaction({ amount: 10000 }));
      }),
      async (server) => {
        const response = await server.api('/api/insights');
        assert.equal(
          response.body.some((item) => item.id === 'recommendation'),
          false,
        );
      },
    );
  });

  it('returns no recommendations without budgets, subscriptions or history', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/insights');
      assert.equal(
        response.body.some((item) => item.id === 'recommendation'),
        false,
      );
    });
  });
});

describe('empty store', () => {
  it('returns zero-filled series for every report', async () => {
    await withServer(undefined, async (server) => {
      const cash = await server.api('/api/reports/cash-flow', {
        query: { months: 3 },
      });
      assert.equal(cash.body.items.length, 3);
      for (const item of cash.body.items) {
        assert.equal(item.income, 0);
        assert.equal(item.expenses, 0);
        assert.equal(item.net, 0);
        assert.equal(item.savingsRate, null);
      }

      const spending = await server.api('/api/reports/spending', {
        query: { from: '2026-06-01', to: '2026-06-30' },
      });
      assert.equal(spending.body.total, 0);
      assert.equal(spending.body.previousTotal, 0);
      assert.deepEqual(spending.body.items, []);

      const trend = await server.api('/api/reports/spending/trend', {
        query: { months: 6, top: 3 },
      });
      assert.deepEqual(trend.body.series, []);

      const income = await server.api('/api/reports/income', {
        query: { months: 3 },
      });
      assert.equal(income.body.items.length, 3);
      for (const item of income.body.items) {
        assert.equal(item.total, 0);
        assert.deepEqual(item.bySource, []);
      }

      const worth = await server.api('/api/reports/net-worth', {
        query: { months: 3 },
      });
      assert.equal(worth.body.items.length, 3);
      for (const item of worth.body.items) {
        assert.equal(item.assets, 0);
        assert.equal(item.liabilities, 0);
        assert.equal(item.netWorth, 0);
      }
    });
  });
});

describe('reports are read-only', () => {
  it('leaves the store unchanged after every report call', async () => {
    const dataset = baseStore((data) => {
      data.transactions.push(
        transaction({ date: '2026-06-05', amount: 4000 }),
        transaction({
          date: '2026-06-10',
          kind: 'income',
          amount: 9000,
          categoryId: SALARY.id,
        }),
      );
    });

    await withServer(dataset, async (server) => {
      const calls = [
        ['/api/reports/cash-flow', { months: 6 }],
        ['/api/reports/spending', { from: '2026-06-01', to: '2026-06-30' }],
        ['/api/reports/spending/trend', { months: 6, top: 3 }],
        ['/api/reports/income', { months: 6 }],
        ['/api/reports/net-worth', { months: 6 }],
      ];
      for (const [path, query] of calls) {
        const response = await server.api(path, { query });
        assert.equal(response.status, 200, path);
      }
      const insights = await server.api('/api/insights');
      assert.equal(insights.status, 200);

      const exported = await server.api('/api/export');
      assert.deepEqual(exported.body.data, dataset);
    });
  });
});

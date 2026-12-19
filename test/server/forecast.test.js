import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  projectedBudgets,
  projectedExpenses,
  projectedLiquidBalance,
} from '../../server/domain/forecast.js';
import { CASH_ACCOUNT_TYPES } from '../../server/domain/ledger.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const MONTH_END = () => new Date('2026-06-30T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const MONTH = '2026-06';
const CHECKING_ID = '11111111-1111-4111-8111-111111111111';
const SAVINGS_ID = '22222222-2222-4222-8222-222222222222';
const INVESTMENT_ID = '33333333-3333-4333-8333-333333333333';
const SEEDED = createEmptyStore();
const GROCERIES_ID = SEEDED.categories.find(
  (category) => category.name === 'Groceries',
).id;

function account(id, type = 'checking', initialBalance = 100000) {
  return {
    id,
    name: type,
    type,
    currency: 'USD',
    initialBalance,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  };
}

function transaction(overrides = {}) {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    date: '2026-06-01',
    kind: 'expense',
    amount: 100000,
    currency: 'USD',
    accountId: CHECKING_ID,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: GROCERIES_ID,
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
    id: '55555555-5555-4555-8555-555555555555',
    type: 'bill',
    name: 'Monthly bill',
    amount: 30000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-20',
    dayOfMonth: 20,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: true,
    notifyDaysBefore: 3,
    accountId: CHECKING_ID,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: GROCERIES_ID,
    payee: 'Provider',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-20', amount: 30000 }],
    nextDue: '2026-06-20',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function budget(overrides = {}) {
  return {
    id: '66666666-6666-4666-8666-666666666666',
    month: MONTH,
    scopeType: 'category',
    scopeId: GROCERIES_ID,
    amount: 300000,
    currency: 'USD',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function storeWithAccounts() {
  const store = createEmptyStore();
  store.accounts.push(account(CHECKING_ID), account(SAVINGS_ID, 'savings'));
  return store;
}

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

describe('forecast domain', () => {
  it('projects the run rate from posted non-recurring expenses', () => {
    const store = storeWithAccounts();
    store.transactions.push(transaction());

    assert.deepEqual(projectedExpenses(store, MONTH, store.settings, NOW), {
      spent: 100000,
      committed: 0,
      runRate: 100000,
      projected: 200000,
      daysLeft: 15,
    });
  });

  it('counts an upcoming bill as committed without extrapolating it', () => {
    const store = storeWithAccounts();
    store.recurring.push(recurring());

    const result = projectedExpenses(store, MONTH, store.settings, NOW);
    assert.equal(result.committed, 30000);
    assert.equal(result.runRate, 0);
  });

  it('counts a bill even when it is not set to autopost', () => {
    const store = storeWithAccounts();
    store.recurring.push(recurring({ autoPost: false }));

    assert.equal(
      projectedExpenses(store, MONTH, store.settings, NOW).committed,
      30000,
    );
  });

  it('excludes an inactive recurring bill', () => {
    const store = storeWithAccounts();
    store.recurring.push(recurring({ active: false }));

    assert.equal(
      projectedExpenses(store, MONTH, store.settings, NOW).committed,
      0,
    );
  });

  it('keeps liquid value unchanged for a checking-to-savings transfer', () => {
    const store = storeWithAccounts();
    store.recurring.push(
      recurring({
        type: 'transfer',
        categoryId: null,
        toAccountId: SAVINGS_ID,
        toAmount: 30000,
        toCurrency: 'USD',
      }),
    );

    const liquid = projectedLiquidBalance(store, MONTH, store.settings, NOW);
    assert.equal(liquid.projected, liquid.current);
  });

  it('reduces projected liquid value for a transfer to investments', () => {
    const store = storeWithAccounts();
    store.accounts.push(account(INVESTMENT_ID, 'investment'));
    store.recurring.push(
      recurring({
        type: 'transfer',
        categoryId: null,
        toAccountId: INVESTMENT_ID,
        toAmount: 30000,
        toCurrency: 'USD',
      }),
    );

    const liquid = projectedLiquidBalance(store, MONTH, store.settings, NOW);
    assert.equal(liquid.projected, liquid.current - 30000);
  });

  it('adds base-currency projection fields to every budget item', () => {
    const store = storeWithAccounts();
    store.transactions.push(transaction());
    store.budgets.push(budget());

    const result = projectedBudgets(store, MONTH, store.settings, NOW);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].projectedSpent, 200000);
    assert.equal(result.items[0].projectedRemaining, 100000);
  });

  it('applies hypothetical expense amounts to matching category budgets', () => {
    const store = storeWithAccounts();
    store.budgets.push(budget());
    const result = projectedBudgets(store, MONTH, store.settings, NOW, {
      amount: 2500,
      currency: 'USD',
      accountId: CHECKING_ID,
      categoryId: GROCERIES_ID,
      date: '2026-06-22',
    });

    assert.equal(result.items[0].projectedSpent, 2500);
    assert.equal(result.items[0].projectedRemaining, 297500);
  });

  it('does not count pending expenses toward spending or the run rate', () => {
    const store = storeWithAccounts();
    store.transactions.push(transaction({ status: 'pending' }));

    const expenses = projectedExpenses(store, MONTH, store.settings, NOW);
    assert.equal(expenses.spent, 0);
    assert.equal(expenses.runRate, 0);
  });

  it('matches the current and projected liquid balance at month end', () => {
    const store = storeWithAccounts();
    const liquid = projectedLiquidBalance(
      store,
      MONTH,
      store.settings,
      MONTH_END,
    );

    assert.equal(liquid.projected, liquid.current);
  });

  it('exports the frozen liquid account type collection', () => {
    assert.deepEqual(
      [...CASH_ACCOUNT_TYPES],
      ['checking', 'savings', 'cash', 'other'],
    );
    assert.equal(Object.isFrozen(CASH_ACCOUNT_TYPES), true);
  });
});

describe('forecast routes', () => {
  it('returns the documented forecast fields and defaults to the current month', async () => {
    const data = storeWithAccounts();
    data.budgets.push(budget());
    await withServer(data, async (server) => {
      const response = await server.api('/api/forecast?month=2026-06');

      assert.equal(response.status, 200);
      assert.equal(response.body.month, MONTH);
      assert.equal(response.body.currency, 'USD');
      assert.deepEqual(Object.keys(response.body.expenses).sort(), [
        'committed',
        'daysLeft',
        'projected',
        'runRate',
        'spent',
      ]);
      assert.deepEqual(Object.keys(response.body.liquid).sort(), [
        'current',
        'projected',
      ]);
      assert.ok(
        response.body.budgets.items.every(
          (item) =>
            typeof item.projectedSpent === 'number' &&
            typeof item.projectedRemaining === 'number',
        ),
      );
      assert.equal((await server.api('/api/forecast')).body.month, MONTH);
    });
  });

  it('rejects invalid months and returns byte-identical results for repeated reads', async () => {
    await withServer(storeWithAccounts(), async (server) => {
      const invalid = await server.api('/api/forecast?month=2026-13');
      assert.equal(invalid.status, 400);
      assert.ok(
        invalid.body.error.details.some((item) => item.field === 'month'),
      );

      const first = await server.api('/api/forecast');
      const second = await server.api('/api/forecast');
      assert.equal(JSON.stringify(second.body), JSON.stringify(first.body));
    });
  });

  it('returns the projected effect of a hypothetical expense without writing a transaction', async () => {
    const data = storeWithAccounts();
    data.budgets.push(budget());
    await withServer(data, async (server) => {
      const beforeTransactions = await server.api('/api/transactions');
      const response = await server.api('/api/forecast/what-if?month=2026-06', {
        method: 'POST',
        body: {
          amount: 2500,
          currency: 'USD',
          accountId: CHECKING_ID,
          categoryId: GROCERIES_ID,
          date: '2026-06-22',
        },
      });
      const afterTransactions = await server.api('/api/transactions');

      assert.equal(response.status, 200);
      assert.equal(
        response.body.before.liquid.projected -
          response.body.after.liquid.projected,
        2500,
      );
      assert.equal(
        response.body.after.expenses.committed -
          response.body.before.expenses.committed,
        2500,
      );
      assert.equal(
        response.body.before.budgets.items[0].projectedRemaining -
          response.body.after.budgets.items[0].projectedRemaining,
        2500,
      );
      assert.deepEqual(afterTransactions.body, beforeTransactions.body);
    });
  });

  it('reports validation details for invalid what-if fields', async () => {
    await withServer(storeWithAccounts(), async (server) => {
      const valid = {
        amount: 2500,
        currency: 'USD',
        accountId: CHECKING_ID,
        categoryId: GROCERIES_ID,
        date: '2026-06-22',
      };
      const invalidCases = [
        [{ amount: 0 }, 'amount'],
        [{ currency: 'EUR' }, 'currency'],
        [{ currency: 'BRL' }, 'currency'],
        [{ accountId: SAVINGS_ID.replace('222', '999') }, 'accountId'],
        [{ categoryId: '99999999-9999-4999-8999-999999999999' }, 'categoryId'],
        [
          {
            categoryId: SEEDED.categories.find(
              (category) => category.kind === 'income',
            ).id,
          },
          'categoryId',
        ],
        [{ date: '2026-06-31' }, 'date'],
        [{ date: '2026-07-01' }, 'date'],
      ];

      for (const [override, field] of invalidCases) {
        const response = await server.api(
          '/api/forecast/what-if?month=2026-06',
          { method: 'POST', body: { ...valid, ...override } },
        );
        assert.equal(response.status, 400, field);
        assert.ok(
          response.body.error.details.some((item) => item.field === field),
          field,
        );
      }

      const invalidMonth = await server.api(
        '/api/forecast/what-if?month=2026-13',
        { method: 'POST', body: valid },
      );
      assert.equal(invalidMonth.status, 400);
      assert.ok(
        invalidMonth.body.error.details.some((item) => item.field === 'month'),
      );
    });
  });
});

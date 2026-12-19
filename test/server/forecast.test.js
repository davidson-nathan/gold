import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  projectedBudgets,
  projectedExpenses,
  projectedLiquidBalance,
} from '../../server/domain/forecast.js';
import { balanceForecast } from '../../server/domain/balance-forecast.js';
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

describe('balance forecast routes', () => {
  it('returns the balance projection and validates its horizon and account', async () => {
    await withServer(storeWithAccounts(), async (server) => {
      const response = await server.api('/api/forecast/balances');
      assert.equal(response.status, 200);
      for (const field of [
        'currency',
        'from',
        'to',
        'days',
        'assumptions',
        'accounts',
        'liquid',
        'flows',
      ]) {
        assert.ok(field in response.body, `Expected ${field}.`);
      }
      assert.equal(response.body.days, 90);
      assert.equal(response.body.to, '2026-09-13');

      const invalidDays = await server.api('/api/forecast/balances?days=abc');
      assert.equal(invalidDays.status, 400);
      assert.ok(
        invalidDays.body.error.details.some((item) => item.field === 'days'),
      );

      const maximum = await server.api('/api/forecast/balances?days=999');
      assert.equal(maximum.status, 200);
      assert.equal(maximum.body.days, 366);

      const invalidAccount = await server.api(
        '/api/forecast/balances?accountId=99999999-9999-4999-8999-999999999999',
      );
      assert.equal(invalidAccount.status, 400);
      assert.ok(
        invalidAccount.body.error.details.some(
          (item) => item.field === 'accountId',
        ),
      );
    });
  });

  it('projects monthly hypothetical income and expenses without writing', async () => {
    await withServer(storeWithAccounts(), async (server) => {
      const beforeTransactions = await server.api('/api/transactions');
      const expense = await server.api('/api/forecast/balances/what-if', {
        method: 'POST',
        body: {
          kind: 'expense',
          amount: 50000,
          currency: 'USD',
          accountId: CHECKING_ID,
          date: '2026-08-01',
          repeat: 'monthly',
        },
      });
      assert.equal(expense.status, 200);
      assert.equal(
        expense.body.before.liquid.end - expense.body.after.liquid.end,
        100000,
      );

      const income = await server.api('/api/forecast/balances/what-if', {
        method: 'POST',
        body: {
          kind: 'income',
          amount: 50000,
          currency: 'USD',
          accountId: CHECKING_ID,
          date: '2026-08-01',
          repeat: 'monthly',
        },
      });
      assert.equal(income.status, 200);
      assert.equal(
        income.body.after.liquid.end - income.body.before.liquid.end,
        100000,
      );

      for (const [date, expectedField] of [
        ['2026-06-14', 'date'],
        ['2026-09-14', 'date'],
      ]) {
        const invalidDate = await server.api('/api/forecast/balances/what-if', {
          method: 'POST',
          body: {
            kind: 'expense',
            amount: 50000,
            currency: 'USD',
            accountId: CHECKING_ID,
            date,
            repeat: 'once',
          },
        });
        assert.equal(invalidDate.status, 400);
        assert.ok(
          invalidDate.body.error.details.some(
            (item) => item.field === expectedField,
          ),
        );
      }

      const invalidCurrency = await server.api(
        '/api/forecast/balances/what-if',
        {
          method: 'POST',
          body: {
            kind: 'expense',
            amount: 50000,
            currency: 'BRL',
            accountId: CHECKING_ID,
            date: '2026-08-01',
            repeat: 'once',
          },
        },
      );
      assert.equal(invalidCurrency.status, 400);
      assert.ok(
        invalidCurrency.body.error.details.some(
          (item) => item.field === 'currency',
        ),
      );

      const afterTransactions = await server.api('/api/transactions');
      assert.deepEqual(afterTransactions.body, beforeTransactions.body);
    });
  });
});

describe('balance forecast domain', () => {
  function forecastStore() {
    const store = storeWithAccounts();
    store.accounts[0].initialBalance = 100000;
    store.accounts[1].initialBalance = 50000;
    return store;
  }

  function makeForecast(store, options = {}) {
    return balanceForecast(store, {
      settings: store.settings,
      now: NOW,
      ...options,
    });
  }

  it('returns a daily liquid series over the full horizon without history', () => {
    const result = makeForecast(forecastStore());

    assert.equal(result.liquid.series.length, 91);
    assert.equal(result.liquid.series[0].date, '2026-06-15');
    assert.equal(result.liquid.series.at(-1).date, '2026-09-13');
    assert.ok(
      result.liquid.series.every(
        (point) => point.balance === result.liquid.current,
      ),
    );
    assert.equal(result.assumptions.historyDays, 0);
  });

  it('derives per-account daily spending from recent posted expenses', () => {
    const store = forecastStore();
    store.transactions.push(
      transaction({ date: '2026-06-13', amount: 1000 }),
      transaction({
        id: '44444444-4444-4444-8444-444444444445',
        date: '2026-06-14',
        amount: 2000,
      }),
    );

    const result = makeForecast(store);
    assert.deepEqual(
      result.assumptions.dailyRates.find(
        (rate) => rate.accountId === CHECKING_ID,
      ),
      { accountId: CHECKING_ID, amount: 1000 },
    );
    assert.equal(
      result.accounts.find((item) => item.id === CHECKING_ID).end,
      7000,
    );
  });

  it('projects recurring income, expenses and transfers by account', () => {
    const store = forecastStore();
    store.accounts.push(account(INVESTMENT_ID, 'investment', 0));
    store.recurring.push(
      recurring({ nextDue: '2026-06-20', amount: 30000 }),
      recurring({
        id: '55555555-5555-4555-8555-555555555556',
        type: 'income',
        name: 'Salary',
        nextDue: '2026-07-05',
        amount: 100000,
      }),
      recurring({
        id: '55555555-5555-4555-8555-555555555557',
        type: 'transfer',
        name: 'Savings transfer',
        nextDue: '2026-07-10',
        amount: 20000,
        categoryId: null,
        toAccountId: SAVINGS_ID,
        toAmount: 20000,
        toCurrency: 'USD',
      }),
      recurring({
        id: '55555555-5555-4555-8555-555555555558',
        type: 'transfer',
        name: 'Investment transfer',
        nextDue: '2026-07-11',
        amount: 20000,
        categoryId: null,
        toAccountId: INVESTMENT_ID,
        toAmount: 20000,
        toCurrency: 'USD',
      }),
    );

    const result = makeForecast(store);
    const checking = result.accounts.find((item) => item.id === CHECKING_ID);
    const savings = result.accounts.find((item) => item.id === SAVINGS_ID);
    assert.equal(
      checking.series.find((point) => point.date === '2026-06-19').balance,
      100000,
    );
    assert.equal(
      checking.series.find((point) => point.date === '2026-06-20').balance,
      70000,
    );
    assert.equal(
      checking.series.find((point) => point.date === '2026-07-05').balance,
      170000,
    );
    assert.equal(
      result.liquid.series.find((point) => point.date === '2026-07-10').balance,
      result.liquid.series.find((point) => point.date === '2026-07-09').balance,
    );
    assert.equal(
      savings.series.find((point) => point.date === '2026-07-10').balance,
      70000,
    );
    assert.equal(
      result.liquid.series.find((point) => point.date === '2026-07-11').balance,
      result.liquid.series.find((point) => point.date === '2026-07-10')
        .balance - 20000,
    );
  });

  it('retains overdue occurrences as upcoming flows and applies them tomorrow', () => {
    const store = forecastStore();
    store.recurring.push(
      recurring({
        frequency: 'once',
        startDate: '2026-06-12',
        nextDue: '2026-06-12',
      }),
    );

    const result = makeForecast(store);
    const [flow] = result.flows;
    assert.equal(result.flows.length, 1);
    assert.equal(flow.dueDate, '2026-06-12');
    assert.equal(flow.overdue, true);
    assert.equal(result.assumptions.overdue, 1);
    assert.equal(
      result.accounts
        .find((item) => item.id === CHECKING_ID)
        .series.find((point) => point.date === '2026-06-16').balance,
      70000,
    );
  });

  it('counts pending transactions and estimated variable occurrences separately', () => {
    const store = forecastStore();
    store.transactions.push(
      transaction({ date: '2026-06-14', amount: 10000, status: 'pending' }),
    );
    store.recurring.push(
      recurring({
        frequency: 'once',
        startDate: '2026-07-14',
        nextDue: '2026-07-14',
        amount: 25000,
        variable: true,
        autoPost: false,
      }),
    );

    const result = makeForecast(store);
    const checking = result.accounts.find((item) => item.id === CHECKING_ID);
    assert.equal(
      checking.series.find((point) => point.date === '2026-06-16').balance,
      90000,
    );
    assert.equal(
      checking.series.find((point) => point.date === '2026-07-14').balance,
      65000,
    );
    assert.equal(
      result.flows.find((flow) => flow.source === 'pending').source,
      'pending',
    );
    assert.equal(
      result.flows.find((flow) => flow.date === '2026-07-14').estimated,
      true,
    );
    assert.equal(result.assumptions.estimated, 1);
  });

  it('projects future posted transactions and identifies the first lowest date', () => {
    const store = forecastStore();
    store.transactions.push(
      transaction({ date: '2026-06-18', amount: 100000 }),
      transaction({
        id: '44444444-4444-4444-8444-444444444446',
        date: '2026-06-19',
        amount: 50000,
      }),
    );

    const result = makeForecast(store);
    const checking = result.accounts.find((item) => item.id === CHECKING_ID);
    assert.equal(
      result.flows.find((flow) => flow.date === '2026-06-18').source,
      'future',
    );
    assert.deepEqual(checking.lowest, { date: '2026-06-19', balance: -50000 });
    assert.equal(checking.flag, 'negative');
  });

  it('flags credit balances beyond their limit', () => {
    const store = forecastStore();
    const credit = account(
      '77777777-7777-4777-8777-777777777777',
      'credit',
      -50000,
    );
    credit.creditLimit = 50000;
    store.accounts.push(credit);
    store.transactions.push(
      transaction({
        accountId: credit.id,
        amount: 10000,
      }),
    );

    assert.equal(
      makeForecast(store).accounts.find((item) => item.id === credit.id).flag,
      'over-limit',
    );
  });

  it('supports monthly hypothetical flows and account filtering without changing liquid', () => {
    const store = forecastStore();
    const baseline = makeForecast(store);
    const hypothetical = {
      kind: 'expense',
      amount: 50000,
      currency: 'USD',
      accountId: CHECKING_ID,
      date: '2026-07-01',
      repeat: 'monthly',
    };
    const monthly = makeForecast(store, { hypothetical: [hypothetical] });
    const once = makeForecast(store, {
      hypothetical: [{ ...hypothetical, repeat: 'once' }],
    });
    const checking = monthly.accounts.find((item) => item.id === CHECKING_ID);

    assert.equal(
      checking.series.find((point) => point.date === '2026-08-01').balance,
      0,
    );
    assert.equal(
      once.accounts
        .find((item) => item.id === CHECKING_ID)
        .series.find((point) => point.date === '2026-08-01').balance,
      50000,
    );
    assert.deepEqual(
      makeForecast(store, { accountId: CHECKING_ID }).accounts.map(
        (item) => item.id,
      ),
      [CHECKING_ID],
    );
    assert.deepEqual(
      makeForecast(store, { accountId: CHECKING_ID }).liquid,
      baseline.liquid,
    );
    assert.deepEqual(
      monthly.liquid,
      makeForecast(store, { hypothetical: [hypothetical] }).liquid,
    );
  });

  it('returns one point for every day in the maximum horizon', () => {
    const result = makeForecast(forecastStore(), { days: 366 });

    assert.equal(result.liquid.series.length, 367);
    assert.equal(result.accounts[0].series.length, 367);
  });
});

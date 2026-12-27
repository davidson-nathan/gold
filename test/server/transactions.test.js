import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

const USD_CHECKING = '11111111-1111-4111-8111-111111111111';
const USD_SAVINGS = '22222222-2222-4222-8222-222222222222';
const BRL_CHECKING = '33333333-3333-4333-8333-333333333333';
const UNKNOWN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RECURRING_ID = '66666666-6666-4666-8666-666666666666';
const GOAL_ID = '99999999-9999-4999-8999-999999999999';
const CONTRIBUTION_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const T1 = '55555555-5555-4555-8555-555555555551';
const T2 = '55555555-5555-4555-8555-555555555552';
const T3 = '55555555-5555-4555-8555-555555555553';
const T4 = '55555555-5555-4555-8555-555555555554';

const SEEDED = createEmptyStore();
const SALARY = SEEDED.categories.find((category) => category.name === 'Salary');
const GROCERIES = SEEDED.categories.find(
  (category) => category.name === 'Groceries',
);
const RENT = SEEDED.categories.find((category) => category.name === 'Rent');

function detailFields(response) {
  return response.body.error.details.map((detail) => detail.field);
}

function account(overrides = {}) {
  return {
    id: USD_CHECKING,
    name: 'Everyday Checking',
    type: 'checking',
    currency: 'USD',
    initialBalance: 100000,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function baseStore(mutator = () => {}) {
  const data = createEmptyStore();
  data.accounts.push(account());
  data.accounts.push(
    account({ id: USD_SAVINGS, name: 'High-Yield Savings', type: 'savings' }),
  );
  data.accounts.push(
    account({
      id: BRL_CHECKING,
      name: 'BRL Checking',
      currency: 'BRL',
      initialBalance: 0,
    }),
  );
  mutator(data);
  return data;
}

function recurringFor(overrides = {}) {
  return {
    id: RECURRING_ID,
    type: 'bill',
    name: 'Rent',
    amount: 1000,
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
    categoryId: RENT.id,
    payee: 'Landlord',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-01', amount: 1000 }],
    nextDue: '2026-07-01',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function seedTransaction(overrides = {}) {
  return {
    id: T1,
    date: '2026-06-01',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: GROCERIES.id,
    payee: 'Corner Store',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

async function balanceOf(api, accountId) {
  const response = await api('/api/accounts');
  return response.body.items.find((item) => item.id === accountId).balance;
}

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

describe('transactions API create', () => {
  let server;

  before(async () => {
    server = await startTestServer({ dataset: baseStore(), now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('creates an income transaction in the account currency', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-10',
        kind: 'income',
        amount: 20000,
        accountId: USD_CHECKING,
        categoryId: SALARY.id,
        payee: 'Employer',
      },
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.currency, 'USD');
    assert.equal(response.body.kind, 'income');
    assert.equal(response.body.amount, 20000);
    assert.equal(response.body.accountName, 'Everyday Checking');
    assert.equal(response.body.categoryName, 'Salary');
    assert.equal(await balanceOf(server.api, USD_CHECKING), 120000);
  });

  it('creates an expense transaction in the account currency', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-11',
        kind: 'expense',
        amount: 5000,
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Market',
      },
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.currency, 'USD');
    assert.equal(await balanceOf(server.api, USD_CHECKING), 115000);
  });

  it('rejects a cross-currency transfer without a destination amount', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-12',
        kind: 'transfer',
        amount: 10000,
        accountId: USD_CHECKING,
        toAccountId: BRL_CHECKING,
        payee: 'FX transfer',
      },
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(detailFields(response), ['toAmount']);
  });

  it('creates a cross-currency transfer with both legs', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-12',
        kind: 'transfer',
        amount: 10000,
        accountId: USD_CHECKING,
        toAccountId: BRL_CHECKING,
        toAmount: 54000,
        payee: 'FX transfer',
      },
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.currency, 'USD');
    assert.equal(response.body.toCurrency, 'BRL');
    assert.equal(response.body.toAmount, 54000);
    assert.equal(response.body.toAccountName, 'BRL Checking');
    assert.equal(await balanceOf(server.api, USD_CHECKING), 105000);
    assert.equal(await balanceOf(server.api, BRL_CHECKING), 54000);
  });

  it('returns the transfer with both amounts from the list and id routes', async () => {
    const list = await server.api('/api/transactions', {
      query: { kind: 'transfer' },
    });
    const transfer = list.body.items.find((item) => item.toCurrency === 'BRL');
    assert.equal(transfer.amount, 10000);
    assert.equal(transfer.toAmount, 54000);

    const response = await server.api(`/api/transactions/${transfer.id}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.amount, 10000);
    assert.equal(response.body.toAmount, 54000);
  });

  it('rejects a body currency that differs from the account', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-12',
        kind: 'expense',
        amount: 1000,
        currency: 'BRL',
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Mismatch',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['currency']);
  });

  it('stores toAmount equal to amount on a same-currency transfer', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'transfer',
        amount: 7000,
        accountId: USD_CHECKING,
        toAccountId: USD_SAVINGS,
        payee: 'Savings move',
      },
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.toCurrency, 'USD');
    assert.equal(response.body.toAmount, 7000);
    assert.equal(await balanceOf(server.api, USD_CHECKING), 98000);
    assert.equal(await balanceOf(server.api, USD_SAVINGS), 107000);
  });

  it('rejects a same-currency transfer with a differing destination amount', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'transfer',
        amount: 8000,
        accountId: USD_CHECKING,
        toAccountId: USD_SAVINGS,
        toAmount: 9000,
        payee: 'Bad move',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['toAmount']);
  });

  it('rejects a transfer without a destination account', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'transfer',
        amount: 1000,
        accountId: USD_CHECKING,
        payee: 'Nowhere',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['toAccountId']);
  });

  it('rejects a transfer to the source account', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'transfer',
        amount: 1000,
        accountId: USD_CHECKING,
        toAccountId: USD_CHECKING,
        payee: 'Loop',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['toAccountId']);
  });

  it('rejects a category of the wrong kind', async () => {
    const expenseWithIncome = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 1000,
        accountId: USD_CHECKING,
        categoryId: SALARY.id,
        payee: 'Wrong kind',
      },
    });
    assert.equal(expenseWithIncome.status, 400);
    assert.deepEqual(detailFields(expenseWithIncome), ['categoryId']);

    const incomeWithExpense = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'income',
        amount: 1000,
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Wrong kind too',
      },
    });
    assert.equal(incomeWithExpense.status, 400);
    assert.deepEqual(detailFields(incomeWithExpense), ['categoryId']);
  });

  it('rejects a category on a transfer', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'transfer',
        amount: 1000,
        accountId: USD_CHECKING,
        toAccountId: USD_SAVINGS,
        categoryId: GROCERIES.id,
        payee: 'Categorized transfer',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['categoryId']);
  });

  it('rejects a destination account on an expense', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 1000,
        accountId: USD_CHECKING,
        toAccountId: USD_SAVINGS,
        categoryId: GROCERIES.id,
        payee: 'Two legs',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['toAccountId']);
  });

  it('rejects a destination amount on an expense', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 1000,
        accountId: USD_CHECKING,
        toAmount: 500,
        categoryId: GROCERIES.id,
        payee: 'Two amounts',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['toAmount']);
  });

  it('rejects a zero amount', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 0,
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Zero',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['amount']);
  });

  it('rejects a negative amount', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: -100,
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Negative',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['amount']);
  });

  it('rejects a fractional amount', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 10.5,
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Fraction',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['amount']);
  });

  it('rejects a non-number amount', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: '100',
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Text amount',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['amount']);
  });

  it('rejects an unknown source account', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 100,
        accountId: UNKNOWN_ID,
        categoryId: GROCERIES.id,
        payee: 'Missing account',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['accountId']);
  });

  it('rejects an unknown destination account', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'transfer',
        amount: 1000,
        accountId: USD_CHECKING,
        toAccountId: UNKNOWN_ID,
        payee: 'Missing target',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['toAccountId']);
  });

  it('rejects an unknown category', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 100,
        accountId: USD_CHECKING,
        categoryId: UNKNOWN_ID,
        payee: 'Missing category',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['categoryId']);
  });

  it('rejects an invalid calendar date', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-02-30',
        kind: 'expense',
        amount: 100,
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Bad date',
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['date']);
  });

  it('rejects more than eight tags', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 100,
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
        payee: 'Many tags',
        tags: Array.from({ length: 9 }, (_, index) => `tag-${index}`),
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['tags']);
  });

  it('rejects a missing payee', async () => {
    const response = await server.api('/api/transactions', {
      method: 'POST',
      body: {
        date: '2026-06-13',
        kind: 'expense',
        amount: 100,
        accountId: USD_CHECKING,
        categoryId: GROCERIES.id,
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['payee']);
  });
});

describe('transactions API read, filters, sort and pagination', () => {
  let server;

  before(async () => {
    server = await startTestServer({
      now: NOW,
      dataset: baseStore((data) => {
        data.recurring.push(recurringFor());
        data.transactions.push(
          seedTransaction({
            id: T1,
            date: '2026-06-01',
            amount: 1000,
            payee: 'Green Basket',
            note: 'weekly groceries',
            tags: ['food'],
            paymentMethod: 'debit',
            createdAt: '2026-06-01T10:00:00.000Z',
          }),
          seedTransaction({
            id: T2,
            date: '2026-06-03',
            kind: 'income',
            amount: 5000,
            categoryId: SALARY.id,
            payee: 'Acme Corp',
            note: 'paycheck',
            status: 'pending',
            tags: ['salary', 'work'],
            recurringId: RECURRING_ID,
            createdAt: '2026-06-03T09:00:00.000Z',
          }),
          seedTransaction({
            id: T3,
            date: '2026-06-03',
            amount: 2500,
            accountId: USD_SAVINGS,
            payee: 'Corner Store',
            createdAt: '2026-06-02T08:00:00.000Z',
          }),
          seedTransaction({
            id: T4,
            date: '2026-06-10',
            kind: 'transfer',
            amount: 3000,
            toAccountId: BRL_CHECKING,
            toAmount: 16200,
            toCurrency: 'BRL',
            categoryId: null,
            payee: 'FX transfer',
            createdAt: '2026-06-10T12:00:00.000Z',
          }),
        );
      }),
    });
  });

  after(async () => {
    await server.close();
  });

  async function ids(query) {
    const response = await server.api('/api/transactions', { query });
    assert.equal(response.status, 200);
    return response.body.items.map((item) => item.id);
  }

  it('sorts by date desc with createdAt desc as the tie-break', async () => {
    assert.deepEqual(await ids({}), [T4, T2, T3, T1]);
  });

  it('sorts by amount ascending', async () => {
    assert.deepEqual(await ids({ sort: 'amount,asc' }), [T1, T3, T4, T2]);
  });

  it('filters by account on either leg', async () => {
    assert.deepEqual(await ids({ accountId: USD_CHECKING }), [T4, T2, T1]);
    assert.deepEqual(await ids({ accountId: BRL_CHECKING }), [T4]);
    assert.deepEqual(await ids({ accountId: USD_SAVINGS }), [T3]);
  });

  it('filters by category', async () => {
    assert.deepEqual(await ids({ categoryId: GROCERIES.id }), [T3, T1]);
  });

  it('filters by kind', async () => {
    assert.deepEqual(await ids({ kind: 'income' }), [T2]);
    assert.deepEqual(await ids({ kind: 'transfer' }), [T4]);
  });

  it('filters by status', async () => {
    assert.deepEqual(await ids({ status: 'pending' }), [T2]);
    assert.deepEqual(await ids({ status: 'cleared' }), [T4, T3, T1]);
  });

  it('filters by payment method and validates filter values', async () => {
    assert.deepEqual(await ids({ paymentMethod: 'debit' }), [T1]);
    assert.deepEqual(await ids({ paymentMethod: 'cash' }), []);

    const response = await server.api('/api/transactions', {
      query: { paymentMethod: 'unknown' },
    });
    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['paymentMethod']);
  });

  it('filters by tag', async () => {
    assert.deepEqual(await ids({ tag: 'food' }), [T1]);
    assert.deepEqual(await ids({ tag: 'salary' }), [T2]);
    assert.deepEqual(await ids({ tag: 'missing' }), []);
  });

  it('filters by recurring rule', async () => {
    assert.deepEqual(await ids({ recurringId: RECURRING_ID }), [T2]);
  });

  it('searches payee and note case-insensitively', async () => {
    assert.deepEqual(await ids({ q: 'corner' }), [T3]);
    assert.deepEqual(await ids({ q: 'PAYCHECK' }), [T2]);
    assert.deepEqual(await ids({ q: 'green basket' }), [T1]);
  });

  it('filters by inclusive minimum and maximum amounts', async () => {
    assert.deepEqual(await ids({ min: 2500 }), [T4, T2, T3]);
    assert.deepEqual(await ids({ max: 2500 }), [T3, T1]);
    assert.deepEqual(await ids({ min: 1000, max: 3000 }), [T4, T3, T1]);
  });

  it('filters a foreign-currency transaction by its base-currency value', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          seedTransaction({
            id: T1,
            accountId: BRL_CHECKING,
            currency: 'BRL',
            amount: 50000,
            payee: 'Brazil Store',
          }),
          seedTransaction({
            id: T2,
            accountId: USD_CHECKING,
            amount: 5000,
            payee: 'US Store',
          }),
        );
      }),
      async (server) => {
        // 500.00 BRL is about 92.59 USD at the default 5.4 rate.
        const above = await server.api('/api/transactions', {
          query: { max: 10000 },
        });
        assert.deepEqual(above.body.items.map((item) => item.id).sort(), [
          T1,
          T2,
        ]);

        const below = await server.api('/api/transactions', {
          query: { max: 9000 },
        });
        assert.deepEqual(
          below.body.items.map((item) => item.id),
          [T2],
        );
      },
    );
  });

  it('filters by inclusive date range', async () => {
    assert.deepEqual(await ids({ from: '2026-06-03', to: '2026-06-03' }), [
      T2,
      T3,
    ]);
    assert.deepEqual(await ids({ from: '2026-06-03' }), [T4, T2, T3]);
    assert.deepEqual(await ids({ to: '2026-06-01' }), [T1]);
  });

  it('paginates with a total and defaults of page 1 and limit 50', async () => {
    const response = await server.api('/api/transactions');

    assert.equal(response.body.page, 1);
    assert.equal(response.body.limit, 50);
    assert.equal(response.body.total, 4);
    assert.equal(response.body.items.length, 4);
    assert.deepEqual(Object.keys(response.body), [
      'items',
      'page',
      'limit',
      'total',
    ]);
  });

  it('returns the requested page', async () => {
    const response = await server.api('/api/transactions', {
      query: { page: 2, limit: 2 },
    });

    assert.equal(response.body.page, 2);
    assert.equal(response.body.limit, 2);
    assert.equal(response.body.total, 4);
    assert.deepEqual(
      response.body.items.map((item) => item.id),
      [T3, T1],
    );
  });

  it('clamps the limit to 200', async () => {
    const response = await server.api('/api/transactions', {
      query: { limit: 500 },
    });

    assert.equal(response.body.limit, 200);
  });

  it('returns an empty page beyond the end', async () => {
    const response = await server.api('/api/transactions', {
      query: { page: 99 },
    });

    assert.equal(response.body.items.length, 0);
    assert.equal(response.body.total, 4);
    assert.equal(response.body.page, 99);
  });

  it('rejects an invalid sort and a non-integer page', async () => {
    const badSort = await server.api('/api/transactions', {
      query: { sort: 'payee,sideways' },
    });
    assert.equal(badSort.status, 400);
    assert.deepEqual(detailFields(badSort), ['sort']);

    const badPage = await server.api('/api/transactions', {
      query: { page: 'first' },
    });
    assert.equal(badPage.status, 400);
    assert.deepEqual(detailFields(badPage), ['page']);
  });

  it('resolves account and category names on items', async () => {
    const expense = await server.api(`/api/transactions/${T1}`);
    assert.equal(expense.status, 200);
    assert.equal(expense.body.accountName, 'Everyday Checking');
    assert.equal(expense.body.toAccountName, null);
    assert.equal(expense.body.categoryName, 'Groceries');
    assert.equal(expense.body.categoryColor, '#1f9d6a');
    assert.equal(expense.body.categoryIcon, 'shopping-cart');
    assert.equal(expense.body.amountBase, 1000);

    const transfer = await server.api(`/api/transactions/${T4}`);
    assert.equal(transfer.body.accountName, 'Everyday Checking');
    assert.equal(transfer.body.toAccountName, 'BRL Checking');
    assert.equal(transfer.body.categoryName, null);
    assert.equal(transfer.body.categoryColor, null);
    assert.equal(transfer.body.categoryIcon, null);
    assert.equal(transfer.body.amountBase, 3000);
  });

  it('answers 404 for an unknown transaction', async () => {
    const response = await server.api(`/api/transactions/${UNKNOWN_ID}`);

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
  });
});

describe('payees API', () => {
  it('returns distinct sorted payees filtered by q', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          seedTransaction({ id: T1, payee: 'Green Basket' }),
          seedTransaction({ id: T2, payee: 'Acme Corp' }),
          seedTransaction({ id: T3, payee: 'Acme Corp', date: '2026-06-02' }),
          seedTransaction({
            id: T4,
            payee: 'Corner Store',
            date: '2026-06-03',
          }),
        );
      }),
      async (server) => {
        const all = await server.api('/api/payees');
        assert.equal(all.status, 200);
        assert.deepEqual(all.body.items, [
          'Acme Corp',
          'Corner Store',
          'Green Basket',
        ]);

        const filtered = await server.api('/api/payees', {
          query: { q: 'cor' },
        });
        assert.deepEqual(filtered.body.items, ['Acme Corp', 'Corner Store']);

        const empty = await server.api('/api/payees', { query: { q: 'zzz' } });
        assert.deepEqual(empty.body.items, []);
      },
    );
  });

  it('caps the payee list at 200 entries', async () => {
    const many = (index) =>
      `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

    await withServer(
      baseStore((data) => {
        for (let index = 1; index <= 205; index += 1) {
          data.transactions.push(
            seedTransaction({
              id: many(index),
              amount: 100,
              payee: `Payee ${String(index).padStart(3, '0')}`,
            }),
          );
        }
      }),
      async (server) => {
        const response = await server.api('/api/payees');

        assert.equal(response.status, 200);
        assert.equal(response.body.items.length, 200);
        assert.equal(response.body.items[0], 'Payee 001');
        assert.equal(response.body.items.at(-1), 'Payee 200');
      },
    );
  });
});

describe('transactions API update', () => {
  let server;
  let transactionId;

  before(async () => {
    server = await startTestServer({
      now: NOW,
      dataset: baseStore((data) => {
        data.transactions.push(seedTransaction());
      }),
    });
    transactionId = T1;
  });

  after(async () => {
    await server.close();
  });

  it('edits every editable field and moves the balances', async () => {
    assert.equal(await balanceOf(server.api, USD_CHECKING), 99000);

    const response = await server.api(`/api/transactions/${transactionId}`, {
      method: 'PUT',
      body: {
        date: '2026-06-20',
        kind: 'income',
        amount: 4000,
        accountId: USD_SAVINGS,
        categoryId: SALARY.id,
        payee: 'Updated payee',
        note: 'Updated note',
        status: 'cleared',
        tags: ['a', 'b'],
      },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.id, transactionId);
    assert.equal(response.body.date, '2026-06-20');
    assert.equal(response.body.kind, 'income');
    assert.equal(response.body.amount, 4000);
    assert.equal(response.body.accountId, USD_SAVINGS);
    assert.equal(response.body.accountName, 'High-Yield Savings');
    assert.equal(response.body.categoryId, SALARY.id);
    assert.equal(response.body.categoryName, 'Salary');
    assert.equal(response.body.payee, 'Updated payee');
    assert.equal(response.body.note, 'Updated note');
    assert.equal(response.body.status, 'cleared');
    assert.deepEqual(response.body.tags, ['a', 'b']);
    assert.equal(response.body.currency, 'USD');
    assert.equal(response.body.createdAt, TIMESTAMP);

    assert.equal(await balanceOf(server.api, USD_CHECKING), 100000);
    assert.equal(await balanceOf(server.api, USD_SAVINGS), 104000);
  });

  it('answers 404 for an unknown transaction', async () => {
    const response = await server.api(`/api/transactions/${UNKNOWN_ID}`, {
      method: 'PUT',
      body: { payee: 'Missing' },
    });

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
  });

  it('rejects the server-managed fields as unknown', async () => {
    const bodies = [
      { currency: 'USD' },
      { toCurrency: 'BRL' },
      { recurringId: RECURRING_ID },
    ];

    for (const body of bodies) {
      const field = Object.keys(body)[0];
      const response = await server.api(`/api/transactions/${transactionId}`, {
        method: 'PUT',
        body,
      });

      assert.equal(response.status, 400, field);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR', field);
      assert.deepEqual(detailFields(response), [field], field);
    }
  });
});

describe('transactions API transfer edits', () => {
  it('keeps both legs equal when only the amount changes', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          seedTransaction({
            id: T1,
            kind: 'transfer',
            amount: 5000,
            toAccountId: USD_SAVINGS,
            toAmount: 5000,
            toCurrency: 'USD',
            categoryId: null,
          }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/transactions/${T1}`, {
          method: 'PUT',
          body: { amount: 6500 },
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.amount, 6500);
        assert.equal(response.body.toAmount, 6500);
        assert.equal(await balanceOf(server.api, USD_CHECKING), 93500);
        assert.equal(await balanceOf(server.api, USD_SAVINGS), 106500);
      },
    );
  });

  it('requires a new destination amount when the currency changes', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          seedTransaction({
            id: T1,
            kind: 'transfer',
            amount: 5000,
            toAccountId: USD_SAVINGS,
            toAmount: 5000,
            toCurrency: 'USD',
            categoryId: null,
          }),
        );
      }),
      async (server) => {
        const missing = await server.api(`/api/transactions/${T1}`, {
          method: 'PUT',
          body: { toAccountId: BRL_CHECKING },
        });
        assert.equal(missing.status, 400);
        assert.deepEqual(detailFields(missing), ['toAmount']);

        const updated = await server.api(`/api/transactions/${T1}`, {
          method: 'PUT',
          body: { toAccountId: BRL_CHECKING, toAmount: 27000 },
        });
        assert.equal(updated.status, 200);
        assert.equal(updated.body.currency, 'USD');
        assert.equal(updated.body.toCurrency, 'BRL');
        assert.equal(updated.body.toAmount, 27000);
        assert.equal(updated.body.amount, 5000);
        assert.equal(await balanceOf(server.api, USD_CHECKING), 95000);
        assert.equal(await balanceOf(server.api, USD_SAVINGS), 100000);
        assert.equal(await balanceOf(server.api, BRL_CHECKING), 27000);

        const reverted = await server.api(`/api/transactions/${T1}`, {
          method: 'PUT',
          body: { kind: 'expense', categoryId: GROCERIES.id },
        });
        assert.equal(reverted.status, 200);
        assert.equal(reverted.body.toAccountId, null);
        assert.equal(reverted.body.toAmount, null);
        assert.equal(reverted.body.toCurrency, null);
        assert.equal(await balanceOf(server.api, BRL_CHECKING), 0);
      },
    );
  });
});

describe('transactions API delete', () => {
  it('removes the transaction, reverts the balance and detaches contributions', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          seedTransaction({
            id: T1,
            kind: 'transfer',
            amount: 10000,
            toAccountId: BRL_CHECKING,
            toAmount: 54000,
            toCurrency: 'BRL',
            categoryId: null,
            payee: 'FX transfer',
          }),
        );
        data.goals.push({
          id: GOAL_ID,
          name: 'Trip',
          targetAmount: 100000,
          currency: 'BRL',
          targetDate: null,
          linkedAccountId: BRL_CHECKING,
          color: '#3b82c4',
          icon: 'plane',
          archived: false,
          createdAt: TIMESTAMP,
          updatedAt: TIMESTAMP,
        });
        data.contributions.push({
          id: CONTRIBUTION_ID,
          goalId: GOAL_ID,
          date: '2026-06-05',
          amount: 54000,
          currency: 'BRL',
          note: null,
          transactionId: T1,
          createdAt: TIMESTAMP,
          updatedAt: TIMESTAMP,
        });
      }),
      async (server) => {
        assert.equal(await balanceOf(server.api, USD_CHECKING), 90000);
        assert.equal(await balanceOf(server.api, BRL_CHECKING), 54000);

        const removed = await server.api(`/api/transactions/${T1}`, {
          method: 'DELETE',
        });
        assert.equal(removed.status, 204);
        assert.equal(removed.text, '');

        assert.equal(await balanceOf(server.api, USD_CHECKING), 100000);
        assert.equal(await balanceOf(server.api, BRL_CHECKING), 0);

        const exported = await server.api('/api/export');
        assert.deepEqual(exported.body.data.transactions, []);
        assert.equal(exported.body.data.contributions.length, 1);
        assert.equal(exported.body.data.contributions[0].transactionId, null);
        assert.doesNotThrow(() => validateStore(exported.body.data));

        const missing = await server.api(`/api/transactions/${T1}`, {
          method: 'DELETE',
        });
        assert.equal(missing.status, 404);
        assert.equal(missing.body.error.code, 'NOT_FOUND');
        const recovery = (
          await server.api('/api/data/recovery')
        ).body.items.find((item) => item.entityId === T1);
        assert.ok(recovery);
        const restored = await server.api(
          `/api/data/recovery/${recovery.token}/restore`,
          { method: 'POST' },
        );
        assert.equal(restored.status, 200);
        assert.equal(await balanceOf(server.api, USD_CHECKING), 90000);
        assert.equal(await balanceOf(server.api, BRL_CHECKING), 54000);
        const restoredExport = await server.api('/api/export');
        assert.equal(
          restoredExport.body.data.contributions[0].transactionId,
          T1,
        );
      },
    );
  });
});

describe('transactions persistence', () => {
  it('reopens with the state committed by every mutating call', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-transactions-'));

    async function assertCommitted(label, mutate) {
      const server = await startTestServer({ dataDir, now: NOW });
      let expected;
      try {
        const response = await mutate(server.api);
        assert.ok(
          response.status >= 200 && response.status < 300,
          `${label} should succeed, received ${response.status}.`,
        );
        expected = (await server.api('/api/export')).body.data;
      } finally {
        await server.close();
      }

      const reopened = await openStore({ dataDir, now: NOW });
      try {
        assert.deepEqual(reopened.data, expected, label);
        assert.doesNotThrow(() => validateStore(reopened.data), label);
      } finally {
        await reopened.close();
      }
      return expected;
    }

    try {
      const seeded = await assertCommitted('account create', (api) =>
        api('/api/accounts', {
          method: 'POST',
          body: { name: 'Persisted', type: 'checking', initialBalance: 50000 },
        }),
      );
      const accountId = seeded.accounts[0].id;

      const created = await assertCommitted('transaction create', (api) =>
        api('/api/transactions', {
          method: 'POST',
          body: {
            date: '2026-06-10',
            kind: 'expense',
            amount: 2500,
            accountId,
            categoryId: GROCERIES.id,
            payee: 'Persisted payee',
          },
        }),
      );
      const transactionId = created.transactions[0].id;

      await assertCommitted('transaction update', (api) =>
        api(`/api/transactions/${transactionId}`, {
          method: 'PUT',
          body: { amount: 3500, note: 'Persisted note' },
        }),
      );

      await assertCommitted('transaction delete', (api) =>
        api(`/api/transactions/${transactionId}`, { method: 'DELETE' }),
      );
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

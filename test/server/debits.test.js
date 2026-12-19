import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const CHECKING_ID = '11111111-1111-4111-8111-111111111111';
const SAVINGS_ID = '11111111-1111-4111-8111-111111111112';
const CREDIT_ID = '33333333-3333-4333-8333-333333333331';
const EXPENSE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const UNKNOWN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function account(id, name, type, currency = 'USD') {
  return {
    id,
    name,
    type,
    currency,
    initialBalance: 0,
    color: '#c9951b',
    note: null,
    archived: false,
    ...(type === 'credit'
      ? {
          creditLimit: 100000,
          statementDay: 5,
          dueDay: 25,
          minPaymentRate: 0.02,
          minPaymentFloor: 2500,
          apr: null,
        }
      : {}),
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  };
}

function transaction(data, id, overrides = {}) {
  return {
    id,
    date: '2026-06-15',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: CHECKING_ID,
    paymentMethod: null,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: EXPENSE_ID,
    payee: id,
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function debitDataset() {
  const data = createEmptyStore();
  data.categories.push({
    id: EXPENSE_ID,
    name: 'Shopping',
    kind: 'expense',
    group: 'Living',
    color: '#c9951b',
    icon: 'bag',
    archived: false,
    isDefault: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  });
  data.accounts.push(
    account(CHECKING_ID, 'Checking', 'checking'),
    account(SAVINGS_ID, 'Real Savings', 'savings', 'BRL'),
    account(CREDIT_ID, 'Credit Card', 'credit'),
  );
  data.transactions.push(
    transaction(data, '55555555-5555-4555-8555-555555555501', {
      id: '55555555-5555-4555-8555-555555555501',
      date: '2026-05-31',
      amount: 900,
    }),
    transaction(data, '55555555-5555-4555-8555-555555555502', {
      id: '55555555-5555-4555-8555-555555555502',
      date: '2026-06-01',
      amount: 1200,
      paymentMethod: 'debit',
      payee: 'Debit purchase',
    }),
    transaction(data, '55555555-5555-4555-8555-555555555503', {
      id: '55555555-5555-4555-8555-555555555503',
      date: '2026-06-30',
      amount: 800,
      payee: 'Unclassified',
    }),
    transaction(data, '55555555-5555-4555-8555-555555555504', {
      id: '55555555-5555-4555-8555-555555555504',
      date: '2026-07-01',
      amount: 700,
    }),
    transaction(data, '55555555-5555-4555-8555-555555555505', {
      id: '55555555-5555-4555-8555-555555555505',
      accountId: SAVINGS_ID,
      currency: 'BRL',
      amount: 500,
      paymentMethod: 'direct_debit',
    }),
    transaction(data, '55555555-5555-4555-8555-555555555506', {
      id: '55555555-5555-4555-8555-555555555506',
      amount: 600,
      status: 'pending',
    }),
    transaction(data, '55555555-5555-4555-8555-555555555507', {
      id: '55555555-5555-4555-8555-555555555507',
      kind: 'transfer',
      amount: 400,
      toAccountId: CREDIT_ID,
      toAmount: 400,
      toCurrency: 'USD',
      categoryId: null,
      payee: 'Card payment',
    }),
  );
  return data;
}

describe('debits API', () => {
  let server;

  before(async () => {
    server = await startTestServer({ dataset: debitDataset(), now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('uses the fixed current month and includes both boundary dates', async () => {
    const response = await server.api('/api/debits');
    assert.equal(response.status, 200);
    assert.equal(response.body.month, '2026-06');
    const ids = response.body.activity.items.map((item) => item.id);
    assert.equal(ids.includes('55555555-5555-4555-8555-555555555502'), true);
    assert.equal(ids.includes('55555555-5555-4555-8555-555555555503'), true);
    assert.equal(ids.includes('55555555-5555-4555-8555-555555555501'), false);
    assert.equal(ids.includes('55555555-5555-4555-8555-555555555504'), false);
  });

  it('keeps totals native by currency and classifies explicit and unknown methods', async () => {
    const response = await server.api('/api/debits', {
      query: { month: '2026-06' },
    });
    assert.deepEqual(response.body.summary.byCurrency, [
      {
        currency: 'BRL',
        clearedExpenses: 500,
        debitCardPurchases: 0,
        unclassifiedExpenses: 0,
        transfersOut: 0,
        pendingExpenses: 0,
      },
      {
        currency: 'USD',
        clearedExpenses: 2000,
        debitCardPurchases: 1200,
        unclassifiedExpenses: 800,
        transfersOut: 400,
        pendingExpenses: 600,
      },
    ]);
  });

  it('separates pending activity and keeps transfers out of expense totals', async () => {
    const response = await server.api('/api/debits', {
      query: { month: '2026-06' },
    });
    const items = response.body.activity.items;
    assert.equal(
      items.find((item) => item.payee === 'Card payment').kind,
      'transfer',
    );
    assert.equal(
      items.find((item) => item.payee === 'Debit purchase').category,
      'Shopping',
    );
    const pending = await server.api('/api/debits', {
      query: { month: '2026-06', status: 'pending' },
    });
    assert.deepEqual(
      pending.body.activity.items.map((item) => item.status),
      ['pending'],
    );
    assert.equal(
      pending.body.summary.byCurrency.find((item) => item.currency === 'USD')
        .clearedExpenses,
      2000,
    );
  });

  it('keeps summary totals independent of activity pagination', async () => {
    const first = await server.api('/api/debits', {
      query: { month: '2026-06', pageSize: 1, page: 1 },
    });
    const later = await server.api('/api/debits', {
      query: { month: '2026-06', pageSize: 1, page: 2 },
    });
    assert.equal(first.body.activity.items.length, 1);
    assert.equal(later.body.activity.items.length, 1);
    assert.deepEqual(first.body.summary, later.body.summary);
    assert.equal(first.body.activity.total, 5);
  });

  it('rejects invalid months and unknown or non-bank accounts', async () => {
    const invalidMonth = await server.api('/api/debits', {
      query: { month: '2026-13' },
    });
    assert.equal(invalidMonth.status, 422);

    for (const accountId of [UNKNOWN_ID, CREDIT_ID]) {
      const response = await server.api('/api/debits', {
        query: { accountId },
      });
      assert.equal(response.status, 422);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    }
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  debtLedgerActivity,
  outstanding,
  paidOff,
  payoffSchedule,
  rankDebts,
} from '../../server/domain/debt.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const STAMP = '2026-01-01T00:00:00.000Z';
const CHECKING = '11111111-1111-4111-8111-111111111111';
const BRL_CHECKING = '22222222-2222-4222-8222-222222222222';
const CARD = '33333333-3333-4333-8333-333333333333';
const LOAN = '44444444-4444-4444-8444-444444444444';
const ARCHIVED_LOAN = '55555555-5555-4555-8555-555555555555';

const seeded = createEmptyStore();
const INTEREST = seeded.categories.find(
  (item) => item.name === 'Card interest',
);

function account(id, type, currency = 'USD', initialBalance = 0, extra = {}) {
  return {
    id,
    name: type === 'credit' ? 'Card' : type === 'loan' ? 'Loan' : 'Checking',
    type,
    currency,
    initialBalance,
    color: '#c9951b',
    note: null,
    archived: false,
    ...(type === 'credit'
      ? {
          creditLimit: 500000,
          statementDay: 10,
          dueDay: 20,
          minPaymentRate: 0.02,
          minPaymentFloor: 2500,
          apr: 24,
        }
      : {}),
    createdAt: STAMP,
    updatedAt: STAMP,
    ...extra,
  };
}

function transaction(overrides = {}) {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    date: '2026-06-01',
    kind: 'transfer',
    amount: 5000,
    currency: 'USD',
    accountId: CHECKING,
    paymentMethod: null,
    toAccountId: CARD,
    toAmount: 5000,
    toCurrency: 'USD',
    categoryId: null,
    payee: 'Card payment',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  };
}

function debtGoal(accountId, overrides = {}) {
  return {
    id: `bbbbbbbb-bbbb-4bbb-8bbb-${accountId.slice(-12)}`,
    accountId,
    currency: 'USD',
    minimumPayment: 5000,
    apr: null,
    plannedPayment: 10000,
    dueDay: null,
    archived: false,
    createdAt: STAMP,
    ...overrides,
  };
}

function fixture(mutator = () => {}) {
  const data = createEmptyStore();
  data.accounts.push(
    account(CHECKING, 'checking', 'USD', 100000),
    account(BRL_CHECKING, 'checking', 'BRL', 100000),
    account(CARD, 'credit', 'USD', -100000),
    account(LOAN, 'loan', 'USD', -250000, { apr: 0 }),
    account(ARCHIVED_LOAN, 'loan', 'USD', -70000, { archived: true }),
  );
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

describe('debt payoff domain', () => {
  it('models zero APR, unknown APR and payment below interest', () => {
    const zeroApr = payoffSchedule({
      balance: -10000,
      apr: 0,
      minimumPayment: 3000,
      startDate: '2026-06-15',
    });
    assert.equal(zeroApr.payoffMonth, 4);
    assert.equal(zeroApr.estimatedInterest, 0);

    const unknownApr = payoffSchedule({
      balance: -10000,
      apr: null,
      plannedPayment: 2500,
      startDate: '2026-06-15',
    });
    assert.equal(unknownApr.months[0].interest, null);
    assert.equal(unknownApr.estimatedInterest, null);
    assert.equal(unknownApr.months[0].closingBalance, 7500);

    const growing = payoffSchedule({
      balance: -10000,
      apr: 120,
      minimumPayment: 500,
      startDate: '2026-06-15',
      horizonMonths: 2,
    });
    assert.equal(growing.insufficientMinimum, true);
    assert.equal(growing.negativeAmortization, true);
    assert.equal(growing.months[0].closingBalance, 10500);
  });

  it('ranks multiple currencies using manual FX and groups missing rates', () => {
    const debts = [
      { id: 'usd', balance: 10000, currency: 'USD', apr: 20 },
      { id: 'brl', balance: 50000, currency: 'BRL', apr: 15 },
      { id: 'jpy', balance: 100000, currency: 'JPY', apr: null },
    ];
    const converted = rankDebts('smallest-balance', debts, {
      USD: 1,
      BRL: 5,
    });
    assert.deepEqual(
      converted.slice(0, 2).map((item) => item.id),
      ['brl', 'usd'],
    );
    assert.deepEqual(converted[0].conversion, { currency: 'USD', rate: 5 });
    assert.equal(converted[2].unranked, true);

    const separate = rankDebts('smallest-balance', debts, { USD: 1 });
    assert.equal(separate.find((item) => item.id === 'brl').unranked, true);
  });

  it('derives owed amounts and paid-off status from liability balances', () => {
    assert.equal(outstanding(-4000), 4000);
    assert.equal(outstanding(100), 0);
    assert.equal(paidOff(0), true);
    assert.equal(paidOff(100), true);
    assert.equal(paidOff(-1), false);
  });
});

describe('debt goals API', () => {
  it('lists cards and loans with ledger-derived payments and borrowing', async () => {
    await withServer(
      fixture((data) => {
        data.debtGoals.push(
          debtGoal(CARD, { minimumPayment: 6000 }),
          debtGoal(LOAN, {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
            minimumPayment: 10000,
          }),
        );
        data.transactions.push(
          transaction(),
          transaction({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
            kind: 'expense',
            amount: 1200,
            accountId: CARD,
            currency: 'USD',
            toAccountId: null,
            toAmount: null,
            toCurrency: null,
            categoryId: INTEREST.id,
            payee: 'Card charge',
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/debt-goals');
        assert.equal(response.status, 200);
        const card = response.body.items.find(
          (item) => item.accountId === CARD,
        );
        assert.equal(card.balance, 96200);
        assert.equal(card.recordedPayments, 5000);
        assert.equal(card.newBorrowing, 1200);
        assert.equal(card.verifiedMinimumPayment, 6000);
        assert.equal(card.apr, 24);
      },
    );
  });

  it('reviews archived debt accounts with outstanding balances and validates goal uniqueness and account type', async () => {
    await withServer(fixture(), async (server) => {
      const review = await server.api('/api/debt-goals/review');
      assert.ok(review.body.items.some((item) => item.id === ARCHIVED_LOAN));

      const invalid = await server.api('/api/debt-goals', {
        method: 'POST',
        body: { accountId: CHECKING },
      });
      assert.equal(invalid.status, 400);

      const created = await server.api('/api/debt-goals', {
        method: 'POST',
        body: { accountId: CARD, minimumPayment: 5000 },
      });
      assert.equal(created.status, 201);
      const duplicate = await server.api('/api/debt-goals', {
        method: 'POST',
        body: { accountId: CARD },
      });
      assert.equal(duplicate.status, 409);
    });
  });

  it('records payments as transfers and rejects cross-currency payments without destination terms', async () => {
    const goalId = 'bbbbbbbb-bbbb-4bbb-8bbb-333333333333';
    await withServer(
      fixture((data) => data.debtGoals.push(debtGoal(CARD, { id: goalId }))),
      async (server) => {
        const missingAmounts = await server.api(
          `/api/debt-goals/${goalId}/payments`,
          {
            method: 'POST',
            body: {
              fromAccountId: BRL_CHECKING,
              amount: 1000,
              currency: 'BRL',
            },
          },
        );
        assert.equal(missingAmounts.status, 400);

        const recorded = await server.api(
          `/api/debt-goals/${goalId}/payments`,
          {
            method: 'POST',
            body: {
              fromAccountId: CHECKING,
              amount: 1000,
              currency: 'USD',
            },
          },
        );
        assert.equal(recorded.status, 201);
        assert.equal(recorded.body.transaction.kind, 'transfer');
        assert.equal(recorded.body.transaction.toAccountId, CARD);
        assert.equal(recorded.body.debtGoal.recordedPayments, 1000);
      },
    );
  });

  it('returns payoff previews without writing data', async () => {
    const goalId = 'bbbbbbbb-bbbb-4bbb-8bbb-333333333333';
    await withServer(
      fixture((data) => data.debtGoals.push(debtGoal(CARD, { id: goalId }))),
      async (server) => {
        const before = await server.api('/api/export');
        const preview = await server.api(`/api/debt-goals/${goalId}/payoff`, {
          query: { extraPayment: '5000', strategy: 'smallest-balance' },
        });
        const after = await server.api('/api/export');
        assert.equal(preview.status, 200);
        assert.ok(preview.body.months.length > 0);
        assert.deepEqual(after.body.data, before.body.data);
      },
    );
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const CHECKING_ID = '11111111-1111-4111-8111-111111111111';
const CARD_ID = '22222222-2222-4222-8222-222222222222';
const GROCERIES = createEmptyStore().categories.find(
  (category) => category.name === 'Groceries',
);
const SALARY = createEmptyStore().categories.find(
  (category) => category.name === 'Salary',
);

let transactionId = 0;
function transaction(overrides = {}) {
  transactionId += 1;
  return {
    id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(transactionId).padStart(12, '0')}`,
    date: '2026-06-15',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: CHECKING_ID,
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

function account(overrides = {}) {
  return {
    id: CHECKING_ID,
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

function baseStore(mutator = () => {}) {
  const data = createEmptyStore();
  data.accounts.push(account());
  data.transactions.push(
    transaction({
      date: '2026-05-16',
      kind: 'income',
      amount: 100000,
      categoryId: SALARY.id,
    }),
    transaction({ date: '2026-06-15', amount: 20000 }),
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

describe('financial health score', () => {
  it('returns a null score for an empty store', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/reports/health');
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, { score: null, factors: [] });
    });
  });

  it('averages the applicable factor scores after 30 days of history', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/reports/health');
      const { score, factors } = response.body;
      const mean = Math.round(
        factors.reduce((sum, factor) => sum + factor.score, 0) / factors.length,
      );

      assert.equal(response.status, 200);
      assert.ok(score >= 0 && score <= 100);
      assert.equal(score, mean);
      assert.ok(factors.length > 0);
    });
  });

  it('scores a fully utilized card debt factor at zero', async () => {
    await withServer(
      baseStore((data) => {
        data.accounts.push(
          account({
            id: CARD_ID,
            name: 'Rewards Card',
            type: 'credit',
            initialBalance: -500000,
            creditLimit: 500000,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/reports/health');
        const debt = response.body.factors.find(
          (factor) => factor.id === 'debt',
        );
        assert.ok(debt);
        assert.equal(debt.score, 0);
      },
    );
  });

  it('omits debt when there are no card accounts', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/reports/health');
      assert.equal(
        response.body.factors.some((factor) => factor.id === 'debt'),
        false,
      );
    });
  });

  it('scales savings rate from zero through the 30 percent cap', async () => {
    const cases = [
      { additionalExpense: 80000, rate: 0, score: 0 },
      { additionalExpense: 65000, rate: 15, score: 50 },
      { additionalExpense: 50000, rate: 30, score: 100 },
    ];

    for (const { additionalExpense, rate, score } of cases) {
      await withServer(
        baseStore((data) => {
          data.transactions.push(
            transaction({ date: '2026-06-15', amount: additionalExpense }),
          );
        }),
        async (server) => {
          const response = await server.api('/api/reports/health');
          const savingsRate = response.body.factors.find(
            (factor) => factor.id === 'savingsRate',
          );

          assert.deepEqual(
            { value: savingsRate.value, score: savingsRate.score },
            { value: rate, score },
          );
        },
      );
    }
  });

  it('gives a full emergency fund score when one average month is covered', async () => {
    await withServer(
      baseStore((data) => {
        data.accounts[0].initialBalance = -60000;
        data.transactions.push(transaction({ amount: 10000 }));
      }),
      async (server) => {
        const response = await server.api('/api/reports/health');
        const emergencyFund = response.body.factors.find(
          (factor) => factor.id === 'emergencyFund',
        );

        assert.deepEqual(
          {
            score: emergencyFund.score,
            value: emergencyFund.value,
          },
          { score: 100, value: 100 },
        );
      },
    );
  });

  it('scores upcoming bills against the liquid balance', async () => {
    for (const { amount, expected, score } of [
      { amount: 1000, expected: 1000, score: 100 },
      { amount: 100000, expected: 100000, score: 0 },
    ]) {
      await withServer(
        baseStore((data) => {
          data.recurring.push({
            id: 'cccccccc-cccc-4ccc-8ccc-000000000001',
            type: 'bill',
            name: 'Upcoming bill',
            amount,
            currency: 'USD',
            variable: false,
            frequency: 'monthly',
            startDate: '2026-01-01',
            dayOfMonth: 20,
            secondDayOfMonth: null,
            endDate: null,
            autoPost: true,
            notifyDaysBefore: 3,
            accountId: CHECKING_ID,
            toAccountId: null,
            toAmount: null,
            toCurrency: null,
            categoryId: GROCERIES.id,
            payee: 'Upcoming bill',
            note: null,
            url: null,
            allocations: [],
            createdAt: TIMESTAMP,
            updatedAt: TIMESTAMP,
          });
        }),
        async (server) => {
          const response = await server.api('/api/reports/health');
          const bills = response.body.factors.find(
            (factor) => factor.id === 'bills',
          );

          assert.deepEqual(bills, {
            id: 'bills',
            score,
            label: 'Upcoming bills',
            value: { balance: 80000, expected },
          });
        },
      );
    }
  });

  it('returns no score with an account and fewer than 30 days of history', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions = data.transactions.map((item) => ({
          ...item,
          date: '2026-06-01',
        }));
      }),
      async (server) => {
        const response = await server.api('/api/reports/health');
        assert.deepEqual(response.body, { score: null, factors: [] });
      },
    );
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { monthlyPlan } from '../../server/domain/monthly-plan.js';
import { portfolioPayoff } from '../../server/domain/debt.js';
import { goalMetrics, savingsSchedule } from '../../server/domain/goals.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const now = () => new Date('2026-06-15T12:00:00Z');

function fixture() {
  const data = createEmptyStore();
  data.accounts.push(
    {
      id: 'cash',
      name: 'Cash',
      type: 'checking',
      currency: 'USD',
      initialBalance: 100000,
    },
    {
      id: 'card',
      name: 'Card',
      type: 'credit',
      currency: 'USD',
      initialBalance: -20000,
      apr: 12,
    },
  );
  data.goals.push(
    {
      id: 'a',
      name: 'Emergency',
      currency: 'USD',
      targetAmount: 10000,
      targetDate: '2026-08-31',
      linkedAccountId: 'cash',
    },
    {
      id: 'b',
      name: 'Purchase',
      currency: 'USD',
      targetAmount: 10000,
      targetDate: '2026-08-31',
      linkedAccountId: 'cash',
    },
  );
  data.contributions.push(
    { goalId: 'a', date: '2026-06-01', amount: 5000 },
    { goalId: 'b', date: '2026-06-01', amount: 5000 },
    { goalId: 'a', date: '2026-07-01', amount: 9000 },
  );
  data.debtGoals.push({
    id: 'd',
    accountId: 'card',
    minimumPayment: 3000,
    apr: 12,
  });
  Object.assign(data.planSettings, {
    cashBuffer: { amount: 10000, currency: 'USD' },
    plannedSavings: 8000,
    plannedExtraDebt: 12000,
    goalPriority: ['b', 'a'],
    goalAllocations: [
      { goalId: 'a', amount: 5000 },
      { goalId: 'b', amount: 5000 },
    ],
  });
  return data;
}

describe('monthly financial plan', () => {
  it('uses dated savings, shared earmarks, minimums and one allocation pool', () => {
    const data = fixture();
    const snapshot = structuredClone(data);
    const plan = monthlyPlan(data, data.planSettings, now);
    assert.deepEqual(data, snapshot);
    assert.equal(plan.currencies[0].earmarked, 10000);
    assert.equal(plan.currencies[0].remainingMinimums, 3000);
    assert.equal(plan.free, 87000);
    assert.equal(plan.available, 77000);
    assert.equal(plan.extraDebt, 12000);
    assert.equal(plan.savings, 8000);
    assert.deepEqual(
      plan.goals.map((g) => [g.id, g.amount]),
      [
        ['b', 5000],
        ['a', 3000],
      ],
    );
    assert.equal(plan.unallocated, 57000);
  });

  it('shows shortfalls and never allocates unavailable cash', () => {
    const data = fixture();
    data.accounts[0].initialBalance = 9000;
    const plan = monthlyPlan(data, data.planSettings, now);
    assert.equal(plan.shortfall, 14000);
    assert.equal(plan.savings, 0);
    assert.equal(plan.extraDebt, 0);
    assert.match(plan.warnings.join(' '), /earmark more/);
  });

  it('does not count card purchases and payments twice', () => {
    const data = fixture();
    data.transactions.push(
      {
        kind: 'expense',
        accountId: 'card',
        amount: 2000,
        currency: 'USD',
        date: '2026-06-16',
        status: 'cleared',
      },
      {
        kind: 'transfer',
        accountId: 'cash',
        toAccountId: 'card',
        amount: 3000,
        toAmount: 3000,
        currency: 'USD',
        toCurrency: 'USD',
        date: '2026-06-17',
        status: 'cleared',
      },
    );
    const plan = monthlyPlan(data, data.planSettings, now);
    const row = plan.currencies[0];
    assert.equal(row.debtPayments, 3000);
    assert.equal(row.remainingMinimums, 0);
    assert.equal(row.discretionary, 0);
  });

  it('counts completed payments toward this month’s minimum', () => {
    const data = fixture();
    data.transactions.push({
      kind: 'transfer',
      accountId: 'cash',
      toAccountId: 'card',
      amount: 3000,
      toAmount: 3000,
      currency: 'USD',
      toCurrency: 'USD',
      date: '2026-06-10',
      status: 'cleared',
    });
    const plan = monthlyPlan(data, data.planSettings, now);
    assert.equal(plan.currencies[0].remainingMinimums, 0);
    assert.equal(plan.free, 87000);
  });

  it('keeps currencies separate when a rate is unavailable', () => {
    const data = fixture();
    delete data.settings.fxRates.JPY;
    data.accounts.push({
      id: 'yen',
      name: 'Yen',
      type: 'cash',
      currency: 'JPY',
      initialBalance: 1000,
    });
    const plan = monthlyPlan(data, data.planSettings, now);
    assert.equal(plan.combined, false);
    assert.equal(
      plan.currencies.find((r) => r.currency === 'JPY').opening,
      1000,
    );
  });

  it('blocks interest-first extras when APR is unknown', () => {
    const data = fixture();
    data.accounts[1].apr = null;
    data.debtGoals[0].apr = null;
    const plan = monthlyPlan(data, data.planSettings, now);
    assert.equal(plan.unknownApr, true);
    assert.equal(plan.extraDebt, 0);
  });

  it('previews a changed savings amount and preserves other debt estimates', () => {
    const data = fixture();
    const plan = monthlyPlan(data, data.planSettings, now, {
      savingsPayment: { goalId: 'b', amount: 7000 },
      debtPayment: { accountId: 'card', amount: 5000 },
    });
    assert.equal(plan.goals.find((g) => g.id === 'b').requested, 7000);
    assert.equal(plan.debts.length, 1);
    assert.equal(plan.debts[0].plannedPayment, 5000);
    assert.equal(data.debtGoals[0].plannedPayment, undefined);
  });

  it('blocks allocations while a loan minimum is unknown', () => {
    const data = fixture();
    data.accounts.push({
      id: 'loan',
      name: 'Loan',
      type: 'loan',
      currency: 'USD',
      initialBalance: -10000,
    });
    const plan = monthlyPlan(data, data.planSettings, now);
    assert.equal(plan.unknownMinimum, true);
    assert.equal(plan.available, 0);
    assert.equal(plan.savings, 0);
  });

  it('rolls unused payments to the next debt', () => {
    const result = portfolioPayoff(
      [
        {
          accountId: 'a',
          balance: 1000,
          currency: 'USD',
          apr: 0,
          minimum: 500,
        },
        {
          accountId: 'b',
          balance: 3000,
          currency: 'USD',
          apr: 0,
          minimum: 500,
        },
      ],
      {
        currency: 'USD',
        rates: { USD: 1 },
        extraBudget: 1000,
        startDate: '2026-06-15',
      },
    );
    assert.equal(result[0].payoffMonth, 1);
    assert.equal(result[1].payoffMonth, 2);
    assert.equal(result[1].endingBalance, 0);
  });

  it('rounds suggested deposits up and estimates beyond the deadline', () => {
    const goal = {
      id: 'a',
      targetAmount: 100000,
      currency: 'USD',
      targetDate: '2026-11-30',
    };
    const entries = [
      { goalId: 'a', amount: 40000, date: '2026-06-01' },
      { goalId: 'a', amount: 100000, date: '2026-12-01' },
    ];
    assert.equal(
      goalMetrics(goal, entries, createEmptyStore().settings, '2026-06-15')
        .saved,
      40000,
    );
    const schedule = savingsSchedule(goal, 60000, '2026-06-15', 7000);
    assert.equal(schedule.suggestedMonthly, 10000);
    assert.equal(schedule.depositDates.length, 6);
    assert.equal(schedule.estimatedCompletionMonth, '2027-02');
    assert.equal(
      savingsSchedule({ targetDate: '2026-06-01' }, 100, '2026-06-15', 50)
        .estimatedCompletionMonth,
      null,
    );
  });

  it('validates previews and leaves persisted preferences unchanged', async () => {
    const server = await startTestServer({ dataset: createEmptyStore(), now });
    try {
      const before = (await server.api('/api/export')).body.data;
      const preview = await server.api('/api/plan/preview', {
        method: 'POST',
        body: { plannedSavings: 5000 },
      });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.requestedSavings, 5000);
      assert.equal(
        (
          await server.api('/api/plan/preview', {
            method: 'POST',
            body: {
              fundingAccountIds: ['11111111-1111-4111-8111-111111111111'],
            },
          })
        ).status,
        422,
      );
      assert.deepEqual((await server.api('/api/export')).body.data, before);
    } finally {
      await server.close();
    }
  });
});

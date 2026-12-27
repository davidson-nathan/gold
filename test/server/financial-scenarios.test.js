import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateScenario,
  validateScenario,
} from '../../server/domain/financial-scenarios.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { migrateStore, STORE_VERSION } from '../../server/store/migrations.js';
import { startTestServer } from '../helpers.js';

const now = () => new Date('2026-01-15T12:00:00.000Z');
const id = (n) => '11111111-1111-4111-8111-' + String(n).padStart(12, '0');
const stamp = now().toISOString();
function fixture() {
  const data = createEmptyStore();
  const category = data.categories.find((c) => c.kind === 'expense');
  data.accounts.push({
    id: id(1),
    name: 'Checking',
    type: 'checking',
    currency: 'USD',
    initialBalance: 100000,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: stamp,
    updatedAt: stamp,
  });
  data.recurring.push({
    id: id(2),
    type: 'subscription',
    name: 'Subscription',
    amount: 20000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-20',
    dayOfMonth: 20,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: false,
    notifyDaysBefore: 3,
    accountId: id(1),
    paymentMethod: null,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: category.id,
    payee: 'Subscription',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-20', amount: 20000 }],
    nextDue: '2026-01-20',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: stamp,
    updatedAt: stamp,
  });
  data.budgets.push({
    id: id(3),
    month: '2026-03',
    scopeType: 'category',
    scopeId: category.id,
    amount: 50000,
    currency: 'USD',
    createdAt: stamp,
    updatedAt: stamp,
  });
  return { data, category };
}
function definition(changes = []) {
  return {
    schemaVersion: 1,
    name: 'Test',
    baselineDate: '2026-01-15',
    startDate: '2026-01-15',
    endDate: '2026-04-30',
    assumptions: { dailySpending: false, interest: true },
    changes,
  };
}
function change(kind, extra = {}) {
  return { id: id(10), kind, date: '2026-03-01', currency: 'USD', ...extra };
}

describe('financial scenarios', () => {
  it('replaces future occurrences without touching the book or earlier months', () => {
    const { data } = fixture();
    const before = structuredClone(data);
    const result = evaluateScenario(
      data,
      definition([
        change('recurring-amount', { ruleId: id(2), amount: 10000 }),
      ]),
      now,
    );
    assert.equal(result.complete, true);
    assert.deepEqual(
      result.differences.map((r) => r.cashDifference),
      [0, 0, 10000, 20000],
    );
    assert.deepEqual(
      result.differences.map((r) => r.expenseDifference),
      [0, 0, -10000, -10000],
    );
    assert.equal(
      result.differences[2].budgets[0].scenarioSpent -
        result.differences[2].budgets[0].baselineSpent,
      -10000,
    );
    assert.deepEqual(data, before);
  });

  it('pauses future commitments once and preserves posted and pending activity', () => {
    const { data, category } = fixture();
    const tx = {
      id: id(4),
      kind: 'expense',
      amount: 20000,
      currency: 'USD',
      accountId: id(1),
      categoryId: category.id,
      recurringId: id(2),
      date: '2026-02-20',
      status: 'pending',
      payee: 'Pending',
    };
    data.transactions.push(tx);
    const r = evaluateScenario(
      data,
      definition([change('pause', { ruleId: id(2), date: '2026-02-01' })]),
      now,
    );
    assert.deepEqual(
      r.differences.map((m) => m.cashDifference),
      [0, 0, 20000, 40000],
    );
    assert.equal(r.changes[0].affectedOccurrences, 2);
    assert.equal(data.transactions[0].status, 'pending');
    data.transactions[0].status = 'cleared';
    assert.deepEqual(
      evaluateScenario(
        data,
        definition([change('pause', { ruleId: id(2), date: '2026-02-01' })]),
        now,
      ).differences.map((m) => m.cashDifference),
      [0, 0, 20000, 40000],
    );
  });

  it('rejects conflicts, invalid dates and missing transfer legs', () => {
    assert.throws(
      () =>
        validateScenario(
          definition([
            change('pause', { ruleId: id(2) }),
            change('recurring-amount', {
              id: id(11),
              ruleId: id(2),
              amount: 10,
            }),
          ]),
        ),
      /Scenario is not valid/,
    );
    assert.throws(() =>
      validateScenario(
        definition([change('pause', { ruleId: id(2), date: '2026-02-30' })]),
      ),
    );
    const { data } = fixture();
    data.accounts.push({
      id: id(5),
      name: 'Brazil',
      type: 'checking',
      currency: 'BRL',
      initialBalance: 0,
    });
    const r = evaluateScenario(
      data,
      definition([
        change('transfer', {
          accountId: id(1),
          toAccountId: id(5),
          amount: 100,
        }),
      ]),
      now,
    );
    assert.equal(r.complete, false);
    assert.ok(r.issues.some((i) => i.field === 'toAmount'));
    const valid = evaluateScenario(
      data,
      definition([
        change('transfer', {
          accountId: id(1),
          toAccountId: id(5),
          amount: 100,
          toAmount: 540,
        }),
      ]),
      now,
    );
    assert.equal(valid.complete, true);
    assert.equal(valid.differences[2].expenseDifference, 0);
  });

  it('flags intra-month shortfalls and deleted references', () => {
    const { data, category } = fixture();
    const d = definition([
      change('expense', {
        date: '2026-02-01',
        amount: 200000,
        accountId: id(1),
        categoryId: category.id,
      }),
      change('income', {
        id: id(11),
        date: '2026-02-28',
        amount: 300000,
        accountId: id(1),
      }),
    ]);
    const result = evaluateScenario(data, d, now);
    assert.ok(result.scenario.accounts[0].lowest.balance < 0);
    assert.ok(result.differences[1].scenarioCash > 0);
    data.accounts = [];
    assert.equal(evaluateScenario(data, d, now).complete, false);
  });

  it('keeps native account projections when a conversion rate is missing', () => {
    const { data } = fixture();
    data.accounts.push({
      id: id(5),
      name: 'Yen',
      type: 'checking',
      currency: 'JPY',
      initialBalance: 1000,
    });
    delete data.settings.fxRates.JPY;
    const r = evaluateScenario(data, definition(), now);
    assert.equal(r.complete, false);
    assert.ok(r.warnings.length);
    assert.equal(r.nativeAccounts.find((a) => a.id === id(5)).end, 1000);
  });

  it('models dated debt payments and savings earmarks without creating expenses', () => {
    const { data } = fixture();
    data.accounts.push({
      id: id(5),
      name: 'Card',
      type: 'credit',
      currency: 'USD',
      initialBalance: -100000,
      apr: 0,
      minPaymentRate: 0.1,
      minPaymentFloor: 1000,
    });
    data.goals.push({
      id: id(6),
      name: 'Trip',
      currency: 'USD',
      targetAmount: 50000,
      archived: false,
    });
    const r = evaluateScenario(
      data,
      definition([
        change('debt', { accountId: id(1), toAccountId: id(5), amount: 20000 }),
        change('savings', { id: id(11), goalId: id(6), amount: 5000 }),
      ]),
      now,
    );
    assert.equal(r.complete, true);
    assert.ok(r.debts[0].scenarioPayoffMonth < r.debts[0].baselinePayoffMonth);
    assert.equal(r.goals[0].scenarioGap, 45000);
    assert.ok(r.differences.every((m) => m.expenseDifference === 0));
    assert.equal(r.differences[2].cashDifference, -20000);
  });

  it('saves per book, recomputes, exports and requires fresh explicit review', async () => {
    const { data } = fixture();
    const server = await startTestServer({ dataset: data, now });
    try {
      const d = definition([
        change('recurring-amount', {
          ruleId: id(2),
          amount: 10000,
          date: '2026-01-20',
        }),
      ]);
      const call = (path, method, body) => server.api(path, { method, body });
      const saved = await call('/api/scenarios', 'POST', d);
      assert.equal(saved.status, 201);
      const sid = saved.body.id;
      const opened = await call('/api/scenarios/' + sid, 'GET');
      assert.equal(opened.body.result.complete, true);
      const exported = await call('/api/export', 'GET');
      assert.equal(exported.body.data.financialScenarios.length, 1);
      assert.equal(
        (await call('/api/import', 'POST', exported.body)).status,
        200,
      );
      const review = await call('/api/scenarios/review', 'POST', {
        definition: d,
        changeId: id(10),
      });
      assert.equal(review.status, 200);
      const applyBody = {
        definition: d,
        changeId: id(10),
        token: review.body.token,
      };
      assert.equal(
        (await call('/api/scenarios/apply', 'POST', applyBody)).status,
        400,
      );
      assert.equal(
        (await call('/api/recurring/' + id(2), 'PUT', { amount: 15000 }))
          .status,
        200,
      );
      assert.equal(
        (
          await call('/api/scenarios/apply', 'POST', {
            ...applyBody,
            confirm: true,
          })
        ).status,
        400,
      );
      const fresh = await call('/api/scenarios/review', 'POST', {
        definition: d,
        changeId: id(10),
      });
      assert.equal(
        (
          await call('/api/scenarios/apply', 'POST', {
            ...applyBody,
            token: fresh.body.token,
            confirm: true,
          })
        ).status,
        200,
      );
      const changed = await call('/api/scenarios/' + sid, 'GET');
      assert.ok(changed.body.changedReferences.length);
      const book = await call('/api/books', 'POST', {
        name: 'Other',
        source: { type: 'empty' },
      });
      assert.equal(book.status, 201);
      await call('/api/books/' + book.body.id + '/open', 'POST');
      assert.deepEqual((await call('/api/scenarios', 'GET')).body, []);
      assert.equal((await call('/api/scenarios/' + sid, 'GET')).status, 404);
    } finally {
      await server.close();
    }
  });

  it('upgrades version nine books without changing the source', () => {
    const data = createEmptyStore();
    delete data.financialScenarios;
    assert.equal(STORE_VERSION, 10);
    assert.deepEqual(migrateStore(data, 9).financialScenarios, []);
    assert.equal(data.financialScenarios, undefined);
  });
});

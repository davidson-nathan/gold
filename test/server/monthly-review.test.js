import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startTestServer } from '../helpers.js';
import { monthlyReview } from '../../server/domain/monthly-review.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { migrateStore, STORE_VERSION } from '../../server/store/migrations.js';
import {
  getMonthlyReview,
  saveMonthlyReview,
  reopenMonthlyReview,
  setCarryover,
} from '../../server/services/monthly-review.js';

const timestamp = '2026-03-15T12:00:00.000Z';
const now = () => new Date(timestamp);
const accountId = '11111111-1111-4111-8111-111111111111';
const cardId = '22222222-2222-4222-8222-222222222222';
const id = (n) => 'bbbbbbbb-bbbb-4bbb-8bbb-' + String(n).padStart(12, '0');

function fixture() {
  const data = createEmptyStore();
  const food = data.categories.find((c) => c.name === 'Groceries');
  const dining = data.categories.find((c) => c.name === 'Dining');
  const account = {
    id: accountId,
    name: 'Checking',
    type: 'checking',
    currency: 'USD',
    initialBalance: 0,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  data.accounts.push(account, {
    ...account,
    id: cardId,
    name: 'Card',
    type: 'credit',
    creditLimit: 100000,
    statementDay: 10,
    dueDay: 20,
  });
  const tx = (n, date, amount, extra = {}) => ({
    id: id(n),
    date,
    kind: 'expense',
    amount,
    currency: 'USD',
    accountId,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: food.id,
    payee: 'Store',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: timestamp,
    updatedAt: timestamp,
    ...extra,
  });
  const budget = (n, month, amount) => ({
    id: id(n),
    month,
    scopeType: 'category',
    scopeId: food.id,
    amount,
    currency: 'USD',
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  data.budgets.push(budget(1, '2026-02', 10000), budget(2, '2026-03', 50000));
  data.transactions.push(
    tx(3, '2026-02-10', 7000),
    tx(4, '2026-03-10', 42000),
    tx(5, '2026-03-11', 2500, { status: 'pending' }),
    tx(6, '2026-03-12', 1000, {
      categoryId: null,
      categoryAllocations: [
        { categoryId: food.id, amount: 600 },
        { categoryId: dining.id, amount: 400 },
      ],
    }),
    tx(7, '2026-03-13', 5000, {
      kind: 'transfer',
      categoryId: null,
      toAccountId: cardId,
      toAmount: 5000,
      toCurrency: 'USD',
    }),
    tx(8, '2026-03-20', 1000),
  );
  return { data, food, dining, tx };
}

function memoryStore(data) {
  return {
    data,
    async update(fn) {
      const draft = structuredClone(this.data);
      fn(draft);
      validateStore(draft);
      this.data = draft;
    },
  };
}

describe('monthly financial review', () => {
  it('uses cleared splits once, excludes transfers, and separates pending and future', () => {
    const { data, food, dining } = fixture();
    const before = structuredClone(data);
    const review = monthlyReview(data, '2026-03', '2026-03-15');
    assert.equal(review.expenses, 43000);
    assert.equal(review.cashFlow, -43000);
    assert.equal(review.debtPayments, 5000);
    assert.equal(
      review.items.find((r) => r.categoryId === food.id).variance,
      7400,
    );
    assert.equal(
      review.items.find((r) => r.categoryId === dining.id).actual,
      400,
    );
    assert.equal(review.checklist.pending.length, 1);
    assert.equal(review.checklist.future.length, 1);
    assert.equal(review.partial, true);
    assert.deepEqual(data, before);
  });

  it('recomputes signed and surplus carryover after backdated edits and policy changes', () => {
    const { data, food } = fixture();
    data.transactions = data.transactions.filter(
      (t) => ![id(6), id(8)].includes(t.id),
    );
    data.budgetCarryovers.push({
      id: id(9),
      categoryId: food.id,
      startMonth: '2026-02',
      mode: 'surplus',
      currency: 'USD',
    });
    let row = monthlyReview(data, '2026-03', '2026-03-15').items.find(
      (r) => r.categoryId === food.id,
    );
    assert.equal(row.opening, 3000);
    assert.equal(row.available, 53000);
    assert.equal(row.carryover.closing, 11000);
    data.transactions[0].amount = 12000;
    row = monthlyReview(data, '2026-03', '2026-03-15').items.find(
      (r) => r.categoryId === food.id,
    );
    assert.equal(row.opening, 0);
    data.budgetCarryovers[0].mode = 'signed';
    row = monthlyReview(data, '2026-03', '2026-03-15').items.find(
      (r) => r.categoryId === food.id,
    );
    assert.equal(row.opening, -2000);
    data.budgetCarryovers[0].startMonth = '2026-03';
    assert.equal(
      monthlyReview(data, '2026-03', '2026-03-15').items.find(
        (r) => r.categoryId === food.id,
      ).opening,
      0,
    );
  });

  it('handles year boundaries, empty budgets and unavailable historical rates', () => {
    const { data, tx } = fixture();
    data.budgets = [];
    data.transactions = [
      tx(10, '2025-12-01', 100),
      tx(11, '2026-01-02', 200, { accountId: null, currency: 'BRL' }),
    ];
    delete data.settings.fxRates.BRL;
    const review = monthlyReview(data, '2026-01', '2026-01-31');
    assert.equal(review.prior.expenses, 100);
    assert.equal(review.expenses, null);
    assert.equal(review.hasBudget, false);
    assert.equal(review.items[0].percent, null);
    assert.ok(review.missingRates.length);
    assert.equal(monthlyReview(data, '2026-02', '2026-02-28').expenses, 0);
  });

  it('saves history, detects relevant changes, rejects stale submissions and reopens explicitly', async () => {
    const { data, food } = fixture();
    const store = memoryStore(data);
    const context = { store, now };
    await setCarryover(
      context,
      food.id,
      { startMonth: '2026-02', mode: 'signed' },
      false,
      '2026-03',
    );
    const initial = getMonthlyReview(context, '2026-03');
    await saveMonthlyReview(context, '2026-03', { note: 'Review rent' });
    await saveMonthlyReview(
      context,
      '2026-03',
      { note: 'Review rent', fingerprint: initial.fingerprint },
      true,
    );
    assert.equal(getMonthlyReview(context, '2026-03').review.stale, false);
    store.data.transactions[0].amount++;
    const stale = getMonthlyReview(context, '2026-03');
    assert.equal(stale.review.stale, true);
    await assert.rejects(
      saveMonthlyReview(
        context,
        '2026-03',
        { note: '', fingerprint: initial.fingerprint },
        true,
      ),
      /source data changed/,
    );
    const reopened = await reopenMonthlyReview(context, '2026-03');
    assert.equal(reopened.review.state, 'reopened');
    assert.equal(reopened.review.note, 'Review rent');
    assert.equal(reopened.history[1].state, 'reviewed');
    await saveMonthlyReview(context, '2026-03', { note: 'New decision' });
    assert.equal(getMonthlyReview(context, '2026-03').history.length, 4);
    assert.equal(store.data.transactions.length, data.transactions.length);
    const other = memoryStore(createEmptyStore());
    assert.equal(
      getMonthlyReview({ store: other, now }, '2026-03').review,
      null,
    );
  });

  it('shows zero budgets without percentages and uses dated rates for mixed currencies', () => {
    const { data, food, tx } = fixture();
    data.budgets = [{ ...data.budgets[1], amount: 0 }];
    data.accounts.push({ ...data.accounts[0], id: id(20), currency: 'BRL' });
    data.transactions = [
      tx(21, '2026-03-10', 5000, { accountId: id(20), currency: 'BRL' }),
    ];
    data.fxObservations = [
      {
        id: id(22),
        baseCurrency: 'USD',
        currency: 'BRL',
        date: '2026-03-01',
        rate: '5',
        source: 'manual',
      },
    ];
    const review = monthlyReview(data, '2026-03', '2026-03-15');
    assert.equal(review.expenses, 1000);
    assert.equal(review.native.BRL.expenses, 5000);
    assert.equal(
      review.items.find((r) => r.categoryId === food.id).variance,
      -1000,
    );
    assert.equal(
      review.items.find((r) => r.categoryId === food.id).percent,
      null,
    );
    const fingerprint = review.fingerprint;
    data.categories.find((c) => c.name === 'Salary').name = 'Unrelated salary';
    assert.equal(
      monthlyReview(data, '2026-03', '2026-03-15').fingerprint,
      fingerprint,
    );
    data.fxObservations[0].rate = '4';
    const changed = monthlyReview(data, '2026-03', '2026-03-15');
    assert.equal(changed.expenses, 1250);
    assert.notEqual(changed.fingerprint, fingerprint);
  });

  it('serves review and carryover actions through the book API', async () => {
    const { data, food } = fixture();
    const server = await startTestServer({ dataset: data, now });
    try {
      const initial = await server.api('/api/reports/monthly-review', {
        query: { month: '2026-03' },
      });
      assert.equal(initial.status, 200);
      const path = '/api/reports/monthly-review/2026-03';
      const policy = await server.api(path + '/carryover/' + food.id, {
        method: 'PUT',
        body: { startMonth: '2026-02', mode: 'surplus' },
      });
      assert.equal(policy.status, 200);
      const reviewed = await server.api(path + '/review', {
        method: 'POST',
        body: { note: 'Next month', fingerprint: policy.body.fingerprint },
      });
      assert.equal(reviewed.status, 200);
      assert.equal(reviewed.body.review.state, 'reviewed');
      const reopened = await server.api(path + '/reopen', { method: 'POST' });
      assert.equal(reopened.body.review.note, 'Next month');
      const exported = await server.api('/api/export');
      assert.equal(
        exported.body.data.transactions.length,
        data.transactions.length,
      );
      assert.equal(exported.body.data.monthlyReviews.length, 2);
      assert.equal(exported.body.data.budgetCarryovers.length, 1);
      const invalid = await server.api('/api/reports/monthly-review', {
        query: { month: '2026-13' },
      });
      assert.equal(invalid.status, 400);
    } finally {
      await server.close();
    }
  });

  it('upgrades old books and round trips policies and reviews', () => {
    const old = createEmptyStore();
    delete old.budgetCarryovers;
    delete old.monthlyReviews;
    const upgraded = migrateStore(old, 7);
    assert.equal(STORE_VERSION, 10);
    assert.deepEqual(upgraded.budgetCarryovers, []);
    assert.deepEqual(upgraded.monthlyReviews, []);
    assert.equal(old.monthlyReviews, undefined);
  });
});

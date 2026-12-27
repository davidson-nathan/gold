import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { accountBalances } from '../../server/domain/ledger.js';
import { spentForScope } from '../../server/domain/budgets.js';
import { spendingReport, incomeReport } from '../../server/domain/reports.js';
import { convertedCategoryParts } from '../../server/domain/transaction-categories.js';
import { detectRecurringBills } from '../../server/domain/recurring-detection.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import {
  createTransaction,
  updateTransaction,
  listTransactions,
} from '../../server/services/transactions.js';
import { deleteCategory } from '../../server/services/categories.js';
import {
  confirmRecurringSuggestion,
  dismissRecurringSuggestion,
  listRecurringSuggestions,
} from '../../server/services/recurring-suggestions.js';
import { migrateStore } from '../../server/store/migrations.js';
import { exportData, importData } from '../../server/services/data.js';

const now = () => new Date('2026-06-15T12:00:00.000Z');
const stamp = now().toISOString();
function fixture() {
  const data = createEmptyStore();
  const account = {
    id: randomUUID(),
    name: 'Checking',
    type: 'checking',
    currency: 'USD',
    initialBalance: 10000,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: stamp,
    updatedAt: stamp,
  };
  data.accounts.push(account);
  const expense = data.categories.filter((c) => c.kind === 'expense');
  const income = data.categories.filter((c) => c.kind === 'income');
  const store = {
    data,
    async update(fn) {
      const draft = structuredClone(this.data);
      await fn(draft);
      this.data = draft;
    },
    async replace(value) {
      this.data = value;
    },
  };
  return { store, account, expense, income };
}

function transaction(account, categoryId, date, amount, extra = {}) {
  return {
    id: randomUUID(),
    date,
    kind: 'expense',
    amount,
    currency: 'USD',
    accountId: account.id,
    categoryId,
    payee: 'Electric Co',
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: stamp,
    updatedAt: stamp,
    ...extra,
  };
}

describe('split transactions', () => {
  it('moves money once, allocates reports and filters, and protects referenced categories', async () => {
    const { store, account, expense } = fixture();
    const [a, b] = expense;
    const created = await createTransaction(
      { store, now },
      {
        date: '2026-06-10',
        kind: 'expense',
        amount: 1001,
        accountId: account.id,
        categoryId: null,
        categoryAllocations: [
          { categoryId: a.id, amount: 501 },
          { categoryId: b.id, amount: 500 },
        ],
        payee: 'Shop',
      },
    );
    validateStore(store.data);
    assert.equal(accountBalances(store.data)[account.id], 8999);
    assert.equal(listTransactions({ store }, { categoryId: b.id }).total, 1);
    assert.equal(
      spentForScope(store.data, '2026-06', 'category', b.id, 'USD'),
      500,
    );
    const report = spendingReport(store.data, {
      from: '2026-06-01',
      to: '2026-06-15',
    });
    assert.equal(report.total, 1001);
    assert.equal(report.items.find((item) => item.id === a.id).amount, 501);
    await assert.rejects(deleteCategory({ store }, b.id));
    await updateTransaction({ store, now }, created.id, {
      categoryId: a.id,
      categoryAllocations: null,
    });
    assert.equal(store.data.transactions[0].categoryAllocations, undefined);
    assert.equal(accountBalances(store.data)[account.id], 8999);
  });

  it('rejects invalid totals, duplicate and incompatible categories and transfers', async () => {
    const { store, account, expense, income } = fixture();
    const base = {
      date: '2026-06-10',
      kind: 'expense',
      amount: 100,
      accountId: account.id,
      payee: 'Shop',
    };
    for (const parts of [
      [
        { categoryId: expense[0].id, amount: 50 },
        { categoryId: expense[1].id, amount: 49 },
      ],
      [
        { categoryId: expense[0].id, amount: 50 },
        { categoryId: expense[0].id, amount: 50 },
      ],
      [
        { categoryId: expense[0].id, amount: 100 },
        { categoryId: expense[1].id, amount: 0 },
      ],
      [
        { categoryId: expense[0].id, amount: 50 },
        { categoryId: income[0].id, amount: 50 },
      ],
    ])
      await assert.rejects(
        createTransaction(
          { store, now },
          { ...base, categoryAllocations: parts },
        ),
      );
    assert.equal(store.data.transactions.length, 0);
    await assert.rejects(
      createTransaction(
        { store, now },
        {
          ...base,
          kind: 'transfer',
          categoryAllocations: [
            { categoryId: expense[0].id, amount: 50 },
            { categoryId: expense[1].id, amount: 50 },
          ],
        },
      ),
    );
  });

  it('preserves converted totals when rounding and supports split income', async () => {
    const parts = convertedCategoryParts(
      {
        amount: 3,
        categoryAllocations: [
          { categoryId: 'a', amount: 1 },
          { categoryId: 'b', amount: 2 },
        ],
      },
      (value) => Math.round(value.amount / 2),
    );
    assert.deepEqual(
      parts.map((p) => p.amount),
      [1, 1],
    );
    const { store, account, income } = fixture();
    await createTransaction(
      { store, now },
      {
        date: '2026-06-10',
        kind: 'income',
        amount: 100,
        accountId: account.id,
        payee: 'Employer',
        categoryAllocations: [
          { categoryId: income[0].id, amount: 60 },
          { categoryId: income[1].id, amount: 40 },
        ],
      },
    );
    assert.equal(
      incomeReport(store.data, { now, months: 1 }).items[0].total,
      100,
    );
  });
});

describe('recurring bill suggestions', () => {
  it('recognizes supported intervals and tolerates a missing monthly payment', () => {
    const cases = [
      ['weekly', ['2026-05-25', '2026-06-01', '2026-06-08', '2026-06-15']],
      [
        'semimonthly',
        [
          '2026-03-01',
          '2026-03-15',
          '2026-04-01',
          '2026-04-15',
          '2026-05-01',
          '2026-05-15',
        ],
      ],
      [
        'quarterly',
        [
          '2025-01-10',
          '2025-04-10',
          '2025-07-10',
          '2025-10-10',
          '2026-01-10',
          '2026-04-10',
        ],
      ],
      ['yearly', ['2023-04-15', '2024-04-15', '2025-04-15', '2026-04-15']],
      [
        'monthly',
        ['2026-01-10', '2026-02-10', '2026-04-10', '2026-05-10', '2026-06-10'],
      ],
    ];
    for (const [frequency, dates] of cases) {
      const { store, account, expense } = fixture();
      store.data.transactions = dates.map((date) =>
        transaction(account, expense[0].id, date, 100),
      );
      assert.equal(
        detectRecurringBills(store.data, '2026-06-15')[0]?.frequency,
        frequency,
      );
    }
  });
  function history() {
    const f = fixture();
    const dates = [
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ];
    f.store.data.transactions = dates.map((date, i) =>
      transaction(f.account, f.expense[0].id, date, 1000 + i * 30),
    );
    return f;
  }

  it('detects month-end bills with variable prices deterministically without writes', () => {
    const { store, account, expense } = history();
    store.data.transactions.push(
      transaction(account, expense[0].id, '2026-06-01', 100, {
        kind: 'income',
      }),
    );
    store.data.transactions.push(
      transaction(account, expense[0].id, '2026-06-02', 100, {
        status: 'pending',
      }),
    );
    const before = structuredClone(store.data);
    const first = detectRecurringBills(store.data, '2026-06-15');
    assert.equal(first.length, 1);
    assert.equal(first[0].frequency, 'monthly');
    assert.equal(first[0].dayOfMonth, 31);
    assert.equal(first[0].startDate, '2026-06-30');
    assert.equal(first[0].variable, true);
    assert.deepEqual(detectRecurringBills(store.data, '2026-06-15'), first);
    assert.deepEqual(store.data, before);
  });

  it('dismisses by evidence, exports dismissals and confirms only once without posting', async () => {
    const { store } = history();
    const suggestion = listRecurringSuggestions({ store, now }).items[0];
    const reference = {
      suggestionKey: suggestion.suggestionKey,
      fingerprint: suggestion.fingerprint,
    };
    await dismissRecurringSuggestion({ store, now }, reference);
    assert.equal(listRecurringSuggestions({ store, now }).items.length, 0);
    const payload = exportData({ store, now });
    const target = fixture().store;
    await importData({ store: target }, payload);
    assert.equal(target.data.recurringDismissals.length, 1);
    store.data.transactions[0].amount += 100;
    const revised = listRecurringSuggestions({ store, now }).items[0];
    assert.notEqual(revised.fingerprint, reference.fingerprint);
    const body = {
      suggestionKey: revised.suggestionKey,
      fingerprint: revised.fingerprint,
      rule: {
        type: 'bill',
        name: revised.payee,
        payee: revised.payee,
        accountId: revised.accountId,
        categoryId: revised.categoryId,
        amount: revised.amount,
        variable: revised.variable,
        frequency: revised.frequency,
        startDate: revised.startDate,
        dayOfMonth: revised.dayOfMonth,
        autoPost: false,
      },
    };
    await assert.rejects(
      confirmRecurringSuggestion(
        { store, now },
        { ...body, rule: { ...body.rule, startDate: '2026-05-31' } },
      ),
    );
    const count = store.data.transactions.length;
    await confirmRecurringSuggestion({ store, now }, body);
    assert.equal(store.data.transactions.length, count);
    await assert.rejects(confirmRecurringSuggestion({ store, now }, body), {
      code: 'SUGGESTION_CHANGED',
    });
    assert.equal(listRecurringSuggestions({ store, now }).items.length, 0);
  });

  it('rejects irregular purchases and upgrades older books', () => {
    const { store, account, expense } = fixture();
    store.data.transactions = ['2026-01-02', '2026-02-20', '2026-05-07'].map(
      (date) => transaction(account, expense[0].id, date, 100),
    );
    assert.deepEqual(detectRecurringBills(store.data, '2026-06-15'), []);
    const old = createEmptyStore();
    delete old.recurringDismissals;
    assert.deepEqual(migrateStore(old, 4).recurringDismissals, []);
    assert.equal(Object.hasOwn(old, 'recurringDismissals'), false);
  });
});

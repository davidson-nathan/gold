import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { suggestCategory } from '../../server/domain/categorization.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const IDS = [
  'bbbbbbbb-bbbb-4bbb-8bbb-000000000001',
  'bbbbbbbb-bbbb-4bbb-8bbb-000000000002',
  'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
  'bbbbbbbb-bbbb-4bbb-8bbb-000000000004',
  'bbbbbbbb-bbbb-4bbb-8bbb-000000000005',
  'bbbbbbbb-bbbb-4bbb-8bbb-000000000006',
];

const SEEDED = createEmptyStore();
const GROCERIES = SEEDED.categories.find(
  (category) => category.name === 'Groceries',
);
const DINING = SEEDED.categories.find((category) => category.name === 'Dining');
const SALARY = SEEDED.categories.find((category) => category.name === 'Salary');

function transaction(id, overrides = {}) {
  return {
    id,
    date: '2026-06-05',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: '11111111-1111-4111-8111-111111111111',
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: GROCERIES.id,
    payee: 'Corner Shop',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function baseStore(mutator = () => {}) {
  const store = createEmptyStore();
  mutator(store);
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

describe('category suggestions', () => {
  it('prefers the stored rule over transaction history', () => {
    const rule = {
      id: IDS[0],
      payee: 'Corner Shop',
      kind: 'expense',
      categoryId: DINING.id,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    };
    const store = baseStore((data) => {
      data.categoryRules.push(rule);
      data.transactions.push(
        transaction(IDS[1]),
        transaction(IDS[2], { categoryId: GROCERIES.id }),
        transaction(IDS[3], { categoryId: DINING.id }),
      );
    });

    assert.deepEqual(
      suggestCategory(store, { payee: 'corner shop', kind: 'expense' }),
      {
        categoryId: DINING.id,
        source: 'rule',
        rule,
      },
    );
  });

  it('uses history after three posted transactions with a strict majority', () => {
    const store = baseStore((data) => {
      data.transactions.push(
        transaction(IDS[0]),
        transaction(IDS[1]),
        transaction(IDS[2], { categoryId: DINING.id }),
      );
    });

    assert.deepEqual(
      suggestCategory(store, { payee: 'Corner Shop', kind: 'expense' }),
      { categoryId: GROCERIES.id, source: 'history', rule: null },
    );
  });

  it('returns no history suggestion when fewer than three posted rows qualify', () => {
    const store = baseStore((data) => {
      data.transactions.push(
        transaction(IDS[0]),
        transaction(IDS[1], { categoryId: DINING.id }),
        transaction(IDS[2], { status: 'pending' }),
      );
    });

    assert.deepEqual(
      suggestCategory(store, { payee: 'Corner Shop', kind: 'expense' }),
      { categoryId: null, source: null, rule: null },
    );
  });

  it('ignores pending transactions, transfers, and transactions of another kind', () => {
    const store = baseStore((data) => {
      data.transactions.push(
        transaction(IDS[0], { status: 'pending' }),
        transaction(IDS[1], {
          kind: 'transfer',
          categoryId: null,
          toAccountId: '22222222-2222-4222-8222-222222222222',
          toAmount: 1000,
          toCurrency: 'USD',
        }),
        transaction(IDS[2], { kind: 'income', categoryId: SALARY.id }),
      );
    });

    assert.deepEqual(
      suggestCategory(store, { payee: 'Corner Shop', kind: 'expense' }),
      { categoryId: null, source: null, rule: null },
    );
  });

  it('matches payees after trimming and folding case', () => {
    const store = baseStore((data) => {
      data.transactions.push(
        transaction(IDS[0], { payee: '  CORNER SHOP ' }),
        transaction(IDS[1], { payee: 'corner shop' }),
        transaction(IDS[2], { payee: 'Corner Shop' }),
      );
    });

    assert.equal(
      suggestCategory(store, { payee: ' corner shop ', kind: 'expense' })
        .categoryId,
      GROCERIES.id,
    );
  });

  it('returns the stored rule or null through the suggest endpoint', async () => {
    const rule = {
      id: IDS[0],
      payee: 'Corner Shop',
      kind: 'expense',
      categoryId: GROCERIES.id,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    };
    await withServer(
      baseStore((data) => data.categoryRules.push(rule)),
      async ({ api }) => {
        const found = await api('/api/categorization/suggest', {
          query: { payee: 'corner shop', kind: 'expense' },
        });
        assert.deepEqual(found.body, {
          categoryId: GROCERIES.id,
          source: 'rule',
          rule,
        });

        const missing = await api('/api/categorization/suggest', {
          query: { payee: 'Other Shop', kind: 'expense' },
        });
        assert.deepEqual(missing.body, {
          categoryId: null,
          source: null,
          rule: null,
        });
      },
    );
  });
});

describe('category rules API', () => {
  it('creates and replaces rules while keeping one per payee and kind', async () => {
    await withServer(baseStore(), async ({ api }) => {
      const created = await api('/api/categorization/rules', {
        method: 'PUT',
        body: {
          payee: '  Corner Shop ',
          kind: 'expense',
          categoryId: GROCERIES.id,
        },
      });
      assert.equal(created.status, 200);
      assert.equal(created.body.payee, 'Corner Shop');
      assert.equal(created.body.categoryId, GROCERIES.id);

      const replaced = await api('/api/categorization/rules', {
        method: 'PUT',
        body: {
          payee: 'corner shop',
          kind: 'expense',
          categoryId: DINING.id,
        },
      });
      assert.equal(replaced.body.id, created.body.id);
      assert.equal(replaced.body.createdAt, created.body.createdAt);
      assert.equal(replaced.body.categoryId, DINING.id);
      assert.equal(replaced.body.updatedAt, NOW().toISOString());

      const incomeRule = await api('/api/categorization/rules', {
        method: 'PUT',
        body: {
          payee: 'Corner Shop',
          kind: 'income',
          categoryId: SALARY.id,
        },
      });
      assert.notEqual(incomeRule.body.id, replaced.body.id);

      const listed = await api('/api/categorization/rules');
      assert.equal(listed.status, 200);
      assert.equal(listed.body.items.length, 2);
      assert.deepEqual(
        listed.body.items.map((rule) => rule.kind),
        ['expense', 'income'],
      );
    });
  });

  it('rejects an unknown category, empty payee, and transfer kind', async () => {
    await withServer(baseStore(), async ({ api }) => {
      const unknownCategory = await api('/api/categorization/rules', {
        method: 'PUT',
        body: {
          payee: 'Corner Shop',
          kind: 'expense',
          categoryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        },
      });
      assert.equal(unknownCategory.status, 400);
      assert.ok(
        unknownCategory.body.error.details.some(
          (detail) => detail.field === 'categoryId',
        ),
      );

      const emptyPayee = await api('/api/categorization/rules', {
        method: 'PUT',
        body: { payee: '   ', kind: 'expense', categoryId: GROCERIES.id },
      });
      assert.equal(emptyPayee.status, 400);
      assert.ok(
        emptyPayee.body.error.details.some(
          (detail) => detail.field === 'payee',
        ),
      );

      const transfer = await api('/api/categorization/suggest', {
        query: { payee: 'Corner Shop', kind: 'transfer' },
      });
      assert.equal(transfer.status, 400);
      assert.ok(
        transfer.body.error.details.some((detail) => detail.field === 'kind'),
      );
    });
  });

  it('deletes a rule with 204 and reports a missing id as 404', async () => {
    await withServer(baseStore(), async ({ api }) => {
      const created = await api('/api/categorization/rules', {
        method: 'PUT',
        body: {
          payee: 'Corner Shop',
          kind: 'expense',
          categoryId: GROCERIES.id,
        },
      });
      const removed = await api(
        `/api/categorization/rules/${created.body.id}`,
        {
          method: 'DELETE',
        },
      );
      assert.equal(removed.status, 204);

      const missing = await api(
        `/api/categorization/rules/${created.body.id}`,
        {
          method: 'DELETE',
        },
      );
      assert.equal(missing.status, 404);
      assert.equal(missing.body.error.code, 'NOT_FOUND');
    });
  });
});

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { paceStatus } from '../../server/domain/budgets.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const JUNE = '2026-06';
const MAY = '2026-05';

const USD_CHECKING = '11111111-1111-4111-8111-111111111111';
const USD_CREDIT = '22222222-2222-4222-8222-222222222222';
const BRL_CHECKING = '33333333-3333-4333-8333-333333333333';
const UNKNOWN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const SEEDED = createEmptyStore();

function categoryByName(name) {
  const category = SEEDED.categories.find((item) => item.name === name);
  if (!category) {
    throw new Error(`Missing seeded category: ${name}`);
  }
  return category;
}

const GROCERIES = categoryByName('Groceries');
const DINING = categoryByName('Dining');
const COFFEE = categoryByName('Coffee');
const RENT = categoryByName('Rent');
const UTILITIES = categoryByName('Utilities');
const SALARY = categoryByName('Salary');

let idCounter = 0;
function nextId() {
  idCounter += 1;
  return `bbbbbbbb-bbbb-4bbb-8bbb-${String(idCounter).padStart(12, '0')}`;
}

function account(overrides = {}) {
  return {
    id: USD_CHECKING,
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

function transaction(overrides = {}) {
  return {
    id: nextId(),
    date: '2026-06-05',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: USD_CHECKING,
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

function budget(overrides = {}) {
  return {
    id: nextId(),
    month: JUNE,
    scopeType: 'category',
    scopeId: GROCERIES.id,
    amount: 100000,
    currency: 'USD',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function baseStore(mutator = () => {}) {
  const data = createEmptyStore();
  data.accounts.push(account());
  data.accounts.push(
    account({
      id: USD_CREDIT,
      name: 'Rewards Card',
      type: 'credit',
      creditLimit: 500000,
      statementDay: 5,
      dueDay: 25,
      minPaymentRate: 0.02,
      minPaymentFloor: 2500,
      apr: 20,
    }),
  );
  data.accounts.push(
    account({ id: BRL_CHECKING, name: 'BRL Checking', currency: 'BRL' }),
  );
  mutator(data);
  return data;
}

function detailFields(response) {
  return response.body.error.details.map((detail) => detail.field);
}

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

function itemBy(list, predicate) {
  const item = list.body.items.find(predicate);
  assert.ok(item, 'Expected a matching budget item.');
  return item;
}

describe('budgets API', () => {
  it('computes spent from the month posted expenses of each scope', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({ date: '2026-06-05', amount: 5000 }),
          transaction({ date: '2026-06-06', amount: 1000, status: 'pending' }),
          transaction({
            date: '2026-06-10',
            amount: 2500,
            accountId: USD_CREDIT,
          }),
          transaction({
            date: '2026-06-11',
            kind: 'transfer',
            amount: 3000,
            categoryId: null,
            toAccountId: BRL_CHECKING,
            toAmount: 16200,
            toCurrency: 'BRL',
          }),
          transaction({
            date: '2026-06-12',
            kind: 'income',
            amount: 2000,
            categoryId: SALARY.id,
          }),
          transaction({ date: '2026-05-20', amount: 7000 }),
          transaction({
            date: '2026-06-08',
            amount: 20000,
            categoryId: RENT.id,
          }),
          transaction({
            date: '2026-06-14',
            amount: 5400,
            currency: 'BRL',
            accountId: BRL_CHECKING,
          }),
        );
      }),
      async (server) => {
        const put = await server.api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: {
            items: [
              {
                scopeType: 'category',
                scopeId: GROCERIES.id,
                amount: 100000,
              },
              { scopeType: 'group', scopeId: 'Housing', amount: 50000 },
              { scopeType: 'total', amount: 200000 },
            ],
          },
        });

        assert.equal(put.status, 200);
        assert.equal(put.body.month, JUNE);

        const list = await server.api('/api/budgets', {
          query: { month: JUNE },
        });
        assert.equal(list.status, 200);
        assert.equal(list.body.items.length, 3);

        const category = itemBy(list, (item) => item.scopeType === 'category');
        const group = itemBy(list, (item) => item.scopeType === 'group');
        const total = itemBy(list, (item) => item.scopeType === 'total');
        assert.equal(category.spent, 8500);
        assert.equal(group.spent, 20000);
        assert.equal(total.spent, 28500);
        for (const item of list.body.items) {
          assert.equal(typeof item.amountBase, 'number');
          assert.equal(typeof item.spentBase, 'number');
          assert.equal(typeof item.remainingBase, 'number');
        }
        assert.deepEqual(list.body.unbudgeted, []);
      },
    );
  });

  it('defaults a budget currency to the base currency and keeps an explicit one', async () => {
    await withServer(baseStore(), async (server) => {
      const put = await server.api(`/api/budgets/${JUNE}`, {
        method: 'PUT',
        body: {
          items: [
            { scopeType: 'category', scopeId: GROCERIES.id, amount: 1000 },
            {
              scopeType: 'group',
              scopeId: 'Housing',
              amount: 2000,
              currency: 'BRL',
            },
          ],
        },
      });
      assert.equal(put.status, 200);

      const list = await server.api('/api/budgets', {
        query: { month: JUNE },
      });
      const category = itemBy(list, (item) => item.scopeType === 'category');
      const group = itemBy(list, (item) => item.scopeType === 'group');
      assert.equal(category.currency, 'USD');
      assert.equal(group.currency, 'BRL');
      assert.equal(group.amountBase, 370);
    });
  });

  it('converts spending from the account currency into the budget currency', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({
            amount: 54000,
            currency: 'BRL',
            accountId: BRL_CHECKING,
          }),
          transaction({ amount: 10000, categoryId: DINING.id }),
        );
      }),
      async (server) => {
        const put = await server.api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: {
            items: [
              {
                scopeType: 'category',
                scopeId: GROCERIES.id,
                amount: 20000,
                currency: 'USD',
              },
              {
                scopeType: 'category',
                scopeId: DINING.id,
                amount: 54000,
                currency: 'BRL',
              },
            ],
          },
        });
        assert.equal(put.status, 200);

        const list = await server.api('/api/budgets', {
          query: { month: JUNE },
        });
        const groceries = itemBy(list, (item) => item.scopeId === GROCERIES.id);
        const dining = itemBy(list, (item) => item.scopeId === DINING.id);
        assert.equal(groceries.spent, 10000);
        assert.equal(groceries.spentBase, 10000);
        assert.equal(dining.spent, 54000);
        assert.equal(dining.spentBase, 10000);
        assert.equal(dining.amountBase, 10000);
        assert.equal(dining.remainingBase, 0);
      },
    );
  });

  it('computes remaining, progress, pace, daily remaining and previous spent', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({ amount: 40000 }),
          transaction({ amount: 46000, categoryId: DINING.id }),
          transaction({ amount: 60000, categoryId: COFFEE.id }),
          transaction({ date: '2026-05-10', amount: 12000 }),
          transaction({
            date: '2026-05-12',
            amount: 5000,
            categoryId: DINING.id,
          }),
        );
      }),
      async (server) => {
        await server.api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: {
            items: [
              {
                scopeType: 'category',
                scopeId: GROCERIES.id,
                amount: 100000,
              },
              { scopeType: 'category', scopeId: DINING.id, amount: 100000 },
              { scopeType: 'category', scopeId: COFFEE.id, amount: 100000 },
            ],
          },
        });

        const list = await server.api('/api/budgets', {
          query: { month: JUNE },
        });
        const groceries = itemBy(list, (item) => item.scopeId === GROCERIES.id);
        const dining = itemBy(list, (item) => item.scopeId === DINING.id);
        const coffee = itemBy(list, (item) => item.scopeId === COFFEE.id);

        assert.equal(groceries.progress, 0.4);
        assert.equal(groceries.pace, 0.8);
        assert.equal(groceries.status, 'ok');
        assert.equal(groceries.remaining, 60000);
        assert.equal(groceries.dailyRemaining, 3750);
        assert.equal(groceries.previousSpent, 12000);

        assert.equal(dining.progress, 0.46);
        assert.equal(dining.pace, 0.92);
        assert.equal(dining.status, 'warning');

        assert.equal(coffee.progress, 0.6);
        assert.equal(coffee.status, 'over');
      },
    );
  });

  it('classifies pace at the documented thresholds', () => {
    assert.deepEqual(paceStatus(44000, 100000, '2026-06-15'), {
      pace: 0.88,
      status: 'ok',
    });
    assert.deepEqual(paceStatus(45000, 100000, '2026-06-15'), {
      pace: 0.9,
      status: 'warning',
    });
    assert.deepEqual(paceStatus(50000, 100000, '2026-06-15'), {
      pace: 1,
      status: 'warning',
    });
    assert.deepEqual(paceStatus(51000, 100000, '2026-06-15'), {
      pace: 1.02,
      status: 'over',
    });
  });

  it('sums every category in a group budget', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({ amount: 20000, categoryId: RENT.id }),
          transaction({ amount: 5000, categoryId: UTILITIES.id }),
          transaction({ amount: 9000 }),
        );
      }),
      async (server) => {
        await server.api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: {
            items: [{ scopeType: 'group', scopeId: 'Housing', amount: 100000 }],
          },
        });

        const list = await server.api('/api/budgets', {
          query: { month: JUNE },
        });
        assert.equal(list.body.items[0].spent, 25000);
      },
    );
  });

  it('rejects a duplicate scope in one body and keeps the stored set', async () => {
    await withServer(baseStore(), async (server) => {
      await server.api(`/api/budgets/${JUNE}`, {
        method: 'PUT',
        body: {
          items: [
            { scopeType: 'category', scopeId: GROCERIES.id, amount: 1000 },
          ],
        },
      });

      const response = await server.api(`/api/budgets/${JUNE}`, {
        method: 'PUT',
        body: {
          items: [
            { scopeType: 'category', scopeId: GROCERIES.id, amount: 1000 },
            { scopeType: 'category', scopeId: GROCERIES.id, amount: 2000 },
          ],
        },
      });
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(detailFields(response), ['items[1].scopeId']);

      const list = await server.api('/api/budgets', {
        query: { month: JUNE },
      });
      assert.equal(list.body.items.length, 1);
      assert.equal(list.body.items[0].amount, 1000);
    });
  });

  it('rejects an income category, an unknown category and an unknown group', async () => {
    await withServer(baseStore(), async (server) => {
      const cases = [
        { scopeType: 'category', scopeId: SALARY.id, amount: 1000 },
        { scopeType: 'category', scopeId: UNKNOWN_ID, amount: 1000 },
        { scopeType: 'group', scopeId: 'Nope', amount: 1000 },
      ];

      for (const item of cases) {
        const response = await server.api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: { items: [item] },
        });
        assert.equal(response.status, 400, JSON.stringify(item));
        assert.deepEqual(detailFields(response), ['items[0].scopeId']);
      }
    });
  });

  it('rejects an invalid month on the list and replace routes', async () => {
    await withServer(baseStore(), async (server) => {
      const get = await server.api('/api/budgets', {
        query: { month: '2026-13' },
      });
      assert.equal(get.status, 400);
      assert.deepEqual(detailFields(get), ['month']);

      const put = await server.api('/api/budgets/2026-13', {
        method: 'PUT',
        body: { items: [] },
      });
      assert.equal(put.status, 400);
      assert.deepEqual(detailFields(put), ['month']);
    });
  });

  it('accepts zero and rejects negative or fractional amounts', async () => {
    await withServer(baseStore(), async (server) => {
      const zero = await server.api(`/api/budgets/${JUNE}`, {
        method: 'PUT',
        body: { items: [{ scopeType: 'total', amount: 0 }] },
      });
      assert.equal(zero.status, 200);
      assert.equal(zero.body.items[0].progress, 0);
      for (const amount of [-100, 10.5]) {
        const response = await server.api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: { items: [{ scopeType: 'total', amount }] },
        });
        assert.equal(response.status, 400, String(amount));
        assert.deepEqual(detailFields(response), ['items[0].amount']);
      }
    });
  });

  it('replaces the month set and leaves other months untouched', async () => {
    await withServer(
      baseStore((data) => {
        data.budgets.push(
          budget({ month: MAY, scopeId: DINING.id, amount: 7000 }),
          budget({ month: JUNE, scopeId: GROCERIES.id, amount: 1000 }),
          budget({ month: JUNE, scopeId: DINING.id, amount: 2000 }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: {
            items: [
              {
                scopeType: 'category',
                scopeId: GROCERIES.id,
                amount: 12345,
              },
            ],
          },
        });
        assert.equal(response.status, 200);

        const june = await server.api('/api/budgets', {
          query: { month: JUNE },
        });
        assert.equal(june.body.items.length, 1);
        assert.equal(june.body.items[0].scopeId, GROCERIES.id);
        assert.equal(june.body.items[0].amount, 12345);

        const may = await server.api('/api/budgets', { query: { month: MAY } });
        assert.equal(may.body.items.length, 1);
        assert.equal(may.body.items[0].amount, 7000);
      },
    );
  });

  it('copies the previous month scopes, amounts and currencies', async () => {
    await withServer(
      baseStore((data) => {
        data.budgets.push(
          budget({
            month: MAY,
            scopeId: GROCERIES.id,
            amount: 50000,
            currency: 'USD',
          }),
          budget({
            month: MAY,
            scopeType: 'total',
            scopeId: null,
            amount: 300000,
            currency: 'BRL',
          }),
        );
      }),
      async (server) => {
        const response = await server.api(
          `/api/budgets/${JUNE}/copy-previous`,
          {
            method: 'POST',
          },
        );
        assert.equal(response.status, 201);

        const list = await server.api('/api/budgets', {
          query: { month: JUNE },
        });
        const copied = list.body.items
          .map((item) => ({
            scopeType: item.scopeType,
            scopeId: item.scopeId,
            amount: item.amount,
            currency: item.currency,
          }))
          .sort((left, right) => left.scopeType.localeCompare(right.scopeType));
        assert.deepEqual(copied, [
          {
            scopeType: 'category',
            scopeId: GROCERIES.id,
            amount: 50000,
            currency: 'USD',
          },
          {
            scopeType: 'total',
            scopeId: null,
            amount: 300000,
            currency: 'BRL',
          },
        ]);
      },
    );
  });

  it('answers 422 when the previous month has no budgets', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(`/api/budgets/${JUNE}/copy-previous`, {
        method: 'POST',
      });
      assert.equal(response.status, 422);
      assert.equal(response.body.error.code, 'UNPROCESSABLE');
    });
  });

  it('moves an amount between budgets and returns the evaluated month', async () => {
    await withServer(
      baseStore((data) => {
        data.budgets.push(
          budget({ scopeId: GROCERIES.id, amount: 10000 }),
          budget({ scopeId: DINING.id, amount: 20000 }),
          budget({ scopeType: 'total', scopeId: null, amount: 50000 }),
          budget({ month: MAY, scopeId: COFFEE.id, amount: 7000 }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/budgets/${JUNE}/move`, {
          method: 'POST',
          body: {
            from: { scopeType: 'category', scopeId: GROCERIES.id },
            to: { scopeType: 'category', scopeId: DINING.id },
            amount: 3000,
          },
        });

        assert.equal(response.status, 200);
        const list = await server.api('/api/budgets', {
          query: { month: JUNE },
        });
        assert.deepEqual(response.body, list.body);
        assert.equal(
          itemBy(response, (item) => item.scopeId === GROCERIES.id).amount,
          7000,
        );
        assert.equal(
          itemBy(response, (item) => item.scopeId === DINING.id).amount,
          23000,
        );
        assert.equal(
          itemBy(response, (item) => item.scopeType === 'total').amount,
          50000,
        );
        const may = await server.api('/api/budgets', { query: { month: MAY } });
        assert.equal(may.body.items[0].amount, 7000);
      },
    );
  });

  it('rejects invalid moves without changing the stored budgets', async (t) => {
    await withServer(
      baseStore((data) => {
        data.budgets.push(
          budget({ scopeId: GROCERIES.id, amount: 10000 }),
          budget({ scopeId: DINING.id, amount: 20000 }),
          budget({
            scopeId: COFFEE.id,
            amount: 30000,
            currency: 'BRL',
          }),
        );
      }),
      async (server) => {
        const cases = [
          {
            name: 'amount equal to the source limit',
            body: {
              from: { scopeType: 'category', scopeId: GROCERIES.id },
              to: { scopeType: 'category', scopeId: DINING.id },
              amount: 10000,
            },
            status: 400,
            code: 'VALIDATION_ERROR',
            field: 'amount',
          },
          {
            name: 'different currencies',
            body: {
              from: { scopeType: 'category', scopeId: GROCERIES.id },
              to: { scopeType: 'category', scopeId: COFFEE.id },
              amount: 1000,
            },
            status: 400,
            code: 'VALIDATION_ERROR',
            field: 'to',
          },
          {
            name: 'same scope',
            body: {
              from: { scopeType: 'category', scopeId: GROCERIES.id },
              to: { scopeType: 'category', scopeId: GROCERIES.id },
              amount: 1000,
            },
            status: 400,
            code: 'VALIDATION_ERROR',
            field: 'to',
          },
          {
            name: 'unknown source scope',
            body: {
              from: { scopeType: 'category', scopeId: UNKNOWN_ID },
              to: { scopeType: 'category', scopeId: DINING.id },
              amount: 1000,
            },
            status: 404,
            code: 'NOT_FOUND',
          },
          {
            name: 'unknown destination scope',
            body: {
              from: { scopeType: 'category', scopeId: GROCERIES.id },
              to: { scopeType: 'category', scopeId: UNKNOWN_ID },
              amount: 1000,
            },
            status: 404,
            code: 'NOT_FOUND',
          },
          {
            name: 'zero amount',
            body: {
              from: { scopeType: 'category', scopeId: GROCERIES.id },
              to: { scopeType: 'category', scopeId: DINING.id },
              amount: 0,
            },
            status: 400,
            code: 'VALIDATION_ERROR',
            field: 'amount',
          },
          {
            name: 'fractional amount',
            body: {
              from: { scopeType: 'category', scopeId: GROCERIES.id },
              to: { scopeType: 'category', scopeId: DINING.id },
              amount: 1.5,
            },
            status: 400,
            code: 'VALIDATION_ERROR',
            field: 'amount',
          },
        ];

        for (const testCase of cases) {
          await t.test(testCase.name, async () => {
            const before = await server.api('/api/export');
            const response = await server.api(`/api/budgets/${JUNE}/move`, {
              method: 'POST',
              body: testCase.body,
            });
            assert.equal(response.status, testCase.status);
            assert.equal(response.body.error.code, testCase.code);
            if (testCase.field) {
              assert.ok(detailFields(response).includes(testCase.field));
            }
            const after = await server.api('/api/export');
            assert.deepEqual(after.body.data, before.body.data);
          });
        }
      },
    );
  });

  it('lists unbudgeted expense categories with spending', async () => {
    await withServer(
      baseStore((data) => {
        data.transactions.push(
          transaction({ amount: 5000 }),
          transaction({ amount: 1500, categoryId: COFFEE.id }),
          transaction({ amount: 20000, categoryId: RENT.id }),
          transaction({
            amount: 4000,
            kind: 'income',
            categoryId: SALARY.id,
          }),
        );
      }),
      async (server) => {
        await server.api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: {
            items: [
              {
                scopeType: 'category',
                scopeId: GROCERIES.id,
                amount: 10000,
              },
              { scopeType: 'group', scopeId: 'Housing', amount: 30000 },
              { scopeType: 'total', amount: 50000 },
            ],
          },
        });

        const list = await server.api('/api/budgets', {
          query: { month: JUNE },
        });
        assert.deepEqual(list.body.unbudgeted, [
          {
            categoryId: COFFEE.id,
            name: 'Coffee',
            group: 'Dining',
            color: COFFEE.color,
            icon: COFFEE.icon,
            currency: 'USD',
            spent: 1500,
          },
        ]);
      },
    );
  });

  it('defaults the list to the current month', async () => {
    await withServer(
      baseStore((data) => {
        data.budgets.push(
          budget({ month: JUNE, amount: 1111 }),
          budget({ month: MAY, amount: 2222 }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/budgets');
        assert.equal(response.status, 200);
        assert.equal(response.body.month, JUNE);
        assert.equal(response.body.items.length, 1);
        assert.equal(response.body.items[0].amount, 1111);
      },
    );
  });
});

describe('budgets persistence', () => {
  it('reopens with the state committed by every mutating call', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-budgets-'));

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
      await assertCommitted('budget replace in the previous month', (api) =>
        api(`/api/budgets/${MAY}`, {
          method: 'PUT',
          body: {
            items: [
              {
                scopeType: 'category',
                scopeId: GROCERIES.id,
                amount: 45000,
              },
            ],
          },
        }),
      );

      await assertCommitted('copy previous', (api) =>
        api(`/api/budgets/${JUNE}/copy-previous`, { method: 'POST' }),
      );

      await assertCommitted('budget replace', (api) =>
        api(`/api/budgets/${JUNE}`, {
          method: 'PUT',
          body: {
            items: [
              { scopeType: 'group', scopeId: 'Housing', amount: 80000 },
              { scopeType: 'total', amount: 200000, currency: 'BRL' },
            ],
          },
        }),
      );
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

const CHECKING = '11111111-1111-4111-8111-111111111111';
const INVESTMENT = '22222222-2222-4222-8222-222222222222';
const HOLDING = '33333333-3333-4333-8333-333333333333';
const CARD = '44444444-4444-4444-8444-444444444444';

const TEMPLATE = createEmptyStore();
const GROCERIES = TEMPLATE.categories.find(
  (category) => category.name === 'Groceries',
).id;

let idCounter = 0;
function nextId() {
  idCounter += 1;
  return `bbbbbbbb-bbbb-4bbb-8bbb-${String(idCounter).padStart(12, '0')}`;
}

function account(overrides = {}) {
  return {
    id: CHECKING,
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
    accountId: CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: GROCERIES,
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

function recurring(overrides = {}) {
  return {
    id: nextId(),
    name: 'Streaming plan',
    type: 'subscription',
    amount: 1599,
    currency: 'USD',
    active: true,
    ...overrides,
  };
}

function goal(overrides = {}) {
  return {
    id: nextId(),
    name: 'Rainy day fund',
    targetAmount: 100000,
    currency: 'USD',
    archived: false,
    ...overrides,
  };
}

function holding(overrides = {}) {
  return {
    id: HOLDING,
    accountId: INVESTMENT,
    currency: 'USD',
    symbol: 'VTI',
    name: 'Broad Market ETF',
    ...overrides,
  };
}

function category(overrides = {}) {
  return { ...TEMPLATE.categories[0], id: nextId(), ...overrides };
}

function baseStore(mutator = () => {}) {
  const data = createEmptyStore();
  data.accounts.push(account());
  data.accounts.push(
    account({ id: INVESTMENT, name: 'Brokerage', type: 'investment' }),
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

function detailFields(response) {
  return response.body.error.details.map((detail) => detail.field);
}

describe('global search', () => {
  it('returns every group and caps each group at five items', async () => {
    const dataset = baseStore((data) => {
      data.accounts.push(
        account({ id: CARD, name: 'Netflix Card', type: 'credit' }),
      );
      data.categories.push(category({ name: 'Netflix' }));
      data.recurring.push(recurring({ name: 'Netflix plan' }));
      data.goals.push(goal({ name: 'Netflix fund' }));
      data.holdings.push(holding({ symbol: 'NFLX', name: 'Netflix Inc' }));
      for (let index = 0; index < 7; index += 1) {
        data.transactions.push(
          transaction({
            date: `2026-06-0${index + 1}`,
            payee: 'Netflix',
          }),
        );
      }
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/search', {
        query: { q: 'netflix' },
      });

      assert.equal(response.status, 200);
      assert.deepEqual(Object.keys(response.body).sort(), [
        'accounts',
        'categories',
        'goals',
        'holdings',
        'recurring',
        'transactions',
      ]);
      assert.equal(response.body.transactions.length, 5);
      assert.equal(response.body.accounts.length, 1);
      assert.equal(response.body.categories.length, 1);
      assert.equal(response.body.recurring.length, 1);
      assert.equal(response.body.goals.length, 1);
      assert.equal(response.body.holdings.length, 1);
      assert.equal(response.body.holdings[0].symbol, 'NFLX');
      assert.equal(response.body.holdings[0].name, 'Netflix Inc');
    });
  });

  it('matches case-insensitively after trimming the query', async () => {
    const dataset = baseStore((data) => {
      data.transactions.push(
        transaction({ payee: 'Netflix', note: null }),
        transaction({ payee: 'Cafe', note: 'Netflix with lunch' }),
      );
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/search', {
        query: { q: '  NeTfLiX  ' },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.transactions.length, 2);
      assert.deepEqual(
        response.body.transactions.map((item) => item.payee).sort(),
        ['Cafe', 'Netflix'],
      );
    });
  });

  it('matches decimal amounts in minor units on both legs', async () => {
    const native = transaction({ payee: 'Cafe', amount: 4250 });
    const destination = transaction({
      kind: 'transfer',
      payee: 'Exchange',
      amount: 1000,
      toAccountId: CHECKING,
      toAmount: 4250,
      toCurrency: 'USD',
    });
    const other = transaction({ payee: 'Market', amount: 4251 });
    const dataset = baseStore((data) => {
      data.transactions.push(native, destination, other);
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/search', {
        query: { q: '42.50' },
      });

      assert.deepEqual(
        response.body.transactions.map((item) => item.id).sort(),
        [native.id, destination.id].sort(),
      );
    });
  });

  it('matches a bare integer as a whole amount and as text', async () => {
    const whole = transaction({ payee: 'Market', amount: 4200 });
    const text = transaction({ payee: 'Order 42', amount: 999 });
    const dataset = baseStore((data) => {
      data.transactions.push(whole, text);
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/search', {
        query: { q: '42' },
      });

      const ids = response.body.transactions.map((item) => item.id);
      assert.ok(ids.includes(whole.id));
      assert.ok(ids.includes(text.id));
    });
  });

  it('ranks prefix matches first and then newest transactions first', async () => {
    const prefixNew = transaction({ payee: 'Netflix', date: '2026-06-10' });
    const prefixOld = transaction({ payee: 'Netflix', date: '2026-06-01' });
    const inside = transaction({ payee: 'My Netflix', date: '2026-06-20' });
    const dataset = baseStore((data) => {
      data.transactions.push(inside, prefixOld, prefixNew);
      data.accounts.push(
        account({ id: CARD, name: 'Card Netflix' }),
        account({ id: nextId(), name: 'Netflix savings' }),
      );
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/search', {
        query: { q: 'netflix' },
      });

      assert.deepEqual(
        response.body.transactions.map((item) => item.id),
        [prefixNew.id, prefixOld.id, inside.id],
      );
      assert.deepEqual(
        response.body.accounts.map((item) => item.name),
        ['Netflix savings', 'Card Netflix'],
      );
    });
  });

  it('breaks transaction ties on createdAt', async () => {
    const older = transaction({
      payee: 'Netflix',
      date: '2026-06-10',
      createdAt: '2026-06-10T08:00:00.000Z',
    });
    const newer = transaction({
      payee: 'Netflix',
      date: '2026-06-10',
      createdAt: '2026-06-10T09:00:00.000Z',
    });
    const dataset = baseStore((data) => {
      data.transactions.push(older, newer);
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/search', {
        query: { q: 'netflix' },
      });

      assert.deepEqual(
        response.body.transactions.map((item) => item.id),
        [newer.id, older.id],
      );
    });
  });

  it('excludes archived entities and inactive recurring rules', async () => {
    const dataset = baseStore((data) => {
      data.accounts.push(
        account({ id: CARD, name: 'Hidden Card', archived: true }),
      );
      data.categories.push(
        category({ name: 'Hidden category', archived: true }),
      );
      data.recurring.push(recurring({ name: 'Hidden rule', active: false }));
      data.goals.push(goal({ name: 'Hidden goal', archived: true }));
    });

    await withServer(dataset, async (server) => {
      const response = await server.api('/api/search', {
        query: { q: 'hidden' },
      });

      assert.equal(response.status, 200);
      for (const group of [
        'transactions',
        'accounts',
        'categories',
        'recurring',
        'goals',
        'holdings',
      ]) {
        assert.deepEqual(response.body[group], [], group);
      }
    });
  });

  it('rejects a missing or short query with a q detail', async () => {
    await withServer(undefined, async (server) => {
      for (const query of [{}, { q: '' }, { q: ' ' }, { q: 'n' }]) {
        const response = await server.api('/api/search', { query });
        assert.equal(response.status, 400);
        assert.deepEqual(detailFields(response), ['q']);
      }
    });
  });

  it('accepts a long query by trimming it to the maximum length', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/search', {
        query: { q: 'a'.repeat(150) },
      });

      assert.equal(response.status, 200);
      assert.deepEqual(response.body.transactions, []);
    });
  });

  it('is read-only', async () => {
    const dataset = baseStore((data) => {
      data.transactions.push(transaction({ payee: 'Netflix' }));
    });

    await withServer(dataset, async (server) => {
      const before = await server.api('/api/export');
      const response = await server.api('/api/search', {
        query: { q: 'netflix' },
      });
      assert.equal(response.status, 200);
      const after = await server.api('/api/export');

      assert.deepEqual(after.body.data, before.body.data);
    });
  });
});

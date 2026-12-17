import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

const USD_CHECKING = '11111111-1111-4111-8111-111111111111';
const USD_SAVINGS = '22222222-2222-4222-8222-222222222222';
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
    initialBalance: 1000000,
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
  data.accounts.push(
    account({ id: USD_SAVINGS, name: 'High-Yield Savings', type: 'savings' }),
  );
  data.accounts.push(
    account({ id: BRL_CHECKING, name: 'BRL Checking', currency: 'BRL' }),
  );
  mutator(data);
  return data;
}

function goal(overrides = {}) {
  return {
    id: nextId(),
    name: 'Vacation',
    targetAmount: 100000,
    currency: 'USD',
    targetDate: '2026-12-31',
    linkedAccountId: null,
    color: '#c9951b',
    icon: 'target',
    archived: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function contribution(overrides = {}) {
  return {
    id: nextId(),
    goalId: UNKNOWN_ID,
    date: '2026-02-01',
    amount: 10000,
    currency: 'USD',
    note: null,
    transactionId: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function transfer(overrides = {}) {
  return {
    id: nextId(),
    date: '2026-02-01',
    kind: 'transfer',
    amount: 10000,
    currency: 'USD',
    accountId: USD_CHECKING,
    toAccountId: USD_SAVINGS,
    toAmount: 10000,
    toCurrency: 'USD',
    categoryId: null,
    payee: 'Goal: Vacation',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function incomeRule(overrides = {}) {
  return {
    id: nextId(),
    type: 'income',
    name: 'Salary',
    amount: 100000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-15',
    dayOfMonth: 15,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: true,
    notifyDaysBefore: 3,
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: SALARY.id,
    payee: 'Employer',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-15', amount: 100000 }],
    nextDue: '2026-07-15',
    lastPostedDate: '2026-06-15',
    postedCount: 6,
    active: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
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

async function createGoal(server, body = {}) {
  const response = await server.api('/api/goals', {
    method: 'POST',
    body: { name: 'Vacation', targetAmount: 100000, ...body },
  });
  assert.equal(response.status, 201, response.text);
  return response.body;
}

describe('goals API', () => {
  it('creates a goal with the base currency default and stores it', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server, { name: 'New bike' });
      assert.equal(created.currency, 'USD');
      assert.equal(created.archived, false);
      assert.equal(created.targetDate, null);
      assert.equal(created.saved, 0);
      assert.equal(created.progress, 0);
      assert.equal(created.remaining, 100000);
      assert.equal(created.monthsLeft, null);
      assert.equal(created.requiredMonthly, null);
      assert.equal(created.status, 'on-track');

      const list = await server.api('/api/goals');
      assert.equal(list.status, 200);
      assert.equal(list.body.items.length, 1);
      assert.equal(list.body.items[0].id, created.id);
      assert.equal(list.body.items[0].currency, 'USD');
    });
  });

  it('rejects an invalid target amount, target date, linked account or currency', async () => {
    await withServer(baseStore(), async (server) => {
      const cases = [
        [{ targetAmount: 0 }, 'targetAmount'],
        [{ targetAmount: -100 }, 'targetAmount'],
        [{ targetAmount: 10.5 }, 'targetAmount'],
        [{ targetDate: '2026-02-30' }, 'targetDate'],
        [{ linkedAccountId: UNKNOWN_ID }, 'linkedAccountId'],
        [{ currency: 'EUR' }, 'currency'],
      ];
      for (const [overrides, field] of cases) {
        const response = await server.api('/api/goals', {
          method: 'POST',
          body: { name: 'Goal', targetAmount: 1000, ...overrides },
        });
        assert.equal(response.status, 400, JSON.stringify(overrides));
        assert.ok(
          detailFields(response).includes(field),
          `${field} in ${detailFields(response).join(', ')}`,
        );
      }
    });
  });

  it('rejects a goal currency that differs from its linked account', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/goals', {
        method: 'POST',
        body: {
          name: 'Mismatch',
          targetAmount: 1000,
          currency: 'BRL',
          linkedAccountId: USD_SAVINGS,
        },
      });
      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['currency']);
    });
  });

  it('updates a goal and toggles its archived state', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server, {
        linkedAccountId: USD_SAVINGS,
      });

      const updated = await server.api(`/api/goals/${created.id}`, {
        method: 'PUT',
        body: { name: 'Renamed', targetAmount: 250000 },
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.name, 'Renamed');
      assert.equal(updated.body.targetAmount, 250000);

      const mismatch = await server.api(`/api/goals/${created.id}`, {
        method: 'PUT',
        body: { currency: 'BRL' },
      });
      assert.equal(mismatch.status, 400);
      assert.deepEqual(detailFields(mismatch), ['currency']);

      const archived = await server.api(`/api/goals/${created.id}`, {
        method: 'PUT',
        body: { archived: true },
      });
      assert.equal(archived.status, 200);
      assert.equal(archived.body.archived, true);

      const onlyArchived = await server.api('/api/goals', {
        query: { archived: true },
      });
      assert.equal(onlyArchived.body.items.length, 1);
      const onlyActive = await server.api('/api/goals', {
        query: { archived: false },
      });
      assert.equal(onlyActive.body.items.length, 0);

      const restored = await server.api(`/api/goals/${created.id}`, {
        method: 'PUT',
        body: { archived: false },
      });
      assert.equal(restored.body.archived, false);
    });
  });

  it('computes saved, progress, remaining, months left, required monthly and status', async () => {
    const onTrack = nextId();
    const behind = nextId();
    const achieved = nextId();

    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({ id: onTrack }),
          goal({ id: behind }),
          goal({ id: achieved }),
        );
        data.contributions.push(
          contribution({ goalId: onTrack, amount: 50000 }),
          contribution({ goalId: behind, amount: 10000 }),
          contribution({ goalId: achieved, amount: 120000 }),
        );
      }),
      async (server) => {
        const onTrackGoal = await server.api(`/api/goals/${onTrack}`);
        assert.equal(onTrackGoal.status, 200);
        assert.equal(onTrackGoal.body.saved, 50000);
        assert.equal(onTrackGoal.body.progress, 0.5);
        assert.equal(onTrackGoal.body.remaining, 50000);
        assert.equal(onTrackGoal.body.monthsLeft, 6);
        assert.equal(onTrackGoal.body.requiredMonthly, 8333);
        assert.equal(onTrackGoal.body.status, 'on-track');
        assert.equal(onTrackGoal.body.targetBase, 100000);
        assert.equal(onTrackGoal.body.savedBase, 50000);
        assert.equal(onTrackGoal.body.remainingBase, 50000);

        const behindGoal = await server.api(`/api/goals/${behind}`);
        assert.equal(behindGoal.body.saved, 10000);
        assert.equal(behindGoal.body.progress, 0.1);
        assert.equal(behindGoal.body.remaining, 90000);
        assert.equal(behindGoal.body.requiredMonthly, 15000);
        assert.equal(behindGoal.body.status, 'behind');

        const achievedGoal = await server.api(`/api/goals/${achieved}`);
        assert.equal(achievedGoal.body.saved, 120000);
        assert.equal(achievedGoal.body.progress, 1.2);
        assert.equal(achievedGoal.body.remaining, 0);
        assert.equal(achievedGoal.body.requiredMonthly, 0);
        assert.equal(achievedGoal.body.status, 'achieved');
      },
    );
  });

  it('rounds progress to four decimals', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId }));
        data.contributions.push(contribution({ goalId, amount: 33333 }));
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}`);
        assert.equal(response.body.progress, 0.3333);
      },
    );
  });

  it('converts goal amounts into the base currency', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({
            id: goalId,
            targetAmount: 54000,
            currency: 'BRL',
            targetDate: null,
          }),
        );
        data.contributions.push(
          contribution({ goalId, amount: 27000, currency: 'BRL' }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}`);
        assert.equal(response.body.targetBase, 10000);
        assert.equal(response.body.savedBase, 5000);
        assert.equal(response.body.remainingBase, 5000);
      },
    );
  });

  it('reports null months left and required monthly without a target date', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId, targetDate: null }));
        data.contributions.push(contribution({ goalId, amount: 1000 }));
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}`);
        assert.equal(response.body.monthsLeft, null);
        assert.equal(response.body.requiredMonthly, null);
        assert.equal(response.body.status, 'on-track');
      },
    );
  });

  it('returns one goal or 404', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server);
      const found = await server.api(`/api/goals/${created.id}`);
      assert.equal(found.status, 200);
      assert.equal(found.body.id, created.id);

      const missing = await server.api(`/api/goals/${UNKNOWN_ID}`);
      assert.equal(missing.status, 404);
      assert.equal(missing.body.error.code, 'NOT_FOUND');
    });
  });
});

describe('goal contributions', () => {
  it('adds a contribution in the goal currency and raises saved', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server);
      const response = await server.api(
        `/api/goals/${created.id}/contributions`,
        {
          method: 'POST',
          body: { date: '2026-06-10', amount: 25000, note: 'First deposit' },
        },
      );
      assert.equal(response.status, 201);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.note, 'First deposit');
      assert.equal(response.body.transactionId, null);

      const goalResponse = await server.api(`/api/goals/${created.id}`);
      assert.equal(goalResponse.body.saved, 25000);
    });
  });

  it('rejects a non-positive contribution amount', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server);
      for (const amount of [0, -100]) {
        const response = await server.api(
          `/api/goals/${created.id}/contributions`,
          { method: 'POST', body: { date: '2026-06-10', amount } },
        );
        assert.equal(response.status, 400, String(amount));
        assert.ok(detailFields(response).includes('amount'));
      }
    });
  });

  it('rejects a source account on a goal without a linked account', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server);
      const response = await server.api(
        `/api/goals/${created.id}/contributions`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            amount: 10000,
            transferFromAccountId: USD_CHECKING,
          },
        },
      );
      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['transferFromAccountId']);
    });
  });

  it('creates a same-currency linked transfer with both legs equal', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server, {
        linkedAccountId: USD_SAVINGS,
      });
      const response = await server.api(
        `/api/goals/${created.id}/contributions`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            amount: 10000,
            transferFromAccountId: USD_CHECKING,
          },
        },
      );
      assert.equal(response.status, 201);
      assert.ok(response.body.transactionId);

      const exported = await server.api('/api/export');
      const linked = exported.body.data.transactions.find(
        (transaction) => transaction.id === response.body.transactionId,
      );
      assert.ok(linked);
      assert.equal(linked.kind, 'transfer');
      assert.equal(linked.accountId, USD_CHECKING);
      assert.equal(linked.toAccountId, USD_SAVINGS);
      assert.equal(linked.amount, 10000);
      assert.equal(linked.toAmount, 10000);
      assert.equal(linked.toCurrency, 'USD');

      const goalResponse = await server.api(`/api/goals/${created.id}`);
      assert.equal(goalResponse.body.saved, 10000);
    });
  });

  it('requires an explicit source amount for a cross-currency contribution', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server, {
        linkedAccountId: USD_SAVINGS,
      });

      const missing = await server.api(
        `/api/goals/${created.id}/contributions`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            amount: 10000,
            transferFromAccountId: BRL_CHECKING,
          },
        },
      );
      assert.equal(missing.status, 400);
      assert.deepEqual(detailFields(missing), ['fromAmount']);

      const response = await server.api(
        `/api/goals/${created.id}/contributions`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            amount: 10000,
            transferFromAccountId: BRL_CHECKING,
            fromAmount: 54000,
          },
        },
      );
      assert.equal(response.status, 201);

      const exported = await server.api('/api/export');
      const linked = exported.body.data.transactions.find(
        (transaction) => transaction.id === response.body.transactionId,
      );
      assert.ok(linked);
      assert.equal(linked.currency, 'BRL');
      assert.equal(linked.amount, 54000);
      assert.equal(linked.toCurrency, 'USD');
      assert.equal(linked.toAmount, 10000);

      const goalResponse = await server.api(`/api/goals/${created.id}`);
      assert.equal(goalResponse.body.saved, 10000);
    });
  });

  it('rejects a contribution to an archived goal', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server);
      await server.api(`/api/goals/${created.id}`, {
        method: 'PUT',
        body: { archived: true },
      });
      const response = await server.api(
        `/api/goals/${created.id}/contributions`,
        { method: 'POST', body: { date: '2026-06-10', amount: 1000 } },
      );
      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
    });
  });

  it('lists contributions newest first and answers 404 for an unknown goal', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId }));
        data.contributions.push(
          contribution({ goalId, date: '2026-01-10', amount: 1000 }),
          contribution({ goalId, date: '2026-03-05', amount: 3000 }),
          contribution({ goalId, date: '2026-02-01', amount: 2000 }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}/contributions`);
        assert.equal(response.status, 200);
        assert.deepEqual(
          response.body.items.map((item) => item.date),
          ['2026-03-05', '2026-02-01', '2026-01-10'],
        );

        const missing = await server.api(
          `/api/goals/${UNKNOWN_ID}/contributions`,
        );
        assert.equal(missing.status, 404);
      },
    );
  });

  it('deletes a contribution with its linked transfer', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server, {
        linkedAccountId: USD_SAVINGS,
      });
      const contributionResponse = await server.api(
        `/api/goals/${created.id}/contributions`,
        {
          method: 'POST',
          body: {
            date: '2026-06-10',
            amount: 10000,
            transferFromAccountId: USD_CHECKING,
          },
        },
      );
      const transactionId = contributionResponse.body.transactionId;

      const deleted = await server.api(
        `/api/contributions/${contributionResponse.body.id}`,
        { method: 'DELETE' },
      );
      assert.equal(deleted.status, 204);

      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.contributions.length, 0);
      assert.equal(
        exported.body.data.transactions.some(
          (transaction) => transaction.id === transactionId,
        ),
        false,
      );

      const missing = await server.api(`/api/contributions/${UNKNOWN_ID}`, {
        method: 'DELETE',
      });
      assert.equal(missing.status, 404);
    });
  });
});

describe('goal deletion cascade', () => {
  it('removes contributions, allocations and linked transfers, then re-imports', async () => {
    const goalId = nextId();
    const linkedTransfer = transfer();
    const rule = incomeRule({
      allocations: [
        {
          id: nextId(),
          label: 'Vacation',
          mode: 'percent',
          value: 10,
          goalId,
        },
      ],
    });

    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId, linkedAccountId: USD_SAVINGS }));
        data.transactions.push(linkedTransfer);
        data.contributions.push(
          contribution({
            goalId,
            amount: 10000,
            transactionId: linkedTransfer.id,
          }),
        );
        data.recurring.push(rule);
      }),
      async (server) => {
        const deleted = await server.api(`/api/goals/${goalId}`, {
          method: 'DELETE',
        });
        assert.equal(deleted.status, 204);

        const exported = await server.api('/api/export');
        const data = exported.body.data;
        assert.equal(data.goals.length, 0);
        assert.equal(data.contributions.length, 0);
        assert.equal(
          data.transactions.some(
            (transaction) => transaction.id === linkedTransfer.id,
          ),
          false,
        );
        const recurring = data.recurring.find((item) => item.id === rule.id);
        assert.equal(recurring.allocations.length, 1);
        assert.equal(recurring.allocations[0].goalId, null);
        assert.doesNotThrow(() => validateStore(data));

        const imported = await server.api('/api/import', {
          method: 'POST',
          body: exported.body,
        });
        assert.equal(imported.status, 200);
      },
    );
  });

  it('answers 404 when the goal does not exist', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(`/api/goals/${UNKNOWN_ID}`, {
        method: 'DELETE',
      });
      assert.equal(response.status, 404);
    });
  });
});

describe('goals persistence', () => {
  it('reopens with the state committed by every mutating call', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-goals-'));

    const seed = await openStore({ dataDir, now: NOW });
    try {
      await seed.replace(baseStore());
    } finally {
      await seed.close();
    }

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
      const created = await assertCommitted('goal create', (api) =>
        api('/api/goals', {
          method: 'POST',
          body: {
            name: 'Emergency fund',
            targetAmount: 500000,
            targetDate: '2026-12-31',
            linkedAccountId: USD_SAVINGS,
          },
        }),
      );
      const goalId = created.goals[0].id;

      const contributed = await assertCommitted('contribution create', (api) =>
        api(`/api/goals/${goalId}/contributions`, {
          method: 'POST',
          body: {
            date: '2026-06-10',
            amount: 50000,
            transferFromAccountId: USD_CHECKING,
          },
        }),
      );
      const contributionId = contributed.contributions[0].id;

      await assertCommitted('goal update', (api) =>
        api(`/api/goals/${goalId}`, {
          method: 'PUT',
          body: { targetAmount: 600000 },
        }),
      );

      await assertCommitted('contribution delete', (api) =>
        api(`/api/contributions/${contributionId}`, { method: 'DELETE' }),
      );

      await assertCommitted('goal delete', (api) =>
        api(`/api/goals/${goalId}`, { method: 'DELETE' }),
      );
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

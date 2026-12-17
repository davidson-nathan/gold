import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { splitAllocations } from '../../server/domain/income.js';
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

const RULE_ID = '66666666-6666-4666-8666-666666666661';
const BILL_RULE_ID = '66666666-6666-4666-8666-666666666662';
const OVER_PERCENT_RULE_ID = '66666666-6666-4666-8666-666666666663';
const OVER_AMOUNT_RULE_ID = '66666666-6666-4666-8666-666666666664';
const FOREIGN_RULE_ID = '66666666-6666-4666-8666-666666666665';

const GOAL_LINKED = '88888888-8888-4888-8888-888888888881';
const GOAL_PLAIN = '88888888-8888-4888-8888-888888888882';
const GOAL_FOREIGN = '88888888-8888-4888-8888-888888888883';

const ALLOCATION_FIXED = '77777777-7777-4777-8777-777777777771';
const ALLOCATION_PERCENT = '77777777-7777-4777-8777-777777777772';
const ALLOCATION_OPEN = '77777777-7777-4777-8777-777777777773';

const INCOME_TRANSACTION = '55555555-5555-4555-8555-555555555551';
const ONE_OFF_TRANSACTION = '55555555-5555-4555-8555-555555555552';
const MAY_TRANSACTION = '55555555-5555-4555-8555-555555555553';
const EXPENSE_TRANSACTION = '55555555-5555-4555-8555-555555555554';

const SEEDED = createEmptyStore();
const SALARY = SEEDED.categories.find((category) => category.name === 'Salary');
const RENT = SEEDED.categories.find((category) => category.name === 'Rent');

function detailFields(response) {
  return (response.body.error.details ?? []).map((detail) => detail.field);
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

function goal(overrides = {}) {
  return {
    id: GOAL_PLAIN,
    name: 'Vacation',
    targetAmount: 500000,
    currency: 'USD',
    targetDate: null,
    linkedAccountId: null,
    color: '#c9951b',
    icon: 'target',
    archived: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function recurring(overrides = {}) {
  return {
    id: RULE_ID,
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
    nextDue: '2026-06-15',
    lastPostedDate: '2026-05-15',
    postedCount: 5,
    active: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function transaction(overrides = {}) {
  return {
    id: INCOME_TRANSACTION,
    date: '2026-06-10',
    kind: 'income',
    amount: 50000,
    currency: 'USD',
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: SALARY.id,
    payee: 'Employer',
    note: null,
    status: 'cleared',
    recurringId: RULE_ID,
    tags: [],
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
  data.goals.push(
    goal({
      id: GOAL_LINKED,
      name: 'Emergency fund',
      linkedAccountId: USD_SAVINGS,
    }),
    goal({ id: GOAL_PLAIN, name: 'Vacation' }),
    goal({
      id: GOAL_FOREIGN,
      name: 'Brazil trip',
      currency: 'BRL',
      linkedAccountId: BRL_CHECKING,
    }),
  );
  data.recurring.push(
    recurring({
      autoPost: false,
      allocations: [
        {
          id: ALLOCATION_FIXED,
          label: 'Vacation',
          mode: 'fixed',
          value: 25000,
          goalId: GOAL_PLAIN,
        },
        {
          id: ALLOCATION_PERCENT,
          label: 'Emergency fund',
          mode: 'percent',
          value: 10,
          goalId: GOAL_LINKED,
        },
        {
          id: ALLOCATION_OPEN,
          label: 'Investing',
          mode: 'percent',
          value: 20,
          goalId: null,
        },
      ],
    }),
    recurring({
      id: BILL_RULE_ID,
      type: 'bill',
      name: 'Rent',
      categoryId: RENT.id,
      payee: 'Landlord',
      allocations: [],
    }),
    recurring({
      id: OVER_PERCENT_RULE_ID,
      name: 'Over percent',
      nextDue: '2026-07-15',
      lastPostedDate: '2026-06-15',
      allocations: [
        { id: ALLOCATION_FIXED, label: 'A', mode: 'percent', value: 60 },
        { id: ALLOCATION_PERCENT, label: 'B', mode: 'percent', value: 60 },
      ],
    }),
    recurring({
      id: OVER_AMOUNT_RULE_ID,
      name: 'Over amount',
      nextDue: '2026-07-15',
      lastPostedDate: '2026-06-15',
      allocations: [
        { id: ALLOCATION_FIXED, label: 'A', mode: 'fixed', value: 90000 },
        { id: ALLOCATION_PERCENT, label: 'B', mode: 'percent', value: 20 },
      ],
    }),
    recurring({
      id: FOREIGN_RULE_ID,
      name: 'Foreign goal',
      nextDue: '2026-07-15',
      lastPostedDate: '2026-06-15',
      allocations: [
        {
          id: ALLOCATION_FIXED,
          label: 'Brazil trip',
          mode: 'fixed',
          value: 10000,
          goalId: GOAL_FOREIGN,
        },
      ],
    }),
  );
  data.transactions.push(
    transaction(),
    transaction({
      id: ONE_OFF_TRANSACTION,
      date: '2026-06-20',
      amount: 30000,
      recurringId: null,
    }),
    transaction({
      id: MAY_TRANSACTION,
      date: '2026-05-10',
      amount: 40000,
      recurringId: null,
    }),
    transaction({
      id: EXPENSE_TRANSACTION,
      date: '2026-06-05',
      kind: 'expense',
      categoryId: RENT.id,
      recurringId: null,
    }),
  );
  mutator(data);
  return data;
}

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    return await run(server);
  } finally {
    await server.close();
  }
}

describe('income plan', () => {
  it('returns base totals and per-rule amounts with splits', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/income/plan', {
        query: { month: '2026-06' },
      });
      assert.equal(response.status, 200);
      assert.equal(response.body.month, '2026-06');
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.expected, 100000);
      assert.equal(response.body.posted, 80000);
      assert.equal(response.body.oneOff, 30000);

      assert.equal(response.body.rules.length, 4);
      const rule = response.body.rules.find((item) => item.ruleId === RULE_ID);
      assert.equal(rule.currency, 'USD');
      assert.equal(rule.amount, 100000);
      assert.deepEqual(
        rule.occurrences.map((occurrence) => occurrence.date),
        ['2026-06-15'],
      );
      assert.equal(rule.expected, 100000);
      assert.equal(rule.expectedBase, 100000);
      assert.deepEqual(
        rule.split.map((bucket) => [bucket.mode, bucket.amount]),
        [
          ['percent', 10000],
          ['percent', 20000],
          ['fixed', 25000],
        ],
      );
      assert.equal(rule.splitTotal, 55000);
    });
  });

  it('converts native amounts into a non-USD base currency', async () => {
    await withServer(
      baseStore((data) => {
        data.settings.currency = 'BRL';
      }),
      async (server) => {
        const response = await server.api('/api/income/plan', {
          query: { month: '2026-06' },
        });
        assert.equal(response.body.currency, 'BRL');
        assert.equal(response.body.expected, 540000);
        assert.equal(response.body.posted, 432000);
        assert.equal(response.body.oneOff, 162000);
        const rule = response.body.rules.find(
          (item) => item.ruleId === RULE_ID,
        );
        assert.equal(rule.currency, 'USD');
        assert.equal(rule.amount, 100000);
        assert.equal(rule.expectedBase, 540000);
      },
    );
  });

  it('rejects an invalid month', async () => {
    await withServer(baseStore(), async (server) => {
      for (const month of ['2026-13', '2026-6', 'June']) {
        const response = await server.api('/api/income/plan', {
          query: { month },
        });
        assert.equal(response.status, 400, month);
        assert.equal(response.body.error.code, 'VALIDATION_ERROR');
        assert.deepEqual(detailFields(response), ['month']);
      }
    });
  });

  it('rejects a missing month', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/income/plan');
      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['month']);
    });
  });
});

describe('allocation split', () => {
  function allocate(allocations, amount) {
    return splitAllocations(allocations, amount).buckets.map(
      (bucket) => bucket.amount,
    );
  }

  it('rounds percent parts by largest remainder within the amount', () => {
    const shares = allocate(
      [
        { mode: 'percent', value: 33.33 },
        { mode: 'percent', value: 33.33 },
        { mode: 'percent', value: 33.34 },
      ],
      1001,
    );
    assert.deepEqual(shares, [334, 333, 334]);
    assert.equal(
      shares.reduce((sum, share) => sum + share, 0),
      1001,
    );
  });

  it('never exceeds the amount when buckets oversubscribe it', () => {
    const shares = allocate(
      [
        { mode: 'percent', value: 100 },
        { mode: 'fixed', value: 500 },
      ],
      1000,
    );
    assert.deepEqual(shares, [1000, 0]);
    assert.deepEqual(splitAllocations([], 1000), { total: 0, buckets: [] });
  });
});

describe('apply allocations', () => {
  it('creates contributions and a linked transfer', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(
        `/api/recurring/${RULE_ID}/apply-allocations`,
        { method: 'POST', body: { date: '2026-06-15' } },
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.contributionIds.length, 2);
      assert.equal(response.body.transaction.kind, 'income');
      assert.equal(response.body.transaction.amount, 100000);

      const linked = await server.api(`/api/goals/${GOAL_LINKED}`);
      assert.equal(linked.body.saved, 10000);
      const plain = await server.api(`/api/goals/${GOAL_PLAIN}`);
      assert.equal(plain.body.saved, 25000);

      const exported = await server.api('/api/export');
      const data = exported.body.data;
      assert.doesNotThrow(() => validateStore(data));
      const linkedContribution = data.contributions.find(
        (item) => item.goalId === GOAL_LINKED,
      );
      assert.ok(linkedContribution.transactionId);
      const transfer = data.transactions.find(
        (item) => item.id === linkedContribution.transactionId,
      );
      assert.equal(transfer.kind, 'transfer');
      assert.equal(transfer.accountId, USD_CHECKING);
      assert.equal(transfer.toAccountId, USD_SAVINGS);
      assert.equal(transfer.amount, 10000);
      assert.equal(transfer.toAmount, 10000);
      assert.equal(transfer.toCurrency, 'USD');
      const plainContribution = data.contributions.find(
        (item) => item.goalId === GOAL_PLAIN,
      );
      assert.equal(plainContribution.transactionId, null);

      const rule = await server.api(`/api/recurring/${RULE_ID}`);
      assert.equal(rule.body.postedCount, 6);
      assert.equal(rule.body.nextDue, '2026-07-15');
    });
  });

  it('scales percent buckets with the body amount', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(
        `/api/recurring/${RULE_ID}/apply-allocations`,
        { method: 'POST', body: { date: '2026-06-15', amount: 200000 } },
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.transaction.amount, 200000);

      const linked = await server.api(`/api/goals/${GOAL_LINKED}`);
      assert.equal(linked.body.saved, 20000);
      const plain = await server.api(`/api/goals/${GOAL_PLAIN}`);
      assert.equal(plain.body.saved, 25000);
    });
  });

  it('rejects percent buckets above 100 in total', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(
        `/api/recurring/${OVER_PERCENT_RULE_ID}/apply-allocations`,
        { method: 'POST', body: { date: '2026-06-15' } },
      );
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(detailFields(response), ['allocations']);
    });
  });

  it('rejects buckets that exceed the paycheck amount', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(
        `/api/recurring/${OVER_AMOUNT_RULE_ID}/apply-allocations`,
        { method: 'POST', body: { date: '2026-06-15' } },
      );
      assert.equal(response.status, 422);
      assert.equal(response.body.error.code, 'UNPROCESSABLE');
      assert.match(
        response.body.error.details[0].message,
        /ALLOCATION_EXCEEDS_AMOUNT/,
      );
    });
  });

  it('rejects a bill rule', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(
        `/api/recurring/${BILL_RULE_ID}/apply-allocations`,
        { method: 'POST', body: { date: '2026-06-15' } },
      );
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    });
  });

  it('rejects a goal whose currency differs from the transfer', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(
        `/api/recurring/${FOREIGN_RULE_ID}/apply-allocations`,
        { method: 'POST', body: { date: '2026-06-15' } },
      );
      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['allocations']);
    });
  });

  it('answers 404 for an unknown rule', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api(
        `/api/recurring/${UNKNOWN_ID}/apply-allocations`,
        { method: 'POST', body: { date: '2026-06-15' } },
      );
      assert.equal(response.status, 404);
      assert.equal(response.body.error.code, 'NOT_FOUND');
    });
  });
});

describe('income persistence', () => {
  it('reopens with the state committed by an allocation', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-income-'));

    const seed = await openStore({ dataDir, now: NOW });
    try {
      await seed.replace(baseStore());
    } finally {
      await seed.close();
    }

    let expected;
    const server = await startTestServer({ dataDir, now: NOW });
    try {
      const response = await server.api(
        `/api/recurring/${RULE_ID}/apply-allocations`,
        { method: 'POST', body: { date: '2026-06-15' } },
      );
      assert.equal(response.status, 200);
      expected = (await server.api('/api/export')).body.data;
    } finally {
      await server.close();
    }

    try {
      const reopened = await openStore({ dataDir, now: NOW });
      try {
        assert.deepEqual(reopened.data, expected);
        assert.doesNotThrow(() => validateStore(reopened.data));
      } finally {
        await reopened.close();
      }
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

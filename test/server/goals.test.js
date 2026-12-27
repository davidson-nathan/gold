import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { challengeStatus, savingsSchedule } from '../../server/domain/goals.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

describe('savings schedule', () => {
  it('rounds the monthly amount up to minor units and returns deposit dates', () => {
    assert.deepEqual(
      savingsSchedule({ targetDate: '2026-08-31' }, 1001, '2026-06-15', 500),
      {
        suggestedMonthly: 334,
        depositDates: ['2026-06-15', '2026-07-01', '2026-08-01'],
        estimatedCompletionMonth: '2026-08',
        overdue: false,
      },
    );
  });

  it('includes the current month only while a deposit can still be made', () => {
    assert.deepEqual(
      savingsSchedule({ targetDate: '2026-06-30' }, 500, '2026-06-15'),
      {
        suggestedMonthly: 500,
        depositDates: ['2026-06-15'],
        estimatedCompletionMonth: null,
        overdue: false,
      },
    );
    assert.equal(
      savingsSchedule({ targetDate: '2026-06-14' }, 500, '2026-06-15').overdue,
      true,
    );
  });

  it('returns no feasible schedule for expired or undated goals', () => {
    assert.deepEqual(
      savingsSchedule({ targetDate: '2026-06-14' }, 500, '2026-06-15'),
      {
        suggestedMonthly: null,
        depositDates: [],
        estimatedCompletionMonth: null,
        overdue: true,
      },
    );
    assert.deepEqual(savingsSchedule({ targetDate: null }, 500, '2026-06-15'), {
      suggestedMonthly: null,
      depositDates: [],
      estimatedCompletionMonth: null,
      overdue: false,
    });
  });
});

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
const GROCERIES = categoryByName('Groceries');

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
    roundUpStep: null,
    roundUpAccountId: null,
    challenge: null,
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

function expense(overrides = {}) {
  return {
    id: nextId(),
    date: '2026-06-01',
    kind: 'expense',
    amount: 420,
    currency: 'USD',
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: GROCERIES.id,
    payee: 'Shop',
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
  it('returns null challenge status when a goal has no challenge', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await createGoal(server);
      assert.equal(response.challenge, null);
      assert.equal(response.challengeStatus, null);
    });
  });

  it('exposes computed challenge status without replacing its configuration', async () => {
    await withServer(baseStore(), async (server) => {
      const challenge = {
        kind: 'weekly-52',
        startDate: '2026-05-25',
        amount: null,
      };
      const response = await createGoal(server, { challenge });
      assert.deepEqual(response.challenge, challenge);
      assert.deepEqual(response.challengeStatus, {
        period: 4,
        periodsTotal: 52,
        dueAmount: 400,
        contributed: 0,
        met: false,
      });
    });
  });

  it('computes the current weekly-52 installment and its met state', () => {
    const challenged = goal({
      challenge: { kind: 'weekly-52', startDate: '2026-05-25', amount: null },
    });
    const priorPeriod = contribution({
      goalId: challenged.id,
      date: '2026-06-14',
      amount: 400,
    });
    assert.deepEqual(challengeStatus(challenged, [priorPeriod], '2026-06-15'), {
      period: 4,
      periodsTotal: 52,
      dueAmount: 400,
      contributed: 0,
      met: false,
    });
    for (const [amount, met] of [
      [300, false],
      [400, true],
    ]) {
      assert.deepEqual(
        challengeStatus(
          challenged,
          [contribution({ goalId: challenged.id, date: '2026-06-15', amount })],
          '2026-06-15',
        ),
        {
          period: 4,
          periodsTotal: 52,
          dueAmount: 400,
          contributed: amount,
          met,
        },
      );
    }
  });

  it('computes ascending envelope and fixed-weekly installments', () => {
    const envelope = goal({
      challenge: {
        kind: 'envelope-100',
        startDate: '2026-06-08',
        amount: null,
      },
    });
    assert.deepEqual(challengeStatus(envelope, [], '2026-06-15'), {
      period: 2,
      periodsTotal: 100,
      dueAmount: 200,
      contributed: 0,
      met: false,
    });

    for (const [
      amount,
      targetAmount,
      startDate,
      todayDate,
      periodsTotal,
      period,
    ] of [
      [2500, 100000, '2026-06-15', '2026-06-15', 40, 1],
      [2500, 100000, '2026-06-15', '2027-03-15', 40, 40],
      [3000, 100000, '2026-06-15', '2026-06-15', 34, 1],
    ]) {
      const fixed = goal({
        targetAmount,
        challenge: { kind: 'fixed-weekly', startDate, amount },
      });
      const status = challengeStatus(fixed, [], todayDate);
      assert.deepEqual(status, {
        period,
        periodsTotal,
        dueAmount: amount,
        contributed: 0,
        met: false,
      });
    }
  });

  it('honors challenge start boundaries and clamps the final period', () => {
    const atStart = goal({
      challenge: {
        kind: 'weekly-52',
        startDate: '2026-06-15',
        amount: null,
      },
    });
    assert.deepEqual(challengeStatus(atStart, [], '2026-06-15'), {
      period: 1,
      periodsTotal: 52,
      dueAmount: 100,
      contributed: 0,
      met: false,
    });

    const beforeStart = goal({
      challenge: {
        kind: 'weekly-52',
        startDate: '2026-06-16',
        amount: null,
      },
    });
    assert.deepEqual(challengeStatus(beforeStart, [], '2026-06-15'), {
      period: 0,
      periodsTotal: 52,
      dueAmount: 0,
      contributed: 0,
      met: true,
    });

    const finalWeek = goal({
      challenge: {
        kind: 'weekly-52',
        startDate: '2025-06-16',
        amount: null,
      },
    });
    for (const date of ['2026-06-15', '2026-06-16']) {
      assert.deepEqual(challengeStatus(finalWeek, [], date), {
        period: 52,
        periodsTotal: 52,
        dueAmount: 5200,
        contributed: 0,
        met: false,
      });
    }
  });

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

  it('validates optional round-up and challenge fields', async () => {
    const legacy = baseStore();
    const legacyGoal = goal();
    delete legacyGoal.roundUpStep;
    delete legacyGoal.roundUpAccountId;
    delete legacyGoal.challenge;
    legacy.goals.push(legacyGoal);
    assert.doesNotThrow(() => validateStore(legacy));

    await withServer(baseStore(), async (server) => {
      const stepWithoutAccount = await server.api('/api/goals', {
        method: 'POST',
        body: { name: 'Round-up', targetAmount: 1000, roundUpStep: 100 },
      });
      assert.equal(stepWithoutAccount.status, 400);
      assert.deepEqual(detailFields(stepWithoutAccount), ['roundUpAccountId']);

      const accountWithoutStep = await server.api('/api/goals', {
        method: 'POST',
        body: {
          name: 'Round-up',
          targetAmount: 1000,
          roundUpAccountId: USD_CHECKING,
        },
      });
      assert.equal(accountWithoutStep.status, 400);
      assert.deepEqual(detailFields(accountWithoutStep), ['roundUpStep']);

      const missingAmount = await server.api('/api/goals', {
        method: 'POST',
        body: {
          name: 'Challenge',
          targetAmount: 100000,
          challenge: { kind: 'fixed-weekly', startDate: '2026-06-01' },
        },
      });
      assert.equal(missingAmount.status, 400);
      assert.deepEqual(detailFields(missingAmount), ['challenge.amount']);

      const invalidAmount = await server.api('/api/goals', {
        method: 'POST',
        body: {
          name: 'Challenge',
          targetAmount: 100000,
          challenge: {
            kind: 'weekly-52',
            startDate: '2026-06-01',
            amount: 2500,
          },
        },
      });
      assert.equal(invalidAmount.status, 400);
      assert.deepEqual(detailFields(invalidAmount), ['challenge.amount']);
    });
  });

  it('checks round-up account references and currency on goal writes', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({
            id: goalId,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
        );
      }),
      async (server) => {
        const missing = await server.api('/api/goals', {
          method: 'POST',
          body: {
            name: 'Missing account',
            targetAmount: 1000,
            roundUpStep: 100,
            roundUpAccountId: UNKNOWN_ID,
          },
        });
        assert.equal(missing.status, 400);
        assert.deepEqual(detailFields(missing), ['roundUpAccountId']);

        const mismatch = await server.api('/api/goals', {
          method: 'POST',
          body: {
            name: 'Currency mismatch',
            targetAmount: 1000,
            roundUpStep: 100,
            roundUpAccountId: BRL_CHECKING,
          },
        });
        assert.equal(mismatch.status, 400);
        assert.deepEqual(detailFields(mismatch), ['currency']);

        const currencyMismatch = await server.api(`/api/goals/${goalId}`, {
          method: 'PUT',
          body: { currency: 'BRL' },
        });
        assert.equal(currencyMismatch.status, 400);
        assert.deepEqual(detailFields(currencyMismatch), ['currency']);

        const currencyUpdate = await server.api(`/api/goals/${goalId}`, {
          method: 'PUT',
          body: { currency: 'BRL', roundUpAccountId: BRL_CHECKING },
        });
        assert.equal(currencyUpdate.status, 200);
        assert.equal(currencyUpdate.body.currency, 'BRL');
        assert.equal(currencyUpdate.body.roundUpAccountId, BRL_CHECKING);
      },
    );
  });

  it('creates and clears round-up and challenge settings', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await createGoal(server, {
        roundUpStep: 100,
        roundUpAccountId: USD_CHECKING,
        challenge: {
          kind: 'fixed-weekly',
          startDate: '2026-06-01',
          amount: 2500,
        },
      });
      assert.equal(created.roundUpStep, 100);
      assert.equal(created.roundUpAccountId, USD_CHECKING);
      assert.deepEqual(created.challenge, {
        kind: 'fixed-weekly',
        startDate: '2026-06-01',
        amount: 2500,
      });

      const updated = await server.api(`/api/goals/${created.id}`, {
        method: 'PUT',
        body: {
          roundUpStep: null,
          roundUpAccountId: null,
          challenge: null,
        },
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.roundUpStep, null);
      assert.equal(updated.body.roundUpAccountId, null);
      assert.equal(updated.body.challenge, null);
    });
  });

  it('guards account deletion and currency changes for round-up references', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({
            id: goalId,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
        );
      }),
      async (server) => {
        const deleted = await server.api(`/api/accounts/${USD_CHECKING}`, {
          method: 'DELETE',
        });
        assert.equal(deleted.status, 409);
        assert.equal(deleted.body.error.code, 'IN_USE');
        assert.deepEqual(
          deleted.body.error.details.map(({ field, count }) => ({
            field,
            count,
          })),
          [{ field: 'goals', count: 1 }],
        );

        const changed = await server.api(`/api/accounts/${USD_CHECKING}`, {
          method: 'PUT',
          body: { currency: 'BRL' },
        });
        assert.equal(changed.status, 409);
        assert.equal(changed.body.error.code, 'IN_USE');
        assert.deepEqual(
          changed.body.error.details.map(({ field, count }) => ({
            field,
            count,
          })),
          [{ field: 'goals', count: 1 }],
        );
      },
    );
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
        assert.equal(onTrackGoal.body.requiredWeekly, 1725);
        assert.equal(onTrackGoal.body.predictedDate, null);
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
        assert.equal(response.body.requiredWeekly, null);
        assert.equal(response.body.predictedDate, null);
        assert.equal(response.body.status, 'on-track');
      },
    );
  });

  it('computes required weekly amounts for future, distant and past targets', async () => {
    await withServer(baseStore(), async (server) => {
      for (const [targetDate, expected] of [
        ['2026-09-07', 5000],
        ['2026-09-08', 4616],
        ['2026-06-01', 60000],
      ]) {
        const created = await createGoal(server, {
          targetAmount: 60000,
          targetDate,
        });
        assert.equal(created.requiredWeekly, expected);
      }
    });
  });

  it('predicts completion from three past-or-current contributions only', async () => {
    const enough = nextId();
    const two = nextId();
    const futureThird = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({ id: enough, targetAmount: 105000, targetDate: null }),
          goal({ id: two, targetAmount: 105000, targetDate: null }),
          goal({ id: futureThird, targetAmount: 105000, targetDate: null }),
        );
        data.contributions.push(
          ...['2026-05-25', '2026-06-01', '2026-06-08'].map((date) =>
            contribution({ goalId: enough, date, amount: 10000 }),
          ),
          ...['2026-06-01', '2026-06-08'].map((date) =>
            contribution({ goalId: two, date, amount: 10000 }),
          ),
          ...['2026-05-25', '2026-06-01'].map((date) =>
            contribution({ goalId: futureThird, date, amount: 10000 }),
          ),
          contribution({
            goalId: futureThird,
            date: '2026-06-16',
            amount: 10000,
          }),
        );
      }),
      async (server) => {
        assert.equal(
          (await server.api(`/api/goals/${enough}`)).body.predictedDate,
          '2026-08-07',
        );
        assert.equal(
          (await server.api(`/api/goals/${two}`)).body.predictedDate,
          null,
        );
        assert.equal(
          (await server.api(`/api/goals/${futureThird}`)).body.predictedDate,
          null,
        );
      },
    );
  });

  it('returns no predicted date for an achieved goal', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId, targetAmount: 30000 }));
        data.contributions.push(
          ...['2026-06-01', '2026-06-08', '2026-06-15'].map((date) =>
            contribution({ goalId, date, amount: 10000 }),
          ),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}`);
        assert.equal(response.body.status, 'achieved');
        assert.equal(response.body.predictedDate, null);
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

  it('subtracts a withdrawal from goal progress', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId }));
        data.contributions.push(contribution({ goalId, amount: 50000 }));
      }),
      async (server) => {
        const withdrawal = await server.api(
          `/api/goals/${goalId}/withdrawals`,
          {
            method: 'POST',
            body: { date: '2026-06-10', amount: 20000 },
          },
        );
        assert.equal(withdrawal.status, 201);
        assert.equal(withdrawal.body.kind, 'withdrawal');
        const result = await server.api(`/api/goals/${goalId}`);
        assert.equal(result.body.saved, 30000);
        assert.equal(result.body.progress, 0.3);
        assert.equal(result.body.remaining, 70000);
      },
    );
  });

  it('rejects withdrawals above the saved balance on their date', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId }));
        data.contributions.push(
          contribution({ goalId, date: '2026-06-01', amount: 10000 }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}/withdrawals`, {
          method: 'POST',
          body: { date: '2026-06-10', amount: 10001 },
        });
        assert.equal(response.status, 409);
        assert.equal(response.body.error.code, 'IN_USE');
      },
    );
  });

  it('rejects a withdrawal that precedes the contributions funding it', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId }));
        data.contributions.push(
          contribution({ goalId, date: '2026-06-11', amount: 10000 }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}/withdrawals`, {
          method: 'POST',
          body: { date: '2026-06-10', amount: 10000 },
        });
        assert.equal(response.status, 409);
      },
    );
  });

  it('creates and deletes a linked withdrawal transfer atomically', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId, linkedAccountId: USD_SAVINGS }));
        data.contributions.push(contribution({ goalId, amount: 10000 }));
      }),
      async (server) => {
        const withdrawal = await server.api(
          `/api/goals/${goalId}/withdrawals`,
          {
            method: 'POST',
            body: {
              date: '2026-06-10',
              amount: 5000,
              transferToAccountId: USD_CHECKING,
            },
          },
        );
        assert.equal(withdrawal.status, 201);
        const exported = await server.api('/api/export');
        const linked = exported.body.data.transactions.find(
          (item) => item.id === withdrawal.body.transactionId,
        );
        assert.equal(linked.kind, 'transfer');
        assert.equal(linked.accountId, USD_SAVINGS);
        assert.equal(linked.toAccountId, USD_CHECKING);
        assert.equal(linked.amount, 5000);
        assert.equal(linked.toAmount, 5000);

        const deleted = await server.api(
          `/api/contributions/${withdrawal.body.id}`,
          { method: 'DELETE' },
        );
        assert.equal(deleted.status, 204);
        const after = await server.api('/api/export');
        assert.equal(after.body.data.contributions.length, 1);
        assert.equal(
          after.body.data.transactions.some(
            (item) => item.id === withdrawal.body.transactionId,
          ),
          false,
        );
      },
    );
  });

  it('rejects invalid withdrawal destinations and missing cross-currency amounts', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId, linkedAccountId: USD_SAVINGS }));
        data.contributions.push(contribution({ goalId, amount: 10000 }));
      }),
      async (server) => {
        const missingAccount = await server.api(
          `/api/goals/${goalId}/withdrawals`,
          {
            method: 'POST',
            body: {
              date: '2026-06-10',
              amount: 1000,
              transferToAccountId: UNKNOWN_ID,
            },
          },
        );
        assert.equal(missingAccount.status, 400);

        const missingAmount = await server.api(
          `/api/goals/${goalId}/withdrawals`,
          {
            method: 'POST',
            body: {
              date: '2026-06-10',
              amount: 1000,
              transferToAccountId: BRL_CHECKING,
            },
          },
        );
        assert.equal(missingAmount.status, 400);
        assert.ok(detailFields(missingAmount).includes('toAmount'));
      },
    );
  });

  it('rejects deleting a contribution that funded a later withdrawal', async () => {
    const goalId = nextId();
    const funding = contribution({
      goalId,
      date: '2026-06-01',
      amount: 5000,
    });
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId }));
        data.contributions.push(
          funding,
          contribution({
            goalId,
            date: '2026-06-10',
            amount: 5000,
            kind: 'withdrawal',
          }),
        );
      }),
      async (server) => {
        const deleted = await server.api(`/api/contributions/${funding.id}`, {
          method: 'DELETE',
        });
        assert.equal(deleted.status, 409);
        const listed = await server.api(`/api/goals/${goalId}/contributions`);
        assert.equal(listed.body.items.length, 2);
      },
    );
  });

  it('imports legacy exports without contribution kinds as contributions', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(goal({ id: goalId }));
        data.contributions.push(contribution({ goalId, amount: 4000 }));
      }),
      async (server) => {
        const exported = await server.api('/api/export');
        for (const item of exported.body.data.contributions) {
          delete item.kind;
        }
        const imported = await server.api('/api/import', {
          method: 'POST',
          body: exported.body,
        });
        assert.equal(imported.status, 200);
        const contributions = await server.api(
          `/api/goals/${goalId}/contributions`,
        );
        assert.equal(contributions.body.items[0].kind, 'contribution');
        assert.equal(
          (await server.api(`/api/goals/${goalId}`)).body.saved,
          4000,
        );
      },
    );
  });

  it('computes round-up totals from posted expenses through today', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({
            id: goalId,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
        );
        data.transactions.push(
          expense({ amount: 420 }),
          expense({ amount: 1075, date: '2026-06-14' }),
          expense({ amount: 300, date: '2026-06-15' }),
          expense({ amount: 500, status: 'pending' }),
          expense({ amount: 600, date: '2026-06-16' }),
          expense({ amount: 420, kind: 'income' }),
          expense({
            amount: 1075,
            kind: 'transfer',
            toAccountId: USD_SAVINGS,
            toAmount: 1075,
            toCurrency: 'USD',
          }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}/round-up`);
        assert.equal(response.status, 200);
        assert.deepEqual(response.body, {
          amount: 105,
          currency: 'USD',
          transactionCount: 3,
          since: null,
        });
      },
    );
  });

  it('starts the round-up window strictly after the latest marker date', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({
            id: goalId,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
        );
        data.contributions.push(
          contribution({ goalId, note: 'round-up', date: '2026-06-10' }),
        );
        data.transactions.push(
          expense({ date: '2026-06-09' }),
          expense({ date: '2026-06-10', amount: 1075 }),
          expense({ date: '2026-06-11', amount: 420 }),
        );
      }),
      async (server) => {
        const response = await server.api(`/api/goals/${goalId}/round-up`);
        assert.deepEqual(response.body, {
          amount: 80,
          currency: 'USD',
          transactionCount: 1,
          since: '2026-06-10',
        });
      },
    );
  });

  it('does not apply expenses after a back-dated round-up date', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({
            id: goalId,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
        );
        data.contributions.push(
          contribution({ goalId, note: 'round-up', date: '2026-06-10' }),
        );
        data.transactions.push(expense({ amount: 1070, date: '2026-06-13' }));
      }),
      async (server) => {
        const applied = await server.api(`/api/goals/${goalId}/round-up`, {
          method: 'POST',
          body: { date: '2026-06-12' },
        });
        assert.equal(applied.status, 409);
        assert.equal(applied.body.error.code, 'IN_USE');

        const available = await server.api(`/api/goals/${goalId}/round-up`);
        assert.equal(available.body.amount, 30);
        assert.equal(available.body.since, '2026-06-10');

        const appliedAvailable = await server.api(
          `/api/goals/${goalId}/round-up`,
          {
            method: 'POST',
            body: {},
          },
        );
        assert.equal(appliedAvailable.status, 201);
        assert.equal(appliedAvailable.body.amount, 30);

        const empty = await server.api(`/api/goals/${goalId}/round-up`);
        assert.equal(empty.body.amount, 0);
      },
    );
  });

  it('applies round-ups once and supports a linked-account transfer', async () => {
    const goalId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({
            id: goalId,
            linkedAccountId: USD_SAVINGS,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
        );
        data.transactions.push(
          expense({ amount: 420 }),
          expense({ amount: 1075, date: '2026-06-14' }),
          expense({ amount: 300, date: '2026-06-15' }),
        );
      }),
      async (server) => {
        const applied = await server.api(`/api/goals/${goalId}/round-up`, {
          method: 'POST',
          body: {},
        });
        assert.equal(applied.status, 201);
        assert.equal(applied.body.date, '2026-06-15');
        assert.equal(applied.body.note, 'round-up');
        assert.equal(applied.body.amount, 105);

        const saved = await server.api(`/api/goals/${goalId}`);
        assert.equal(saved.body.saved, 105);
        const empty = await server.api(`/api/goals/${goalId}/round-up`);
        assert.equal(empty.body.amount, 0);
        assert.equal(empty.body.since, '2026-06-15');

        const sameDayExpense = await server.api('/api/transactions', {
          method: 'POST',
          body: {
            date: '2026-06-15',
            kind: 'expense',
            amount: 500,
            accountId: USD_CHECKING,
            categoryId: GROCERIES.id,
            payee: 'Later purchase',
          },
        });
        assert.equal(sameDayExpense.status, 201);
        const afterSameDayExpense = await server.api(
          `/api/goals/${goalId}/round-up`,
        );
        assert.equal(afterSameDayExpense.body.amount, 0);
        const appliedAgain = await server.api(`/api/goals/${goalId}/round-up`, {
          method: 'POST',
          body: {},
        });
        assert.equal(appliedAgain.status, 409);

        const createdGoal = await createGoal(server, {
          linkedAccountId: USD_SAVINGS,
          roundUpStep: 100,
          roundUpAccountId: USD_CHECKING,
        });
        const transferResult = await server.api(
          `/api/goals/${createdGoal.id}/round-up`,
          {
            method: 'POST',
            body: { transferFromAccountId: USD_CHECKING },
          },
        );
        assert.equal(transferResult.status, 201);
        const transferExport = await server.api('/api/export');
        const linked = transferExport.body.data.transactions.find(
          (transaction) => transaction.id === transferResult.body.transactionId,
        );
        assert.equal(linked.accountId, USD_CHECKING);
        assert.equal(linked.toAccountId, USD_SAVINGS);
        assert.equal(linked.amount, 105);
        assert.equal(linked.toAmount, 105);
      },
    );
  });

  it('validates round-up dates, zero totals, unavailable goals and reserved notes', async () => {
    const enabledId = nextId();
    const markedId = nextId();
    const emptyId = nextId();
    const disabledId = nextId();
    const archivedId = nextId();
    await withServer(
      baseStore((data) => {
        data.goals.push(
          goal({
            id: enabledId,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
          goal({
            id: markedId,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
          goal({
            id: emptyId,
            roundUpStep: 100,
            roundUpAccountId: USD_SAVINGS,
          }),
          goal({ id: disabledId }),
          goal({
            id: archivedId,
            archived: true,
            roundUpStep: 100,
            roundUpAccountId: USD_CHECKING,
          }),
        );
        data.contributions.push(
          contribution({
            goalId: markedId,
            note: 'round-up',
            date: '2026-06-10',
          }),
        );
        data.transactions.push(expense({ amount: 420 }));
      }),
      async (server) => {
        const future = await server.api(`/api/goals/${enabledId}/round-up`, {
          method: 'POST',
          body: { date: '2026-06-16' },
        });
        assert.equal(future.status, 400);
        assert.ok(detailFields(future).includes('date'));
        const earlier = await server.api(`/api/goals/${markedId}/round-up`, {
          method: 'POST',
          body: { date: '2026-06-09' },
        });
        assert.equal(earlier.status, 400);
        assert.ok(detailFields(earlier).includes('date'));

        const zero = await server.api(`/api/goals/${emptyId}/round-up`, {
          method: 'POST',
          body: {},
        });
        assert.equal(zero.status, 409);
        assert.equal(zero.body.error.code, 'IN_USE');

        for (const method of ['GET', 'POST']) {
          const unavailable = await server.api(
            `/api/goals/${disabledId}/round-up`,
            {
              method,
              body: method === 'POST' ? {} : undefined,
            },
          );
          assert.equal(unavailable.status, 409);
          assert.equal(unavailable.body.error.code, 'IN_USE');
        }
        const archived = await server.api(`/api/goals/${archivedId}/round-up`, {
          method: 'POST',
          body: {},
        });
        assert.equal(archived.status, 409);
        assert.equal(archived.body.error.code, 'IN_USE');

        for (const method of ['GET', 'POST']) {
          const missing = await server.api(
            `/api/goals/${UNKNOWN_ID}/round-up`,
            {
              method,
              body: method === 'POST' ? {} : undefined,
            },
          );
          assert.equal(missing.status, 404);
          assert.equal(missing.body.error.code, 'NOT_FOUND');
        }

        const collision = await server.api(
          `/api/goals/${enabledId}/contributions`,
          {
            method: 'POST',
            body: { date: '2026-06-15', amount: 100, note: 'round-up' },
          },
        );
        assert.equal(collision.status, 400);
        assert.deepEqual(detailFields(collision), ['note']);
      },
    );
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

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { addDays, today } from '../../server/domain/dates.js';
import {
  computeNextDue,
  expand,
  monthlyEquivalent,
  toTransaction,
} from '../../server/domain/recurring.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TODAY = today(NOW());
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

const USD_CHECKING = '11111111-1111-4111-8111-111111111111';
const USD_SAVINGS = '22222222-2222-4222-8222-222222222222';
const BRL_CHECKING = '33333333-3333-4333-8333-333333333333';
const USD_INVESTMENT = '44444444-4444-4444-8444-444444444444';
const RULE_ID = '66666666-6666-4666-8666-666666666661';
const OTHER_RULE_ID = '66666666-6666-4666-8666-666666666662';
const THIRD_RULE_ID = '66666666-6666-4666-8666-666666666663';
const TRANSACTION_ID = '55555555-5555-4555-8555-555555555551';
const ALLOCATION_ID = '77777777-7777-4777-8777-777777777771';
const ALLOCATION_ID_2 = '77777777-7777-4777-8777-777777777772';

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
    initialBalance: 100000,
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
    account({
      id: BRL_CHECKING,
      name: 'BRL Checking',
      currency: 'BRL',
      initialBalance: 0,
    }),
  );
  mutator(data);
  return data;
}

function recurring(overrides = {}) {
  return {
    id: RULE_ID,
    type: 'bill',
    name: 'Rent',
    amount: 100000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-01',
    dayOfMonth: 1,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: true,
    notifyDaysBefore: 3,
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: RENT.id,
    payee: 'Landlord',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-01', amount: 100000 }],
    nextDue: addDays(TODAY, 5),
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function seededTransaction(overrides = {}) {
  return {
    id: TRANSACTION_ID,
    date: addDays(TODAY, -1),
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: USD_CHECKING,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: RENT.id,
    payee: 'Landlord',
    note: null,
    status: 'cleared',
    recurringId: RULE_ID,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function schedule(overrides = {}) {
  return {
    frequency: 'monthly',
    startDate: '2026-01-31',
    dayOfMonth: 31,
    secondDayOfMonth: null,
    amount: 120000,
    ...overrides,
  };
}

function occurrences(rule, count) {
  const dates = [];
  let after = addDays(rule.startDate, -1);
  for (let index = 0; index < count; index += 1) {
    const date = computeNextDue(rule, after);
    dates.push(date);
    after = date;
  }
  return dates;
}

function billBody(overrides = {}) {
  return {
    type: 'bill',
    name: 'Rent',
    amount: 100000,
    frequency: 'monthly',
    startDate: TODAY,
    dayOfMonth: Number(TODAY.slice(8)),
    accountId: USD_CHECKING,
    categoryId: RENT.id,
    payee: 'Landlord',
    ...overrides,
  };
}

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    return await run(server);
  } finally {
    await server.close();
  }
}

describe('recurring schedule computation', () => {
  it('keeps a once rule on its start date', () => {
    const rule = schedule({ frequency: 'once', startDate: '2026-03-10' });
    assert.equal(computeNextDue(rule, '2026-01-01'), '2026-03-10');
    assert.equal(computeNextDue(rule, '2026-03-10'), '2026-03-10');
  });

  it('advances weekly rules by seven days', () => {
    const rule = schedule({ frequency: 'weekly', startDate: '2026-01-01' });
    assert.equal(computeNextDue(rule, '2026-01-01'), '2026-01-08');
    assert.equal(computeNextDue(rule, '2026-01-10'), '2026-01-15');
  });

  it('advances biweekly rules by fourteen days', () => {
    const rule = schedule({ frequency: 'biweekly', startDate: '2026-01-01' });
    assert.equal(computeNextDue(rule, '2026-01-01'), '2026-01-15');
    assert.equal(computeNextDue(rule, '2026-01-15'), '2026-01-29');
  });

  it('clamps a monthly rule on the 31st to short month ends', () => {
    const rule = schedule({ startDate: '2026-01-31' });
    assert.equal(computeNextDue(rule, '2026-01-31'), '2026-02-28');
    assert.equal(computeNextDue(rule, '2026-02-28'), '2026-03-31');
    assert.equal(computeNextDue(rule, '2026-03-31'), '2026-04-30');
  });

  it('uses the leap day for a monthly rule on the 31st', () => {
    const rule = schedule({ startDate: '2024-01-31' });
    assert.equal(computeNextDue(rule, '2024-01-31'), '2024-02-29');
  });

  it('lists both semimonthly days for [1, 15] over three months', () => {
    const rule = schedule({
      frequency: 'semimonthly',
      startDate: '2026-01-01',
      dayOfMonth: 1,
      secondDayOfMonth: 15,
    });
    assert.deepEqual(occurrences(rule, 6), [
      '2026-01-01',
      '2026-01-15',
      '2026-02-01',
      '2026-02-15',
      '2026-03-01',
      '2026-03-15',
    ]);
  });

  it('clamps the second semimonthly day for [15, 31]', () => {
    const rule = schedule({
      frequency: 'semimonthly',
      startDate: '2026-01-15',
      dayOfMonth: 15,
      secondDayOfMonth: 31,
    });
    assert.deepEqual(occurrences(rule, 6), [
      '2026-01-15',
      '2026-01-31',
      '2026-02-15',
      '2026-02-28',
      '2026-03-15',
      '2026-03-31',
    ]);
  });

  it('advances quarterly rules by three months', () => {
    const rule = schedule({ frequency: 'quarterly', startDate: '2026-01-31' });
    assert.equal(computeNextDue(rule, '2026-01-31'), '2026-04-30');
    assert.equal(computeNextDue(rule, '2026-04-30'), '2026-07-31');
  });

  it('advances yearly rules by twelve months and clamps Feb 29', () => {
    const rule = schedule({
      frequency: 'yearly',
      startDate: '2024-02-29',
      dayOfMonth: 29,
    });
    assert.equal(computeNextDue(rule, '2024-02-29'), '2025-02-28');
    assert.equal(computeNextDue(rule, '2025-02-28'), '2026-02-28');
  });

  it('expands the occurrences of a rule inside a window', () => {
    const rule = schedule({
      startDate: '2026-01-15',
      dayOfMonth: 15,
      nextDue: '2026-06-15',
      active: true,
    });
    assert.deepEqual(expand(rule, { from: '2026-06-10', to: '2026-08-01' }), [
      '2026-06-15',
      '2026-07-15',
    ]);
  });

  it('expands an inactive rule to nothing', () => {
    const rule = schedule({ nextDue: '2026-06-15', active: false });
    assert.deepEqual(
      expand(rule, { from: '2026-06-01', to: '2026-07-01' }),
      [],
    );
  });
});

describe('recurring transaction projection', () => {
  it('projects a transfer with both currency legs', () => {
    const rule = recurring({
      type: 'transfer',
      categoryId: null,
      toAccountId: BRL_CHECKING,
      toCurrency: 'BRL',
      toAmount: 54000,
    });
    const transaction = toTransaction(rule, '2026-06-15');
    assert.equal(transaction.kind, 'transfer');
    assert.equal(transaction.currency, 'USD');
    assert.equal(transaction.toCurrency, 'BRL');
    assert.equal(transaction.toAmount, 54000);
    assert.equal(transaction.categoryId, null);
    assert.equal(transaction.recurringId, RULE_ID);
    assert.equal(transaction.status, 'cleared');
  });

  it('projects a variable bill as a pending expense', () => {
    const rule = recurring({ variable: true });
    const transaction = toTransaction(rule, '2026-06-15');
    assert.equal(transaction.kind, 'expense');
    assert.equal(transaction.status, 'pending');
    assert.equal(transaction.toAccountId, null);
  });
});

describe('monthly equivalent', () => {
  it('divides a yearly amount by twelve', () => {
    assert.equal(
      monthlyEquivalent(schedule({ frequency: 'yearly', amount: 120000 })),
      10000,
    );
  });

  it('multiplies a weekly amount by 4.345 and rounds', () => {
    assert.equal(
      monthlyEquivalent(schedule({ frequency: 'weekly', amount: 1000 })),
      4345,
    );
    assert.equal(
      monthlyEquivalent(schedule({ frequency: 'weekly', amount: 999 })),
      4341,
    );
  });

  it('uses the documented factors for the other frequencies', () => {
    assert.equal(
      monthlyEquivalent(schedule({ frequency: 'biweekly', amount: 1000 })),
      2175,
    );
    assert.equal(
      monthlyEquivalent(schedule({ frequency: 'semimonthly', amount: 1000 })),
      2000,
    );
    assert.equal(
      monthlyEquivalent(schedule({ frequency: 'monthly', amount: 1000 })),
      1000,
    );
    assert.equal(
      monthlyEquivalent(schedule({ frequency: 'quarterly', amount: 1000 })),
      333,
    );
    assert.equal(
      monthlyEquivalent(schedule({ frequency: 'quarterly', amount: 1001 })),
      334,
    );
  });
});

describe('recurring API reads', () => {
  it('lists rules, filters by type and active, and returns one by id', async () => {
    await withServer(
      baseStore((data) => {
        data.recurring.push(recurring());
        data.recurring.push(
          recurring({
            id: OTHER_RULE_ID,
            type: 'income',
            name: 'Salary',
            categoryId: SALARY.id,
            active: false,
          }),
        );
      }),
      async (server) => {
        const all = await server.api('/api/recurring');
        assert.equal(all.status, 200);
        assert.equal(all.body.items.length, 2);

        const bills = await server.api('/api/recurring', {
          query: { type: 'bill' },
        });
        assert.equal(bills.body.items.length, 1);
        assert.equal(bills.body.items[0].id, RULE_ID);

        const inactive = await server.api('/api/recurring', {
          query: { active: 'false' },
        });
        assert.equal(inactive.body.items.length, 1);
        assert.equal(inactive.body.items[0].id, OTHER_RULE_ID);

        const one = await server.api(`/api/recurring/${RULE_ID}`);
        assert.equal(one.status, 200);
        assert.equal(one.body.name, 'Rent');

        const missing = await server.api(`/api/recurring/${THIRD_RULE_ID}`);
        assert.equal(missing.status, 404);
        assert.equal(missing.body.error.code, 'NOT_FOUND');
      },
    );
  });

  it('adds the monthly equivalent in the rule and base currencies', async () => {
    await withServer(
      baseStore((data) => {
        data.recurring.push(
          recurring({
            frequency: 'yearly',
            amount: 120000,
            amountHistory: [{ date: '2026-01-01', amount: 120000 }],
          }),
        );
        data.recurring.push(
          recurring({
            id: OTHER_RULE_ID,
            name: 'Internet',
            currency: 'BRL',
            accountId: BRL_CHECKING,
            amount: 54000,
            amountHistory: [{ date: '2026-01-01', amount: 54000 }],
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/recurring');
        assert.equal(response.status, 200);
        const [yearly, brl] = response.body.items;
        assert.equal(yearly.monthlyEquivalent, 10000);
        assert.equal(yearly.monthlyEquivalentBase, 10000);
        assert.equal(brl.monthlyEquivalent, 54000);
        assert.equal(brl.monthlyEquivalentBase, 10000);
      },
    );
  });

  it('expands upcoming occurrences with days until and native currency', async () => {
    await withServer(
      baseStore((data) => {
        data.recurring.push(
          recurring({
            autoPost: false,
            startDate: TODAY,
            dayOfMonth: Number(TODAY.slice(8)),
            nextDue: TODAY,
          }),
        );
        data.recurring.push(
          recurring({
            id: OTHER_RULE_ID,
            name: 'Gym',
            frequency: 'monthly',
            startDate: addDays(TODAY, 5),
            dayOfMonth: Number(addDays(TODAY, 5).slice(8)),
            nextDue: addDays(TODAY, 5),
          }),
        );
        data.recurring.push(
          recurring({
            id: THIRD_RULE_ID,
            name: 'Insurance',
            startDate: addDays(TODAY, 30),
            nextDue: addDays(TODAY, 30),
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/recurring/upcoming', {
          query: { days: 14 },
        });
        assert.equal(response.status, 200);
        assert.deepEqual(
          response.body.items.map((item) => [item.name, item.daysUntil]),
          [
            ['Rent', 0],
            ['Gym', 5],
          ],
        );
        for (const item of response.body.items) {
          assert.equal(item.currency, 'USD');
          assert.equal(typeof item.amount, 'number');
        }

        const invalid = await server.api('/api/recurring/upcoming', {
          query: { days: 'soon' },
        });
        assert.equal(invalid.status, 400);
      },
    );
  });

  it('returns calendar occurrences and projected balances by day', async () => {
    await withServer(
      baseStore((data) => {
        data.recurring.push(
          recurring({
            name: 'Rent',
            nextDue: '2026-07-01',
            startDate: '2026-01-01',
            dayOfMonth: 1,
          }),
          recurring({
            id: OTHER_RULE_ID,
            type: 'income',
            name: 'Salary',
            amount: 50000,
            currency: 'USD',
            categoryId: SALARY.id,
            payee: 'Employer',
            startDate: '2026-01-05',
            dayOfMonth: 5,
            nextDue: '2026-07-05',
          }),
          recurring({
            id: THIRD_RULE_ID,
            name: 'Utilities',
            amount: 20000,
            startDate: '2026-01-20',
            dayOfMonth: 20,
            nextDue: '2026-07-20',
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/recurring/calendar', {
          query: { month: '2026-07' },
        });
        assert.equal(response.status, 200);
        assert.equal(response.body.month, '2026-07');
        assert.equal(response.body.currency, 'USD');
        assert.equal(response.body.days.length, 31);

        const day = (date) =>
          response.body.days.find((item) => item.date === date);
        assert.deepEqual(
          day('2026-07-01').items.map((item) => item.name),
          ['Rent'],
        );
        assert.deepEqual(
          day('2026-07-05').items.map((item) => item.name),
          ['Salary'],
        );
        assert.equal(day('2026-07-01').expectedBalance, 100000);
        assert.equal(day('2026-07-04').expectedBalance, 100000);
        assert.equal(day('2026-07-05').expectedBalance, 150000);
        assert.equal(day('2026-07-19').expectedBalance, 150000);
        assert.equal(day('2026-07-20').expectedBalance, 130000);
      },
    );
  });

  it('does not repeat posted occurrences, but keeps matching pending ones unposted', async () => {
    await withServer(
      baseStore((data) => {
        const postedRule = recurring({
          nextDue: '2026-06-18',
          startDate: '2026-01-18',
          dayOfMonth: 18,
        });
        const pendingRule = recurring({
          id: OTHER_RULE_ID,
          name: 'Pending bill',
          nextDue: '2026-06-19',
          startDate: '2026-01-19',
          dayOfMonth: 19,
        });
        data.recurring.push(postedRule, pendingRule);
        data.transactions.push(
          seededTransaction({
            date: '2026-06-18',
            amount: 10000,
            recurringId: RULE_ID,
          }),
          seededTransaction({
            id: '55555555-5555-4555-8555-555555555552',
            date: '2026-06-19',
            amount: 10000,
            recurringId: OTHER_RULE_ID,
            status: 'pending',
          }),
        );
      }),
      async (server) => {
        const calendarResponse = await server.api('/api/recurring/calendar', {
          query: { month: '2026-06' },
        });
        const calendarItems = calendarResponse.body.days.flatMap(
          (day) => day.items,
        );
        assert.equal(
          calendarItems.some((item) => item.date === '2026-06-18'),
          false,
        );
        assert.equal(
          calendarItems.some((item) => item.date === '2026-06-19'),
          true,
        );

        const remindersResponse = await server.api('/api/recurring/reminders');
        assert.equal(
          remindersResponse.body.items.some((item) => item.ruleId === RULE_ID),
          false,
        );
        assert.equal(
          remindersResponse.body.items.some(
            (item) => item.ruleId === OTHER_RULE_ID,
          ),
          false,
        );
      },
    );
  });

  it('returns only reminders inside each active rule window', async () => {
    await withServer(
      baseStore((data) => {
        data.recurring.push(
          recurring({
            nextDue: addDays(TODAY, 4),
            notifyDaysBefore: 3,
          }),
          recurring({
            id: OTHER_RULE_ID,
            name: 'Reminder bill',
            nextDue: addDays(TODAY, 4),
            notifyDaysBefore: 5,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/recurring/reminders');
        assert.equal(response.status, 200);
        assert.deepEqual(
          response.body.items.map((item) => [item.ruleId, item.daysUntil]),
          [[OTHER_RULE_ID, 4]],
        );
      },
    );
  });

  it('rejects an invalid calendar month', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/recurring/calendar', {
        query: { month: '2026-13' },
      });
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(detailFields(response), ['month']);
    });
  });

  it('keeps liquid transfers neutral and excludes investment destinations', async () => {
    await withServer(
      baseStore((data) => {
        data.accounts.find((item) => item.id === USD_SAVINGS).initialBalance =
          0;
        data.accounts.push(
          account({
            id: USD_INVESTMENT,
            name: 'Brokerage',
            type: 'investment',
          }),
        );
        data.recurring.push(
          recurring({
            type: 'transfer',
            name: 'Savings transfer',
            categoryId: null,
            amount: 10000,
            toAmount: 10000,
            toAccountId: USD_SAVINGS,
            toCurrency: 'USD',
            nextDue: addDays(TODAY, 1),
          }),
          recurring({
            id: OTHER_RULE_ID,
            type: 'transfer',
            name: 'Investment transfer',
            categoryId: null,
            amount: 10000,
            toAmount: 10000,
            toAccountId: USD_INVESTMENT,
            toCurrency: 'USD',
            nextDue: addDays(TODAY, 2),
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/recurring/calendar', {
          query: { month: '2026-06' },
        });
        const day = (date) =>
          response.body.days.find((item) => item.date === date);
        assert.equal(day(addDays(TODAY, 1)).expectedBalance, 100000);
        assert.equal(day(addDays(TODAY, 2)).expectedBalance, 90000);
      },
    );
  });

  it('shows actual liquid balances without projected past occurrences', async () => {
    await withServer(
      baseStore((data) => {
        data.recurring.push(
          recurring({
            name: 'Past bill',
            amount: 50000,
            nextDue: '2026-06-10',
            startDate: '2026-01-10',
            dayOfMonth: 10,
          }),
        );
      }),
      async (server) => {
        const response = await server.api('/api/recurring/calendar', {
          query: { month: '2026-06' },
        });
        const pastDay = response.body.days.find(
          (item) => item.date === '2026-06-10',
        );
        assert.equal(pastDay.expectedBalance, 200000);
        assert.equal(pastDay.items.length, 1);
      },
    );
  });
});

describe('recurring API create and update', () => {
  it('creates a rule with the first next due from its start date', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody({ startDate: '2026-06-10', dayOfMonth: 10 }),
      });

      assert.equal(response.status, 201);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.nextDue, '2026-06-10');
      assert.equal(response.body.active, true);
      assert.equal(response.body.postedCount, 0);
      assert.equal(response.body.lastPostedDate, null);
      assert.deepEqual(response.body.amountHistory, [
        { date: '2026-06-10', amount: 100000 },
      ]);
    });
  });

  it('appends the previous amount to the history when the amount changes', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody(),
      });
      const response = await server.api(`/api/recurring/${created.body.id}`, {
        method: 'PUT',
        body: { amount: 120000 },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.amount, 120000);
      assert.equal(response.body.amountHistory.length, 2);
      assert.deepEqual(response.body.amountHistory[1], {
        date: TODAY,
        amount: 100000,
      });
    });
  });

  it('recomputes next due when the schedule changes', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody(),
      });
      const response = await server.api(`/api/recurring/${created.body.id}`, {
        method: 'PUT',
        body: { frequency: 'monthly', dayOfMonth: 20 },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.dayOfMonth, 20);
      assert.equal(response.body.nextDue, '2026-06-20');
    });
  });

  it('rejects unknown server-managed fields on create', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/recurring', {
        method: 'POST',
        body: { ...billBody(), nextDue: '2026-01-01' },
      });
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(detailFields(response), ['nextDue']);
    });
  });

  it('rejects percent allocations that exceed 100 in total', async () => {
    await withServer(baseStore(), async (server) => {
      const response = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody({
          type: 'income',
          categoryId: SALARY.id,
          allocations: [
            {
              id: ALLOCATION_ID,
              label: 'Savings',
              mode: 'percent',
              value: 60,
              goalId: null,
            },
            {
              id: ALLOCATION_ID_2,
              label: 'Investing',
              mode: 'percent',
              value: 60,
              goalId: null,
            },
          ],
        }),
      });

      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(detailFields(response), ['allocations']);
    });
  });
});

describe('recurring API posting', () => {
  it('posts one transaction and advances the rule', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody(),
      });
      const response = await server.api(
        `/api/recurring/${created.body.id}/post`,
        { method: 'POST' },
      );

      assert.equal(response.status, 200);
      assert.equal(response.body.recurringId, created.body.id);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.accountId, USD_CHECKING);
      assert.equal(response.body.kind, 'expense');

      const rule = await server.api(`/api/recurring/${created.body.id}`);
      assert.equal(rule.body.postedCount, 1);
      assert.equal(rule.body.lastPostedDate, TODAY);
      assert.ok(rule.body.nextDue > TODAY);

      const transactions = await server.api('/api/transactions', {
        query: { recurringId: created.body.id },
      });
      assert.equal(transactions.body.total, 1);
    });
  });

  it('posts a variable bill as pending with a body amount', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody({ variable: true }),
      });
      const response = await server.api(
        `/api/recurring/${created.body.id}/post`,
        { method: 'POST', body: { amount: 12345 } },
      );

      assert.equal(response.status, 200);
      assert.equal(response.body.status, 'pending');
      assert.equal(response.body.amount, 12345);
    });
  });

  it('rejects an amount for a fixed rule', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody(),
      });
      const response = await server.api(
        `/api/recurring/${created.body.id}/post`,
        { method: 'POST', body: { amount: 12345 } },
      );
      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['amount']);
    });
  });

  it('posts a transfer between its two accounts', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: {
          type: 'transfer',
          name: 'Savings move',
          amount: 40000,
          frequency: 'monthly',
          startDate: TODAY,
          dayOfMonth: Number(TODAY.slice(8)),
          accountId: USD_CHECKING,
          toAccountId: USD_SAVINGS,
          payee: 'Savings transfer',
        },
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.toCurrency, 'USD');
      assert.equal(created.body.toAmount, 40000);

      const response = await server.api(
        `/api/recurring/${created.body.id}/post`,
        { method: 'POST' },
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.kind, 'transfer');
      assert.equal(response.body.toAccountId, USD_SAVINGS);
      assert.equal(response.body.toCurrency, 'USD');
      assert.equal(response.body.toAmount, 40000);
    });
  });

  it('requires a destination amount for a cross-currency transfer rule', async () => {
    await withServer(baseStore(), async (server) => {
      const body = {
        type: 'transfer',
        name: 'FX move',
        amount: 10000,
        frequency: 'monthly',
        startDate: TODAY,
        dayOfMonth: Number(TODAY.slice(8)),
        accountId: USD_CHECKING,
        toAccountId: BRL_CHECKING,
        payee: 'FX transfer',
      };

      const rejected = await server.api('/api/recurring', {
        method: 'POST',
        body,
      });
      assert.equal(rejected.status, 400);
      assert.deepEqual(detailFields(rejected), ['toAmount']);

      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: { ...body, toAmount: 54000 },
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.currency, 'USD');
      assert.equal(created.body.toCurrency, 'BRL');
      assert.equal(created.body.toAmount, 54000);

      const posted = await server.api(
        `/api/recurring/${created.body.id}/post`,
        { method: 'POST' },
      );
      assert.equal(posted.body.currency, 'USD');
      assert.equal(posted.body.toCurrency, 'BRL');
      assert.equal(posted.body.toAmount, 54000);
    });
  });

  it('overrides both legs of a variable same-currency transfer', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: {
          type: 'transfer',
          name: 'Savings move',
          amount: 40000,
          variable: true,
          frequency: 'monthly',
          startDate: TODAY,
          dayOfMonth: Number(TODAY.slice(8)),
          accountId: USD_CHECKING,
          toAccountId: USD_SAVINGS,
          payee: 'Savings transfer',
        },
      });
      assert.equal(created.status, 201);

      const response = await server.api(
        `/api/recurring/${created.body.id}/post`,
        { method: 'POST', body: { amount: 55000 } },
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.amount, 55000);
      assert.equal(response.body.toAmount, 55000);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.toCurrency, 'USD');
    });
  });

  it('posts both explicit legs of a variable cross-currency transfer override', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: {
          type: 'transfer',
          name: 'FX move',
          amount: 10000,
          variable: true,
          frequency: 'monthly',
          startDate: TODAY,
          dayOfMonth: Number(TODAY.slice(8)),
          accountId: USD_CHECKING,
          toAccountId: BRL_CHECKING,
          toAmount: 54000,
          payee: 'FX transfer',
        },
      });
      assert.equal(created.status, 201);

      const rejected = await server.api(
        `/api/recurring/${created.body.id}/post`,
        { method: 'POST', body: { amount: 20000 } },
      );
      assert.equal(rejected.status, 400);
      assert.deepEqual(detailFields(rejected), ['toAmount']);

      const posted = await server.api(
        `/api/recurring/${created.body.id}/post`,
        { method: 'POST', body: { amount: 20000, toAmount: 108000 } },
      );
      assert.equal(posted.status, 200);
      assert.equal(posted.body.amount, 20000);
      assert.equal(posted.body.currency, 'USD');
      assert.equal(posted.body.toAmount, 108000);
      assert.equal(posted.body.toCurrency, 'BRL');
    });
  });

  it('posts every due occurrence once and is idempotent the same day', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody({
          frequency: 'weekly',
          startDate: addDays(TODAY, -14),
          dayOfMonth: Number(addDays(TODAY, -14).slice(8)),
        }),
      });
      assert.equal(created.body.nextDue, addDays(TODAY, -14));

      const first = await server.api('/api/recurring/post-due', {
        method: 'POST',
      });
      assert.equal(first.status, 200);
      assert.equal(first.body.posted, 3);

      const second = await server.api('/api/recurring/post-due', {
        method: 'POST',
      });
      assert.equal(second.body.posted, 0);

      const transactions = await server.api('/api/transactions', {
        query: { recurringId: created.body.id },
      });
      assert.equal(transactions.body.total, 3);
    });
  });

  it('caps a rule at 60 occurrences and deactivates it', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody({
          frequency: 'weekly',
          startDate: addDays(TODAY, -420),
          dayOfMonth: Number(addDays(TODAY, -420).slice(8)),
        }),
      });

      const response = await server.api('/api/recurring/post-due', {
        method: 'POST',
      });
      assert.equal(response.body.posted, 60);

      const rule = await server.api(`/api/recurring/${created.body.id}`);
      assert.equal(rule.body.active, false);
      assert.equal(rule.body.postedCount, 60);
    });
  });

  it('deactivates a rule whose next due passes its end date', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody({
          frequency: 'weekly',
          startDate: TODAY,
          endDate: TODAY,
        }),
      });
      assert.equal(created.body.active, true);

      await server.api(`/api/recurring/${created.body.id}/post`, {
        method: 'POST',
      });
      const rule = await server.api(`/api/recurring/${created.body.id}`);
      assert.equal(rule.body.active, false);
    });
  });

  it('deactivates a once rule after posting it', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody({ frequency: 'once', startDate: TODAY }),
      });
      assert.equal(created.body.nextDue, TODAY);

      await server.api(`/api/recurring/${created.body.id}/post`, {
        method: 'POST',
      });
      const rule = await server.api(`/api/recurring/${created.body.id}`);
      assert.equal(rule.body.active, false);
      assert.equal(rule.body.postedCount, 1);
    });
  });

  it('skips the next occurrence without posting a transaction', async () => {
    await withServer(baseStore(), async (server) => {
      const created = await server.api('/api/recurring', {
        method: 'POST',
        body: billBody({ frequency: 'weekly', startDate: TODAY }),
      });
      const skipped = await server.api(
        `/api/recurring/${created.body.id}/skip`,
        { method: 'POST' },
      );

      assert.equal(skipped.status, 200);
      assert.equal(skipped.body.nextDue, addDays(created.body.nextDue, 7));
      assert.equal(skipped.body.postedCount, 0);

      const transactions = await server.api('/api/transactions', {
        query: { recurringId: created.body.id },
      });
      assert.equal(transactions.body.total, 0);
    });
  });
});

describe('recurring API delete and persistence', () => {
  it('deletes a rule and clears it from its transactions', async () => {
    await withServer(
      baseStore((data) => {
        data.recurring.push(recurring());
        data.transactions.push(seededTransaction());
      }),
      async (server) => {
        const response = await server.api(`/api/recurring/${RULE_ID}`, {
          method: 'DELETE',
        });
        assert.equal(response.status, 204);

        const missing = await server.api(`/api/recurring/${RULE_ID}`);
        assert.equal(missing.status, 404);

        const transaction = await server.api(
          `/api/transactions/${TRANSACTION_ID}`,
        );
        assert.equal(transaction.body.recurringId, null);
      },
    );
  });

  it('reopens with the state committed by a post', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-recurring-'));
    try {
      let expected;
      const server = await startTestServer({ dataDir, now: NOW });
      try {
        const created = await server.api('/api/recurring', {
          method: 'POST',
          body: billBody(),
        });
        await server.api(`/api/recurring/${created.body.id}/post`, {
          method: 'POST',
        });
        expected = (await server.api('/api/export')).body.data;
      } finally {
        await server.close();
      }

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

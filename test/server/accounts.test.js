import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { accountBalances, netWorthParts } from '../../server/domain/ledger.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

const CHECKING_ID = '11111111-1111-4111-8111-111111111111';
const SAVINGS_ID = '22222222-2222-4222-8222-222222222222';
const CREDIT_ID = '33333333-3333-4333-8333-333333333333';
const INVESTMENT_ID = '44444444-4444-4444-8444-444444444444';
const TRANSACTION_ID = '55555555-5555-4555-8555-555555555551';
const SECOND_TRANSACTION_ID = '55555555-5555-4555-8555-555555555552';
const THIRD_TRANSACTION_ID = '55555555-5555-4555-8555-555555555553';
const RECURRING_ID = '66666666-6666-4666-8666-666666666666';
const HOLDING_ID = '77777777-7777-4777-8777-777777777777';
const ACTIVITY_ID = '88888888-8888-4888-8888-888888888888';
const GOAL_ID = '99999999-9999-4999-8999-999999999999';
const UNKNOWN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function storeWith(mutator) {
  const data = createEmptyStore();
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

function account(overrides = {}) {
  return {
    id: CHECKING_ID,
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

function creditAccount(overrides = {}) {
  return account({
    id: CREDIT_ID,
    name: 'Rewards Card',
    type: 'credit',
    creditLimit: 90000,
    statementDay: 5,
    dueDay: 25,
    minPaymentRate: 0.02,
    minPaymentFloor: 2500,
    apr: 21.99,
    ...overrides,
  });
}

function categoryOf(data, kind) {
  return data.categories.find((category) => category.kind === kind).id;
}

function transactionFor(data, overrides = {}) {
  return {
    id: TRANSACTION_ID,
    date: '2026-06-01',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: CHECKING_ID,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: categoryOf(data, 'expense'),
    payee: 'Corner Store',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function recurringFor(data, overrides = {}) {
  return {
    id: RECURRING_ID,
    type: 'bill',
    name: 'Rent',
    amount: 165000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-01',
    dayOfMonth: 1,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: true,
    notifyDaysBefore: 3,
    accountId: CHECKING_ID,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: categoryOf(data, 'expense'),
    payee: 'Landlord',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-01', amount: 165000 }],
    nextDue: '2026-07-01',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function holdingFor(overrides = {}) {
  return {
    id: HOLDING_ID,
    accountId: INVESTMENT_ID,
    currency: 'USD',
    symbol: 'AAPL',
    name: 'Arcadia Computing',
    assetClass: 'stock',
    quantity: '2',
    avgCost: 9000,
    since: '2026-01-01',
    note: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function priceEntry() {
  return {
    currency: 'USD',
    price: 10000,
    updatedAt: TIMESTAMP,
    source: 'manual',
    history: [{ date: '2026-01-01', price: 10000 }],
  };
}

function activityFor(overrides = {}) {
  return {
    id: ACTIVITY_ID,
    holdingId: HOLDING_ID,
    accountId: INVESTMENT_ID,
    date: '2026-05-01',
    type: 'buy',
    currency: 'USD',
    quantity: '1',
    price: 10000,
    fee: 0,
    amount: 10000,
    realizedGain: null,
    note: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function goalFor(overrides = {}) {
  return {
    id: GOAL_ID,
    name: 'Summer trip',
    targetAmount: 450000,
    currency: 'USD',
    targetDate: null,
    linkedAccountId: CHECKING_ID,
    color: '#3b82c4',
    icon: 'plane',
    archived: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

describe('ledger domain', () => {
  it('applies posted records up to a date and skips pending ones', () => {
    const store = storeWith((data) => {
      data.accounts.push(account({ id: CHECKING_ID, initialBalance: 10000 }));
      data.accounts.push(
        account({ id: INVESTMENT_ID, type: 'investment', initialBalance: 0 }),
      );
      data.transactions.push(
        transactionFor(data, { date: '2026-06-01', amount: 1000 }),
      );
      data.transactions.push(
        transactionFor(data, {
          id: SECOND_TRANSACTION_ID,
          date: '2026-06-10',
          kind: 'income',
          amount: 500,
          categoryId: categoryOf(data, 'income'),
        }),
      );
      data.transactions.push(
        transactionFor(data, {
          id: THIRD_TRANSACTION_ID,
          date: '2026-06-05',
          kind: 'income',
          amount: 9999,
          categoryId: categoryOf(data, 'income'),
          status: 'pending',
        }),
      );
      data.activities.push(
        activityFor({
          accountId: INVESTMENT_ID,
          date: '2026-06-08',
          amount: 300,
          price: 300,
        }),
      );
    });

    const upTo = accountBalances(store, { upTo: '2026-06-05' });
    assert.equal(upTo[CHECKING_ID], 9000);
    assert.equal(upTo[INVESTMENT_ID], 0);

    const all = accountBalances(store);
    assert.equal(all[CHECKING_ID], 9500);
    assert.equal(all[INVESTMENT_ID], -300);
  });

  it('splits assets, liabilities and per-currency net worth', () => {
    const store = storeWith((data) => {
      data.accounts.push(account({ id: CHECKING_ID, initialBalance: 10000 }));
      data.accounts.push(creditAccount({ initialBalance: -2000 }));
      data.accounts.push(
        account({
          id: SAVINGS_ID,
          type: 'savings',
          currency: 'BRL',
          initialBalance: 5400,
        }),
      );
    });
    const balances = {
      [CHECKING_ID]: 10000,
      [CREDIT_ID]: -2000,
      [SAVINGS_ID]: 5400,
    };

    const parts = netWorthParts(
      store,
      balances,
      { [CHECKING_ID]: 500 },
      store.settings,
    );

    assert.deepEqual(parts, {
      assets: 11500,
      liabilities: 2000,
      netWorth: 9500,
      byCurrency: {
        USD: { assets: 10500, liabilities: 2000, netWorth: 8500 },
        BRL: { assets: 5400, liabilities: 0, netWorth: 5400 },
      },
    });
  });
});

describe('accounts API', () => {
  let server;
  let checkingId;

  before(async () => {
    server = await startTestServer({ now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('creates a checking account in the base currency', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: { name: 'Main checking', type: 'checking', initialBalance: 125000 },
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.currency, 'USD');
    assert.equal(response.body.balance, 125000);
    assert.equal(response.body.balanceBase, 125000);
    assert.equal(response.body.archived, false);
    checkingId = response.body.id;
  });

  it('lists the created account with the same balance', async () => {
    const response = await server.api('/api/accounts');

    assert.equal(response.status, 200);
    const item = response.body.items.find((entry) => entry.id === checkingId);
    assert.equal(item.balance, 125000);
    assert.deepEqual(item.references, {
      transactions: 0,
      recurring: 0,
      holdings: 0,
      goals: 0,
      debtGoals: 0,
    });
  });

  it('creates an account in a foreign currency', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'BRL checking',
        type: 'checking',
        currency: 'BRL',
        initialBalance: 54000,
      },
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.currency, 'BRL');

    const list = await server.api('/api/accounts');
    const item = list.body.items.find((entry) => entry.id === response.body.id);
    assert.equal(item.currency, 'BRL');
    assert.equal(item.balance, 54000);
  });

  it('rejects an unsupported currency', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: { name: 'Euro', type: 'checking', currency: 'EUR' },
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(detailFields(response), ['currency']);
  });

  it('rejects a credit account without a limit', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: { name: 'Card', type: 'credit', statementDay: 5, dueDay: 25 },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['creditLimit']);
  });

  it('rejects a statement day of 0', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'Card',
        type: 'credit',
        creditLimit: 100000,
        statementDay: 0,
        dueDay: 25,
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['statementDay']);
  });

  it('rejects a statement day of 29', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'Card',
        type: 'credit',
        creditLimit: 100000,
        statementDay: 29,
        dueDay: 25,
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['statementDay']);
  });

  it('rejects a due day of 29', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'Card',
        type: 'credit',
        creditLimit: 100000,
        statementDay: 5,
        dueDay: 29,
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['dueDay']);
  });

  it('rejects a minimum payment rate above 1', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'Card',
        type: 'credit',
        creditLimit: 100000,
        statementDay: 5,
        dueDay: 25,
        minPaymentRate: 1.5,
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['minPaymentRate']);
  });

  it('rejects a minimum payment rate below 0', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'Card',
        type: 'credit',
        creditLimit: 100000,
        statementDay: 5,
        dueDay: 25,
        minPaymentRate: -0.1,
      },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['minPaymentRate']);
  });

  it('reports credit metrics for a card', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'Rewards Card',
        type: 'credit',
        initialBalance: -128400,
        creditLimit: 900000,
        statementDay: 5,
        dueDay: 25,
      },
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.balance, -128400);
    assert.equal(response.body.owed, 128400);
    assert.equal(response.body.available, 900000 - 128400);
    assert.equal(response.body.utilization, 0.1427);
    assert.equal(response.body.minPaymentRate, 0.02);
    assert.equal(response.body.minPaymentFloor, 2500);
  });

  it('reports investment cash and no holdings value', async () => {
    const response = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'Brokerage',
        type: 'investment',
        initialBalance: 35000,
      },
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.cash, 35000);
    assert.equal(response.body.cashBase, 35000);
    assert.equal(response.body.holdingsValue, 0);
  });

  it('answers 404 for an unknown account', async () => {
    const response = await server.api(`/api/accounts/${UNKNOWN_ID}`);

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
  });
});

describe('account balance directions', () => {
  it('moves balances for income, expense and transfer', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(account({ id: CHECKING_ID, initialBalance: 100000 }));
      data.accounts.push(
        account({
          id: SAVINGS_ID,
          name: 'Savings',
          type: 'savings',
          initialBalance: 50000,
        }),
      );
      data.transactions.push(
        transactionFor(data, {
          kind: 'income',
          amount: 20000,
          categoryId: categoryOf(data, 'income'),
        }),
      );
      data.transactions.push(
        transactionFor(data, {
          id: SECOND_TRANSACTION_ID,
          kind: 'expense',
          amount: 5000,
        }),
      );
      data.transactions.push(
        transactionFor(data, {
          id: THIRD_TRANSACTION_ID,
          kind: 'transfer',
          amount: 10000,
          toAccountId: SAVINGS_ID,
          toAmount: 10000,
          toCurrency: 'USD',
          categoryId: null,
        }),
      );
    });

    await withServer(dataset, async (server) => {
      const list = await server.api('/api/accounts');
      const checking = list.body.items.find((item) => item.id === CHECKING_ID);
      const savings = list.body.items.find((item) => item.id === SAVINGS_ID);

      assert.equal(checking.balance, 105000);
      assert.equal(savings.balance, 60000);
    });
  });

  it('ignores a pending transaction', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(account({ initialBalance: 100000 }));
      data.transactions.push(
        transactionFor(data, {
          kind: 'income',
          amount: 99999,
          categoryId: categoryOf(data, 'income'),
          status: 'pending',
        }),
      );
    });

    await withServer(dataset, async (server) => {
      const list = await server.api('/api/accounts');
      assert.equal(list.body.items[0].balance, 100000);
    });
  });

  it('credits the destination toAmount on a cross-currency transfer', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(account({ id: CHECKING_ID, initialBalance: 100000 }));
      data.accounts.push(
        account({
          id: SAVINGS_ID,
          name: 'BRL savings',
          type: 'savings',
          currency: 'BRL',
          initialBalance: 0,
        }),
      );
      data.transactions.push(
        transactionFor(data, {
          kind: 'transfer',
          amount: 10000,
          toAccountId: SAVINGS_ID,
          toAmount: 54000,
          toCurrency: 'BRL',
          categoryId: null,
        }),
      );
    });

    await withServer(dataset, async (server) => {
      const list = await server.api('/api/accounts');
      const checking = list.body.items.find((item) => item.id === CHECKING_ID);
      const savings = list.body.items.find((item) => item.id === SAVINGS_ID);

      assert.equal(checking.balance, 90000);
      assert.equal(savings.balance, 54000);
    });
  });
});

describe('account currency conversion', () => {
  it('converts native balances to the base currency', async () => {
    const dataset = storeWith((data) => {
      data.settings.fxRates = { USD: 1, BRL: 5.4 };
      data.accounts.push(account({ id: CHECKING_ID, initialBalance: 10000 }));
      data.accounts.push(
        account({
          id: SAVINGS_ID,
          name: 'BRL savings',
          type: 'savings',
          currency: 'BRL',
          initialBalance: 54000,
        }),
      );
    });

    await withServer(dataset, async (server) => {
      const list = await server.api('/api/accounts');
      const usd = list.body.items.find((item) => item.id === CHECKING_ID);
      const brl = list.body.items.find((item) => item.id === SAVINGS_ID);

      assert.equal(brl.balanceBase, 10000);
      assert.equal(usd.balanceBase, usd.balance);
      assert.equal(usd.balanceBase, 10000);
    });
  });

  it('derives card metrics from charges and payments', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(account({ id: CHECKING_ID, initialBalance: 100000 }));
      data.accounts.push(creditAccount({ initialBalance: 0 }));
      data.transactions.push(
        transactionFor(data, { amount: 25000, accountId: CREDIT_ID }),
      );
      data.transactions.push(
        transactionFor(data, {
          id: SECOND_TRANSACTION_ID,
          kind: 'transfer',
          amount: 10000,
          toAccountId: CREDIT_ID,
          toAmount: 10000,
          toCurrency: 'USD',
          categoryId: null,
        }),
      );
    });

    await withServer(dataset, async (server) => {
      const list = await server.api('/api/accounts');
      const card = list.body.items.find((item) => item.id === CREDIT_ID);

      assert.equal(card.balance, -15000);
      assert.equal(card.owed, 15000);
      assert.equal(card.available, 75000);
      assert.equal(card.utilization, 0.1667);
    });
  });
});

describe('account references', () => {
  it('counts the entities pointing at each account', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(account({ id: CHECKING_ID }));
      data.accounts.push(
        account({ id: INVESTMENT_ID, name: 'Brokerage', type: 'investment' }),
      );
      data.transactions.push(transactionFor(data));
      data.recurring.push(recurringFor(data));
      data.goals.push(goalFor());
      data.holdings.push(holdingFor());
      data.prices.AAPL = priceEntry();
    });

    await withServer(dataset, async (server) => {
      const list = await server.api('/api/accounts');
      const checking = list.body.items.find((item) => item.id === CHECKING_ID);
      const investment = list.body.items.find(
        (item) => item.id === INVESTMENT_ID,
      );

      assert.deepEqual(checking.references, {
        transactions: 1,
        recurring: 1,
        holdings: 0,
        goals: 1,
        debtGoals: 0,
      });
      assert.deepEqual(investment.references, {
        transactions: 0,
        recurring: 0,
        holdings: 1,
        goals: 0,
        debtGoals: 0,
      });
    });
  });
});

describe('account updates', () => {
  let server;
  let accountId;

  before(async () => {
    server = await startTestServer({ now: NOW });
    const created = await server.api('/api/accounts', {
      method: 'POST',
      body: { name: 'Editable', type: 'checking', initialBalance: 1000 },
    });
    accountId = created.body.id;
  });

  after(async () => {
    await server.close();
  });

  it('renames and recolors an account', async () => {
    const response = await server.api(`/api/accounts/${accountId}`, {
      method: 'PUT',
      body: { name: 'Renamed', color: '#112233' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.name, 'Renamed');
    assert.equal(response.body.color, '#112233');
  });

  it('changes the currency of an unreferenced account', async () => {
    const response = await server.api(`/api/accounts/${accountId}`, {
      method: 'PUT',
      body: { currency: 'BRL' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.currency, 'BRL');

    const current = await server.api(`/api/accounts/${accountId}`);
    assert.equal(current.body.currency, 'BRL');
  });

  it('archives and unarchives an account', async () => {
    const archived = await server.api(`/api/accounts/${accountId}/archive`, {
      method: 'POST',
      body: { archived: true },
    });
    assert.equal(archived.status, 200);
    assert.equal(archived.body.archived, true);

    const hidden = await server.api('/api/accounts');
    assert.equal(
      hidden.body.items.some((item) => item.id === accountId),
      false,
    );

    const all = await server.api('/api/accounts', {
      query: { includeArchived: 1 },
    });
    assert.equal(
      all.body.items.some((item) => item.id === accountId),
      true,
    );

    const restored = await server.api(`/api/accounts/${accountId}/archive`, {
      method: 'POST',
      body: { archived: false },
    });
    assert.equal(restored.body.archived, false);

    const visible = await server.api('/api/accounts');
    assert.equal(
      visible.body.items.some((item) => item.id === accountId),
      true,
    );
  });

  it('drops the credit fields when the type changes away from credit', async () => {
    const created = await server.api('/api/accounts', {
      method: 'POST',
      body: {
        name: 'Card',
        type: 'credit',
        creditLimit: 100000,
        statementDay: 5,
        dueDay: 25,
      },
    });
    assert.equal(created.status, 201);

    const response = await server.api(`/api/accounts/${created.body.id}`, {
      method: 'PUT',
      body: { type: 'checking' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.type, 'checking');
    for (const field of [
      'creditLimit',
      'statementDay',
      'dueDay',
      'minPaymentRate',
      'minPaymentFloor',
    ]) {
      assert.equal(Object.hasOwn(response.body, field), false, field);
    }
  });
});

describe('account currency guard', () => {
  it('refuses a currency change while a transaction references the account', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(account({ id: CHECKING_ID }));
      data.transactions.push(transactionFor(data));
    });

    await withServer(dataset, async (server) => {
      const response = await server.api(`/api/accounts/${CHECKING_ID}`, {
        method: 'PUT',
        body: { currency: 'BRL' },
      });

      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
      assert.deepEqual(detailFields(response), ['transactions']);
      assert.equal(response.body.error.details[0].count, 1);

      const current = await server.api(`/api/accounts/${CHECKING_ID}`);
      assert.equal(current.body.currency, 'USD');
    });
  });
});

describe('account deletion guards', () => {
  async function expectInUse(dataset, accountId, expected) {
    await withServer(dataset, async (server) => {
      const response = await server.api(`/api/accounts/${accountId}`, {
        method: 'DELETE',
      });

      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
      const counts = Object.fromEntries(
        response.body.error.details.map((detail) => [
          detail.field,
          detail.count,
        ]),
      );
      assert.deepEqual(counts, expected);
    });
  }

  it('rejects deletion when only a transaction references the account', async () => {
    await expectInUse(
      storeWith((data) => {
        data.accounts.push(account({ id: CHECKING_ID }));
        data.transactions.push(transactionFor(data));
      }),
      CHECKING_ID,
      { transactions: 1 },
    );
  });

  it('rejects deletion when only a recurring rule references the account', async () => {
    await expectInUse(
      storeWith((data) => {
        data.accounts.push(account({ id: CHECKING_ID }));
        data.recurring.push(recurringFor(data));
      }),
      CHECKING_ID,
      { recurring: 1 },
    );
  });

  it('rejects deletion when only a holding references the account', async () => {
    await expectInUse(
      storeWith((data) => {
        data.accounts.push(
          account({
            id: INVESTMENT_ID,
            name: 'Brokerage',
            type: 'investment',
          }),
        );
        data.holdings.push(holdingFor());
        data.prices.AAPL = priceEntry();
      }),
      INVESTMENT_ID,
      { holdings: 1 },
    );
  });

  it('rejects deletion when an activity references the account', async () => {
    await expectInUse(
      storeWith((data) => {
        data.accounts.push(
          account({
            id: INVESTMENT_ID,
            name: 'Brokerage',
            type: 'investment',
          }),
        );
        data.holdings.push(holdingFor());
        data.prices.AAPL = priceEntry();
        data.activities.push(activityFor());
      }),
      INVESTMENT_ID,
      { holdings: 1, activities: 1 },
    );
  });

  it('rejects deletion when only a goal links the account', async () => {
    await expectInUse(
      storeWith((data) => {
        data.accounts.push(account({ id: CHECKING_ID }));
        data.goals.push(goalFor());
      }),
      CHECKING_ID,
      { goals: 1 },
    );
  });

  it('deletes an unreferenced account and keeps the export importable', async () => {
    const dataset = storeWith((data) => {
      data.accounts.push(account({ id: CHECKING_ID }));
    });

    await withServer(dataset, async (server) => {
      const removed = await server.api(`/api/accounts/${CHECKING_ID}`, {
        method: 'DELETE',
      });
      assert.equal(removed.status, 204);
      assert.equal(removed.text, '');

      const list = await server.api('/api/accounts');
      assert.equal(
        list.body.items.some((item) => item.id === CHECKING_ID),
        false,
      );

      const exported = await server.api('/api/export');
      assert.doesNotThrow(() => validateStore(exported.body.data));

      const imported = await server.api('/api/import', {
        method: 'POST',
        body: exported.body,
      });
      assert.equal(imported.status, 200);
    });
  });
});

describe('account persistence', () => {
  it('reopens with the state committed by every mutating call', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-accounts-persist-'));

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
        assert.doesNotThrow(() => validateStore(reopened.data));
      } finally {
        await reopened.close();
      }
      return expected;
    }

    try {
      const created = await assertCommitted('create', (api) =>
        api('/api/accounts', {
          method: 'POST',
          body: { name: 'Persisted', type: 'checking', initialBalance: 12345 },
        }),
      );
      const id = created.accounts[0].id;

      await assertCommitted('update', (api) =>
        api(`/api/accounts/${id}`, {
          method: 'PUT',
          body: { name: 'Renamed', color: '#112233' },
        }),
      );

      await assertCommitted('archive', (api) =>
        api(`/api/accounts/${id}/archive`, {
          method: 'POST',
          body: { archived: true },
        }),
      );

      await assertCommitted('delete', (api) =>
        api(`/api/accounts/${id}`, { method: 'DELETE' }),
      );
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

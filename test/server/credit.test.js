import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  daysUntil,
  dueDateAfter,
  minPaymentFor,
  statementDateFor,
} from '../../server/domain/credit.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

const CHECKING_ID = '11111111-1111-4111-8111-111111111111';
const CARD_A_ID = '33333333-3333-4333-8333-333333333331';
const CARD_B_ID = '33333333-3333-4333-8333-333333333332';
const CARD_ZERO_ID = '33333333-3333-4333-8333-333333333333';
const CARD_BRL_ID = '33333333-3333-4333-8333-333333333334';
const CARD_FLOOR_ID = '33333333-3333-4333-8333-333333333335';
const CARD_RATE_ID = '33333333-3333-4333-8333-333333333336';
const CARD_CAPPED_ID = '33333333-3333-4333-8333-333333333337';
const CARD_FLOORED_ID = '33333333-3333-4333-8333-333333333338';
const UNKNOWN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const CHARGE_BEFORE_ID = '55555555-5555-4555-8555-555555555501';
const PAYMENT_BEFORE_ID = '55555555-5555-4555-8555-555555555502';
const CHARGE_AFTER_ID = '55555555-5555-4555-8555-555555555503';
const PAYMENT_AFTER_ID = '55555555-5555-4555-8555-555555555504';
const BIG_PAYMENT_ID = '55555555-5555-4555-8555-555555555505';

function storeWith(mutator) {
  const data = createEmptyStore();
  mutator(data);
  return data;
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
    name: 'Rewards Card',
    type: 'credit',
    creditLimit: 100000,
    statementDay: 5,
    dueDay: 25,
    minPaymentRate: 0.02,
    minPaymentFloor: 2500,
    apr: null,
    ...overrides,
  });
}

function categoryOf(data, kind) {
  return data.categories.find((category) => category.kind === kind).id;
}

function cardCharge(data, overrides = {}) {
  return {
    id: CHARGE_BEFORE_ID,
    date: '2026-05-10',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: CARD_B_ID,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: categoryOf(data, 'expense'),
    payee: 'Merchant',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function cardPayment(overrides = {}) {
  return {
    id: PAYMENT_BEFORE_ID,
    date: '2026-05-20',
    kind: 'transfer',
    amount: 1000,
    currency: 'USD',
    accountId: CHECKING_ID,
    toAccountId: CARD_B_ID,
    toAmount: 1000,
    toCurrency: 'USD',
    categoryId: null,
    payee: 'Card payment',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function creditDataset() {
  return storeWith((data) => {
    data.accounts.push(account({ id: CHECKING_ID, initialBalance: 500000 }));
    data.accounts.push(
      creditAccount({
        id: CARD_A_ID,
        name: 'Statement Card',
        statementDay: 3,
        dueDay: 28,
        creditLimit: 90000,
        initialBalance: -20000,
      }),
    );
    data.accounts.push(
      creditAccount({
        id: CARD_B_ID,
        name: 'Activity Card',
        creditLimit: 500000,
        initialBalance: -20000,
      }),
    );
    data.accounts.push(
      creditAccount({
        id: CARD_ZERO_ID,
        name: 'Untouched Card',
        statementDay: 10,
        dueDay: 5,
        creditLimit: 100000,
        initialBalance: 0,
      }),
    );
    data.accounts.push(
      creditAccount({
        id: CARD_BRL_ID,
        name: 'Real Card',
        currency: 'BRL',
        statementDay: 15,
        dueDay: 10,
        creditLimit: 200000,
        initialBalance: -10000,
      }),
    );
    data.accounts.push(
      creditAccount({
        id: CARD_FLOOR_ID,
        name: 'Floor Card',
        initialBalance: -100000,
      }),
    );
    data.accounts.push(
      creditAccount({
        id: CARD_RATE_ID,
        name: 'Rate Card',
        initialBalance: -200000,
      }),
    );
    data.accounts.push(
      creditAccount({
        id: CARD_CAPPED_ID,
        name: 'Capped Card',
        initialBalance: -1000,
      }),
    );
    data.accounts.push(
      creditAccount({
        id: CARD_FLOORED_ID,
        name: 'Overpaid Card',
        creditLimit: 50000,
        initialBalance: -1000,
      }),
    );

    data.transactions.push(
      cardCharge(data, {
        id: CHARGE_BEFORE_ID,
        date: '2026-05-10',
        amount: 30000,
      }),
      cardPayment({
        id: PAYMENT_BEFORE_ID,
        date: '2026-05-20',
        amount: 10000,
        toAmount: 10000,
      }),
      cardCharge(data, {
        id: CHARGE_AFTER_ID,
        date: '2026-06-10',
        amount: 5000,
      }),
      cardPayment({
        id: PAYMENT_AFTER_ID,
        date: '2026-06-12',
        amount: 2000,
        toAmount: 2000,
      }),
      cardPayment({
        id: BIG_PAYMENT_ID,
        date: '2026-06-10',
        amount: 5000,
        toAccountId: CARD_FLOORED_ID,
        toAmount: 5000,
      }),
    );
  });
}

function cardOf(body, id) {
  return body.items.find((item) => item.id === id);
}

describe('credit domain', () => {
  it('clamps a statement day past the month end', () => {
    assert.equal(statementDateFor('2026-02-15', 31), '2026-01-31');
    assert.equal(statementDateFor('2026-03-15', 31), '2026-02-28');
    assert.equal(statementDateFor('2026-04-30', 31), '2026-04-30');
    assert.equal(statementDateFor('2028-03-15', 31), '2028-02-29');
  });

  it('keeps the due date in the statement month when it comes later', () => {
    const statementDate = statementDateFor('2026-06-15', 3);
    assert.equal(statementDate, '2026-06-03');
    assert.equal(dueDateAfter(statementDate, 28), '2026-06-28');
    assert.equal(daysUntil('2026-06-15', '2026-06-28'), 13);
  });

  it('wraps the due date into the next month when it comes earlier', () => {
    const statementDate = statementDateFor('2026-06-25', 20);
    assert.equal(statementDate, '2026-06-20');
    assert.equal(dueDateAfter(statementDate, 15), '2026-07-15');
  });

  it('applies the floor when the rate yields less', () => {
    assert.equal(
      minPaymentFor(100000, { minPaymentRate: 0.02, minPaymentFloor: 2500 }),
      2500,
    );
  });

  it('applies the rate when it exceeds the floor', () => {
    assert.equal(
      minPaymentFor(200000, { minPaymentRate: 0.02, minPaymentFloor: 2500 }),
      4000,
    );
  });

  it('caps the minimum payment at the statement balance', () => {
    assert.equal(
      minPaymentFor(1000, { minPaymentRate: 0.02, minPaymentFloor: 2500 }),
      1000,
    );
    assert.equal(
      minPaymentFor(0, { minPaymentRate: 0.02, minPaymentFloor: 2500 }),
      0,
    );
  });
});

describe('credit cards API', () => {
  let server;

  before(async () => {
    server = await startTestServer({ dataset: creditDataset(), now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('lists only credit accounts with the documented figures', async () => {
    const response = await server.api('/api/credit-cards');

    assert.equal(response.status, 200);
    const ids = response.body.items.map((item) => item.id);
    assert.equal(ids.includes(CHECKING_ID), false);
    assert.equal(ids.length, 8);

    const card = cardOf(response.body, CARD_A_ID);
    for (const field of [
      'currency',
      'limit',
      'owed',
      'available',
      'utilization',
      'lastStatementDate',
      'nextStatementDate',
      'nextDueDate',
      'daysUntilDue',
      'statementBalance',
      'minPayment',
      'remainingStatementBalance',
      'currentCharges',
    ]) {
      assert.equal(Object.hasOwn(card, field), true, field);
    }
  });

  it('reports the statement date, the next statement date and the due date', async () => {
    const response = await server.api('/api/credit-cards');
    const card = cardOf(response.body, CARD_A_ID);

    assert.equal(card.lastStatementDate, '2026-06-03');
    assert.equal(card.nextStatementDate, '2026-07-03');
    assert.equal(card.nextDueDate, '2026-06-28');
    assert.equal(card.daysUntilDue, 13);
  });

  it('reports the statement balance, post-statement charges and remaining balance', async () => {
    const response = await server.api('/api/credit-cards');
    const card = cardOf(response.body, CARD_B_ID);

    assert.equal(card.owed, 43000);
    assert.equal(card.available, 457000);
    assert.equal(card.utilization, 0.086);
    assert.equal(card.statementBalance, 40000);
    assert.equal(card.currentCharges, 5000);
    assert.equal(card.remainingStatementBalance, 38000);
  });

  it('floors the remaining statement balance at zero', async () => {
    const response = await server.api('/api/credit-cards');
    const card = cardOf(response.body, CARD_FLOORED_ID);

    assert.equal(card.statementBalance, 1000);
    assert.equal(card.remainingStatementBalance, 0);
  });

  it('reports zero amounts for a card with no balance', async () => {
    const response = await server.api('/api/credit-cards');
    const card = cardOf(response.body, CARD_ZERO_ID);

    assert.equal(card.owed, 0);
    assert.equal(card.utilization, 0);
    assert.equal(card.statementBalance, 0);
    assert.equal(card.minPayment, 0);
    assert.equal(card.remainingStatementBalance, 0);
    assert.equal(card.currentCharges, 0);
  });

  it('keeps amounts in the native currency of the card', async () => {
    const response = await server.api('/api/credit-cards');
    const card = cardOf(response.body, CARD_BRL_ID);

    assert.equal(card.currency, 'BRL');
    assert.equal(card.limit, 200000);
    assert.equal(card.owed, 10000);
    assert.equal(card.statementBalance, 10000);
    assert.equal(card.nextDueDate, '2026-07-10');
    assert.equal(Object.hasOwn(card, 'balanceBase'), false);
  });

  it('computes the minimum payment for the floor, rate and capped cases', async () => {
    const response = await server.api('/api/credit-cards');

    assert.equal(cardOf(response.body, CARD_FLOOR_ID).minPayment, 2500);
    assert.equal(cardOf(response.body, CARD_RATE_ID).minPayment, 4000);
    assert.equal(cardOf(response.body, CARD_CAPPED_ID).minPayment, 1000);
  });

  it('returns three closed statement periods with their items', async () => {
    const response = await server.api(
      `/api/credit-cards/${CARD_B_ID}/statements`,
    );

    assert.equal(response.status, 200);
    assert.equal(response.body.items.length, 3);

    const [latest, previous] = response.body.items;
    assert.deepEqual(
      {
        startDate: latest.startDate,
        endDate: latest.endDate,
        openingBalance: latest.openingBalance,
        charges: latest.charges,
        payments: latest.payments,
        closingBalance: latest.closingBalance,
      },
      {
        startDate: '2026-05-06',
        endDate: '2026-06-05',
        openingBalance: 20000,
        charges: 30000,
        payments: 10000,
        closingBalance: 40000,
      },
    );
    assert.equal(Array.isArray(latest.items), true);
    assert.equal(latest.items.length, 2);

    assert.equal(previous.startDate, '2026-04-06');
    assert.equal(previous.endDate, '2026-05-05');
  });

  it('clamps the period count to 1..12', async () => {
    const one = await server.api(`/api/credit-cards/${CARD_B_ID}/statements`, {
      query: { periods: 0 },
    });
    assert.equal(one.body.items.length, 1);

    const twelve = await server.api(
      `/api/credit-cards/${CARD_B_ID}/statements`,
      { query: { periods: 99 } },
    );
    assert.equal(twelve.body.items.length, 12);
  });

  it('answers 404 for an unknown account', async () => {
    const response = await server.api(
      `/api/credit-cards/${UNKNOWN_ID}/statements`,
    );

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
  });

  it('answers 404 for a non-credit account', async () => {
    const response = await server.api(
      `/api/credit-cards/${CHECKING_ID}/statements`,
    );

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
  });
});

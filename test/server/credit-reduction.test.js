import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cardReduction,
  reductionTarget,
} from '../../server/domain/credit-reduction.js';
import {
  getCreditCardReduction,
  getCreditCardReductionPlan,
  saveCreditCardReductionPlan,
} from '../../server/services/credit.js';
import { createEmptyStore } from '../../server/store/empty-store.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const CARD_A = '33333333-3333-4333-8333-333333333331';
const CARD_B = '33333333-3333-4333-8333-333333333332';
const CHECKING = '11111111-1111-4111-8111-111111111111';

function account(id, currency = 'USD', overrides = {}) {
  return {
    id,
    name: 'Card',
    type: 'credit',
    currency,
    initialBalance: 0,
    color: '#123456',
    note: null,
    archived: false,
    creditLimit: 100000,
    statementDay: 5,
    dueDay: 25,
    minPaymentRate: 0.02,
    minPaymentFloor: 2500,
    apr: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function plan(cardId, effectiveMonth, updatedAt = '2026-01-01T00:00:00.000Z') {
  return {
    id: `${cardId.slice(0, 36)}`,
    cardId,
    effectiveMonth,
    startMonth: effectiveMonth,
    startTargetMinor: 30000,
    zeroMonth: '2026-09',
    createdAt: updatedAt,
    updatedAt,
  };
}

function dataset() {
  const data = createEmptyStore();
  data.accounts.push(
    account(CARD_A),
    account(CARD_B, 'BRL'),
    account(CHECKING, 'USD', { type: 'checking' }),
  );
  return data;
}

const RULE_ID = '66666666-6666-4666-8666-666666666666';

function cardTransaction(overrides = {}) {
  return {
    id: '55555555-5555-4555-8555-555555555501',
    date: '2026-06-10',
    kind: 'expense',
    amount: 1000,
    currency: 'USD',
    accountId: CARD_A,
    paymentMethod: null,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: null,
    payee: 'Purchase',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function recurringRule(overrides = {}) {
  return {
    id: RULE_ID,
    type: 'bill',
    name: 'Streaming',
    amount: 700,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-01',
    dayOfMonth: 1,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: false,
    notifyDaysBefore: 3,
    accountId: CARD_A,
    paymentMethod: null,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: null,
    payee: 'Streaming',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-01', amount: 700 }],
    nextDue: '2026-06-01',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('credit reduction calculations', () => {
  it('reduces a target linearly through the zero month', () => {
    const version = {
      startMonth: '2026-06',
      zeroMonth: '2026-09',
      startTargetMinor: 30000,
    };
    assert.deepEqual(
      ['2026-06', '2026-07', '2026-08', '2026-09'].map((month) =>
        reductionTarget(version, month),
      ),
      [30000, 20000, 10000, 0],
    );
  });

  it('supports an explicit zero target without division', () => {
    assert.equal(
      reductionTarget(
        { startMonth: '2026-06', zeroMonth: '2026-06', startTargetMinor: 0 },
        '2026-06',
      ),
      0,
    );
  });

  it('keeps card targets and currency totals independent', () => {
    const data = dataset();
    data.cardReductionPlans = [
      plan(CARD_A, '2026-06'),
      { ...plan(CARD_B, '2026-06'), startTargetMinor: 12000 },
    ];
    const result = getCreditCardReduction(
      { store: { data }, now: NOW },
      { month: '2026-06' },
    );
    assert.deepEqual(
      result.cards.map(({ currency, targetMinor }) => [currency, targetMinor]),
      [
        ['USD', 30000],
        ['BRL', 12000],
      ],
    );
    assert.deepEqual(
      result.totals.byCurrency.map((item) => item.currency),
      ['USD', 'BRL'],
    );
  });

  it('uses the latest plan version effective for the displayed month', () => {
    const data = dataset();
    data.cardReductionPlans = [
      plan(CARD_A, '2026-05'),
      { ...plan(CARD_A, '2026-06'), startTargetMinor: 18000 },
      { ...plan(CARD_A, '2026-07'), startTargetMinor: 9000 },
    ];
    const result = getCreditCardReduction(
      { store: { data }, now: NOW },
      { month: '2026-06' },
    );
    assert.equal(result.cards[0].targetMinor, 18000);
  });

  it('uses month-end balances in past months and today in the current month', () => {
    const data = dataset();
    data.transactions.push({
      id: '55555555-5555-4555-8555-555555555551',
      date: '2026-05-20',
      kind: 'expense',
      amount: 700,
      currency: 'USD',
      accountId: CARD_A,
      toAccountId: null,
      toAmount: null,
      status: 'cleared',
    });
    const previous = getCreditCardReduction(
      { store: { data }, now: NOW },
      { month: '2026-05' },
    ).cards[0];
    const current = getCreditCardReduction(
      { store: { data }, now: NOW },
      { month: '2026-06' },
    ).cards[0];
    assert.equal(previous.balanceAsOf, '2026-05-31');
    assert.equal(previous.currentBalanceMinor, 700);
    assert.equal(current.balanceAsOf, '2026-06-15');
  });

  it('does not mutate the store when reading reduction data', () => {
    const data = dataset();
    let updates = 0;
    getCreditCardReduction(
      {
        store: {
          data,
          update: () => {
            updates += 1;
          },
        },
        now: NOW,
      },
      {},
    );
    assert.equal(updates, 0);
  });

  it('creates a plan version and rejects a stale version update', async () => {
    const data = dataset();
    const store = {
      data,
      async update(mutator) {
        mutator(data);
      },
    };
    const body = {
      effectiveMonth: '2026-06',
      startMonth: '2026-06',
      startTargetMinor: 30000,
      zeroMonth: '2026-09',
    };
    const created = await saveCreditCardReductionPlan(
      { store, now: NOW },
      CARD_A,
      body,
    );
    assert.equal(created.startTargetMinor, 30000);
    await assert.rejects(
      saveCreditCardReductionPlan({ store, now: NOW }, CARD_A, {
        ...body,
        expectedUpdatedAt: 'stale',
      }),
      (error) => error.status === 409,
    );
  });

  it('rejects non-credit and archived cards', async () => {
    const data = dataset();
    const store = {
      data,
      async update(mutator) {
        mutator(data);
      },
    };
    await assert.rejects(
      saveCreditCardReductionPlan({ store, now: NOW }, CHECKING, {}),
      (error) => error.status === 404,
    );
    data.accounts[0].archived = true;
    await assert.rejects(
      saveCreditCardReductionPlan({ store, now: NOW }, CARD_A, {}),
      (error) => error.status === 422,
    );
  });
});

describe('credit reduction edge cases', () => {
  it('includes the first and last day and excludes adjacent days', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555511',
        date: '2026-04-30',
        amount: 100,
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555512',
        date: '2026-05-01',
        amount: 200,
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555513',
        date: '2026-05-31',
        amount: 300,
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555514',
        date: '2026-06-01',
        amount: 400,
      }),
    );

    const result = cardReduction(data, card, '2026-05', '2026-06-15');

    assert.equal(result.grossPurchasesMinor, 500);
    assert.equal(result.combinedUsageMinor, 500);
  });

  it('stops current-month actuals at today and reports later cleared dates as future', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555521',
        date: '2026-06-01',
        amount: 200,
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555522',
        date: '2026-06-30',
        amount: 300,
      }),
    );

    const result = cardReduction(data, card, '2026-06', '2026-06-15');

    assert.equal(result.combinedUsageMinor, 200);
    assert.equal(result.futureMinor, 300);
    assert.deepEqual(
      result.futureItems.map((item) => [item.date, item.amountMinor]),
      [['2026-06-30', 300]],
    );
  });

  it('uses the leap day as the February month end and counts February in the schedule', () => {
    const data = dataset();
    data.cardReductionPlans = [
      {
        ...plan(CARD_A, '2028-01'),
        startMonth: '2028-01',
        startTargetMinor: 40000,
        zeroMonth: '2028-05',
      },
    ];

    const result = getCreditCardReduction(
      { store: { data }, now: () => new Date('2028-03-15T12:00:00.000Z') },
      { month: '2028-02' },
    ).cards.find((card) => card.cardId === CARD_A);

    assert.equal(result.balanceAsOf, '2028-02-29');
    const february = result.schedule.find((item) => item.month === '2028-02');
    assert.equal(february.targetMinor, 30000);
    assert.deepEqual(
      result.schedule.map((item) => item.month),
      ['2028-01', '2028-02', '2028-03', '2028-04', '2028-05'],
    );
  });

  it('marks any charge over an explicit zero target without dividing', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.cardReductionPlans = [
      {
        ...plan(CARD_A, '2026-06'),
        startMonth: '2026-06',
        zeroMonth: '2026-06',
        startTargetMinor: 0,
      },
    ];
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555521',
        amount: 500,
      }),
    );

    const result = cardReduction(data, card, '2026-06', '2026-06-15');

    assert.equal(result.targetMinor, 0);
    assert.equal(result.remainingMinor, -500);
    assert.equal(result.reductionNeededMinor, 500);
    assert.equal(result.status, 'over');
  });

  it('floors a non-even schedule and stays exact for a large target', () => {
    const uneven = {
      startMonth: '2026-06',
      zeroMonth: '2026-09',
      startTargetMinor: 10000,
    };
    assert.deepEqual(
      ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map(
        (month) => reductionTarget(uneven, month),
      ),
      [10000, 10000, 6666, 3333, 0, 0],
    );

    const large = {
      startMonth: '2026-01',
      zeroMonth: '2027-01',
      startTargetMinor: Number.MAX_SAFE_INTEGER,
    };
    assert.equal(reductionTarget(large, '2026-01'), Number.MAX_SAFE_INTEGER);
    assert.equal(reductionTarget(large, '2026-02'), 8256599316845908);
    assert.equal(reductionTarget(large, '2026-12'), 750599937895082);
    assert.equal(reductionTarget(large, '2027-01'), 0);
  });

  it('excludes pending and future-dated transactions from cleared actuals but reports pending', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555531',
        date: '2026-06-05',
        amount: 1000,
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555532',
        date: '2026-06-20',
        amount: 400,
        status: 'pending',
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555533',
        date: '2026-07-02',
        amount: 900,
      }),
    );

    const result = cardReduction(data, card, '2026-06', '2026-06-15');

    assert.equal(result.clearedActualMinor, 1000);
    assert.equal(result.grossPurchasesMinor, 1000);
    assert.equal(result.pendingMinor, 400);
    assert.equal(result.commitments.pendingMinor, 400);
    assert.deepEqual(
      result.commitments.items.map((item) => [item.status, item.amountMinor]),
      [['pending', 400]],
    );
  });

  it('reports current-month cleared future transactions separately from actuals', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.categories.push({
      id: '77777777-7777-4777-8777-777777777777',
      name: 'Dining',
      kind: 'expense',
      group: 'Food',
      color: '#123456',
      icon: 'food',
      archived: false,
      isDefault: false,
      essential: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555534',
        amount: 1200,
        categoryId: data.categories[0].id,
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555535',
        date: '2026-06-20',
        amount: 800,
        categoryId: data.categories.at(-1).id,
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555536',
        date: '2026-05-20',
        amount: 900,
      }),
    );

    const current = cardReduction(data, card, '2026-06', '2026-06-15');
    const past = cardReduction(data, card, '2026-05', '2026-06-15');

    assert.equal(current.clearedActualMinor, 1200);
    assert.equal(current.grossPurchasesMinor, 1200);
    assert.equal(current.combinedUsageMinor, 1200);
    assert.equal(current.categoryBreakdown.length, 1);
    assert.deepEqual(
      current.largestDiscretionary.map((item) => item.amountMinor),
      [1200],
    );
    assert.equal(current.commitments.futureMinor, 800);
    assert.equal(current.commitments.projectedMinor, 2000);
    assert.deepEqual(
      current.commitments.items.map(({ date, status, amountMinor }) => [
        date,
        status,
        amountMinor,
      ]),
      [['2026-06-20', 'future', 800]],
    );
    assert.equal(past.clearedActualMinor, 900);
    assert.equal(past.combinedUsageMinor, 900);
  });

  it('counts refunds separately without reducing gross usage', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555541',
        amount: 1000,
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555542',
        kind: 'income',
        amount: 300,
        payee: 'Refund',
      }),
    );

    const result = cardReduction(data, card, '2026-06', '2026-06-15');

    assert.equal(result.grossPurchasesMinor, 1000);
    assert.equal(result.refundsMinor, 300);
    assert.equal(result.combinedUsageMinor, 1000);
    assert.equal(result.currentBalanceMinor, 700);
  });

  it('adds card transfers out to usage and payments in to payments only', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555551',
        kind: 'transfer',
        amount: 500,
        toAccountId: CHECKING,
        toAmount: 500,
        toCurrency: 'USD',
      }),
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555552',
        kind: 'transfer',
        accountId: CHECKING,
        toAccountId: CARD_A,
        amount: 400,
        toAmount: 400,
        toCurrency: 'USD',
      }),
    );

    const result = cardReduction(data, card, '2026-06', '2026-06-15');

    assert.equal(result.otherDebtIncreasesMinor, 500);
    assert.equal(result.combinedUsageMinor, 500);
    assert.equal(result.paymentsMinor, 400);
    assert.equal(result.currentBalanceMinor, 100);
  });

  it('does not count a posted recurring occurrence as scheduled', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.recurring.push(recurringRule());
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555561',
        date: '2026-06-01',
        amount: 700,
        recurringId: RULE_ID,
      }),
    );

    const result = cardReduction(data, card, '2026-06', '2026-06-15');

    assert.equal(result.commitments.clearedActualMinor, 700);
    assert.equal(result.commitments.scheduledMinor, 0);
    assert.deepEqual(result.commitments.items, []);
  });

  it('includes an unposted recurring occurrence as scheduled', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.recurring.push(recurringRule());

    const result = cardReduction(data, card, '2026-06', '2026-06-15');

    assert.equal(result.commitments.scheduledMinor, 700);
    assert.deepEqual(
      result.commitments.items.map((item) => [
        item.transactionId,
        item.recurringId,
        item.date,
        item.status,
        item.amountMinor,
      ]),
      [[null, RULE_ID, '2026-06-01', 'scheduled', 700]],
    );
  });

  it('does not count a pending recurring occurrence as scheduled', () => {
    const data = dataset();
    const card = data.accounts[0];
    data.recurring.push(recurringRule());
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555562',
        date: '2026-06-01',
        amount: 700,
        status: 'pending',
        recurringId: RULE_ID,
      }),
    );

    const result = cardReduction(data, card, '2026-06', '2026-06-15');

    assert.equal(result.commitments.pendingMinor, 700);
    assert.equal(result.commitments.scheduledMinor, 0);
    assert.equal(result.commitments.projectedMinor, 700);
    assert.deepEqual(
      result.commitments.items.map((item) => [item.transactionId, item.status]),
      [['55555555-5555-4555-8555-555555555562', 'pending']],
    );
  });

  it('retains archived card plan history while excluding the card from reduction', () => {
    const data = dataset();
    data.accounts[0].archived = true;
    data.cardReductionPlans = [
      {
        ...plan(CARD_A, '2026-05'),
        id: '22222222-2222-4222-8222-222222222221',
      },
      {
        ...plan(CARD_A, '2026-06'),
        id: '22222222-2222-4222-8222-222222222222',
        startTargetMinor: 18000,
      },
    ];

    const reduction = getCreditCardReduction(
      { store: { data }, now: NOW },
      { month: '2026-06' },
    );
    assert.equal(
      reduction.cards.some((card) => card.cardId === CARD_A),
      false,
    );

    const history = getCreditCardReductionPlan({ store: { data } }, CARD_A);
    assert.deepEqual(
      history.versions.map((version) => version.effectiveMonth),
      ['2026-06', '2026-05'],
    );
  });

  it('keeps cross-currency payments native and needs no rate for a same-currency card', () => {
    const data = dataset();
    data.transactions.push(
      cardTransaction({
        id: '55555555-5555-4555-8555-555555555571',
        kind: 'transfer',
        accountId: CHECKING,
        toAccountId: CARD_B,
        amount: 1000,
        toAmount: 5400,
        toCurrency: 'BRL',
      }),
    );

    const reduction = getCreditCardReduction(
      { store: { data }, now: NOW },
      { month: '2026-06' },
    );
    const brl = reduction.cards.find((card) => card.cardId === CARD_B);
    assert.equal(brl.paymentsMinor, 5400);
    assert.equal(brl.combinedUsageMinor, 0);
    assert.deepEqual(
      reduction.totals.byCurrency.map((total) => total.currency),
      ['USD', 'BRL'],
    );

    const withoutBrlRate = createEmptyStore();
    withoutBrlRate.accounts.push(account(CARD_A));
    delete withoutBrlRate.settings.fxRates.BRL;
    const usdOnly = getCreditCardReduction(
      { store: { data: withoutBrlRate }, now: NOW },
      { month: '2026-06' },
    );
    assert.deepEqual(
      usdOnly.totals.byCurrency.map((total) => total.currency),
      ['USD'],
    );
  });
});

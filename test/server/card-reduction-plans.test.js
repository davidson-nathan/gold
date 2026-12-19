import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exportData, importData } from '../../server/services/data.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import {
  validateStore,
  validateTransaction,
} from '../../server/store/schema.js';

const TIMESTAMP = '2026-06-15T12:00:00.000Z';
const CARD_ID = '11111111-1111-4111-8111-111111111111';
const PLAN_ID = '22222222-2222-4222-8222-222222222222';

function creditAccount() {
  return {
    id: CARD_ID,
    name: 'Card',
    type: 'credit',
    currency: 'USD',
    initialBalance: 0,
    color: '#c9951b',
    note: null,
    archived: false,
    creditLimit: 100000,
    statementDay: 10,
    dueDay: 20,
    minPaymentRate: 0.02,
    minPaymentFloor: 2500,
    apr: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  };
}

function plan(overrides = {}) {
  return {
    id: PLAN_ID,
    cardId: CARD_ID,
    effectiveMonth: '2026-06',
    startMonth: '2026-06',
    startTargetMinor: 10000,
    zeroMonth: '2027-01',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function assertStoreInvalid(store) {
  assert.throws(() => validateStore(store), { code: 'UNPROCESSABLE' });
}

describe('card reduction plan data compatibility', () => {
  it('imports an older export without the plans collection', async () => {
    const oldStore = createEmptyStore();
    delete oldStore.cardReductionPlans;
    const target = {
      data: null,
      async replace(data) {
        this.data = data;
      },
    };

    await importData({ store: target }, { schemaVersion: 1, data: oldStore });

    assert.deepEqual(target.data.cardReductionPlans, []);
  });

  it('preserves a valid plan through export and import', async () => {
    const source = createEmptyStore();
    source.accounts.push(creditAccount());
    source.cardReductionPlans.push(plan());
    const payload = exportData({
      store: { data: source },
      now: () => new Date(TIMESTAMP),
    });
    const target = {
      data: null,
      async replace(data) {
        this.data = data;
      },
    };

    await importData({ store: target }, payload);

    assert.deepEqual(target.data.cardReductionPlans, source.cardReductionPlans);
  });

  it('rejects unsupported payment methods', () => {
    assert.throws(() => validateTransaction({ paymentMethod: 'wire' }), {
      code: 'VALIDATION_ERROR',
    });
  });

  it('rejects a payment method on transfers', () => {
    assert.throws(
      () => validateTransaction({ paymentMethod: 'cash', kind: 'transfer' }),
      { code: 'VALIDATION_ERROR' },
    );
  });

  it('rejects debit payment on a credit account', () => {
    const store = createEmptyStore();
    store.accounts.push(creditAccount());
    store.transactions.push({
      id: '33333333-3333-4333-8333-333333333333',
      date: '2026-06-15',
      kind: 'expense',
      amount: 100,
      currency: 'USD',
      accountId: CARD_ID,
      paymentMethod: 'debit',
      toAccountId: null,
      toAmount: null,
      toCurrency: null,
      categoryId: store.categories.find((item) => item.kind === 'expense').id,
      payee: 'Purchase',
      note: null,
      status: 'cleared',
      recurringId: null,
      tags: [],
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    assertStoreInvalid(store);
  });

  it('rejects an orphan plan', () => {
    const store = createEmptyStore();
    store.cardReductionPlans.push(plan());
    assertStoreInvalid(store);
  });

  it('rejects duplicate card and effective-month versions', () => {
    const store = createEmptyStore();
    store.accounts.push(creditAccount());
    store.cardReductionPlans.push(plan(), {
      ...plan(),
      id: '44444444-4444-4444-8444-444444444444',
    });
    assertStoreInvalid(store);
  });

  it('rejects a zero month that is not after a nonzero target start', () => {
    const store = createEmptyStore();
    store.accounts.push(creditAccount());
    store.cardReductionPlans.push(plan({ zeroMonth: '2026-06' }));
    assertStoreInvalid(store);
  });
});

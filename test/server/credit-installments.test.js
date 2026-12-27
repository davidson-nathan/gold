import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  installmentCommitments,
  installmentDates,
  splitInstallments,
} from '../../server/domain/credit-installments.js';
import { accountBalances } from '../../server/domain/ledger.js';
import { cardReduction } from '../../server/domain/credit-reduction.js';
import {
  projectedExpenses,
  projectedBudgets,
} from '../../server/domain/forecast.js';
import { payoffSchedule } from '../../server/domain/debt.js';
import {
  createAccount,
  deleteAccount,
  updateAccount,
} from '../../server/services/accounts.js';
import {
  createInstallment,
  getInstallment,
  linkInstallment,
  linkRefund,
  previewInstallment,
  recordInstallment,
  recordRefund,
  reviseInstallment,
  unlinkInstallment,
} from '../../server/services/credit-installments.js';
import {
  createTransaction,
  deleteTransaction,
  updateTransaction,
} from '../../server/services/transactions.js';
import { calendar } from '../../server/services/recurring.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { migrateStore, STORE_VERSION } from '../../server/store/migrations.js';
import { validateStore } from '../../server/store/schema.js';
import { exportData, importData } from '../../server/services/data.js';

const now = () => new Date('2026-12-01T12:00:00.000Z');

function memoryStore() {
  let queue = Promise.resolve();
  return {
    data: createEmptyStore(),
    update(mutator) {
      const result = queue.then(async () => {
        const draft = structuredClone(this.data);
        await mutator(draft);
        validateStore(draft);
        this.data = draft;
      });
      queue = result.catch(() => {});
      return result;
    },
    updateRecoverable(_kind, _id, mutator) {
      let result;
      return this.update((draft) => {
        result = mutator(draft);
      }).then(() => result);
    },
  };
}

async function setup() {
  const store = memoryStore();
  const ctx = { store, now };
  const card = await createAccount(ctx, {
    name: 'Brazil card',
    type: 'credit',
    currency: 'BRL',
    creditLimit: 100000,
    statementDay: 10,
    dueDay: 20,
  });
  const categoryId = store.data.categories.find((c) => c.kind === 'expense').id;
  const incomeId = store.data.categories.find((c) => c.kind === 'income').id;
  const body = {
    cardId: card.id,
    categoryId,
    payee: 'Shop',
    total: 10000,
    count: 3,
    purchaseDate: '2026-12-01',
    firstBillingMonth: '2026-12',
  };
  const transaction = (amount = 3334, status = 'cleared') => ({
    date: '2026-12-10',
    kind: 'expense',
    amount,
    accountId: card.id,
    categoryId,
    payee: 'Shop',
    status,
  });
  return { store, ctx, card, categoryId, incomeId, body, transaction };
}

describe('credit installment agreements', () => {
  it('splits minor units deterministically and clamps dates across year and short months', () => {
    assert.deepEqual(splitInstallments(10000, 3), [3334, 3333, 3333]);
    assert.deepEqual(installmentDates('2026-12', 3, 31), [
      { month: '2026-12', expectedDate: '2026-12-31' },
      { month: '2027-01', expectedDate: '2027-01-31' },
      { month: '2027-02', expectedDate: '2027-02-28' },
    ]);
    assert.throws(() => splitInstallments(2, 3));
    assert.throws(() => splitInstallments(Number.MAX_SAFE_INTEGER + 1, 2));
  });

  it('previews explicit issuer fees and dates without posting and validates references', async () => {
    const { ctx, store, body } = await setup();
    const before = structuredClone(store.data);
    const preview = previewInstallment(ctx, {
      ...body,
      amounts: [4000, 3000, 3000],
    });
    assert.equal(preview.items[0].amount, 4000);
    assert.deepEqual(store.data, before);
    assert.throws(() =>
      previewInstallment(ctx, { ...body, amounts: [4000, 3000, 2999] }),
    );
    assert.throws(() =>
      previewInstallment(ctx, { ...body, cardId: randomUUID() }),
    );
    assert.throws(() =>
      previewInstallment(ctx, {
        ...body,
        expectedDates: ['2026-12-10', '2027-02-01', '2027-02-10'],
      }),
    );
  });

  it('replaces forecasts with linked cleared and pending entries exactly once', async () => {
    const { ctx, store, card, body, transaction } = await setup();
    const agreement = await createInstallment(ctx, body);
    assert.equal(store.data.transactions.length, 0);
    const tx = await createTransaction(ctx, transaction());
    let saved = await linkInstallment(
      ctx,
      agreement.id,
      agreement.items[0].id,
      { revision: 1, transactionId: tx.id },
    );
    assert.equal(saved.billedTotal, 3334);
    assert.equal(saved.unbilledTotal, 6666);
    assert.equal(accountBalances(store.data)[card.id], -3334);
    assert.equal(installmentCommitments(store.data).length, 2);
    const pending = await createTransaction(ctx, {
      ...transaction(3333, 'pending'),
      date: '2027-01-10',
    });
    saved = await linkInstallment(ctx, agreement.id, agreement.items[1].id, {
      revision: saved.revision,
      transactionId: pending.id,
    });
    assert.equal(saved.pendingTotal, 3333);
    assert.equal(accountBalances(store.data)[card.id], -3334);
    assert.equal(installmentCommitments(store.data).length, 1);
    const jan = projectedExpenses(
      store.data,
      '2027-01',
      store.data.settings,
      now,
    );
    const brlRate = store.data.settings.fxRates.BRL;
    assert.equal(jan.committed, Math.round(3333 / brlRate));
    const reduction = cardReduction(store.data, card, '2027-01', '2026-12-01');
    assert.equal(reduction.commitments.projectedMinor, 3333);
    assert.equal(
      calendar(ctx, { month: '2027-02' })
        .days.flatMap((d) => d.items)
        .filter((i) => i.type === 'installment').length,
      1,
    );
    assert.ok(
      projectedBudgets(store.data, '2027-02', store.data.settings, now).items,
    );
  });

  it('rejects duplicate links, stale writes and changes to linked records atomically', async () => {
    const { ctx, store, card, body, transaction } = await setup();
    const agreement = await createInstallment(ctx, body);
    const tx = await createTransaction(ctx, transaction());
    const results = await Promise.allSettled([
      linkInstallment(ctx, agreement.id, agreement.items[0].id, {
        revision: 1,
        transactionId: tx.id,
      }),
      linkInstallment(ctx, agreement.id, agreement.items[0].id, {
        revision: 1,
        transactionId: tx.id,
      }),
    ]);
    assert.deepEqual(
      results.map((r) => r.status),
      ['fulfilled', 'rejected'],
    );
    const before = structuredClone(store.data);
    await assert.rejects(updateTransaction(ctx, tx.id, { amount: 3335 }));
    await assert.rejects(updateAccount(ctx, card.id, { currency: 'USD' }));
    await assert.rejects(deleteAccount(ctx, card.id));
    await assert.rejects(
      reviseInstallment(ctx, agreement.id, {
        revision: 2,
        confirm: true,
        total: 10000,
        items: [{ id: agreement.items[0].id, amount: 3335 }],
      }),
    );
    await assert.rejects(
      recordInstallment(ctx, agreement.id, agreement.items[1].id, {
        revision: 2,
        transaction: transaction(3334),
      }),
    );
    assert.deepEqual(store.data, before);
  });

  it('requires explicit reconciliation for changes and cancellation, and preserves missing links for review', async () => {
    const { ctx, store, body, transaction } = await setup();
    const a = await createInstallment(ctx, body);
    const tx = await recordInstallment(ctx, a.id, a.items[0].id, {
      revision: 1,
      transaction: transaction(),
    });
    let view = getInstallment(ctx, a.id);
    await assert.rejects(
      reviseInstallment(ctx, a.id, {
        revision: view.revision,
        confirm: true,
        total: 10000,
        items: [{ id: a.items[1].id, cancelled: true }],
      }),
    );
    view = await reviseInstallment(ctx, a.id, {
      revision: view.revision,
      confirm: true,
      total: 6667,
      items: [{ id: a.items[1].id, cancelled: true }],
    });
    assert.equal(view.originalTotal, 10000);
    assert.equal(view.unbilledTotal, 3333);
    await deleteTransaction(ctx, tx.id);
    view = getInstallment(ctx, a.id);
    assert.equal(view.items[0].status, 'review');
    assert.equal(installmentCommitments(store.data).length, 1);
    view = await unlinkInstallment(ctx, a.id, a.items[0].id, {
      revision: view.revision,
    });
    assert.equal(view.items[0].status, 'unbilled');
  });

  it('records refunds with original references and requires a real early payoff adjustment', async () => {
    const { ctx, store, body, transaction, card, incomeId } = await setup();
    const a = await createInstallment(ctx, body);
    const tx = await recordInstallment(ctx, a.id, a.items[0].id, {
      revision: 1,
      transaction: transaction(),
    });
    const credit = await recordRefund(ctx, a.id, {
      revision: 2,
      confirm: true,
      originalTransactionId: tx.id,
      transaction: {
        date: '2026-12-12',
        kind: 'income',
        amount: 1000,
        accountId: card.id,
        categoryId: incomeId,
        payee: 'Shop refund',
      },
    });
    let view = getInstallment(ctx, a.id);
    assert.equal(view.refunds[0].transactionId, credit.id);
    assert.equal(accountBalances(store.data)[card.id], -2334);
    await assert.rejects(
      linkRefund(ctx, a.id, {
        revision: view.revision,
        confirm: true,
        originalTransactionId: tx.id,
        transactionId: credit.id,
      }),
    );
    const payoff = await createTransaction(ctx, transaction(6666));
    await assert.rejects(
      reviseInstallment(ctx, a.id, {
        revision: view.revision,
        confirm: true,
        total: 3334,
        items: [
          { id: a.items[1].id, cancelled: true },
          { id: a.items[2].id, cancelled: true },
        ],
        payoffTransactionId: randomUUID(),
      }),
    );
    view = await reviseInstallment(ctx, a.id, {
      revision: view.revision,
      confirm: true,
      total: 3334,
      items: [
        { id: a.items[1].id, cancelled: true },
        { id: a.items[2].id, cancelled: true },
      ],
      payoffTransactionId: payoff.id,
    });
    assert.equal(view.unbilledTotal, 0);
    assert.equal(view.payoffTransactionId, payoff.id);
  });

  it('upgrades older exports and round-trips agreements', async () => {
    const { ctx, store, body } = await setup();
    await createInstallment(ctx, body);
    const payload = exportData(ctx);
    const target = {
      async replace(data) {
        this.data = data;
      },
    };
    await importData({ store: target }, payload);
    assert.deepEqual(
      target.data.creditInstallments,
      store.data.creditInstallments,
    );
    const old = structuredClone(store.data);
    delete old.creditInstallments;
    const migrated = migrateStore(old, STORE_VERSION - 1);
    assert.deepEqual(migrated.creditInstallments, []);
    assert.equal(old.creditInstallments, undefined);
  });

  it('keeps projected new charges separate from opening debt', () => {
    const schedule = payoffSchedule({
      balance: -1000,
      apr: 0,
      minimumPayment: 1000,
      startDate: '2026-12-01',
      newCharges: { 3: 500 },
    });
    assert.equal(schedule.months[0].openingBalance, 1000);
    assert.equal(schedule.months[2].newCharges, 500);
    assert.equal(schedule.payoffMonth, 3);
  });
});

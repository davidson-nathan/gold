import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  matchEntryAccounts,
  parseEntryTsv,
  parseQuickLine,
} from '../../server/domain/transaction-entry.js';
import {
  reserveDue,
  reserveOccurrences,
} from '../../server/domain/reserves.js';
import { projectedExpenses } from '../../server/domain/forecast.js';
import { accountBalances } from '../../server/domain/ledger.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { migrateStore } from '../../server/store/migrations.js';
import {
  createGoal,
  addContribution,
  updateGoal,
  deleteContribution,
} from '../../server/services/goals.js';
import {
  correctReserve,
  getReserve,
  settleReserve,
  skipReserve,
} from '../../server/services/reserves.js';
import {
  createTransaction,
  updateTransaction,
  deleteTransaction,
} from '../../server/services/transactions.js';
import {
  applyBulkEdit,
  createBatch,
  deleteTemplate,
  listTemplates,
  previewBatch,
  previewBulkEdit,
  saveTemplate,
  undoBatch,
} from '../../server/services/transaction-batches.js';

const now = () => new Date('2026-01-01T12:00:00.000Z');
const accountId = '11111111-1111-4111-8111-111111111111';
const account2 = '22222222-2222-4222-8222-222222222222';
function memoryStore() {
  let data = createEmptyStore();
  const account = {
    id: accountId,
    name: 'Checking',
    type: 'checking',
    currency: 'BRL',
    initialBalance: 1000000,
    color: '#c9951b',
    note: null,
    archived: false,
    createdAt: now().toISOString(),
    updatedAt: now().toISOString(),
  };
  data.accounts.push(account, {
    ...account,
    id: account2,
    name: 'Savings',
    type: 'savings',
  });
  let queue = Promise.resolve();
  return {
    get data() {
      return data;
    },
    update(fn) {
      const job = queue.then(async () => {
        const draft = structuredClone(data);
        await fn(draft);
        validateStore(draft);
        data = draft;
      });
      queue = job.catch(() => {});
      return job;
    },
  };
}
const row = {
  date: '2026-01-01',
  kind: 'expense',
  accountId,
  payee: 'Market',
  amount: 18500,
  status: 'cleared',
  categoryId: createEmptyStore().categories.find((c) => c.kind === 'expense')
    .id,
};

describe('local entry and atomic batches', () => {
  it('parses decimal currencies without guessing ambiguous separators', () => {
    assert.equal(parseQuickLine('39,90 Netflix', 'BRL', 'pt-BR').amount, 3990);
    assert.equal(parseQuickLine('39.90 Netflix', 'USD', 'en-US').amount, 3990);
    assert.ok(parseQuickLine('1,234 Market', 'USD').error);
    assert.equal(parseQuickLine('1,234.56 Market', 'USD').amount, 123456);
    assert.equal(parseQuickLine('1.234,56 Market', 'BRL').amount, 123456);
    assert.ok(parseQuickLine('0 Market', 'USD').error);
    assert.equal(
      matchEntryAccounts('Cash', [{ name: 'Cash A' }, { name: 'Cash' }])[0]
        .name,
      'Cash',
    );
    assert.deepEqual(
      parseEntryTsv('2026-01-01\texpense\tChecking\tMarket\t10\r\n'),
      [['2026-01-01', 'expense', 'Checking', 'Market', '10']],
    );
  });
  it('previews duplicates, rejects partial writes, retries safely and guards undo', async () => {
    const store = memoryStore();
    const context = { store, now };
    const rows = [row, { ...row }];
    const preview = await previewBatch(context, { rows });
    assert.deepEqual(preview.duplicates, [1]);
    assert.equal(store.data.transactions.length, 0);
    await assert.rejects(
      createBatch(context, { rows, requestId: randomUUID() }),
    );
    assert.equal(store.data.transactions.length, 0);
    rows[1] = { ...row, allowDuplicate: true };
    const body = { rows, requestId: randomUUID() };
    const result = await createBatch(context, body);
    assert.deepEqual(await createBatch(context, body), result);
    assert.equal(store.data.transactions.length, 2);
    await updateTransaction(context, result.ids[0], { note: 'Changed' });
    await assert.rejects(undoBatch(context, result.receiptId));
    assert.equal(store.data.transactions.length, 2);
  });
  it('previews revision-guarded bulk edits and undoes unchanged records', async () => {
    const store = memoryStore();
    const context = { store, now };
    const created = await createBatch(context, {
      rows: [row, { ...row, payee: 'Other' }],
      requestId: randomUUID(),
    });
    const rows = store.data.transactions.map((t) => {
      // The list exposes a revision of the stored record.
      return { id: t.id, revision: null };
    });
    const { getTransaction } =
      await import('../../server/services/transactions.js');
    for (const r of rows) r.revision = getTransaction(context, r.id).revision;
    const body = {
      rows,
      changes: { tags: ['food'] },
      tagMode: 'add',
      requestId: randomUUID(),
    };
    assert.equal((await previewBulkEdit(context, body)).preview.length, 2);
    await updateTransaction(context, created.ids[0], {
      note: 'Concurrent edit',
    });
    await assert.rejects(applyBulkEdit(context, body));
    assert.deepEqual(store.data.transactions[1].tags, []);
    rows[0].revision = getTransaction(context, rows[0].id).revision;
    const result = await applyBulkEdit(context, body);
    assert.deepEqual(store.data.transactions[1].tags, ['food']);
    await undoBatch(context, result.receiptId);
    assert.deepEqual(store.data.transactions[1].tags, []);
  });
  it('validates template references and preserves them in exports', async () => {
    const store = memoryStore();
    const categoryId = store.data.categories.find(
      (c) => c.kind === 'expense',
    ).id;
    const t = await saveTemplate(
      { store },
      { name: 'Groceries', kind: 'expense', accountId, categoryId },
    );
    assert.equal(listTemplates({ store }).items[0].id, t.id);
    validateStore(structuredClone(store.data));
    await assert.rejects(
      saveTemplate({ store }, { name: 'Bad', kind: 'income', categoryId }),
    );
    await deleteTemplate({ store }, t.id);
    assert.equal(store.data.transactionTemplates.length, 0);
  });
});

describe('annual reserves', () => {
  it('preserves original leap and month-end anchors', () => {
    const reserve = {
      anchor: '2024-02-29',
      anchorIndex: 0,
      intervalMonths: 12,
    };
    assert.equal(reserveDue(reserve, 1), '2025-02-28');
    assert.equal(reserveDue(reserve, 4), '2028-02-29');
    assert.equal(
      reserveDue({ ...reserve, anchor: '2026-01-31', intervalMonths: 1 }, 2),
      '2026-03-31',
    );
  });
  it('funds, settles once, carries unspent funds, and protects linked history', async () => {
    const store = memoryStore();
    const context = { store, now };
    const goal = await createGoal(context, {
      name: 'Insurance',
      currency: 'BRL',
      targetAmount: 120000,
      linkedAccountId: account2,
      reserve: { anchor: '2026-12-31', intervalMonths: 12 },
    });
    assert.equal(goal.reserveSummary.open.requiredMonthly, 10000);
    await addContribution(context, goal.id, {
      date: '2026-01-01',
      amount: 30000,
    });
    assert.equal(getReserve(context, goal.id).open.gap, 90000);
    assert.equal(
      reserveOccurrences(store.data, '2026-12-01', '2026-12-31').length,
      1,
    );
    const expense = await createTransaction(context, {
      ...row,
      amount: 20000,
      payee: 'Insurance',
    });
    const cycleId = getReserve(context, goal.id).open.id;
    const body = {
      cycleId,
      date: '2026-01-01',
      expenseId: expense.id,
      amount: 20000,
      close: true,
    };
    const summary = await settleReserve(context, goal.id, body);
    assert.equal(summary.open.carryIn, 10000);
    assert.equal(summary.open.dueDate, '2027-12-31');
    await assert.rejects(settleReserve(context, goal.id, body));
    await assert.rejects(deleteTransaction(context, expense.id));
    await assert.rejects(updateTransaction(context, expense.id, { amount: 1 }));
    const withdrawal = store.data.contributions.find(
      (c) => c.kind === 'withdrawal',
    );
    await assert.rejects(deleteContribution(context, withdrawal.id));
    await updateGoal(context, goal.id, { targetAmount: 150000 });
    assert.equal(getReserve(context, goal.id).open.target, 120000);
    await skipReserve(context, goal.id, { cycleId: summary.open.id });
    assert.equal(getReserve(context, goal.id).open.target, 150000);
    assert.equal(getReserve(context, goal.id).open.carryIn, 10000);
  });
  it('handles partial settlements and explicit refund corrections without new cash', async () => {
    const store = memoryStore();
    const context = { store, now };
    const goal = await createGoal(context, {
      name: 'Tax',
      currency: 'BRL',
      targetAmount: 50000,
      reserve: { anchor: '2026-01-31', intervalMonths: 12 },
    });
    await addContribution(context, goal.id, {
      date: '2026-01-01',
      amount: 10000,
    });
    const cycleId = getReserve(context, goal.id).open.id;
    const summary = await settleReserve(context, goal.id, {
      cycleId,
      date: '2026-01-01',
      expense: { ...row, amount: 15000 },
      amount: 10000,
      close: false,
    });
    assert.equal(summary.open.unfunded, 5000);
    const refund = await createTransaction(context, {
      ...row,
      kind: 'income',
      categoryId: store.data.categories.find((c) => c.kind === 'income').id,
      amount: 3000,
      payee: 'Refund',
    });
    const count = store.data.transactions.length;
    const corrected = await correctReserve(context, goal.id, {
      cycleId,
      refundId: refund.id,
      amount: 3000,
    });
    assert.equal(corrected.open.saved, 3000);
    assert.equal(store.data.transactions.length, count);
    await assert.rejects(
      correctReserve(context, goal.id, {
        cycleId,
        refundId: refund.id,
        amount: 1,
      }),
    );
    assert.equal(
      projectedExpenses(store.data, '2026-01', store.data.settings, now)
        .committed,
      Math.round(35000 / 5.4),
    );
  });
  it('migrates version five books without changing ordinary goals', () => {
    const old = createEmptyStore();
    delete old.transactionTemplates;
    delete old.batchReceipts;
    const migrated = migrateStore(old, 5);
    assert.deepEqual(migrated.transactionTemplates, []);
    assert.deepEqual(migrated.batchReceipts, []);
    assert.equal(Object.hasOwn(old, 'transactionTemplates'), false);
  });
});

describe('reserve transfer and forecast safeguards', () => {
  it('commits linked transfers and withdrawals together and keeps expense spending separate', async () => {
    const store = memoryStore();
    const context = { store, now };
    const goal = await createGoal(context, {
      name: 'Vehicle tax',
      currency: 'BRL',
      targetAmount: 120000,
      linkedAccountId: account2,
      reserve: { anchor: '2026-12-31', intervalMonths: 12 },
    });
    await addContribution(context, goal.id, {
      date: '2026-01-01',
      amount: 30000,
    });
    const cycleId = getReserve(context, goal.id).open.id;
    const expense = await createTransaction(context, { ...row, amount: 20000 });
    const summary = await settleReserve(context, goal.id, {
      cycleId,
      date: '2026-01-01',
      expenseId: expense.id,
      amount: 20000,
      close: true,
      transferToAccountId: accountId,
    });
    assert.equal(summary.open.carryIn, 10000);
    assert.equal(
      store.data.transactions.filter((t) => t.kind === 'expense').length,
      1,
    );
    assert.equal(
      store.data.transactions.filter((t) => t.kind === 'transfer').length,
      1,
    );
    assert.equal(
      store.data.contributions.filter((c) => c.kind === 'withdrawal').length,
      1,
    );
    const transfer = store.data.transactions.find((t) => t.kind === 'transfer');
    await assert.rejects(deleteTransaction({ store, now }, transfer.id));
    validateStore(store.data);
  });
  it('shows overdue gaps without future deposits', async () => {
    const store = memoryStore();
    const goal = await createGoal(
      { store, now },
      {
        name: 'Overdue',
        currency: 'BRL',
        targetAmount: 10000,
        reserve: { anchor: '2025-12-31', intervalMonths: 12 },
      },
    );
    assert.equal(goal.reserveSummary.open.requiredMonthly, 10000);
    assert.equal(goal.reserveSummary.open.overdue, true);
    assert.deepEqual(goal.reserveSummary.open.depositDates, []);
  });
});

describe('sample month reconciliation', () => {
  it('keeps repeated card purchases and refunds in their native currencies', async () => {
    const store = memoryStore();
    const cardBr = randomUUID();
    const cardUs = randomUUID();
    await store.update((draft) => {
      const base = draft.accounts[0];
      draft.accounts.push(
        {
          ...base,
          id: cardBr,
          name: 'BR card',
          type: 'credit',
          currency: 'BRL',
          initialBalance: 0,
          creditLimit: 100000,
          statementDay: 10,
          dueDay: 20,
        },
        {
          ...base,
          id: cardUs,
          name: 'US card',
          type: 'credit',
          currency: 'USD',
          initialBalance: 0,
          creditLimit: 100000,
          statementDay: 10,
          dueDay: 20,
        },
      );
    });
    const categoryId = store.data.categories.find(
      (c) => c.kind === 'expense',
    ).id;
    const incomeId = store.data.categories.find((c) => c.kind === 'income').id;
    const rows = [
      { ...row, accountId: cardBr, categoryId, amount: 5400 },
      {
        ...row,
        accountId: cardBr,
        categoryId,
        amount: 5400,
        allowDuplicate: true,
      },
      { ...row, accountId: cardUs, categoryId, amount: 1000 },
      {
        ...row,
        accountId: cardUs,
        categoryId: incomeId,
        kind: 'income',
        amount: 500,
        payee: 'Refund',
      },
    ];
    await createBatch({ store, now }, { rows, requestId: randomUUID() });
    const balances = accountBalances(store.data);
    assert.equal(balances[cardBr], -10800);
    assert.equal(balances[cardUs], -500);
    assert.equal(
      projectedExpenses(store.data, '2026-01', store.data.settings, now).spent,
      3000,
    );
  });
});

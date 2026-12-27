import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import {
  createAccount,
  deleteAccount,
} from '../../server/services/accounts.js';
import {
  createTransaction,
  deleteTransaction,
} from '../../server/services/transactions.js';
import { restoreDeletion } from '../../server/services/deletion-recovery.js';
import {
  exportData,
  importData,
  loadDemoData,
  resetData,
} from '../../server/services/data.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { STORE_VERSION } from '../../server/store/migrations.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';

async function setup(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'gold-safe-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = await openStore({ dataDir, bookId: 'test', ...options });
  await store.commitSchema(createEmptyStore(), STORE_VERSION, {
    backup: false,
  });
  t.after(() => store.close());
  return { store, dataDir };
}

function readData(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Object.fromEntries(
      db
        .prepare('SELECT key, value FROM store_entries')
        .all()
        .map(({ key, value }) => [key, JSON.parse(value)]),
    );
  } finally {
    db.close();
  }
}

describe('safe replacements', () => {
  it('preserves memory and reopened data on validation, serialization, backup and commit failures', async (t) => {
    let failure = '';
    function openDatabase(file) {
      const db = new DatabaseSync(file);
      return new Proxy(db, {
        get(target, property) {
          if (property === 'exec')
            return (sql) => {
              if (
                (failure === 'backup' && sql.startsWith('VACUUM INTO')) ||
                (failure === 'commit' && sql === 'COMMIT')
              )
                throw new Error('injected');
              return target.exec(sql);
            };
          const value = Reflect.get(target, property);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    }
    const { store, dataDir } = await setup(t, { openDatabase });
    const original = structuredClone(store.data);
    const candidate = createEmptyStore();
    candidate.settings.currency = 'BRL';
    await assert.rejects(
      store.replace({ bad: 1 }, { validate: validateStore }),
    );
    await assert.rejects(store.replace({ bad: 1n }));
    for (failure of ['backup', 'commit']) {
      await assert.rejects(
        store.replace(candidate, {
          validate: validateStore,
          version: STORE_VERSION,
        }),
        {
          code:
            failure === 'backup' ? 'BACKUP_WRITE_FAILED' : 'REPLACEMENT_FAILED',
        },
      );
      assert.deepEqual(store.data, original);
      assert.deepEqual(readData(store.dbPath), original);
    }
    failure = '';
    await store.close();
    const reopened = await openStore({ dataDir });
    assert.deepEqual(reopened.data, original);
    assert.equal(reopened.schemaVersion, STORE_VERSION);
    await reopened.close();
  });

  it('queues reset, demo and import with a pre-operation snapshot', async (t) => {
    const { store } = await setup(t);
    const original = exportData({ store });
    const update = store.update((draft) => {
      draft.settings.currency = 'BRL';
    });
    const reset = resetData({ store });
    await Promise.all([update, reset]);
    assert.equal(store.data.settings.currency, 'BRL');
    await loadDemoData({ store }, { profile: 'usd' });
    await importData({ store }, original);
    assert.deepEqual(store.data, original.data);
    const names = await readdir(store.backupDir);
    for (const operation of ['reset', 'demo', 'import'])
      assert.ok(names.some((name) => name.startsWith(`pre-${operation}-`)));
    const resetFile = names.find((name) => name.startsWith('pre-reset-'));
    assert.equal(
      readData(join(store.backupDir, resetFile)).settings.currency,
      'BRL',
    );
  });
});

describe('deletion recovery', () => {
  it('persists undo across restart, restores balances and rejects conflicts and expiry', async (t) => {
    let time = new Date('2026-06-15T12:00:00.000Z');
    const now = () => time;
    const { store, dataDir } = await setup(t, { now });
    const account = await createAccount(
      { store, now },
      { name: 'Cash', type: 'cash' },
    );
    const transaction = await createTransaction(
      { store, now },
      {
        accountId: account.id,
        date: '2026-06-15',
        kind: 'income',
        amount: 1200,
        payee: 'Salary',
        categoryId: store.data.categories.find(
          (category) => category.kind === 'income',
        ).id,
      },
    );
    const original = structuredClone(store.data);
    const recovery = await deleteTransaction({ store }, transaction.id);
    await assert.rejects(deleteAccount({ store }, 'missing'));
    await store.close();
    const reopened = await openStore({ dataDir, now });
    try {
      assert.equal((await reopened.listRecovery())[0].token, recovery.token);
      await restoreDeletion({ store: reopened }, recovery.token);
      assert.deepEqual(reopened.data, original);
      await assert.rejects(
        restoreDeletion({ store: reopened }, recovery.token),
        { code: 'UNDO_NOT_FOUND' },
      );
      const second = await deleteTransaction(
        { store: reopened },
        transaction.id,
      );
      await reopened.update((draft) =>
        draft.transactions.push(structuredClone(original.transactions[0])),
      );
      await assert.rejects(restoreDeletion({ store: reopened }, second.token), {
        code: 'UNDO_CONFLICT',
      });
      assert.equal((await reopened.listRecovery()).length, 1);
      time = new Date('2026-07-16T12:00:00.000Z');
      await assert.rejects(restoreDeletion({ store: reopened }, second.token), {
        code: 'UNDO_EXPIRED',
      });
      assert.deepEqual(await reopened.listRecovery(), []);
    } finally {
      await reopened.close();
    }
  });

  it('restores an unreferenced account and retains recovery when its identifier conflicts', async (t) => {
    const { store } = await setup(t);
    const account = await createAccount(
      { store },
      { name: 'Cash', type: 'cash' },
    );
    const recovery = await deleteAccount({ store }, account.id);
    await store.update((draft) =>
      draft.accounts.push(structuredClone(store.data.accounts[0] ?? account)),
    );
    await assert.rejects(restoreDeletion({ store }, recovery.token), {
      code: 'UNDO_CONFLICT',
    });
    await store.update((draft) => {
      draft.accounts = [];
    });
    await restoreDeletion({ store }, recovery.token);
    assert.equal(store.data.accounts[0].id, account.id);
  });

  it('rejects missing references and allows retry after restoring the dependency', async (t) => {
    const { store } = await setup(t);
    const account = await createAccount(
      { store },
      { name: 'Cash', type: 'cash' },
    );
    const transaction = await createTransaction(
      { store },
      {
        accountId: account.id,
        date: '2026-06-15',
        kind: 'income',
        amount: 1200,
        payee: 'Salary',
        categoryId: store.data.categories.find(
          (category) => category.kind === 'income',
        ).id,
      },
    );
    const transactionUndo = await deleteTransaction({ store }, transaction.id);
    const accountUndo = await deleteAccount({ store }, account.id);
    await assert.rejects(restoreDeletion({ store }, transactionUndo.token), {
      code: 'UNDO_CONFLICT',
    });
    assert.equal((await store.listRecovery()).length, 2);
    await restoreDeletion({ store }, accountUndo.token);
    await restoreDeletion({ store }, transactionUndo.token);
    assert.doesNotThrow(() => validateStore(store.data));
  });
});

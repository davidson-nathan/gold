import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { openStore } from '../../server/store/sqlite-store.js';

const STORE_FILE = 'gold.db';
const BACKUP_DIRECTORY = 'backups';
const CORRUPT_FILE = /^corrupt-\d{8}-\d{6}(?:-\d+)?\.db$/;

async function createDataDir(t) {
  const directory = await mkdtemp(join(tmpdir(), 'gold-sqlite-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function databasePath(dataDir) {
  return join(dataDir, STORE_FILE);
}

function backupPath(dataDir, name) {
  return join(dataDir, BACKUP_DIRECTORY, name);
}

async function listBackups(dataDir) {
  try {
    return (await readdir(join(dataDir, BACKUP_DIRECTORY))).sort();
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

function readStoredRows(file) {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = database.prepare('SELECT key, value FROM store_entries').all();
    const data = {};
    for (const row of rows) {
      data[row.key] = JSON.parse(row.value);
    }
    return data;
  } finally {
    database.close();
  }
}

function createRecordingFactory({ failOnCommit = false } = {}) {
  const calls = [];
  const handles = [];

  function openDatabase(file) {
    const real = new DatabaseSync(file);
    handles.push(real);
    return new Proxy(real, {
      get(target, property) {
        if (property === 'exec') {
          return (sql) => {
            calls.push(sql);
            if (failOnCommit && /^\s*commit\s*$/i.test(sql)) {
              throw new Error('simulated commit failure');
            }
            target.exec(sql);
          };
        }
        const value = Reflect.get(target, property);
        if (typeof value === 'function') {
          return value.bind(target);
        }
        return value;
      },
    });
  }

  return { openDatabase, calls, handles };
}

function isJournalPragma(sql) {
  return /^PRAGMA journal_mode\s*=\s*WAL$/i.test(sql.trim());
}

function isSynchronousPragma(sql) {
  return /^PRAGMA synchronous\s*=\s*FULL$/i.test(sql.trim());
}

function isCommit(sql) {
  return /^\s*commit\s*$/i.test(sql);
}

function isRollback(sql) {
  return /^\s*rollback\s*$/i.test(sql);
}

describe('sqlite store', () => {
  it('initializes an empty database with the store schema', async (t) => {
    const dataDir = await createDataDir(t);
    const store = await openStore({ dataDir, createEmpty: true });

    assert.deepEqual(store.data, {});
    assert.equal(store.recovered, null);
    assert.equal(store.dataDir, dataDir);
    assert.equal(store.dbPath, databasePath(dataDir));
    assert.ok(existsSync(databasePath(dataDir)));

    const database = new DatabaseSync(databasePath(dataDir));
    try {
      const table = database
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'store_entries'",
        )
        .get();
      assert.ok(table);
      assert.match(table.sql, /key TEXT PRIMARY KEY/);
      assert.match(table.sql, /value TEXT NOT NULL/);
    } finally {
      database.close();
    }

    await store.close();
  });

  it('runs the WAL and FULL pragmas on every open', async (t) => {
    const dataDir = await createDataDir(t);
    const factory = createRecordingFactory();

    const store = await openStore({
      dataDir,
      createEmpty: true,
      openDatabase: factory.openDatabase,
    });

    assert.ok(factory.calls.some(isJournalPragma));
    assert.ok(factory.calls.some(isSynchronousPragma));
    assert.equal(
      factory.handles[0].prepare('PRAGMA synchronous').get().synchronous,
      2,
    );
    assert.equal(
      factory.handles[0].prepare('PRAGMA journal_mode').get().journal_mode,
      'wal',
    );

    await store.close();
    const reopened = await openStore({
      dataDir,
      openDatabase: factory.openDatabase,
    });
    assert.equal(factory.calls.filter(isJournalPragma).length, 2);
    assert.equal(factory.calls.filter(isSynchronousPragma).length, 2);
    await reopened.close();
  });

  it('persists updates across reopen and checkpoints the WAL on close', async (t) => {
    const dataDir = await createDataDir(t);
    const state = {
      settings: { currency: 'USD', locale: 'en-US' },
      accounts: [{ id: 'account-1', name: 'Checking' }],
    };

    const store = await openStore({ dataDir });
    await store.update(async (draft) => {
      await Promise.resolve();
      Object.assign(draft, structuredClone(state));
    });
    await store.close();

    assert.deepEqual(await readdir(dataDir), [STORE_FILE]);

    const reopened = await openStore({ dataDir });
    assert.deepEqual(reopened.data, state);
    await reopened.close();
  });

  it('deletes rows for removed top-level keys', async (t) => {
    const dataDir = await createDataDir(t);
    const store = await openStore({ dataDir });

    await store.update((draft) => {
      draft.settings = { currency: 'USD' };
      draft.accounts = [{ id: 'account-1' }];
    });
    await store.update((draft) => {
      delete draft.accounts;
      draft.settings.currency = 'BRL';
    });

    assert.deepEqual(store.data, { settings: { currency: 'BRL' } });
    await store.close();

    const reopened = await openStore({ dataDir });
    assert.deepEqual(reopened.data, { settings: { currency: 'BRL' } });
    await reopened.close();
  });

  it('serializes concurrent updates in order', async (t) => {
    const dataDir = await createDataDir(t);
    const store = await openStore({ dataDir });

    const results = await Promise.all(
      Array.from({ length: 100 }, () =>
        store.update((draft) => {
          draft.counter = (draft.counter ?? 0) + 1;
        }),
      ),
    );

    assert.equal(store.data.counter, 100);
    assert.deepEqual(
      results.map((data) => data.counter),
      Array.from({ length: 100 }, (_, index) => index + 1),
    );
    await store.close();

    const reopened = await openStore({ dataDir });
    assert.equal(reopened.data.counter, 100);
    await reopened.close();
  });

  it('rejects a throwing mutator without changing memory or disk', async (t) => {
    const dataDir = await createDataDir(t);
    const store = await openStore({ dataDir });

    await store.update((draft) => {
      draft.settings = { currency: 'USD' };
    });
    const before = structuredClone(store.data);

    await assert.rejects(
      store.update(() => {
        throw new Error('mutator failed');
      }),
      /mutator failed/,
    );
    await assert.rejects(
      store.update(async () => {
        await Promise.resolve();
        throw new Error('async mutator failed');
      }),
      /async mutator failed/,
    );

    assert.deepEqual(store.data, before);
    await store.close();

    const reopened = await openStore({ dataDir });
    assert.deepEqual(reopened.data, before);
    await reopened.close();
  });

  it('rolls back a failing commit and keeps the previous state', async (t) => {
    const dataDir = await createDataDir(t);
    const seeded = await openStore({ dataDir });
    await seeded.replace({ settings: { currency: 'USD' } });
    await seeded.close();

    const factory = createRecordingFactory({ failOnCommit: true });
    const store = await openStore({
      dataDir,
      openDatabase: factory.openDatabase,
      now: () => new Date('2026-06-20T12:00:00'),
    });
    const before = structuredClone(store.data);

    await assert.rejects(
      store.update((draft) => {
        draft.settings.currency = 'BRL';
      }),
      /simulated commit failure/,
    );

    assert.deepEqual(store.data, before);
    assert.ok(factory.calls.some(isCommit));
    assert.ok(factory.calls.some(isRollback));
    await store.close();

    const reopened = await openStore({ dataDir });
    assert.deepEqual(reopened.data, before);
    await reopened.close();
  });

  it('writes one daily backup before the first write of each day', async (t) => {
    const dataDir = await createDataDir(t);
    let clock = new Date('2026-06-15T09:30:00');
    const store = await openStore({
      dataDir,
      now: () => new Date(clock),
    });
    const initial = {
      settings: { currency: 'USD' },
      accounts: [{ id: 'a' }],
    };

    await store.replace(initial);
    assert.deepEqual(await listBackups(dataDir), []);

    await store.update((draft) => {
      draft.accounts.push({ id: 'b' });
    });

    assert.deepEqual(await listBackups(dataDir), ['gold-2026-06-15.db']);
    assert.equal(
      existsSync(`${backupPath(dataDir, 'gold-2026-06-15.db')}-wal`),
      false,
    );
    assert.deepEqual(
      readStoredRows(backupPath(dataDir, 'gold-2026-06-15.db')),
      initial,
    );

    await store.update((draft) => {
      draft.accounts.push({ id: 'c' });
    });
    assert.deepEqual(await listBackups(dataDir), ['gold-2026-06-15.db']);

    const beforeNextDay = structuredClone(store.data);
    clock = new Date('2026-06-16T08:00:00');
    await store.update((draft) => {
      draft.accounts.push({ id: 'd' });
    });

    assert.deepEqual(await listBackups(dataDir), [
      'gold-2026-06-15.db',
      'gold-2026-06-16.db',
    ]);
    assert.deepEqual(
      readStoredRows(backupPath(dataDir, 'gold-2026-06-16.db')),
      beforeNextDay,
    );

    await store.close();
  });

  it('keeps the 14 newest daily backups', async (t) => {
    const dataDir = await createDataDir(t);
    let clock = new Date('2026-06-01T09:00:00');
    const store = await openStore({
      dataDir,
      now: () => new Date(clock),
    });

    await store.replace({ counter: 0 });
    for (let day = 1; day <= 15; day += 1) {
      clock = new Date(2026, 5, day, 9, 0, 0);
      await store.update((draft) => {
        draft.counter += 1;
      });
    }

    const backups = await listBackups(dataDir);
    assert.equal(backups.length, 14);
    assert.equal(backups.includes('gold-2026-06-01.db'), false);
    assert.equal(backups.includes('gold-2026-06-02.db'), true);
    assert.equal(backups.includes('gold-2026-06-15.db'), true);
    await store.close();
  });

  it('replaces the store in one transaction and keeps a pre-import backup', async (t) => {
    const dataDir = await createDataDir(t);
    const store = await openStore({
      dataDir,
      now: () => new Date('2026-06-15T10:20:30'),
    });
    const previous = {
      settings: { currency: 'USD' },
      accounts: [{ id: 'a' }],
      transactions: [{ id: 't' }],
    };

    await store.replace(previous);
    assert.deepEqual(await listBackups(dataDir), []);

    const next = { settings: { currency: 'BRL' }, budgets: [{ id: 'b' }] };
    await store.replace(next);

    assert.deepEqual(store.data, next);
    assert.deepEqual(await listBackups(dataDir), [
      'pre-import-20260615-102030.db',
    ]);
    assert.deepEqual(
      readStoredRows(backupPath(dataDir, 'pre-import-20260615-102030.db')),
      previous,
    );

    await store.close();
    const reopened = await openStore({ dataDir });
    assert.deepEqual(reopened.data, next);
    await reopened.close();
  });

  it('adds a numeric suffix when a pre-import backup name already exists', async (t) => {
    const dataDir = await createDataDir(t);
    const store = await openStore({
      dataDir,
      now: () => new Date('2026-06-15T10:20:30'),
    });

    await store.replace({ version: 1 });
    await store.replace({ version: 2 });
    await store.replace({ version: 3 });

    assert.deepEqual(await listBackups(dataDir), [
      'pre-import-20260615-102030-1.db',
      'pre-import-20260615-102030.db',
    ]);
    assert.deepEqual(
      readStoredRows(backupPath(dataDir, 'pre-import-20260615-102030.db')),
      { version: 1 },
    );
    assert.deepEqual(
      readStoredRows(backupPath(dataDir, 'pre-import-20260615-102030-1.db')),
      { version: 2 },
    );
    await store.close();
  });

  it('recovers from the newest backup when the database is unreadable', async (t) => {
    const dataDir = await createDataDir(t);
    let clock = new Date('2026-06-15T09:00:00');
    const store = await openStore({
      dataDir,
      now: () => new Date(clock),
    });
    const initial = {
      settings: { currency: 'USD' },
      accounts: [{ id: 'a' }],
    };

    await store.replace(initial);
    clock = new Date('2026-06-16T09:00:00');
    await store.update((draft) => {
      draft.settings.currency = 'BRL';
    });
    await store.close();

    const garbage = Buffer.from(
      'this file is not a sqlite database\n'.repeat(40),
    );
    await writeFile(databasePath(dataDir), garbage);

    const recovered = await openStore({
      dataDir,
      now: () => new Date(clock),
    });
    assert.equal(recovered.recovered, 'backup');
    assert.deepEqual(recovered.data, initial);

    const files = await readdir(join(dataDir, BACKUP_DIRECTORY));
    const corrupt = files.filter((name) => CORRUPT_FILE.test(name));
    assert.equal(corrupt.length, 1);
    assert.deepEqual(await readFile(backupPath(dataDir, corrupt[0])), garbage);

    await recovered.update((draft) => {
      draft.accounts.push({ id: 'b' });
    });
    assert.deepEqual(recovered.data, {
      settings: { currency: 'USD' },
      accounts: [{ id: 'a' }, { id: 'b' }],
    });
    await recovered.close();
  });

  it('recovers a truncated database from the newest backup', async (t) => {
    const dataDir = await createDataDir(t);
    let clock = new Date('2026-06-15T09:00:00');
    const store = await openStore({
      dataDir,
      now: () => new Date(clock),
    });

    await store.replace({ version: 1 });
    clock = new Date('2026-06-16T09:00:00');
    await store.update((draft) => {
      draft.version = 2;
    });
    clock = new Date('2026-06-17T09:00:00');
    await store.update((draft) => {
      draft.version = 3;
    });
    await store.close();

    const contents = await readFile(databasePath(dataDir));
    await writeFile(databasePath(dataDir), contents.subarray(0, 60));

    const recovered = await openStore({
      dataDir,
      now: () => new Date(clock),
    });
    assert.equal(recovered.recovered, 'backup');
    assert.deepEqual(recovered.data, { version: 2 });
    await recovered.close();
  });

  it('resets an unreadable database when no backup exists', async (t) => {
    const dataDir = await createDataDir(t);
    await writeFile(
      databasePath(dataDir),
      Buffer.from('definitely not sqlite\n'.repeat(40)),
    );

    const store = await openStore({ dataDir });
    assert.equal(store.recovered, 'reset');
    assert.deepEqual(store.data, {});

    const files = await readdir(join(dataDir, BACKUP_DIRECTORY));
    assert.equal(files.filter((name) => CORRUPT_FILE.test(name)).length, 1);

    const database = new DatabaseSync(databasePath(dataDir));
    try {
      const table = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'store_entries'",
        )
        .get();
      assert.ok(table);
    } finally {
      database.close();
    }

    await store.close();
  });

  it('initializes a zero-byte database file', async (t) => {
    const dataDir = await createDataDir(t);
    await writeFile(databasePath(dataDir), '');

    const store = await openStore({ dataDir, createEmpty: true });
    assert.equal(store.recovered, null);
    assert.deepEqual(store.data, {});

    await store.update((draft) => {
      draft.settings = { currency: 'USD' };
    });
    await store.close();

    const reopened = await openStore({ dataDir });
    assert.deepEqual(reopened.data, { settings: { currency: 'USD' } });
    await reopened.close();
  });

  it('closes idempotently and rejects writes after close', async (t) => {
    const dataDir = await createDataDir(t);
    const store = await openStore({ dataDir });
    await store.update((draft) => {
      draft.settings = { currency: 'USD' };
    });

    await store.close();
    await store.close();

    await assert.rejects(
      store.update((draft) => {
        draft.settings.currency = 'BRL';
      }),
      /closed/,
    );
    await assert.rejects(store.replace({}), /closed/);
    assert.deepEqual(await readdir(dataDir), [STORE_FILE]);
  });
});

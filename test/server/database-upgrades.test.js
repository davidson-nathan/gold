import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { startServer } from '../../server/server.js';
import { exportData, importData } from '../../server/services/data.js';
import { createBookManager } from '../../server/store/books.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { migrateStore, STORE_VERSION } from '../../server/store/migrations.js';
import { generateSampleDataset } from '../../server/store/samples.js';
import { openStore } from '../../server/store/sqlite-store.js';

const now = () => new Date('2026-06-15T12:00:00.000Z');

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'gold-upgrade-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

async function seed(path, data, version = null) {
  const store = await openStore({ dataDir: path, now });
  try {
    if (version === null) await store.replace(data);
    else await store.commitSchema(data, version, { backup: false });
  } finally {
    await store.close();
  }
}

async function read(path) {
  const store = await openStore({ dataDir: path, now });
  try {
    return { data: structuredClone(store.data), version: store.schemaVersion };
  } finally {
    await store.close();
  }
}

function failingDatabase(failure) {
  return (path) => {
    const database = new DatabaseSync(path);
    return new Proxy(database, {
      get(target, property) {
        if (property === 'exec') {
          return (sql) => {
            if (
              (failure === 'backup' && sql.startsWith('VACUUM INTO')) ||
              (failure === 'commit' && sql === 'COMMIT')
            ) {
              throw new Error(`Simulated ${failure} failure.`);
            }
            return target.exec(sql);
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  };
}

describe('database upgrades', () => {
  it('runs registered steps in order without changing the source', () => {
    const original = createEmptyStore();
    const steps = [];
    const migrations = new Map([
      [
        1,
        (draft) => {
          steps.push(1);
          draft.settings.locale = 'pt-BR';
          return draft;
        },
      ],
      [
        2,
        (draft) => {
          steps.push(2);
          draft.settings.theme = 'dark';
          return draft;
        },
      ],
    ]);
    const result = migrateStore(original, 1, { current: 3, migrations });
    assert.deepEqual(steps, [1, 2]);
    assert.equal(result.settings.locale, 'pt-BR');
    assert.equal(result.settings.theme, 'dark');
    assert.equal(original.settings.locale, 'en-US');
    assert.throws(
      () =>
        migrateStore(original, 1, {
          current: 3,
          migrations: new Map([[1, (draft) => draft]]),
        }),
      /Missing migration from version 2/,
    );
  });

  it('upgrades a legacy book once, preserving records and a recoverable snapshot', async (t) => {
    const dataDir = await directory(t);
    const legacy = generateSampleDataset('family', { today: '2026-06-15' });
    delete legacy.investmentLots;
    delete legacy.indexObservations;
    await seed(dataDir, legacy);
    const manager = createBookManager({ dataDir, now });
    await manager.initialize();
    await manager.open('personal');
    assert.deepEqual(manager.data.transactions, legacy.transactions);
    assert.equal(manager.data.investmentLots.length, legacy.holdings.length);
    assert.ok(
      manager.data.investmentLots.every((lot) => lot.origin === 'opening'),
    );
    await manager.closeBook();
    const upgraded = await read(dataDir);
    assert.equal(upgraded.version, STORE_VERSION);
    const backups = (await readdir(join(dataDir, 'backups'))).filter((name) =>
      name.startsWith('pre-upgrade-'),
    );
    assert.equal(backups.length, 1);
    const database = new DatabaseSync(join(dataDir, 'backups', backups[0]), {
      readOnly: true,
    });
    try {
      const rows = database
        .prepare('SELECT key, value FROM store_entries')
        .all();
      assert.deepEqual(
        Object.fromEntries(
          rows.map(({ key, value }) => [key, JSON.parse(value)]),
        ),
        legacy,
      );
      assert.equal(
        database.prepare('SELECT version FROM store_metadata').get(),
        undefined,
      );
    } finally {
      database.close();
    }
    await manager.open('personal');
    await manager.shutdown();
    assert.equal(
      (await readdir(join(dataDir, 'backups'))).filter((name) =>
        name.startsWith('pre-upgrade-'),
      ).length,
      1,
    );
  });

  for (const failure of ['backup', 'commit', 'validation']) {
    it(`leaves the original and version intact after a ${failure} failure`, async (t) => {
      const dataDir = await directory(t);
      const legacy = createEmptyStore();
      delete legacy.categoryRules;
      if (failure === 'validation') legacy.accounts = 'invalid';
      await seed(dataDir, legacy, 1);
      const manager = createBookManager({
        dataDir,
        now,
        openStore: (options) =>
          openStore({
            ...options,
            openDatabase: failingDatabase(failure),
          }),
      });
      await manager.initialize();
      await assert.rejects(manager.open('personal'), {
        code: 'BOOK_UPGRADE_FAILED',
      });
      assert.deepEqual(await read(dataDir), { data: legacy, version: 1 });
      assert.equal(
        (await manager.list()).openingError.code,
        'BOOK_UPGRADE_FAILED',
      );
      await manager.shutdown();
    });
  }

  it('posts recurring entries only after the upgrade snapshot and commit', async (t) => {
    const dataDir = await directory(t);
    const legacy = generateSampleDataset('family', { today: '2026-06-15' });
    delete legacy.categoryRules;
    await seed(dataDir, legacy);
    const later = () => new Date('2026-06-28T12:00:00.000Z');
    const manager = createBookManager({ dataDir, now: later });
    await manager.initialize();
    await manager.open('personal');
    assert.ok(manager.data.transactions.length > legacy.transactions.length);
    const backup = (await readdir(join(dataDir, 'backups'))).find((name) =>
      name.startsWith('pre-upgrade-'),
    );
    const database = new DatabaseSync(join(dataDir, 'backups', backup), {
      readOnly: true,
    });
    try {
      const row = database
        .prepare("SELECT value FROM store_entries WHERE key = 'transactions'")
        .get();
      assert.deepEqual(JSON.parse(row.value), legacy.transactions);
    } finally {
      database.close();
      await manager.shutdown();
    }
  });

  it('initializes new books and refuses future versions across switches and startup', async (t) => {
    const dataDir = await directory(t);
    const manager = createBookManager({ dataDir, now });
    await manager.initialize();
    const first = await manager.create({ name: 'First' });
    const second = await manager.create({ name: 'Second' });
    const firstDir = join(dataDir, 'books', first.id);
    const secondDir = join(dataDir, 'books', second.id);
    assert.equal((await read(firstDir)).version, STORE_VERSION);
    const future = createEmptyStore();
    await seed(secondDir, future, STORE_VERSION + 1);
    await manager.open(first.id);
    await assert.rejects(manager.open(second.id), {
      code: 'BOOK_VERSION_UNSUPPORTED',
    });
    assert.deepEqual((await manager.list()).activeId, first.id);
    assert.deepEqual(await read(secondDir), {
      data: future,
      version: STORE_VERSION + 1,
    });
    await manager.open(first.id);
    await manager.shutdown();
    await seed(firstDir, future, STORE_VERSION + 1);
    const server = await startServer({ dataDir, port: 0, now });
    try {
      const listing = await server.store.list();
      assert.equal(listing.activeId, null);
      assert.equal(listing.openingError.code, 'BOOK_VERSION_UNSUPPORTED');
      assert.match(listing.openingError.message, /Update Gold/);
    } finally {
      await server.close();
    }
  });

  it('upgrades old exports and rejects newer or invalid exports before replacement', async () => {
    const data = createEmptyStore();
    delete data.categoryRules;
    const store = {
      data: createEmptyStore(),
      async replace(next) {
        this.data = next;
      },
    };
    await importData({ store }, { schemaVersion: 1, data });
    assert.deepEqual(store.data.categoryRules, []);
    assert.equal(Object.hasOwn(data, 'categoryRules'), false);
    assert.equal(exportData({ store, now }).schemaVersion, STORE_VERSION);
    const previous = structuredClone(store.data);
    await assert.rejects(
      importData({ store }, { schemaVersion: STORE_VERSION + 1, data }),
      {
        code: 'UNPROCESSABLE',
      },
    );
    await assert.rejects(importData({ store }, { schemaVersion: 2, data }), {
      code: 'UNPROCESSABLE',
    });
    assert.deepEqual(store.data, previous);
  });
});

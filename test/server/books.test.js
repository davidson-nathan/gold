import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { bookClosed } from '../../server/errors.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import {
  readRegistry,
  repairRegistry,
  writeRegistry,
} from '../../server/store/book-registry.js';
import { createBookManager } from '../../server/store/books.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { validateStore } from '../../server/store/schema.js';
import { createDemoData } from '../../server/store/seed.js';

const NOW = () => new Date('2026-12-18T12:34:56.000Z');

async function makeManager(t, data = createEmptyStore(), managerOptions = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'gold-books-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = await openStore({ dataDir, now: NOW });
  await store.replace(data);
  await store.close();
  await repairRegistry({ dataDir, now: NOW });
  const manager = createBookManager({ dataDir, now: NOW, ...managerOptions });
  await manager.initialize();
  return { dataDir, manager };
}

describe('book manager', () => {
  it('recovers deleted books after restart and rolls back an interrupted permanent deletion', async (t) => {
    let time = NOW();
    const now = () => time;
    const { manager, dataDir } = await makeManager(t, createEmptyStore(), {
      now,
    });
    const book = await manager.create({ source: { type: 'empty' } });
    await manager.closeBook();
    const recovery = await manager.remove(book.id);
    await manager.shutdown();
    await rename(
      join(dataDir, 'books', book.id),
      join(dataDir, `.purge-book-${recovery.token}`),
    );
    const reopened = createBookManager({ dataDir, now });
    await reopened.initialize();
    assert.equal((await reopened.listDeletedBooks())[0].token, recovery.token);
    assert.ok(await stat(join(dataDir, 'books', book.id)));
    await assert.rejects(reopened.forgetBook(recovery.token, false), {
      status: 400,
    });
    time = new Date('2027-02-01T00:00:00.000Z');
    await assert.rejects(reopened.restoreBook(recovery.token), {
      code: 'UNDO_EXPIRED',
    });
    await reopened.forgetBook(recovery.token, true);
    assert.deepEqual(await reopened.listDeletedBooks(), []);
    await reopened.shutdown();
  });
  it('opens the requested book and creates valid empty and sample books', async (t) => {
    const { manager, dataDir } = await makeManager(t);
    await manager.open('personal');
    assert.equal(manager.dataDir, dataDir);
    assert.deepEqual(manager.data, await readBookData(dataDir, 'personal'));

    const sample = await manager.create({
      source: { type: 'sample', sampleId: 'family' },
    });
    const sampleData = await readBookData(dataDir, sample.id);
    validateStore(sampleData);
    assert.deepEqual(sampleData.sampleBatches, []);
    assert.deepEqual(sample.currencies, ['USD']);
    assert.equal(sample.sampleId, 'family');

    const empty = await manager.create({
      source: { type: 'empty' },
      currency: 'BRL',
    });
    const emptyData = await readBookData(dataDir, empty.id);
    assert.equal(emptyData.settings.onboarded, true);
    assert.equal(emptyData.settings.currency, 'BRL');
    assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'device.json'))), {
      theme: 'system',
      accent: 'gold',
      locale: 'en-US',
      firstDayOfWeek: 0,
    });
    await manager.shutdown();
  });

  it('backfills and persists investment collections in an older SQLite book', async (t) => {
    const legacy = createEmptyStore();
    const collectionNames = [
      'investmentLots',
      'investmentEvents',
      'investmentValuations',
      'indexObservations',
      'fxObservations',
    ];
    for (const name of collectionNames) delete legacy[name];
    const { manager, dataDir } = await makeManager(t, legacy);
    await manager.open('personal');
    for (const name of collectionNames)
      assert.deepEqual(manager.data[name], []);

    await manager.update((draft) => {
      draft.indexObservations.push({
        id: '00000000-0000-4000-8000-000000000001',
        index: 'CDI',
        date: '2026-01-01',
        value: '1.05',
        source: 'official',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
    });
    await manager.shutdown();
    const reopened = await openStore({ dataDir, now: NOW });
    try {
      assert.equal(reopened.data.indexObservations[0].value, '1.05');
      for (const name of collectionNames)
        assert.ok(Array.isArray(reopened.data[name]));
    } finally {
      await reopened.close();
    }
  });

  it('closes the temporary store after creating a book', async (t) => {
    let closeCount = 0;
    const { manager } = await makeManager(t, createEmptyStore(), {
      openStore: async (options) => {
        const store = await openStore(options);
        const close = store.close.bind(store);
        store.close = async () => {
          closeCount += 1;
          return close();
        };
        return store;
      },
    });

    await manager.create({ source: { type: 'empty' } });

    assert.equal(closeCount, 1);
    assert.equal(manager.active, null);
    await manager.shutdown();
  });

  it('guards closed books and refuses removing active and Personal books', async (t) => {
    const { manager } = await makeManager(t);
    await manager.open('personal');
    const sample = await manager.create({
      source: { type: 'sample', sampleId: 'family' },
    });
    await assert.rejects(manager.remove('personal'), { status: 409 });
    await manager.open(sample.id);
    await assert.rejects(manager.remove(sample.id), { status: 409 });
    await manager.closeBook();
    assert.throws(() => manager.data, { code: 'BOOK_CLOSED', status: 409 });
    await assert.rejects(
      manager.update(() => {}),
      {
        code: 'BOOK_CLOSED',
        status: 409,
      },
    );
    await manager.shutdown();
  });

  it('exports a closed book using only its id and timestamp before deletion', async (t) => {
    const { manager, dataDir } = await makeManager(t);
    await manager.open('personal');
    const sample = await manager.create({
      name: '../unsafe/name',
      source: { type: 'sample', sampleId: 'family' },
    });
    await manager.closeBook();
    await manager.remove(sample.id);

    assert.ok(await stat(join(dataDir, 'books', sample.id)));
    const exportsDir = resolve(dataDir, 'exports');
    const files = await readdir(exportsDir);
    assert.equal(files.length, 1);
    assert.match(
      files[0],
      new RegExp(`^book-${sample.id}-\\d{8}-\\d{6}\\.json$`),
    );
    assert.equal(dirname(resolve(exportsDir, files[0])), exportsDir);
    assert.ok(
      JSON.parse(await readFile(join(exportsDir, files[0]), 'utf8')).data,
    );
    const [recovery] = await manager.listDeletedBooks();
    assert.equal(recovery.id, sample.id);
    assert.deepEqual(await manager.restoreBook(recovery.token), {
      restored: sample.id,
    });
    assert.deepEqual(await manager.listDeletedBooks(), []);
    await manager.shutdown();
  });

  it('rejects writes submitted for the old book during a switch', async (t) => {
    const { manager, dataDir } = await makeManager(t);
    const sample = await manager.create({
      source: { type: 'sample', sampleId: 'family' },
    });

    const opening = manager.open(sample.id);
    const updating = manager.update((draft) => {
      draft.settings.currency = 'BRL';
    });
    await Promise.all([
      opening,
      assert.rejects(updating, { code: 'BOOK_CLOSED' }),
    ]);

    assert.deepEqual(manager.active, { id: sample.id });
    assert.equal(
      (await readBookData(dataDir, sample.id)).settings.currency,
      'USD',
    );
    assert.equal(
      (await readBookData(dataDir, 'personal')).settings.currency,
      'USD',
    );
    await manager.shutdown();
  });

  it('restores a book when registry persistence fails during deletion', async (t) => {
    let failRegistryWrite = false;
    const { manager, dataDir } = await makeManager(t, createEmptyStore(), {
      writeRegistry: async (...args) => {
        if (failRegistryWrite) throw new Error('Registry write failed.');
        return writeRegistry(...args);
      },
    });
    const sample = await manager.create({
      source: { type: 'sample', sampleId: 'family' },
    });
    await manager.closeBook();
    failRegistryWrite = true;

    await assert.rejects(manager.remove(sample.id), /Registry write failed/);
    assert.equal(
      await stat(join(dataDir, 'books', sample.id)).then(() => true),
      true,
    );
    assert.ok((await readRegistry(dataDir)).order.includes(sample.id));
    validateStore(await readBookData(dataDir, sample.id));

    failRegistryWrite = false;
    await manager.shutdown();
  });

  it('drops registry references to missing directories without affecting existing books', async (t) => {
    const { manager, dataDir } = await makeManager(t);
    const sample = await manager.create({
      source: { type: 'sample', sampleId: 'family' },
    });
    await manager.closeBook();
    await rm(join(dataDir, 'books', sample.id), {
      recursive: true,
      force: true,
    });

    const { books } = await manager.list();

    assert.deepEqual(
      books.map(({ id }) => id),
      ['personal'],
    );
    assert.deepEqual(await readRegistry(dataDir), {
      version: 1,
      order: ['personal'],
      lastOpenedId: null,
    });
    validateStore(await readBookData(dataDir, 'personal'));
    await manager.shutdown();
  });

  it('clears a sample marker and opens a demo book quickly', async (t) => {
    const demo = createDemoData({ today: '2026-12-18' });
    const { manager } = await makeManager(t, demo);
    await manager.updateEntry('personal', { sampleId: null });
    assert.equal((await manager.list()).books[0].sampleId, null);
    const start = performance.now();
    await manager.open('personal');
    assert.ok(performance.now() - start < 1000);
    await manager.shutdown();
  });
});

async function readBookData(dataDir, id) {
  const store = await openStore({
    dataDir: id === 'personal' ? dataDir : join(dataDir, 'books', id),
    now: NOW,
  });
  try {
    return structuredClone(store.data);
  } finally {
    await store.close();
  }
}

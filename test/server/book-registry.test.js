import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { bookClosed } from '../../server/errors.js';
import {
  assertBookMeta,
  readBookMeta,
  writeBookMeta,
} from '../../server/store/book-meta.js';
import {
  readRegistry,
  repairRegistry,
  writeRegistry,
} from '../../server/store/book-registry.js';

const FIXED_NOW = new Date('2026-12-18T12:34:56.000Z');

async function makeDataDir(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'gold-book-registry-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  return dataDir;
}

function meta(id, name, createdAt = FIXED_NOW.toISOString()) {
  return {
    id,
    name,
    color: '#c99a2e',
    sampleId: null,
    createdAt,
    currencies: ['USD'],
  };
}

describe('book metadata and registry', () => {
  it('discovers the legacy root database as Personal and persists the registry', async (t) => {
    const dataDir = await makeDataDir(t);
    await writeFile(join(dataDir, 'gold.db'), 'database-content');

    const registry = await repairRegistry({
      dataDir,
      now: () => FIXED_NOW,
    });

    assert.deepEqual(registry.order, ['personal']);
    assert.equal(registry.lastOpenedId, null);
    assert.equal(registry.books[0].name, 'Personal');
    assert.deepEqual(await readRegistry(dataDir), {
      version: 1,
      order: ['personal'],
      lastOpenedId: null,
    });
    assert.equal((await readBookMeta(dataDir)).name, 'Personal');
    assert.deepEqual(
      (await readdir(dataDir)).filter((name) => name.endsWith('.tmp')),
      [],
    );
  });

  it('atomically saves metadata and validates its fields', async (t) => {
    const directory = await makeDataDir(t);
    const bookMeta = meta('book-1', 'Travel');

    await writeBookMeta(directory, bookMeta);

    assert.deepEqual(await readBookMeta(directory), bookMeta);
    assert.deepEqual(
      (await readdir(directory)).filter((name) => name.endsWith('.tmp')),
      [],
    );
    assert.throws(
      () => assertBookMeta({ ...bookMeta, name: 'x'.repeat(61) }),
      /metadata is not valid/,
    );
    assert.throws(
      () => assertBookMeta({ ...bookMeta, color: 'not-a-color' }),
      /metadata is not valid/,
    );
  });

  it('saves and reloads registry content without changing its shape', async (t) => {
    const dataDir = await makeDataDir(t);
    const registry = {
      version: 1,
      order: ['personal', 'book-1'],
      lastOpenedId: 'book-1',
    };

    await writeRegistry(dataDir, registry);

    assert.deepEqual(await readRegistry(dataDir), registry);
    assert.deepEqual(
      (await readdir(dataDir)).filter((name) => name.endsWith('.tmp')),
      [],
    );
  });

  it('moves a corrupt registry aside and reconstructs Personal first', async (t) => {
    const dataDir = await makeDataDir(t);
    const booksDir = join(dataDir, 'books');
    const secondBookDir = join(booksDir, 'book-2');
    await mkdir(secondBookDir, { recursive: true });
    await writeFile(join(dataDir, 'gold.db'), 'personal-database');
    await writeFile(
      join(dataDir, 'book-meta.json'),
      JSON.stringify(meta('personal', 'Personal')),
    );
    await writeFile(join(secondBookDir, 'gold.db'), 'second-database');
    await writeBookMeta(
      secondBookDir,
      meta('book-2', 'Shared', '2025-01-01T00:00:00.000Z'),
    );
    await writeFile(join(dataDir, 'books.json'), '{');

    const repaired = await repairRegistry({
      dataDir,
      now: () => FIXED_NOW,
    });

    assert.deepEqual(
      repaired.books.map(({ id, name }) => ({ id, name })),
      [
        { id: 'personal', name: 'Personal' },
        { id: 'book-2', name: 'Shared' },
      ],
    );
    assert.deepEqual(repaired.order, ['personal', 'book-2']);
    assert.ok(
      (await readdir(dataDir)).some((name) =>
        /^books\.corrupt-\d{8}-\d{6}\.json$/.test(name),
      ),
    );
    assert.equal(
      await readFile(join(dataDir, 'gold.db'), 'utf8'),
      'personal-database',
    );
    assert.equal(
      await readFile(join(secondBookDir, 'gold.db'), 'utf8'),
      'second-database',
    );
  });

  it('lists malformed metadata with a recovered name without changing the database', async (t) => {
    const dataDir = await makeDataDir(t);
    const id = 'a1b2c3d4-book';
    const directory = join(dataDir, 'books', id);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'gold.db'), 'untouched');
    await writeFile(join(directory, 'book-meta.json'), '{');

    const repaired = await repairRegistry({
      dataDir,
      now: () => FIXED_NOW,
    });

    assert.deepEqual(
      repaired.books.map(({ id: bookId, name }) => [bookId, name]),
      [[id, 'Recovered book a1b2']],
    );
    assert.equal(
      await readFile(join(directory, 'gold.db'), 'utf8'),
      'untouched',
    );
    assert.equal(
      await readFile(join(directory, 'book-meta.json'), 'utf8').then(
        (text) => JSON.parse(text).name,
      ),
      'Recovered book a1b2',
    );
    assert.ok(
      (await readdir(directory)).some((name) =>
        /^book-meta\.corrupt-\d{8}-\d{6}\.json$/.test(name),
      ),
    );
    assert.equal(existsSync(join(directory, 'gold.db')), true);
  });

  it('creates a 409 BOOK_CLOSED application error', () => {
    const error = bookClosed();

    assert.equal(error.code, 'BOOK_CLOSED');
    assert.equal(error.status, 409);
    assert.equal(error.message, 'No book is open.');
  });
});

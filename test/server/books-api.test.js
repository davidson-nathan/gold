import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { SAMPLE_IDS } from '../../server/store/schema.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-12-18T12:34:56.000Z');

async function withServer(options, run) {
  const server = await startTestServer({ now: NOW, ...options });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

function devicePreferences(settings) {
  return {
    theme: settings.theme,
    accent: settings.accent,
    locale: settings.locale,
    firstDayOfWeek: settings.firstDayOfWeek,
  };
}

function accountBody() {
  return {
    name: 'Checking',
    type: 'checking',
    currency: 'USD',
    initialBalance: 10000,
  };
}

describe('books API startup', () => {
  it('opens a legacy Personal database and preserves its export data', async () => {
    const dataset = createEmptyStore();
    dataset.settings.locale = 'pt-BR';
    dataset.accounts.push({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Checking',
      type: 'checking',
      currency: 'USD',
      initialBalance: 10000,
      color: '#c9951b',
      note: null,
      archived: false,
      createdAt: NOW().toISOString(),
      updatedAt: NOW().toISOString(),
    });

    await withServer({ dataset }, async (server) => {
      const books = await server.api('/api/books');
      assert.equal(books.status, 200);
      assert.equal(books.body.activeId, 'personal');
      assert.equal(books.body.books.length, 1);
      assert.equal(books.body.books[0].name, 'Personal');

      const exported = await server.api('/api/export');
      assert.deepEqual(exported.body.data, dataset);
    });
  });

  it('serves book and device APIs while all book routes are closed', async () => {
    await withServer({ writeDataset: false }, async (server) => {
      const books = await server.api('/api/books');
      assert.equal(books.status, 200);
      assert.equal(books.body.activeId, null);
      assert.deepEqual(books.body.books, []);
      assert.deepEqual(
        books.body.samples.map((sample) => sample.id),
        SAMPLE_IDS,
      );
      assert.ok(books.body.samples.every((sample) => sample.bookId === null));

      for (const path of ['/api/accounts', '/api/settings']) {
        const response = await server.api(path);
        assert.equal(response.status, 409);
        assert.equal(response.body.error.code, 'BOOK_CLOSED');
      }

      assert.equal(
        (await server.api('/api/health', { token: null })).status,
        200,
      );
      const device = await server.api('/api/device');
      assert.equal(device.status, 200);
      assert.deepEqual(
        device.body,
        devicePreferences(createEmptyStore().settings),
      );
    });
  });

  it('returns only validated device preferences and rejects every write method', async () => {
    await withServer({}, async (server) => {
      const device = await server.api('/api/device');
      assert.equal(device.status, 200);
      assert.deepEqual(Object.keys(device.body), [
        'theme',
        'accent',
        'locale',
        'firstDayOfWeek',
      ]);
      assert.deepEqual(
        device.body,
        devicePreferences(createEmptyStore().settings),
      );

      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const response = await server.api('/api/device', { method });
        assert.equal(response.status, 405, method);
        assert.equal(response.body.error.code, 'METHOD_NOT_ALLOWED');
      }
    });
  });

  it('moves invalid device preferences aside and uses defaults without an open book', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-books-device-'));
    let server;
    try {
      await writeFile(
        join(dataDir, 'device.json'),
        JSON.stringify({ theme: 'invalid' }),
      );
      server = await startTestServer({
        dataDir,
        writeDataset: false,
        now: NOW,
      });

      const response = await server.api('/api/device');
      assert.equal(response.status, 200);
      assert.deepEqual(
        response.body,
        devicePreferences(createEmptyStore().settings),
      );
      assert.deepEqual(
        (await readdir(dataDir)).filter((name) =>
          /^device\.corrupt-\d{8}-\d{6}(?:-\d+)?\.json$/.test(name),
        ).length,
        1,
      );
    } finally {
      await server?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('rebuilds damaged device preferences from the opened book', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-books-device-open-'));
    let server;
    try {
      const dataset = createEmptyStore();
      dataset.settings.theme = 'dark';
      dataset.settings.accent = 'emerald';
      dataset.settings.locale = 'pt-BR';
      dataset.settings.firstDayOfWeek = 1;
      const writer = await startTestServer({ dataDir, dataset, now: NOW });
      await writer.close();
      await writeFile(
        join(dataDir, 'device.json'),
        JSON.stringify({ locale: 7 }),
      );

      server = await startTestServer({ dataDir, now: NOW });
      const response = await server.api('/api/device');
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, devicePreferences(dataset.settings));
      assert.equal(
        (await readdir(dataDir)).filter((name) =>
          /^device\.corrupt-\d{8}-\d{6}(?:-\d+)?\.json$/.test(name),
        ).length,
        1,
      );
    } finally {
      await server?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('books API operations', () => {
  it('rejects a stale book-scoped write after switching books', async () => {
    await withServer({}, async (server) => {
      const created = await server.api('/api/books', {
        method: 'POST',
        body: { source: { type: 'empty' } },
      });
      await server.api(`/api/books/${created.body.id}/open`, {
        method: 'POST',
      });
      const response = await server.api('/api/data/reset', {
        method: 'POST',
        headers: { 'x-gold-book': 'personal' },
      });
      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'BOOK_CLOSED');
    });
  });
  it('creates and opens a book, then exposes its settings', async () => {
    await withServer({}, async (server) => {
      const created = await server.api('/api/books', {
        method: 'POST',
        body: {
          source: { type: 'empty' },
          currency: 'BRL',
          name: 'New ledger',
        },
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.name, 'New ledger');

      const opened = await server.api(`/api/books/${created.body.id}/open`, {
        method: 'POST',
      });
      assert.equal(opened.status, 200);
      assert.equal(
        (await server.api('/api/books')).body.activeId,
        created.body.id,
      );
      const settings = await server.api('/api/settings');
      assert.equal(settings.status, 200);
      assert.equal(settings.body.currency, 'BRL');
    });
  });

  it('reopens the last active book after a server restart', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-books-restart-'));
    let server;
    try {
      server = await startTestServer({
        dataDir,
        dataset: createEmptyStore(),
        now: NOW,
      });
      const created = await server.api('/api/books', {
        method: 'POST',
        body: { source: { type: 'empty' } },
      });
      await server.api(`/api/books/${created.body.id}/open`, {
        method: 'POST',
      });
      await server.close();
      server = null;

      server = await startTestServer({ dataDir, now: NOW });
      assert.equal(
        (await server.api('/api/books')).body.activeId,
        created.body.id,
      );
    } finally {
      await server?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('keeps transactions isolated when switching books', async () => {
    await withServer({}, async (server) => {
      const created = await server.api('/api/books', {
        method: 'POST',
        body: { source: { type: 'empty' } },
      });
      await server.api(`/api/books/${created.body.id}/open`, {
        method: 'POST',
      });

      const account = await server.api('/api/accounts', {
        method: 'POST',
        body: accountBody(),
      });
      const categoryId = createEmptyStore().categories.find(
        (category) => category.name === 'Groceries',
      ).id;
      const transaction = await server.api('/api/transactions', {
        method: 'POST',
        body: {
          date: '2026-12-18',
          kind: 'expense',
          amount: 1200,
          accountId: account.body.id,
          categoryId,
          payee: 'Market',
        },
      });
      assert.equal(transaction.status, 201);

      const next = await server.api('/api/books', {
        method: 'POST',
        body: { source: { type: 'empty' } },
      });
      await server.api(`/api/books/${next.body.id}/open`, { method: 'POST' });
      assert.deepEqual((await server.api('/api/transactions')).body.items, []);
    });
  });

  it('reports unknown sample ids as a source.sampleId validation error', async () => {
    await withServer({}, async (server) => {
      const response = await server.api('/api/books', {
        method: 'POST',
        body: { source: { type: 'sample', sampleId: 'unknown' } },
      });
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.ok(
        response.body.error.details.some(
          (detail) => detail.field === 'source.sampleId',
        ),
      );
    });
  });

  it('refuses to delete the open book', async () => {
    await withServer({}, async (server) => {
      const books = await server.api('/api/books');
      const response = await server.api(`/api/books/${books.body.activeId}`, {
        method: 'DELETE',
      });
      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
    });
  });

  it('repairs a truncated registry while retaining discovered book ids and names', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-books-registry-'));
    let server;
    try {
      server = await startTestServer({
        dataDir,
        dataset: createEmptyStore(),
        now: NOW,
      });
      const personal = (await server.api('/api/books')).body.books[0];
      const sample = await server.api('/api/books', {
        method: 'POST',
        body: {
          source: { type: 'sample', sampleId: 'family' },
          name: 'Family copy',
        },
      });
      assert.equal(sample.status, 201);
      await server.close();
      server = null;

      await writeFile(join(dataDir, 'books.json'), '{');
      server = await startTestServer({ dataDir, now: NOW });
      const recovered = await server.api('/api/books');
      assert.ok(
        recovered.body.books.some(
          (book) => book.id === personal.id && book.name === personal.name,
        ),
      );
      assert.ok(
        recovered.body.books.some(
          (book) =>
            book.id === sample.body.id && book.name === sample.body.name,
        ),
      );
      assert.ok(
        (await readdir(dataDir)).some((name) =>
          /^books\.corrupt-\d{8}-\d{6}(?:-\d+)?\.json$/.test(name),
        ),
      );
    } finally {
      await server?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('lists sample books in catalog order and creates the real-with-dollars sample', async () => {
    await withServer({}, async (server) => {
      const listing = await server.api('/api/books');
      assert.deepEqual(
        listing.body.samples.map((sample) => sample.id),
        SAMPLE_IDS,
      );
      assert.ok(
        listing.body.samples.every((sample) =>
          ['usd', 'brl', 'mixed'].includes(sample.mix),
        ),
      );
      assert.ok(listing.body.samples.every((sample) => sample.bookId === null));

      const created = await server.api('/api/books', {
        method: 'POST',
        body: {
          source: { type: 'sample', sampleId: 'real-with-dollars' },
        },
      });
      assert.equal(created.status, 201);
      assert.deepEqual(created.body.currencies, ['BRL', 'USD']);
      const after = await server.api('/api/books');
      assert.equal(
        after.body.samples.find((sample) => sample.id === 'real-with-dollars')
          .bookId,
        created.body.id,
      );
    });
  });
});

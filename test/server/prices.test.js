import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { today } from '../../server/domain/dates.js';
import { MAX_PRICE_SYMBOLS } from '../../server/config.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { createDemoData } from '../../server/store/seed.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const ISO_NOW = NOW().toISOString();
const TODAY = today(NOW());
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

const PRICE_MODULE = new URL(
  '../../server/services/prices.js',
  import.meta.url,
);
const PRICE_ROUTE = new URL('../../server/routes/prices.js', import.meta.url);
const PRICE_DIRECTORY = new URL('../../server/prices', import.meta.url);

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

function storeWith(mutator) {
  const data = createEmptyStore();
  mutator(data);
  return data;
}

function detailFields(response) {
  return response.body.error.details.map((detail) => detail.field);
}

function priceEntry(overrides = {}) {
  return {
    currency: 'USD',
    price: 1200,
    updatedAt: TIMESTAMP,
    source: 'demo',
    history: [{ date: '2026-01-01', price: 1200 }],
    ...overrides,
  };
}

async function expectRejected(body, field) {
  await withServer(undefined, async (server) => {
    const response = await server.api('/api/prices', { method: 'PUT', body });

    assert.equal(response.status, 400);
    assert.ok(
      detailFields(response).includes(field),
      `expected a ${field} detail, received ${JSON.stringify(response.body)}`,
    );
  });
}

describe('manual price updates', () => {
  it('stores a new price with the injected clock and one history point', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'VTI', price: 27500, currency: 'USD' },
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.currency, 'USD');
      assert.equal(response.body.price, 27500);
      assert.equal(response.body.source, 'manual');
      assert.equal(response.body.updatedAt, ISO_NOW);
      assert.deepEqual(response.body.history, [{ date: TODAY, price: 27500 }]);

      const exported = await server.api('/api/export');
      assert.deepEqual(exported.body.data.prices.VTI, response.body);
    });
  });

  it('appends a second history point and keeps the first', async () => {
    await withServer(undefined, async (server) => {
      const first = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'VTI', price: 27500, currency: 'USD' },
      });
      assert.equal(first.status, 200);

      const second = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'VTI', price: 28000, currency: 'USD' },
      });

      assert.equal(second.status, 200);
      assert.equal(second.body.price, 28000);
      assert.deepEqual(second.body.history, [
        { date: TODAY, price: 27500 },
        { date: TODAY, price: 28000 },
      ]);

      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.prices.VTI.history.length, 2);
      assert.equal(exported.body.data.prices.VTI.history[0].price, 27500);
    });
  });

  it('rejects a zero price', async () => {
    await expectRejected({ symbol: 'VTI', price: 0, currency: 'USD' }, 'price');
  });

  it('rejects a negative price', async () => {
    await expectRejected(
      { symbol: 'VTI', price: -100, currency: 'USD' },
      'price',
    );
  });

  it('rejects a fractional price', async () => {
    await expectRejected(
      { symbol: 'VTI', price: 100.5, currency: 'USD' },
      'price',
    );
  });

  it('rejects a non-number price', async () => {
    await expectRejected(
      { symbol: 'VTI', price: '100', currency: 'USD' },
      'price',
    );
  });

  it('rejects a missing currency', async () => {
    await expectRejected({ symbol: 'VTI', price: 100 }, 'currency');
  });

  it('rejects an unsupported currency', async () => {
    await expectRejected(
      { symbol: 'VTI', price: 100, currency: 'EUR' },
      'currency',
    );
  });

  it('rejects an unknown field', async () => {
    await expectRejected(
      { symbol: 'VTI', price: 100, currency: 'USD', priceRefresh: true },
      'priceRefresh',
    );
  });

  it('rejects an empty symbol', async () => {
    await expectRejected(
      { symbol: '   ', price: 100, currency: 'USD' },
      'symbol',
    );
  });

  it('rejects a symbol longer than 20 characters', async () => {
    await expectRejected(
      { symbol: 'A'.repeat(21), price: 100, currency: 'USD' },
      'symbol',
    );
  });

  it('rejects a symbol with characters outside the allowed set', async () => {
    await expectRejected(
      { symbol: 'VTI$', price: 100, currency: 'USD' },
      'symbol',
    );
  });

  it('stores a lower-case symbol upper-cased', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'vti', price: 27500, currency: 'USD' },
      });

      assert.equal(response.status, 200);
      const exported = await server.api('/api/export');
      assert.equal(Object.hasOwn(exported.body.data.prices, 'VTI'), true);
      assert.equal(Object.hasOwn(exported.body.data.prices, 'vti'), false);
    });
  });

  it('stores an unknown symbol so a holding can reference it', async () => {
    await withServer(undefined, async (server) => {
      const account = await server.api('/api/accounts', {
        method: 'POST',
        body: { name: 'Brokerage', type: 'investment', initialBalance: 0 },
      });
      assert.equal(account.status, 201);

      const stored = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'BRK.B', price: 6000, currency: 'USD' },
      });
      assert.equal(stored.status, 200);

      const holding = await server.api('/api/holdings', {
        method: 'POST',
        body: {
          accountId: account.body.id,
          symbol: 'BRK.B',
          name: 'Berkshire Hathaway',
          assetClass: 'stock',
          quantity: '2',
          avgCost: 5000,
        },
      });
      assert.equal(holding.status, 201);

      const portfolio = await server.api('/api/portfolio');
      const item = portfolio.body.holdings.find(
        (entry) => entry.symbol === 'BRK.B',
      );
      assert.equal(item.price, 6000);
      assert.equal(item.value, 12000);
    });
  });

  it('turns a demo price into a manual price and moves the portfolio value', async () => {
    const dataset = (ctx) => createDemoData({ today: ctx.today });

    await withServer(dataset, async (server) => {
      const before = await server.api('/api/portfolio');
      const beforeItem = before.body.holdings.find(
        (entry) => entry.symbol === 'VTI',
      );
      assert.equal(beforeItem.price, 27950);

      const response = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'VTI', price: 30000, currency: 'USD' },
      });
      assert.equal(response.status, 200);
      assert.equal(response.body.source, 'manual');

      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.prices.VTI.source, 'manual');
      assert.equal(exported.body.data.prices.VTI.price, 30000);

      const after = await server.api('/api/portfolio');
      const afterItem = after.body.holdings.find(
        (entry) => entry.symbol === 'VTI',
      );
      assert.equal(afterItem.price, 30000);
      assert.equal(afterItem.value, 1275000);
    });
  });

  it('rejects a new symbol when the price map is full', async () => {
    const dataset = storeWith((data) => {
      for (let index = 0; index < MAX_PRICE_SYMBOLS; index += 1) {
        data.prices[`S${String(index).padStart(3, '0')}`] = priceEntry();
      }
    });

    await withServer(dataset, async (server) => {
      const existing = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'S000', price: 1300, currency: 'USD' },
      });
      assert.equal(existing.status, 200);

      const response = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'NEW', price: 1000, currency: 'USD' },
      });
      assert.equal(response.status, 400);
      assert.deepEqual(detailFields(response), ['symbol']);

      const exported = await server.api('/api/export');
      assert.equal(
        Object.keys(exported.body.data.prices).length,
        MAX_PRICE_SYMBOLS,
      );
      assert.equal(Object.hasOwn(exported.body.data.prices, 'NEW'), false);
    });
  });

  it('answers 404 for the removed refresh route', async () => {
    await withServer(undefined, async (server) => {
      const response = await server.api('/api/prices/refresh', {
        method: 'POST',
      });

      assert.equal(response.status, 404);
      assert.equal(response.body.error.code, 'NOT_FOUND');
    });
  });

  it('exposes no price refresh setting', async () => {
    await withServer(undefined, async (server) => {
      const settings = await server.api('/api/settings');
      assert.equal(Object.hasOwn(settings.body, 'priceRefresh'), false);

      const response = await server.api('/api/settings', {
        method: 'PUT',
        body: { priceRefresh: true },
      });
      assert.equal(response.status, 400);
      assert.ok(detailFields(response).includes('priceRefresh'));
    });
  });

  it('has no price provider directory', async () => {
    await assert.rejects(
      access(PRICE_DIRECTORY),
      (error) => error.code === 'ENOENT',
    );
  });

  it('has no network or provider code in the price modules', async () => {
    const forbidden = [
      'fetch(',
      'http.',
      'https.',
      'dns.',
      'net.',
      'AbortSignal',
    ];

    for (const url of [PRICE_MODULE, PRICE_ROUTE]) {
      const source = await readFile(url, 'utf8');
      for (const needle of forbidden) {
        assert.equal(
          source.includes(needle),
          false,
          `${url.pathname} must not contain ${needle}`,
        );
      }
    }
  });

  it('reopens with the state committed by a manual price update', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-prices-persist-'));
    const server = await startTestServer({ dataDir, now: NOW });
    let expected;
    try {
      const first = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'BRK.B', price: 6000, currency: 'USD' },
      });
      assert.equal(first.status, 200);
      const second = await server.api('/api/prices', {
        method: 'PUT',
        body: { symbol: 'BRK.B', price: 6100, currency: 'USD' },
      });
      assert.equal(second.status, 200);
      expected = (await server.api('/api/export')).body.data;
    } finally {
      await server.close();
    }

    const reopened = await openStore({ dataDir, now: NOW });
    try {
      assert.deepEqual(reopened.data, expected);
      assert.equal(reopened.data.prices['BRK.B'].history.length, 2);
      assert.doesNotThrow(() => validateStore(reopened.data));
    } finally {
      await reopened.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

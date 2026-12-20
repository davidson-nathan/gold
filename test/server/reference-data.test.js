import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const INDEX = {
  index: 'cdi',
  date: '2026-06-10',
  value: '13.25',
  source: 'official',
};
const FX = {
  currency: 'BRL',
  date: '2026-06-10',
  rate: '5.400000',
  source: 'official',
};

async function withServer(dataset, run) {
  const server = await startTestServer({ dataset, now: NOW });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

describe('dated reference data', () => {
  it('accepts negative index values in the schema and through the API', async () => {
    const data = createEmptyStore();
    data.indexObservations.push({
      id: '8e12e39a-5a25-4a37-9f97-e4a31d8b02af',
      ...INDEX,
      index: 'ipca',
      value: '-0.36',
      createdAt: '2026-06-15T12:00:00.000Z',
      updatedAt: '2026-06-15T12:00:00.000Z',
    });
    assert.equal(validateStore(data), data);
    await withServer(undefined, async (server) => {
      const posted = await server.api('/api/reference/index-observations', {
        method: 'POST',
        body: { ...INDEX, index: 'ipca', date: '2026-06-11', value: '-0.36' },
      });
      assert.equal(posted.status, 201);
      const listed = await server.api(
        '/api/reference/index-observations?index=ipca',
      );
      assert.equal(listed.body.items[0].value, '-0.36');
    });
  });

  it('supports index CRUD and rejects duplicate observations', async () => {
    await withServer(undefined, async (server) => {
      const created = await server.api('/api/reference/index-observations', {
        method: 'POST',
        body: INDEX,
      });
      assert.equal(created.status, 201);
      const duplicate = await server.api('/api/reference/index-observations', {
        method: 'POST',
        body: INDEX,
      });
      assert.equal(duplicate.status, 409);
      const updated = await server.api(
        `/api/reference/index-observations/${created.body.id}`,
        {
          method: 'PUT',
          body: { ...INDEX, value: '14.1' },
        },
      );
      assert.equal(updated.body.value, '14.1');
      assert.equal(
        (
          await server.api(
            `/api/reference/index-observations/${created.body.id}`,
            { method: 'DELETE' },
          )
        ).status,
        204,
      );
    });
  });

  it('supports FX CRUD, validates currencies and rates, and rejects USD observations', async () => {
    await withServer(undefined, async (server) => {
      const created = await server.api('/api/reference/fx-observations', {
        method: 'POST',
        body: FX,
      });
      assert.equal(created.status, 201);
      assert.equal(
        (
          await server.api('/api/reference/fx-observations', {
            method: 'POST',
            body: FX,
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await server.api(
            `/api/reference/fx-observations/${created.body.id}`,
            {
              method: 'PUT',
              body: { ...FX, rate: '0.000000' },
            },
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await server.api('/api/reference/fx-observations', {
            method: 'POST',
            body: { ...FX, date: '2026-06-11', rate: '-1.000000' },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await server.api('/api/reference/fx-observations', {
            method: 'POST',
            body: { ...FX, currency: 'EUR' },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await server.api('/api/reference/fx-observations', {
            method: 'POST',
            body: { ...FX, currency: 'USD' },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await server.api(
            `/api/reference/fx-observations/${created.body.id}`,
            { method: 'DELETE' },
          )
        ).status,
        204,
      );
    });
  });

  it('rejects future actuals and returns an explicit warning for estimates', async () => {
    await withServer(undefined, async (server) => {
      const future = { ...INDEX, date: '2026-06-16' };
      assert.equal(
        (
          await server.api('/api/reference/index-observations', {
            method: 'POST',
            body: future,
          })
        ).status,
        400,
      );
      const estimated = await server.api('/api/reference/index-observations', {
        method: 'POST',
        body: { ...future, source: 'estimated' },
      });
      assert.match(estimated.body.warning, /future-dated/);
    });
  });

  it('bounds ranges and returns dated gaps and freshness metadata', async () => {
    await withServer(undefined, async (server) => {
      for (const date of ['2026-06-08', '2026-06-10']) {
        assert.equal(
          (
            await server.api('/api/reference/index-observations', {
              method: 'POST',
              body: { ...INDEX, date },
            })
          ).status,
          201,
        );
      }
      const result = await server.api(
        '/api/reference/index-observations?index=cdi',
      );
      assert.equal(result.body.gaps.cadence, 'daily');
      assert.deepEqual(result.body.gaps.missing, ['2026-06-09']);
      assert.equal(result.body.freshness.latestObservationDate, '2026-06-10');
      assert.equal(result.body.freshness.asOf, '2026-06-15');
      assert.equal(
        (
          await server.api(
            '/api/reference/index-observations?from=2010-01-01&to=2026-06-15',
          )
        ).status,
        400,
      );
    });
  });

  it('resolves the latest prior rate, falls back to settings, and reports missing rates', async () => {
    const dataset = createEmptyStore();
    delete dataset.settings.fxRates.JPY;
    await withServer(dataset, async (server) => {
      assert.equal(
        (
          await server.api(
            '/api/reference/fx-rate?currency=BRL&date=2026-06-15',
          )
        ).body.fallback,
        true,
      );
      await server.api('/api/reference/fx-observations', {
        method: 'POST',
        body: FX,
      });
      const resolved = await server.api(
        '/api/reference/fx-rate?currency=BRL&date=2026-06-12',
      );
      assert.equal(resolved.body.rate, FX.rate);
      assert.equal(resolved.body.observationDate, FX.date);
      const preview = await server.api(
        '/api/reference/fx-conversion-preview?currency=BRL&date=2026-06-12&amountMinor=1000',
      );
      assert.equal(preview.body.convertedMinor, 5400);
      assert.equal(preview.body.rounding, 'half-up to target minor units');
      const absent = await server.api(
        '/api/reference/fx-rate?currency=JPY&date=2020-01-01',
      );
      assert.equal(absent.status, 404);
    });
  });

  it('persists both observation collections after reopening the store', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-reference-data-'));
    try {
      const server = await startTestServer({
        dataDir,
        dataset: createEmptyStore(),
        now: NOW,
      });
      try {
        await server.api('/api/reference/index-observations', {
          method: 'POST',
          body: INDEX,
        });
        await server.api('/api/reference/fx-observations', {
          method: 'POST',
          body: FX,
        });
      } finally {
        await server.close();
      }
      const reopened = await openStore({ dataDir, now: NOW });
      assert.equal(reopened.data.indexObservations[0].value, INDEX.value);
      assert.equal(reopened.data.fxObservations[0].rate, FX.rate);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

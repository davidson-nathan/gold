import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { convertHistoricalMinor } from '../../server/domain/money.js';
import {
  cashFlowReport,
  spendingReport,
  netWorthHistory,
} from '../../server/domain/reports.js';
import { spentForScope } from '../../server/domain/budgets.js';
import { projectedExpenses } from '../../server/domain/forecast.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { validateStore } from '../../server/store/schema.js';
import { migrateStore } from '../../server/store/migrations.js';
import { startTestServer } from '../helpers.js';

const stamp = '2026-06-15T12:00:00.000Z';
const now = () => new Date(stamp);
const accountId = '11111111-1111-4111-8111-111111111111';
const transactionId = '22222222-2222-4222-8222-222222222222';
const observation = (
  currency,
  date,
  rate,
  id = '33333333-3333-4333-8333-333333333333',
) => ({
  id,
  currency,
  date,
  rate,
  source: 'manual',
  createdAt: stamp,
  updatedAt: stamp,
});

function fixture() {
  const data = createEmptyStore();
  data.fxObservations.push(
    observation('BRL', '2026-06-01', '5.000000'),
    observation(
      'BRL',
      '2026-06-10',
      '4.000000',
      '44444444-4444-4444-8444-444444444444',
    ),
    observation(
      'JPY',
      '2026-06-01',
      '150.000000',
      '55555555-5555-4555-8555-555555555555',
    ),
  );
  data.accounts.push({
    id: accountId,
    name: 'BRL account',
    type: 'checking',
    currency: 'BRL',
    initialBalance: 0,
    color: '#123456',
    note: null,
    archived: false,
    createdAt: stamp,
    updatedAt: stamp,
  });
  const categoryId = data.categories.find(
    (category) => category.kind === 'expense',
  ).id;
  data.transactions.push({
    id: transactionId,
    date: '2026-06-05',
    kind: 'expense',
    amount: 10000,
    currency: 'BRL',
    accountId,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId,
    payee: 'Shop',
    note: null,
    status: 'cleared',
    recurringId: null,
    tags: [],
    createdAt: stamp,
    updatedAt: stamp,
  });
  return data;
}

describe('historical exchange rates', () => {
  it('selects inclusive dates, ignores future observations and marks missing history', () => {
    const data = fixture();
    const convert = (date) =>
      convertHistoricalMinor(10000, 'BRL', 'USD', {
        date,
        observations: data.fxObservations,
        fxRates: data.settings.fxRates,
      });
    assert.equal(convert('2026-06-01').minor, 2000);
    assert.equal(convert('2026-06-09').rate.observations[0].date, '2026-06-01');
    assert.equal(convert('2026-06-10').minor, 2500);
    assert.equal(convert('2026-05-31').rate.fallback, true);
    assert.equal(convert('2026-06-05').rate.fallback, false);
    data.settings.fxRates.BRL = 9;
    assert.equal(convert('2026-06-05').minor, 2000);
    assert.equal(convert('2026-05-31').minor, 1111);
  });

  it('uses exact inverse and cross rates with exponent-aware signed rounding', () => {
    const data = fixture();
    const options = {
      date: '2026-06-05',
      observations: data.fxObservations,
      fxRates: data.settings.fxRates,
    };
    assert.equal(convertHistoricalMinor(100, 'BRL', 'JPY', options).minor, 30);
    assert.equal(convertHistoricalMinor(30, 'JPY', 'BRL', options).minor, 100);
    const rounding = {
      ...options,
      override: { from: 'USD', to: 'BRL', rate: '1.50000001' },
    };
    assert.equal(convertHistoricalMinor(1, 'USD', 'BRL', rounding).minor, 2);
    assert.equal(convertHistoricalMinor(-1, 'USD', 'BRL', rounding).minor, -2);
    const inverse = {
      ...options,
      override: { from: 'USD', to: 'BRL', rate: '2' },
    };
    assert.equal(convertHistoricalMinor(100, 'BRL', 'USD', inverse).minor, 50);
    assert.equal(
      convertHistoricalMinor(-1, 'USD', 'BRL', {
        ...inverse,
        override: { ...inverse.override, rate: '1.5' },
      }).minor,
      -2,
    );
    assert.throws(() =>
      convertHistoricalMinor(1, 'JPY', 'USD', {
        ...options,
        observations: [],
        fxRates: { USD: 1, BRL: 5 },
      }),
    );
  });

  it('prefers direct pairs, including inverse observations, over USD cross rates', () => {
    const data = fixture();
    data.fxObservations.push({
      ...observation(
        'JPY',
        '2026-06-03',
        '31.000000',
        '66666666-6666-4666-8666-666666666666',
      ),
      baseCurrency: 'BRL',
    });
    validateStore(data);
    const options = {
      date: '2026-06-05',
      observations: data.fxObservations,
      fxRates: data.settings.fxRates,
    };
    assert.equal(convertHistoricalMinor(100, 'BRL', 'JPY', options).minor, 31);
    assert.equal(convertHistoricalMinor(31, 'JPY', 'BRL', options).minor, 100);
    assert.equal(
      convertHistoricalMinor(100, 'BRL', 'JPY', {
        ...options,
        date: '2026-06-02',
      }).minor,
      30,
    );
    data.fxObservations.push({
      ...observation(
        'BRL',
        '2026-06-03',
        '0.032258',
        '77777777-7777-4777-8777-777777777777',
      ),
      baseCurrency: 'JPY',
    });
    assert.throws(() => validateStore(data));
  });

  it('uses transaction dates and overrides in reports, budgets and forecasts', () => {
    const data = fixture();
    validateStore(data);
    const cash = () =>
      cashFlowReport(data, { months: 1, now }).items[0].expenses;
    const spending = () =>
      spendingReport(data, { from: '2026-06-01', to: '2026-06-15' }).total;
    const forecast = () =>
      projectedExpenses(data, '2026-06', data.settings, now);
    assert.equal(cash(), 2000);
    assert.equal(spending(), 2000);
    assert.equal(forecast().spent, 2000);
    assert.equal(
      spentForScope(data, '2026-06', 'total', null, 'USD', data.settings),
      2000,
    );
    data.settings.fxRates.BRL = 8;
    assert.equal(cash(), 2000);
    data.transactions[0].fxOverride = { from: 'BRL', to: 'USD', rate: '0.25' };
    validateStore(data);
    assert.equal(cash(), 2500);
    assert.equal(spending(), 2500);
    assert.equal(forecast().spent, 2500);
    assert.equal(
      spentForScope(data, '2026-06', 'total', null, 'USD', data.settings),
      2500,
    );
    assert.equal(
      cashFlowReport(data, { months: 1, now }).fx.rates[0].source,
      'override',
    );
    assert.equal(
      netWorthHistory(data, { months: 1, now }).fx.rates[0].date,
      '2026-06-15',
    );
  });

  it('validates overrides, persists previews and imports older exports', async () => {
    const server = await startTestServer({ dataset: fixture(), now });
    try {
      const pair = {
        baseCurrency: 'BRL',
        currency: 'JPY',
        date: '2026-06-03',
        rate: '31.000000',
      };
      assert.equal(
        (
          await server.api('/api/reference/fx-observations', {
            method: 'POST',
            body: pair,
          })
        ).status,
        201,
      );
      assert.equal(
        (
          await server.api('/api/reference/fx-observations', {
            method: 'POST',
            body: {
              ...pair,
              baseCurrency: 'JPY',
              currency: 'BRL',
              rate: '0.032258',
            },
          })
        ).status,
        409,
      );
      const preview = await server.api(
        '/api/reference/transaction-fx-preview',
        {
          query: {
            from: 'BRL',
            to: 'USD',
            date: '2026-06-05',
            amountMinor: 10000,
            rate: '0.25',
          },
        },
      );
      assert.equal(preview.body.convertedMinor, 2500);
      assert.equal(preview.body.rate.source, 'override');
      const path = `/api/transactions/${transactionId}`;
      const invalid = await server.api(path, {
        method: 'PUT',
        body: { fxOverride: { from: 'USD', to: 'BRL', rate: '2' } },
      });
      assert.equal(invalid.status, 400);
      for (const rate of ['0', '-1', '1.123456789', 'NaN']) {
        const response = await server.api(path, {
          method: 'PUT',
          body: { fxOverride: { from: 'BRL', to: 'USD', rate } },
        });
        assert.equal(response.status, 400);
      }
      const updated = await server.api(path, {
        method: 'PUT',
        body: { fxOverride: { from: 'BRL', to: 'USD', rate: '0.25' } },
      });
      assert.equal(updated.body.amountBase, 2500);
      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.transactions[0].fxOverride.rate, '0.25');
      assert.equal(exported.body.data.fxObservations.length, 4);
      assert.equal(
        (
          await server.api('/api/import', {
            method: 'POST',
            body: exported.body,
          })
        ).status,
        200,
      );
      const legacy = structuredClone(exported.body.data);
      delete legacy.fxObservations;
      delete legacy.transactions[0].fxOverride;
      const migrated = migrateStore(legacy, 1);
      const versionTwo = await server.api('/api/import', {
        method: 'POST',
        body: { schemaVersion: 2, data: legacy },
      });
      assert.equal(versionTwo.status, 200);
      assert.deepEqual(migrated.fxObservations, []);
      assert.equal(migrated.transactions[0].fxOverride, undefined);
      assert.equal(
        (
          await server.api('/api/import', {
            method: 'POST',
            body: { schemaVersion: 1, data: legacy },
          })
        ).status,
        200,
      );
      const restored = await server.api(path);
      assert.equal(restored.body.conversionRate.fallback, true);
    } finally {
      await server.close();
    }
  });
});

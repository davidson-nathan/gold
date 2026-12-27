import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildCustomReport,
  customReportCsv,
  defaultReportDefinition,
  reportDrillDown,
  reportPresets,
  validateReportDefinition,
} from '../../server/domain/custom-reports.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { migrateStore, STORE_VERSION } from '../../server/store/migrations.js';
import { startTestServer } from '../helpers.js';

const now = () => new Date('2026-01-15T12:00:00.000Z');
const id = (n) => '11111111-1111-4111-8111-' + String(n).padStart(12, '0');

function fixture() {
  const data = createEmptyStore();
  const [a, b] = data.categories.filter((c) => c.kind === 'expense');
  data.accounts = [
    { id: id(1), name: 'Checking', currency: 'USD', type: 'checking' },
    { id: id(2), name: 'Card', currency: 'BRL', type: 'credit' },
  ];
  const tx = (n, amount, extra = {}) => ({
    id: id(n),
    date: '2026-01-10',
    kind: 'expense',
    amount,
    currency: 'USD',
    accountId: id(1),
    categoryId: a.id,
    payee: '=SUM(A1)',
    status: 'cleared',
    tags: ['food'],
    ...extra,
  });
  data.transactions = [
    tx(3, 1000, {
      categoryId: null,
      categoryAllocations: [
        { categoryId: a.id, amount: 600 },
        { categoryId: b.id, amount: 400 },
      ],
    }),
    tx(4, 200),
    tx(5, 500, { accountId: id(2), currency: 'BRL' }),
    tx(6, 300, { status: 'pending' }),
    tx(7, 900, {
      kind: 'transfer',
      categoryId: null,
      toAccountId: id(2),
      toAmount: 450,
      toCurrency: 'BRL',
    }),
    tx(8, 700, { kind: 'income', categoryId: null }),
  ];
  return { data, a, b };
}
function definition() {
  return {
    ...defaultReportDefinition(),
    range: { type: 'fixed', from: '2026-01-01', to: '2026-01-31' },
    rows: ['month', 'category'],
    columns: ['account'],
    measures: ['sum', 'count', 'average', 'net', 'percentage', 'variance'],
  };
}

describe('custom reports', () => {
  it('reconciles splits, counts distinct parents and keeps currencies separate without rates', () => {
    const { data, a, b } = fixture();
    delete data.settings.fxRates.BRL;
    const d = definition();
    const r = buildCustomReport(data, d, now);
    assert.deepEqual(
      r.totals.map((v) => [v.currency, v.values.sum, v.values.count]),
      [
        ['BRL', 500, 1],
        ['USD', 1200, 2],
      ],
    );
    const usd = r.cells.filter((v) => v.currency === 'USD');
    assert.equal(
      usd.reduce((s, v) => s + v.values.sum, 0),
      1200,
    );
    assert.equal(
      usd.reduce((s, v) => s + v.values.count, 0),
      3,
    );
    const food = usd.find((v) => v.row[1].id === a.id);
    assert.equal(food.values.average, 400);
    assert.equal(food.denominator, 2);
    const detail = reportDrillDown(data, d, food.key, {}, now);
    assert.equal(detail.transactionCount, 2);
    assert.deepEqual(
      detail.items.map((v) => v.amount),
      [600, 200],
    );
    assert.equal(
      r.cells.find((v) => v.row[1].id === b.id && v.currency === 'USD').values
        .sum,
      400,
    );
    assert.equal(r.totals.find((v) => v.currency === 'USD').values.net, -1200);
  });

  it('filters card, tags, status and allocations and drills into totals with pagination', () => {
    const { data, a } = fixture();
    const d = definition();
    d.filters.accounts = [id(2)];
    d.filters.categories = [a.id];
    d.filters.tags = ['food'];
    const r = buildCustomReport(data, d, now);
    assert.equal(r.totals.length, 1);
    assert.equal(r.totals[0].values.sum, 500);
    assert.equal(
      reportDrillDown(data, d, r.totals[0].key, { limit: 1 }, now).items[0]
        .transactionId,
      id(5),
    );
    d.filters.accounts = [];
    d.filters.categories = [];
    d.filters.statuses.push('pending');
    const all = buildCustomReport(data, d, now);
    const page = reportDrillDown(
      data,
      d,
      all.totals.find((v) => v.currency === 'USD').key,
      { limit: 1 },
      now,
    );
    assert.equal(page.truncated, true);
    assert.equal(page.transactionCount, 3);
  });

  it('uses dated rates, reconciles converted splits and reports missing rates', () => {
    const { data } = fixture();
    data.fxObservations = [
      {
        baseCurrency: 'USD',
        currency: 'BRL',
        date: '2026-01-01',
        rate: '5',
        source: 'manual',
      },
    ];
    data.accounts.push({
      id: id(9),
      name: 'Yen',
      currency: 'JPY',
      type: 'checking',
    });
    data.transactions.push({
      ...data.transactions[1],
      id: id(10),
      accountId: id(9),
      currency: 'JPY',
    });
    delete data.settings.fxRates.JPY;
    const d = definition();
    d.currencyPolicy = { type: 'historical', currency: 'USD' };
    const r = buildCustomReport(data, d, now);
    assert.equal(r.totals.length, 1);
    assert.equal(r.totals[0].values.sum, 1300);
    assert.equal(r.currencyPolicy.missingRates[0].transactionId, id(10));
    assert.equal(r.currencyPolicy.fallback, false);
    assert.ok(
      r.currencyPolicy.rates.some((rate) => rate.source === 'historical'),
    );
    const detail = reportDrillDown(data, d, r.totals[0].key, {}, now);
    assert.equal(
      detail.items.reduce((sum, item) => sum + item.amount, 0),
      1300,
    );
    assert.equal(
      detail.items.find((item) => item.transactionId === id(5)).nativeCurrency,
      'BRL',
    );
  });

  it('resolves relative ranges across years and keeps fixed dates', () => {
    const { data } = fixture();
    const d = definition();
    d.range = { type: 'last-month' };
    assert.deepEqual(buildCustomReport(data, d, now).range, {
      from: '2025-12-01',
      to: '2025-12-31',
    });
    d.range = { type: 'year-to-date' };
    assert.deepEqual(buildCustomReport(data, d, now).range, {
      from: '2026-01-01',
      to: '2026-01-15',
    });
    d.range = { type: 'fixed', from: '2024-12-01', to: '2025-01-31' };
    assert.deepEqual(buildCustomReport(data, d, now).range, {
      from: '2024-12-01',
      to: '2025-01-31',
    });
  });

  it('handles zero totals, budget scope, transfers and card payments', () => {
    const { data, a } = fixture();
    const d = definition();
    d.columns = [];
    data.budgets = [
      {
        month: '2026-01',
        scopeType: 'category',
        scopeId: a.id,
        currency: 'USD',
        amount: 1000,
      },
    ];
    let r = buildCustomReport(data, d, now);
    assert.equal(
      r.cells.find((v) => v.currency === 'USD' && v.row[1].id === a.id).values
        .variance,
      -200,
    );
    d.kind = 'cash-flow';
    data.transactions = [
      data.transactions[0],
      { ...data.transactions[5], amount: 1000 },
    ];
    d.rows = ['month'];
    r = buildCustomReport(data, d, now);
    assert.equal(r.totals[0].values.net, 0);
    assert.equal(r.totals[0].values.percentage, 100);
    data.transactions = [
      { ...data.transactions[0], amount: 0, categoryAllocations: null },
    ];
    assert.equal(
      buildCustomReport(data, d, now).totals[0].values.percentage,
      null,
    );
    const transfers = fixture().data;
    const card = reportPresets().find(
      (p) => p.name === 'Card payments',
    ).definition;
    card.range = { type: 'fixed', from: '2026-01-01', to: '2026-01-31' };
    assert.equal(
      buildCustomReport(transfers, card, now).totals[0].values.sum,
      900,
    );
  });

  it('rejects invalid definitions and missing references without changing data', () => {
    const { data } = fixture();
    for (const change of [
      (d) => {
        d.rows = ['sql'];
      },
      (d) => {
        d.columns = ['month'];
      },
      (d) => {
        d.range.to = '2040-01-01';
      },
      (d) => {
        d.filters.statuses = [];
      },
      (d) => {
        d.measures = ['eval'];
      },
      (d) => {
        d.formula = '1+1';
      },
    ]) {
      const d = definition();
      change(d);
      assert.throws(() => validateReportDefinition(d));
    }
    const d = definition();
    d.filters.categories = [id(99)];
    assert.throws(() => buildCustomReport(data, d, now));
  });

  it('retains archived category references and rejects oversized groups', () => {
    const { data, a } = fixture();
    const d = definition();
    d.filters.categories = [a.id];
    a.archived = true;
    assert.ok(buildCustomReport(data, d, now).cells.length);
    data.categories = data.categories.filter((c) => c.id !== a.id);
    assert.throws(() => buildCustomReport(data, d, now), /Report definition/);
    const large = fixture().data;
    const template = large.transactions[1];
    large.transactions = Array.from({ length: 501 }, (_, i) => ({
      ...template,
      id: id(i + 100),
      payee: 'Payee ' + i,
    }));
    const grouped = definition();
    grouped.rows = ['payee'];
    grouped.columns = [];
    assert.throws(
      () => buildCustomReport(large, grouped, now),
      /Report definition/,
    );
  });

  it('escapes spreadsheet formulas and includes filters and totals in CSV', () => {
    const { data } = fixture();
    const d = definition();
    d.rows = ['payee'];
    d.columns = [];
    const csv = customReportCsv(buildCustomReport(data, d, now));
    assert.match(csv, /'=SUM\(A1\)/);
    assert.match(csv, /Grand total/);
    assert.match(csv, /Filters/);
  });

  it('migrates version 8 and persists CRUD through export and import', async () => {
    assert.equal(STORE_VERSION, 11);
    const old = createEmptyStore();
    delete old.customReports;
    assert.deepEqual(migrateStore(old, 8).customReports, []);
    const server = await startTestServer({ now });
    try {
      const call = (path, method, body) =>
        server.api('/api/reports/builder' + path, { method, body });
      const d = definition();
      const created = await call('', 'POST', {
        name: 'Spending',
        definition: d,
      });
      assert.equal(created.status, 201);
      const reportId = created.body.id;
      assert.equal(
        (await call('/preview', 'POST', { definition: d })).status,
        200,
      );
      const duplicate = await call('/' + reportId + '/duplicate', 'POST');
      assert.equal(duplicate.status, 201);
      assert.equal(
        (await call('/' + reportId, 'PUT', { name: 'Renamed', definition: d }))
          .body.name,
        'Renamed',
      );
      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.customReports.length, 2);
      assert.equal(
        (
          await server.api('/api/import', {
            method: 'POST',
            body: exported.body,
          })
        ).status,
        200,
      );
      assert.equal((await call('/' + reportId, 'DELETE')).status, 200);
      assert.equal((await call('', 'GET')).body.reports.length, 1);
      const bad = definition();
      bad.filters.accounts = [id(99)];
      assert.equal(
        (await call('', 'POST', { name: 'Invalid', definition: bad })).status,
        400,
      );
      assert.equal((await call('', 'GET')).body.reports.length, 1);
      const book = await server.api('/api/books', {
        method: 'POST',
        body: { name: 'Other', source: { type: 'empty' } },
      });
      assert.equal(book.status, 201);
      await server.api('/api/books/' + book.body.id + '/open', {
        method: 'POST',
      });
      assert.equal((await call('', 'GET')).body.reports.length, 0);
      await server.api('/api/books/personal/open', { method: 'POST' });
      assert.equal(
        (await call('', 'GET')).body.reports[0].name,
        'Spending copy',
      );
    } finally {
      await server.close();
    }
  });
});

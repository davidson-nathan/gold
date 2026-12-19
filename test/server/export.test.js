import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { toCsv } from '../../server/domain/csv.js';
import { today } from '../../server/domain/dates.js';
import { createDemoData } from '../../server/store/seed.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const EXPORT_ROUTES = [
  '/api/export/transactions.csv',
  '/api/export/budgets.csv',
  '/api/export/goals.csv',
  '/api/export/contributions.csv',
];

describe('CSV builder', () => {
  it('quotes commas and doubles embedded quotes', () => {
    assert.equal(toCsv(['value'], [['a, "b"']]), 'value\r\n"a, ""b"""\r\n');
  });

  it('keeps newlines inside quoted fields', () => {
    assert.equal(
      toCsv(['value'], [['first\nsecond']]),
      'value\r\n"first\nsecond"\r\n',
    );
  });

  it('prefixes formula-like values with a single quote', () => {
    assert.equal(toCsv(['value'], [['=SUM(A1)']]), "value\r\n'=SUM(A1)\r\n");
  });
});

describe('CSV export routes', () => {
  let server;

  before(async () => {
    server = await startTestServer({ now: NOW });
  });

  after(async () => {
    await server.close();
  });

  for (const path of EXPORT_ROUTES) {
    it(`${path} returns JSON with one header line for an empty store`, async () => {
      const response = await server.api(path);

      assert.equal(response.status, 200);
      assert.match(response.headers['content-type'], /^application\/json/);
      assert.equal(response.body.mimeType, 'text/csv');
      assert.equal(
        response.body.content.split('\r\n').filter(Boolean).length,
        1,
      );
    });
  }
});

describe('transaction CSV filters', () => {
  let server;
  let data;

  before(async () => {
    data = createDemoData({ today: today(NOW()), seed: 7 });
    server = await startTestServer({ dataset: data, now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('applies the from, to and accountId filters across all matching rows', async () => {
    const target = data.transactions[0];
    const query = {
      from: target.date,
      to: target.date,
      accountId: target.accountId,
    };
    const expectedCount = data.transactions.filter(
      (transaction) =>
        transaction.date >= query.from &&
        transaction.date <= query.to &&
        (transaction.accountId === query.accountId ||
          transaction.toAccountId === query.accountId),
    ).length;
    const response = await server.api('/api/export/transactions.csv', {
      query,
    });
    const rows = response.body.content.split('\r\n').filter(Boolean);

    assert.equal(response.status, 200);
    assert.ok(expectedCount > 0);
    assert.equal(rows.length - 1, expectedCount);
  });
});

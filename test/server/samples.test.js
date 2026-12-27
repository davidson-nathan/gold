import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  addDays,
  addMonths,
  diffDays,
  monthOf,
  today,
} from '../../server/domain/dates.js';
import { AppError } from '../../server/errors.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { exportData, importData } from '../../server/services/data.js';
import {
  SAMPLE_IDS,
  generateSampleDataset,
  sampleCatalog,
} from '../../server/store/samples.js';
import { validateStore } from '../../server/store/schema.js';
import { createDemoData } from '../../server/store/seed.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { createBookManager } from '../../server/store/books.js';
import { startTestServer } from '../helpers.js';

const TODAY = '2026-06-15';
const LATER = addMonths(TODAY, 3);
const SHIFT = diffDays(LATER, TODAY);

function sample(id, today = TODAY) {
  return generateSampleDataset(id, { today });
}

describe('sample dataset generator', () => {
  it('produces a store that passes validation for every dataset', () => {
    for (const id of SAMPLE_IDS) {
      const store = sample(id);
      assert.deepEqual(validateStore(store), store);
    }
  });

  it('round-trips every generated sample through export and import', async () => {
    for (const sampleId of SAMPLE_IDS) {
      const source = sample(sampleId);
      const store = {
        data: structuredClone(createEmptyStore()),
        async replace(data) {
          this.data = structuredClone(data);
          return this.data;
        },
      };
      const payload = exportData({
        store,
        now: () => new Date('2026-06-15T00:00:00.000Z'),
      });
      payload.data = source;
      await importData({ store }, payload);
      assert.deepEqual(validateStore(store.data), source);
    }
  });

  it('keeps investment collections isolated between books', async (t) => {
    const dataDir = await mkdtemp(
      join(tmpdir(), 'gold-sample-book-isolation-'),
    );
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const manager = createBookManager({
      dataDir,
      now: () => new Date('2026-06-15T12:00:00.000Z'),
    });
    const personalStore = await openStore({
      dataDir,
      now: () => new Date('2026-06-15T12:00:00.000Z'),
    });
    await personalStore.close();
    await manager.initialize();
    await manager.open('personal');
    const second = await manager.create({ source: { type: 'empty' } });
    await manager.open(second.id);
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
    await manager.open('personal');
    assert.deepEqual(manager.data.indexObservations, []);
    await manager.open(second.id);
    assert.equal(manager.data.indexObservations.length, 1);
    await manager.shutdown();
  });

  it('returns deeply equal stores for the same today', () => {
    for (const id of SAMPLE_IDS) {
      const first = sample(id);
      const second = sample(id);
      assert.notStrictEqual(first, second);
      assert.deepEqual(first, second);
    }
  });

  it('shifts every transaction and activity date by the same day count and keeps amounts', () => {
    for (const id of SAMPLE_IDS) {
      const first = sample(id, TODAY);
      const second = sample(id, LATER);

      assert.equal(second.transactions.length, first.transactions.length);
      first.transactions.forEach((transaction, index) => {
        const shifted = second.transactions[index];
        assert.equal(shifted.id, transaction.id);
        assert.equal(shifted.kind, transaction.kind);
        assert.equal(shifted.currency, transaction.currency);
        assert.equal(shifted.amount, transaction.amount);
        assert.equal(shifted.toAmount, transaction.toAmount);
        assert.equal(diffDays(shifted.date, transaction.date), SHIFT);
      });

      assert.equal(second.activities.length, first.activities.length);
      first.activities.forEach((activity, index) => {
        const shifted = second.activities[index];
        assert.equal(shifted.id, activity.id);
        assert.equal(shifted.amount, activity.amount);
        assert.equal(shifted.price, activity.price);
        assert.equal(diffDays(shifted.date, activity.date), SHIFT);
      });
    }
  });

  it('shifts budget months by the same month count', () => {
    for (const id of SAMPLE_IDS) {
      const first = sample(id, TODAY);
      const second = sample(id, LATER);

      assert.equal(second.budgets.length, first.budgets.length);
      first.budgets.forEach((budget, index) => {
        const shiftedMonth = monthOf(addMonths(`${budget.month}-01`, 3));
        assert.equal(second.budgets[index].month, shiftedMonth);
      });
    }
  });

  it('keeps freelancer multi-currency with an explicit cross-currency transfer', () => {
    const store = sample('freelancer');
    const currencies = new Set(
      store.accounts.map((account) => account.currency),
    );
    assert.ok(currencies.has('USD'));
    assert.ok(currencies.has('BRL'));

    const cross = store.transactions.find(
      (transaction) =>
        transaction.kind === 'transfer' &&
        transaction.currency !== transaction.toCurrency,
    );
    assert.ok(cross, 'expected a cross-currency transfer');
    assert.ok(cross.amount > 0);
    assert.equal(cross.currency, 'USD');
    assert.ok(cross.toAmount > 0);
    assert.equal(cross.toCurrency, 'BRL');
  });

  it('keeps debt-payoff-investor in BRL only', () => {
    const store = sample('debt-payoff-investor');
    assert.equal(store.settings.currency, 'BRL');
    assert.ok(store.accounts.length > 0);
    assert.ok(store.accounts.every((account) => account.currency === 'BRL'));
    assert.ok(
      store.transactions.every((transaction) => transaction.currency === 'BRL'),
    );
  });

  it('keeps young-professional and family in USD only', () => {
    for (const id of ['young-professional', 'family']) {
      const store = sample(id);
      assert.equal(store.settings.currency, 'USD');
      assert.ok(
        store.accounts.every((account) => account.currency === 'USD'),
        `${id} must hold only USD accounts`,
      );
    }
  });

  it('lists the original four datasets plus real-with-dollars', () => {
    assert.deepEqual(SAMPLE_IDS, [
      'young-professional',
      'family',
      'freelancer',
      'debt-payoff-investor',
      'real-with-dollars',
    ]);
  });

  it('builds real-with-dollars around a BRL base with two USD accounts', () => {
    const store = sample('real-with-dollars');

    assert.equal(store.settings.currency, 'BRL');

    const usdAccounts = store.accounts.filter(
      (account) => account.currency === 'USD',
    );
    assert.equal(usdAccounts.length, 2);
    assert.deepEqual(usdAccounts.map((account) => account.type).sort(), [
      'credit',
      'investment',
    ]);
    assert.ok(
      store.accounts.filter((account) => account.currency === 'BRL').length >=
        4,
    );

    const crossTransfer = store.transactions.find(
      (transaction) =>
        transaction.kind === 'transfer' &&
        transaction.currency === 'BRL' &&
        transaction.toCurrency === 'USD',
    );
    assert.ok(crossTransfer, 'expected a BRL to USD transfer');
    assert.ok(crossTransfer.toAmount > 0);

    const crossRule = store.recurring.find(
      (rule) =>
        rule.type === 'transfer' &&
        rule.currency === 'BRL' &&
        rule.toCurrency === 'USD',
    );
    assert.ok(crossRule, 'expected a BRL to USD transfer rule');
    assert.ok(crossRule.toAmount > 0);

    assert.deepEqual(validateStore(store), store);
  });

  it('throws NOT_FOUND for an unknown dataset id', () => {
    assert.throws(
      () => generateSampleDataset('missing-dataset', { today: TODAY }),
      (error) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.code, 'NOT_FOUND');
        assert.equal(error.status, 404);
        return true;
      },
    );
  });

  it('lists the catalog in SAMPLE_IDS order with base and account currencies', () => {
    const catalog = sampleCatalog();

    assert.deepEqual(
      catalog.map((entry) => entry.id),
      SAMPLE_IDS,
    );
    assert.deepEqual(
      catalog.map((entry) => entry.currency),
      ['USD', 'USD', 'USD', 'BRL', 'BRL'],
    );
    assert.deepEqual(
      catalog.map((entry) => entry.mix),
      ['usd', 'usd', 'mixed', 'brl', 'mixed'],
    );
    assert.deepEqual(catalog[0].currencies, ['USD']);
    assert.deepEqual(catalog[1].currencies, ['USD']);
    assert.deepEqual(catalog[2].currencies, ['BRL', 'USD']);
    assert.deepEqual(catalog[3].currencies, ['BRL']);
    assert.deepEqual(catalog[4].currencies, ['BRL', 'USD']);

    for (const entry of catalog) {
      assert.equal(typeof entry.name, 'string');
      assert.ok(entry.name.length > 0);
      assert.equal(typeof entry.description, 'string');
      assert.ok(entry.description.length > 0);
    }

    assert.deepEqual(sampleCatalog(), catalog);
  });

  it('starts without sample batches and marks every price entry as sample', () => {
    for (const id of SAMPLE_IDS) {
      const store = sample(id);
      assert.deepEqual(store.sampleBatches, []);

      const entries = Object.entries(store.prices);
      assert.ok(entries.length > 0);
      for (const [, entry] of entries) {
        assert.equal(entry.source, 'sample');
        assert.ok(entry.history.length >= 3);
        const dates = entry.history.map((point) => point.date);
        assert.deepEqual(dates, [...dates].sort());
      }
    }
  });

  it('derives ids and timestamps without crypto.randomUUID, Date.now or an argument-less Date', () => {
    const source = readFileSync(
      new URL('../../server/store/samples.js', import.meta.url),
      'utf8',
    );

    assert.ok(!source.includes('crypto.randomUUID'));
    assert.ok(!source.includes('Date.now'));
    assert.ok(!/new Date\(\s*\)/.test(source));

    const specifiers = [...source.matchAll(/from '([^']+)'/g)].map(
      (match) => match[1],
    );
    assert.ok(specifiers.length > 0);
    for (const specifier of specifiers) {
      assert.ok(
        specifier.startsWith('./') ||
          specifier.startsWith('../domain/') ||
          specifier.startsWith('../store/') ||
          specifier.startsWith('../errors'),
        `unexpected import: ${specifier}`,
      );
    }
  });

  it('gives young-professional a six thousand dollar credit limit', () => {
    const store = sample('young-professional');
    const cards = store.accounts.filter((account) => account.type === 'credit');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].creditLimit, 600000);
  });

  it('gives family two credit cards with distinct statement and due days', () => {
    const store = sample('family');
    const cards = store.accounts.filter((account) => account.type === 'credit');
    assert.equal(cards.length, 2);
    assert.notEqual(cards[0].statementDay, cards[1].statementDay);
    assert.notEqual(cards[0].dueDay, cards[1].dueDay);
  });

  it('gives freelancer a cross-currency recurring rule', () => {
    const store = sample('freelancer');
    const rule = store.recurring.find(
      (entry) =>
        entry.type === 'transfer' && entry.currency !== entry.toCurrency,
    );
    assert.ok(rule, 'expected a cross-currency transfer rule');
    assert.equal(rule.currency, 'USD');
    assert.equal(rule.toCurrency, 'BRL');
    assert.ok(rule.toAmount > 0);
  });

  it('gives debt-payoff-investor three credit cards carrying balances', () => {
    const store = sample('debt-payoff-investor');
    const cards = store.accounts.filter((account) => account.type === 'credit');
    assert.equal(cards.length, 3);
    for (const card of cards) {
      assert.ok(card.creditLimit >= 600000);
      assert.ok(card.creditLimit <= 1200000);
      assert.ok(card.initialBalance < 0);
    }
  });

  it('meets the shared dataset invariants', () => {
    for (const id of SAMPLE_IDS) {
      const store = sample(id);
      const accounts = new Map(
        store.accounts.map((account) => [account.id, account]),
      );
      const goals = new Map(store.goals.map((goal) => [goal.id, goal]));

      assert.ok(store.recurring.length >= 8, `${id} recurring`);
      assert.ok(store.goals.length >= 3, `${id} goals`);
      for (const goal of store.goals) {
        assert.ok(
          store.contributions.some(
            (contribution) => contribution.goalId === goal.id,
          ),
          `${id} goal ${goal.name} has no contributions`,
        );
      }

      const budgetMonth = monthOf(TODAY);
      const scopes = new Set(
        store.budgets
          .filter((budget) => budget.month === budgetMonth)
          .map((budget) => budget.scopeType),
      );
      assert.deepEqual([...scopes].sort(), ['category', 'group', 'total']);

      assert.ok(store.holdings.length >= 1, `${id} holdings`);
      for (const holding of store.holdings) {
        const price = store.prices[holding.symbol];
        assert.ok(price, `${id} price for ${holding.symbol}`);
        assert.equal(price.currency, holding.currency);
      }

      for (const transaction of store.transactions) {
        const account = accounts.get(transaction.accountId);
        assert.ok(account);
        assert.equal(transaction.currency, account.currency);
      }
      for (const contribution of store.contributions) {
        const goal = goals.get(contribution.goalId);
        assert.ok(goal);
        assert.equal(contribution.currency, goal.currency);
      }

      const dates = store.transactions.map((transaction) => transaction.date);
      const earliest = dates.reduce((a, b) => (a < b ? a : b));
      const latest = dates.reduce((a, b) => (a > b ? a : b));
      assert.ok(earliest <= addDays(TODAY, -330));
      assert.equal(latest, TODAY);
      assert.ok(dates.every((date) => date <= TODAY));
    }
  });
});

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const DAY = today(NOW());
const LOADED_AT = NOW().toISOString();
const STAMP = '2026-01-01T00:00:00.000Z';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RECORD_NAMES = Object.freeze([
  'accounts',
  'categories',
  'transactions',
  'recurring',
  'budgets',
  'goals',
  'debtGoals',
  'contributions',
  'holdings',
  'activities',
  'investmentLots',
  'investmentEvents',
  'investmentValuations',
  'indexObservations',
  'fxObservations',
  'prices',
]);

function demoDataset(seed = 7) {
  return (ctx) => createDemoData({ today: ctx.today, seed });
}

function sampleFor(id) {
  return generateSampleDataset(id, { today: DAY });
}

function recordsOf(store) {
  const records = {};
  for (const name of RECORD_NAMES.slice(0, -1)) {
    records[name] = store[name].map((record) => record.id);
  }
  records.prices = Object.keys(store.prices);
  return records;
}

function countsOf(store) {
  const counts = {};
  for (const name of RECORD_NAMES.slice(0, -1)) {
    counts[name] = store[name].length;
  }
  counts.prices = Object.keys(store.prices).length;
  return counts;
}

function createFixtureBatch(store, sampleId, mode = 'append') {
  return {
    id: randomUUID(),
    sampleId,
    loadedAt: STAMP,
    mode,
    records: recordsOf(store),
  };
}

function backupFiles(dataDir) {
  const directory = join(dataDir, 'backups');
  return existsSync(directory) ? readdirSync(directory).sort() : [];
}

function detailFields(response) {
  return response.body.error.details.map((detail) => detail.field);
}

describe('sample dataset API listing', () => {
  let server;

  before(async () => {
    server = await startTestServer({ now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('lists the five datasets with counts and an unloaded state', async () => {
    const response = await server.api('/api/samples');

    assert.equal(response.status, 200);
    assert.equal(response.body.currency, 'USD');
    assert.equal(response.body.hasData, false);
    assert.deepEqual(response.body.batches, []);
    assert.deepEqual(
      response.body.datasets.map((entry) => entry.id),
      SAMPLE_IDS,
    );

    const catalog = sampleCatalog();
    response.body.datasets.forEach((entry, index) => {
      assert.equal(entry.name, catalog[index].name);
      assert.equal(entry.description, catalog[index].description);
      assert.equal(entry.currency, catalog[index].currency);
      assert.deepEqual(entry.currencies, catalog[index].currencies);
      assert.deepEqual(entry.counts, countsOf(sampleFor(entry.id)));
      assert.equal(entry.loaded, false);
      assert.equal(entry.batchId, null);
      assert.deepEqual(entry.batches, []);
    });
  });

  it('reports hasData and the loaded batch id once data exists', async () => {
    const other = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const loaded = await other.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      assert.equal(loaded.status, 201);

      const response = await other.api('/api/samples');
      assert.equal(response.body.hasData, true);
      const entry = response.body.datasets.find((item) => item.id === 'family');
      assert.equal(entry.loaded, true);
      assert.equal(entry.batchId, loaded.body.batch.id);
      assert.deepEqual(
        response.body.batches.map((batch) => batch.id),
        [loaded.body.batch.id],
      );
      assert.deepEqual(
        entry.batches.map((batch) => batch.id),
        [loaded.body.batch.id],
      );
    } finally {
      await other.close();
    }
  });
});

describe('sample dataset loading', () => {
  it('replaces the store with a dataset and records one batch', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const response = await server.api('/api/samples/family', {
        method: 'POST',
        body: {},
      });

      assert.equal(response.status, 201);
      assert.equal(response.body.batch.mode, 'replace');
      assert.equal(response.body.batch.loadedAt, LOADED_AT);
      assert.match(response.body.batch.id, UUID_PATTERN);

      const expected = sampleFor('family');
      assert.deepEqual(response.body.counts, countsOf(expected));

      const data = (await server.api('/api/export')).body.data;
      assert.deepEqual(data.settings, expected.settings);
      for (const name of RECORD_NAMES.slice(0, -1)) {
        assert.deepEqual(data[name], expected[name], name);
      }
      assert.deepEqual(data.prices, expected.prices);
      assert.equal(data.sampleBatches.length, 1);

      const [batch] = data.sampleBatches;
      assert.equal(batch.id, response.body.batch.id);
      assert.equal(batch.sampleId, 'family');
      assert.equal(batch.mode, 'replace');
      assert.equal(batch.loadedAt, LOADED_AT);
      assert.deepEqual(batch.records, recordsOf(expected));

      assert.ok(
        backupFiles(server.dataDir).some((name) =>
          name.startsWith('pre-import-'),
        ),
      );
    } finally {
      await server.close();
    }
  });

  it('adopts the dataset currency and exchange rates on replace', async () => {
    const server = await startTestServer({ now: NOW });
    try {
      const response = await server.api('/api/samples/debt-payoff-investor', {
        method: 'POST',
      });
      assert.equal(response.status, 201);

      const settings = (await server.api('/api/settings')).body;
      const expected = sampleFor('debt-payoff-investor').settings;
      assert.equal(settings.currency, 'BRL');
      assert.deepEqual(settings.fxRates, expected.fxRates);
      assert.equal(settings.onboarded, true);
    } finally {
      await server.close();
    }
  });

  it('appends next to user data without touching settings or existing records', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const before = (await server.api('/api/export')).body.data;

      const response = await server.api('/api/samples/freelancer', {
        method: 'POST',
        body: { mode: 'append' },
      });
      assert.equal(response.status, 201);
      assert.equal(response.body.batch.mode, 'append');
      assert.deepEqual(response.body.batch.records.categories, []);

      const after = (await server.api('/api/export')).body.data;
      assert.deepEqual(after.settings, before.settings);
      assert.deepEqual(after.categories, before.categories);
      for (const account of before.accounts) {
        assert.deepEqual(
          after.accounts.find((item) => item.id === account.id),
          account,
        );
      }
      for (const transaction of before.transactions) {
        assert.deepEqual(
          after.transactions.find((item) => item.id === transaction.id),
          transaction,
        );
      }
      assert.ok(after.accounts.length > before.accounts.length);

      const settings = await server.api('/api/settings');
      assert.equal(settings.body.currency, 'USD');
      const currencies = new Set(
        after.accounts.map((account) => account.currency),
      );
      assert.ok(currencies.has('USD'));
      assert.ok(currencies.has('BRL'));
    } finally {
      await server.close();
    }
  });

  it('rejects a second append of the same sample and replaces afterwards', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const first = await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      assert.equal(first.status, 201);
      const unchanged = (await server.api('/api/export')).body.data;

      const conflict = await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.body.error.code, 'IN_USE');
      assert.ok(detailFields(conflict).includes('sampleId'));
      assert.deepEqual((await server.api('/api/export')).body.data, unchanged);

      const replaced = await server.api('/api/samples/family', {
        method: 'POST',
      });
      assert.equal(replaced.status, 201);
      const after = (await server.api('/api/export')).body.data;
      assert.equal(after.sampleBatches.length, 1);
      assert.equal(after.sampleBatches[0].mode, 'replace');
    } finally {
      await server.close();
    }
  });

  it('answers 404 for an unknown dataset and 400 for an unknown mode', async () => {
    const server = await startTestServer({ now: NOW });
    try {
      const missing = await server.api('/api/samples/missing-dataset', {
        method: 'POST',
        body: {},
      });
      assert.equal(missing.status, 404);
      assert.equal(missing.body.error.code, 'NOT_FOUND');

      const invalid = await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'bogus' },
      });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
      assert.equal(
        (await server.api('/api/export')).body.data.sampleBatches.length,
        0,
      );
    } finally {
      await server.close();
    }
  });
});

describe('sample add-all loading', () => {
  it('appends all five datasets in one call and skips them on a second call', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const first = await server.api('/api/samples/add-all', {
        method: 'POST',
        body: { mode: 'append' },
      });
      assert.equal(first.status, 201);
      assert.equal(first.body.batches.length, 5);
      assert.deepEqual(first.body.skipped, []);
      for (const id of first.body.batches) {
        assert.match(id, UUID_PATTERN);
      }

      const loaded = (await server.api('/api/export')).body.data;
      assert.deepEqual(
        loaded.sampleBatches.map((batch) => batch.sampleId),
        SAMPLE_IDS,
      );
      assert.deepEqual(
        loaded.sampleBatches.map((batch) => batch.id),
        first.body.batches,
      );

      const second = await server.api('/api/samples/add-all', {
        method: 'POST',
        body: { mode: 'append' },
      });
      assert.equal(second.status, 201);
      assert.deepEqual(second.body.batches, []);
      assert.deepEqual(second.body.skipped, SAMPLE_IDS);
      assert.deepEqual((await server.api('/api/export')).body.data, loaded);
    } finally {
      await server.close();
    }
  });

  it('replaces everything with the five datasets', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const response = await server.api('/api/samples/add-all', {
        method: 'POST',
        body: { mode: 'replace' },
      });
      assert.equal(response.status, 201);
      assert.equal(response.body.batches.length, 5);
      assert.deepEqual(response.body.skipped, []);

      const data = (await server.api('/api/export')).body.data;
      assert.doesNotThrow(() => validateStore(data));
      assert.equal(data.sampleBatches.length, 5);
      assert.equal(data.settings.currency, 'USD');
      const expectedAccounts = SAMPLE_IDS.reduce(
        (sum, id) => sum + sampleFor(id).accounts.length,
        0,
      );
      assert.equal(data.accounts.length, expectedAccounts);
      assert.ok(data.accounts.some((account) => account.currency === 'BRL'));
      assert.equal(Object.hasOwn(data.prices, 'VTI'), false);
    } finally {
      await server.close();
    }
  });

  it('rejects an unknown add-all mode', async () => {
    const server = await startTestServer({ now: NOW });
    try {
      const response = await server.api('/api/samples/add-all', {
        method: 'POST',
        body: { mode: 'bogus' },
      });
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      const listing = await server.api('/api/samples');
      assert.ok(listing.body.datasets.every((entry) => !entry.loaded));
    } finally {
      await server.close();
    }
  });
});

describe('sample batch removal', () => {
  it('removes one batch, restores the prior data and validates the result', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const before = (await server.api('/api/export')).body.data;
      const load = await server.api('/api/samples/freelancer', {
        method: 'POST',
        body: { mode: 'append' },
      });
      const { batch } = load.body;
      const expected = {};
      for (const name of RECORD_NAMES) {
        expected[name] = batch.records[name].length;
      }

      const response = await server.api(`/api/samples/batches/${batch.id}`, {
        method: 'DELETE',
      });
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.removed, expected);
      assert.deepEqual(response.body.kept, { accounts: 0, categories: 0 });

      const after = (await server.api('/api/export')).body.data;
      assert.deepEqual(after, before);
      assert.deepEqual(after.sampleBatches, []);
      assert.doesNotThrow(() => validateStore(after));
    } finally {
      await server.close();
    }
  });

  it('answers 404 for an unknown batch and for a repeated delete', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const unknown = await server.api(`/api/samples/batches/${randomUUID()}`, {
        method: 'DELETE',
      });
      assert.equal(unknown.status, 404);
      assert.equal(unknown.body.error.code, 'NOT_FOUND');

      const load = await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      const first = await server.api(
        `/api/samples/batches/${load.body.batch.id}`,
        { method: 'DELETE' },
      );
      assert.equal(first.status, 200);
      const second = await server.api(
        `/api/samples/batches/${load.body.batch.id}`,
        { method: 'DELETE' },
      );
      assert.equal(second.status, 404);
    } finally {
      await server.close();
    }
  });

  it('removes every batch and sums their counts', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const before = (await server.api('/api/export')).body.data;
      const all = await server.api('/api/samples/add-all', {
        method: 'POST',
        body: { mode: 'append' },
      });
      const loaded = (await server.api('/api/export')).body.data;

      const response = await server.api('/api/samples', { method: 'DELETE' });
      assert.equal(response.status, 200);
      assert.equal(response.body.removed.batches, all.body.batches.length);
      for (const name of RECORD_NAMES) {
        const sum = loaded.sampleBatches.reduce(
          (total, batch) => total + batch.records[name].length,
          0,
        );
        assert.equal(response.body.removed[name], sum, name);
      }
      assert.deepEqual((await server.api('/api/export')).body.data, before);

      const again = await server.api('/api/samples', { method: 'DELETE' });
      assert.equal(again.status, 200);
      assert.deepEqual(again.body.removed, {
        batches: 0,
        accounts: 0,
        categories: 0,
        transactions: 0,
        recurring: 0,
        budgets: 0,
        goals: 0,
        debtGoals: 0,
        contributions: 0,
        holdings: 0,
        activities: 0,
        investmentLots: 0,
        investmentEvents: 0,
        investmentValuations: 0,
        indexObservations: 0,
        fxObservations: 0,
        prices: 0,
      });
    } finally {
      await server.close();
    }
  });

  it('clears the batches on a data reset', async () => {
    const server = await startTestServer({ now: NOW });
    try {
      const load = await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      assert.equal(load.status, 201);

      const reset = await server.api('/api/data/reset', { method: 'POST' });
      assert.equal(reset.status, 200);

      const response = await server.api('/api/samples');
      assert.deepEqual(response.body.batches, []);
      for (const entry of response.body.datasets) {
        assert.equal(entry.loaded, false);
        assert.equal(entry.batchId, null);
      }
    } finally {
      await server.close();
    }
  });
});

describe('sample batch removal cascades', () => {
  it('keeps a batch account that a user transaction still uses', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const before = (await server.api('/api/export')).body.data;
      await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      const loaded = (await server.api('/api/export')).body.data;
      const account = loaded.accounts.find(
        (item) => !before.accounts.some((other) => other.id === item.id),
      );
      const category = before.categories.find(
        (item) => item.kind === 'expense',
      );
      const created = await server.api('/api/transactions', {
        method: 'POST',
        body: {
          date: DAY,
          kind: 'expense',
          amount: 1500,
          accountId: account.id,
          categoryId: category.id,
          payee: 'User purchase',
        },
      });
      assert.equal(created.status, 201);

      const response = await server.api(
        `/api/samples/batches/${loaded.sampleBatches[0].id}`,
        { method: 'DELETE' },
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.kept.accounts, 1);

      const after = (await server.api('/api/export')).body.data;
      assert.ok(after.accounts.some((item) => item.id === account.id));
      assert.ok(after.transactions.some((item) => item.id === created.body.id));
      assert.doesNotThrow(() => validateStore(after));
    } finally {
      await server.close();
    }
  });

  it('keeps a batch account referenced by a surviving goal round-up', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      const before = (await server.api('/api/export')).body.data;
      const loadedBatch = await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      const loaded = (await server.api('/api/export')).body.data;
      const account = loaded.accounts.find(
        (item) => !before.accounts.some((other) => other.id === item.id),
      );
      const goal = before.goals.find(
        (item) => item.currency === account.currency,
      );
      const updated = await server.api(`/api/goals/${goal.id}`, {
        method: 'PUT',
        body: { roundUpStep: 100, roundUpAccountId: account.id },
      });
      assert.equal(updated.status, 200);

      const response = await server.api(
        `/api/samples/batches/${loadedBatch.body.batch.id}`,
        { method: 'DELETE' },
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.kept.accounts, 1);

      const after = (await server.api('/api/export')).body.data;
      assert.ok(after.accounts.some((item) => item.id === account.id));
      assert.equal(
        after.goals.find((item) => item.id === goal.id).roundUpAccountId,
        account.id,
      );
      assert.doesNotThrow(() => validateStore(after));
    } finally {
      await server.close();
    }
  });

  it('keeps a batch category that a user transaction still uses', async () => {
    const base = createEmptyStore();
    base.categories = [];
    const server = await startTestServer({ dataset: base, now: NOW });
    try {
      const load = await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      assert.equal(load.status, 201);
      const loaded = (await server.api('/api/export')).body.data;
      const categoryId = loaded.sampleBatches[0].records.categories[0];
      const category = loaded.categories.find((item) => item.id === categoryId);
      const account = loaded.accounts[0];
      const created = await server.api('/api/transactions', {
        method: 'POST',
        body: {
          date: DAY,
          kind: category.kind,
          amount: 900,
          accountId: account.id,
          categoryId,
          payee: 'User purchase',
        },
      });
      assert.equal(created.status, 201);

      const response = await server.api(
        `/api/samples/batches/${loaded.sampleBatches[0].id}`,
        { method: 'DELETE' },
      );
      assert.equal(response.status, 200);
      assert.equal(response.body.kept.categories, 1);

      const after = (await server.api('/api/export')).body.data;
      assert.ok(after.categories.some((item) => item.id === categoryId));
      assert.doesNotThrow(() => validateStore(after));
    } finally {
      await server.close();
    }
  });

  it('keeps a user transaction whose batch rule is removed, with recurringId null', async () => {
    const data = sampleFor('family');
    const batch = createFixtureBatch(data, 'family');
    const rule = data.recurring[0];
    const template = data.transactions.find(
      (item) => item.accountId === rule.accountId && item.kind !== 'transfer',
    );
    assert.ok(template);
    const userTransaction = {
      ...structuredClone(template),
      id: randomUUID(),
      recurringId: rule.id,
    };
    data.transactions.push(userTransaction);
    data.sampleBatches = [batch];

    const server = await startTestServer({ dataset: data, now: NOW });
    try {
      const response = await server.api(`/api/samples/batches/${batch.id}`, {
        method: 'DELETE',
      });
      assert.equal(response.status, 200);

      const after = (await server.api('/api/export')).body.data;
      const surviving = after.transactions.find(
        (item) => item.id === userTransaction.id,
      );
      assert.ok(surviving);
      assert.equal(surviving.recurringId, null);
      assert.equal(
        after.recurring.some((item) => item.id === rule.id),
        false,
      );
      assert.doesNotThrow(() => validateStore(after));
    } finally {
      await server.close();
    }
  });

  it('clears an income rule allocation that points at a removed goal', async () => {
    const data = sampleFor('family');
    const batch = createFixtureBatch(data, 'family');
    const template = data.recurring.find(
      (item) => item.type === 'income' && item.allocations.length > 0,
    );
    assert.ok(template);
    const userRule = { ...structuredClone(template), id: randomUUID() };
    data.recurring.push(userRule);
    data.sampleBatches = [batch];

    const server = await startTestServer({ dataset: data, now: NOW });
    try {
      const response = await server.api(`/api/samples/batches/${batch.id}`, {
        method: 'DELETE',
      });
      assert.equal(response.status, 200);

      const after = (await server.api('/api/export')).body.data;
      const surviving = after.recurring.find((item) => item.id === userRule.id);
      assert.ok(surviving);
      assert.ok(surviving.allocations.length > 0);
      assert.ok(
        surviving.allocations.every((allocation) => allocation.goalId === null),
      );
      assert.doesNotThrow(() => validateStore(after));
    } finally {
      await server.close();
    }
  });

  it('removes a batch goal with its contributions and their transfer transactions', async () => {
    const data = sampleFor('family');
    const batch = createFixtureBatch(data, 'family');
    const goal = data.goals[0];
    const template = data.transactions.find(
      (item) =>
        item.kind === 'transfer' &&
        item.toCurrency === goal.currency &&
        item.toAmount > 0,
    );
    assert.ok(template);
    const userTransfer = {
      ...structuredClone(template),
      id: randomUUID(),
      recurringId: null,
    };
    data.transactions.push(userTransfer);
    const userContribution = {
      id: randomUUID(),
      goalId: goal.id,
      date: DAY,
      amount: userTransfer.toAmount,
      currency: goal.currency,
      note: null,
      transactionId: userTransfer.id,
      createdAt: STAMP,
      updatedAt: STAMP,
    };
    data.contributions.push(userContribution);
    data.sampleBatches = [batch];

    const server = await startTestServer({ dataset: data, now: NOW });
    try {
      const response = await server.api(`/api/samples/batches/${batch.id}`, {
        method: 'DELETE',
      });
      assert.equal(response.status, 200);
      assert.ok(response.body.removed.goals >= 1);

      const after = (await server.api('/api/export')).body.data;
      assert.equal(
        after.goals.some((item) => item.id === goal.id),
        false,
      );
      assert.equal(
        after.contributions.some((item) => item.id === userContribution.id),
        false,
      );
      assert.equal(
        after.transactions.some((item) => item.id === userTransfer.id),
        false,
      );
      assert.doesNotThrow(() => validateStore(after));
    } finally {
      await server.close();
    }
  });

  it('keeps a batch price entry while a remaining holding uses the symbol', async () => {
    const data = sampleFor('family');
    const batch = createFixtureBatch(data, 'family');
    const template = data.holdings[0];
    const userHolding = {
      ...structuredClone(template),
      id: randomUUID(),
      quantity: '1',
    };
    data.holdings.push(userHolding);
    data.sampleBatches = [batch];

    const server = await startTestServer({ dataset: data, now: NOW });
    try {
      const response = await server.api(`/api/samples/batches/${batch.id}`, {
        method: 'DELETE',
      });
      assert.equal(response.status, 200);

      const after = (await server.api('/api/export')).body.data;
      assert.ok(Object.hasOwn(after.prices, template.symbol));
      assert.ok(after.holdings.some((item) => item.id === userHolding.id));
      assert.doesNotThrow(() => validateStore(after));
    } finally {
      await server.close();
    }
  });
});

describe('sample batches through export and import', () => {
  it('round-trips an export and still removes a batch afterwards', async () => {
    const server = await startTestServer({ dataset: demoDataset(), now: NOW });
    try {
      await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.sampleBatches.length, 1);

      const imported = await server.api('/api/import', {
        method: 'POST',
        body: exported.body,
      });
      assert.equal(imported.status, 200);

      const batchId = exported.body.data.sampleBatches[0].id;
      const removed = await server.api(`/api/samples/batches/${batchId}`, {
        method: 'DELETE',
      });
      assert.equal(removed.status, 200);
    } finally {
      await server.close();
    }
  });

  it('rejects an export with a structurally invalid batch', async () => {
    const server = await startTestServer({ now: NOW });
    try {
      await server.api('/api/samples/family', {
        method: 'POST',
        body: { mode: 'append' },
      });
      const exported = (await server.api('/api/export')).body;
      const invalid = structuredClone(exported);
      invalid.data.sampleBatches[0].records.accounts = ['not-a-uuid'];

      const response = await server.api('/api/import', {
        method: 'POST',
        body: invalid,
      });
      assert.equal(response.status, 422);
      assert.equal(response.body.error.code, 'UNPROCESSABLE');
    } finally {
      await server.close();
    }
  });
});

describe('sample batch persistence', () => {
  it('reopens with the state committed by a load and a removal', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-samples-persist-'));

    try {
      const server = await startTestServer({
        dataDir,
        dataset: demoDataset(),
        now: NOW,
      });
      let loaded;
      try {
        const response = await server.api('/api/samples/family', {
          method: 'POST',
          body: { mode: 'append' },
        });
        assert.equal(response.status, 201);
        loaded = (await server.api('/api/export')).body.data;
      } finally {
        await server.close();
      }

      const reopened = await openStore({ dataDir, now: NOW });
      let batchId;
      try {
        assert.deepEqual(reopened.data, loaded);
        assert.doesNotThrow(() => validateStore(reopened.data));
        batchId = reopened.data.sampleBatches[0].id;
      } finally {
        await reopened.close();
      }

      const second = await startTestServer({ dataDir, now: NOW });
      let removed;
      try {
        const response = await second.api(`/api/samples/batches/${batchId}`, {
          method: 'DELETE',
        });
        assert.equal(response.status, 200);
        removed = (await second.api('/api/export')).body.data;
      } finally {
        await second.close();
      }

      const reopenedAgain = await openStore({ dataDir, now: NOW });
      try {
        assert.deepEqual(reopenedAgain.data, removed);
        assert.deepEqual(reopenedAgain.data.sampleBatches, []);
      } finally {
        await reopenedAgain.close();
      }
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

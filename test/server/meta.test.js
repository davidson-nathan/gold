import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { today } from '../../server/domain/dates.js';
import { convertMinor } from '../../server/domain/money.js';
import { startServer } from '../../server/server.js';
import { EXPORT_SCHEMA_VERSION } from '../../server/services/data.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { createDemoData } from '../../server/store/seed.js';
import { validateStore } from '../../server/store/schema.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const NOW = () => new Date('2026-06-15T12:00:00.000Z');
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const CUSTOM_CATEGORY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BUDGET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UNKNOWN_ACCOUNT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SAMPLE_BATCH_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CATEGORY_RULE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const UNKNOWN_CATEGORY_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const TEST_HOST = '127.0.0.1';

const PROTECTED_ENDPOINTS = Object.freeze([
  ['GET', '/api/settings'],
  ['PUT', '/api/settings', {}],
  ['GET', '/api/categories'],
  ['POST', '/api/categories', {}],
  ['PUT', `/api/categories/${CUSTOM_CATEGORY_ID}`, {}],
  ['DELETE', `/api/categories/${CUSTOM_CATEGORY_ID}`],
  ['POST', `/api/categories/${CUSTOM_CATEGORY_ID}/archive`, {}],
  ['GET', '/api/export'],
  ['GET', '/api/export/transactions.csv'],
  ['GET', '/api/export/budgets.csv'],
  ['GET', '/api/export/goals.csv'],
  ['GET', '/api/export/contributions.csv'],
  ['POST', '/api/import', {}],
  ['GET', '/api/data/info'],
  ['POST', '/api/data/reset'],
  ['POST', '/api/data/demo'],
]);

function demoDataset(seed = 7) {
  return (ctx) => createDemoData({ today: ctx.today, seed });
}

function demoData() {
  return createDemoData({ today: today(NOW()), seed: 7 });
}

function sampleBatch() {
  return {
    id: SAMPLE_BATCH_ID,
    sampleId: 'family',
    loadedAt: TIMESTAMP,
    mode: 'replace',
    records: {
      accounts: [],
      categories: [],
      transactions: [],
      recurring: [],
      budgets: [],
      goals: [],
      contributions: [],
      holdings: [],
      activities: [],
      prices: [],
    },
  };
}

function withSampleBatch(build) {
  return (ctx) => {
    const data = build(ctx);
    data.sampleBatches.push(sampleBatch());
    return data;
  };
}

function newCategory(name, overrides = {}) {
  return {
    name,
    kind: 'expense',
    group: 'Custom',
    color: '#336699',
    icon: 'tag',
    ...overrides,
  };
}

function customCategory(overrides = {}) {
  return {
    id: CUSTOM_CATEGORY_ID,
    name: 'Custom category',
    kind: 'expense',
    group: 'Custom group',
    color: '#336699',
    icon: 'tag',
    archived: false,
    isDefault: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function categoryRule(categoryId = CUSTOM_CATEGORY_ID, overrides = {}) {
  return {
    id: CATEGORY_RULE_ID,
    payee: 'Example Payee',
    kind: 'expense',
    categoryId,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function demoWithCategory(mutator) {
  return (ctx) => {
    const data = createDemoData({ today: ctx.today, seed: 7 });
    const category = customCategory();
    data.categories.push(category);
    mutator(data, category);
    return data;
  };
}

function groupBudgetFor(data) {
  return {
    id: BUDGET_ID,
    month: data.budgets[0].month,
    scopeType: 'group',
    scopeId: 'Custom group',
    amount: 50000,
    currency: 'USD',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  };
}

function detailFields(response) {
  return response.body.error.details.map((detail) => detail.field);
}

function backupFiles(dataDir) {
  const directory = join(dataDir, 'backups');
  return existsSync(directory) ? readdirSync(directory).sort() : [];
}

async function capturingLog(run) {
  const messages = [];
  const originalLog = console.log;
  console.log = (...args) => {
    messages.push(args.join(' '));
  };
  try {
    await run();
  } finally {
    console.log = originalLog;
  }
  return messages;
}

function createResponse(api, name = 'Custom API') {
  return api('/api/categories', { method: 'POST', body: newCategory(name) });
}

describe('meta API startup', () => {
  let server;

  before(async () => {
    server = await startTestServer({ now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('seeds the empty store with default settings on first run', async () => {
    const response = await server.api('/api/settings');

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, createEmptyStore().settings);
    assert.equal(response.body.currency, 'USD');
    assert.deepEqual(response.body.fxRates, { USD: 1, BRL: 5.4, JPY: 150 });
  });

  it('writes no backup while seeding', async () => {
    assert.deepEqual(backupFiles(server.dataDir), []);
  });

  it('does not expose a priceRefresh setting', async () => {
    const response = await server.api('/api/settings');

    assert.equal(response.status, 200);
    assert.equal(Object.hasOwn(response.body, 'priceRefresh'), false);
  });

  it('exports a valid store with the schema version', async () => {
    const response = await server.api('/api/export');

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      schemaVersion: EXPORT_SCHEMA_VERSION,
      exportedAt: NOW().toISOString(),
      data: createEmptyStore(),
    });
    assert.doesNotThrow(() => validateStore(response.body.data));
  });

  it('requires the bearer token on every meta endpoint', async () => {
    for (const [method, path, body] of PROTECTED_ENDPOINTS) {
      const response = await server.api(path, { method, body, token: null });

      assert.equal(response.status, 401, `${method} ${path}`);
      assert.equal(
        response.body.error.code,
        'UNAUTHORIZED',
        `${method} ${path}`,
      );
    }

    const health = await server.api('/api/health', { token: null });
    assert.equal(health.status, 200);
  });

  it('never sends the token in a response', async () => {
    const requests = [
      ['/api/health', { token: null }],
      ['/api/settings', {}],
      ['/api/categories', {}],
      ['/api/export', {}],
      ['/api/data/info', {}],
      ['/api/settings', { method: 'PUT', body: { priceRefresh: true } }],
      ['/api/categories', { method: 'POST', body: { kind: 'expense' } }],
      [`/api/categories/${UNKNOWN_ACCOUNT_ID}`, { method: 'DELETE' }],
      ['/api/import', { method: 'POST', body: { schemaVersion: 1 } }],
      ['/api/nope', {}],
    ];

    for (const [path, options] of requests) {
      const response = await server.api(path, options);
      assert.equal(
        response.text.includes(server.token),
        false,
        `${options.method ?? 'GET'} ${path} should not echo the token`,
      );
    }
  });
});

describe('settings API', () => {
  let server;

  before(async () => {
    server = await startTestServer({ now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('updates only the fields present in a partial body', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { locale: 'pt-BR', theme: 'dark', firstDayOfWeek: 1 },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.locale, 'pt-BR');
    assert.equal(response.body.theme, 'dark');
    assert.equal(response.body.firstDayOfWeek, 1);
    assert.equal(response.body.currency, 'USD');
    assert.deepEqual(response.body.fxRates, { USD: 1, BRL: 5.4, JPY: 150 });

    const current = await server.api('/api/settings');
    assert.equal(current.body.locale, 'pt-BR');
  });

  it('returns the unchanged settings for an empty patch', async () => {
    const before = await server.api('/api/settings');
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: {},
    });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, before.body);
  });

  it('rejects the removed priceRefresh field', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { priceRefresh: true },
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(detailFields(response), ['priceRefresh']);
  });

  it('rejects an unsupported currency', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { currency: 'EUR' },
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(detailFields(response), ['currency']);
  });

  it('rejects an invalid locale', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { locale: 'not a locale!' },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['locale']);
  });

  it('rejects an invalid theme', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { theme: 'midnight' },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['theme']);
  });

  it('rejects an invalid accent', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { accent: 'crimson' },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['accent']);
  });

  it('rejects an invalid first day of week', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { firstDayOfWeek: 2 },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['firstDayOfWeek']);
  });

  it('rejects a non-boolean onboarded flag', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { onboarded: 'yes' },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['onboarded']);
  });

  it('leaves every setting unchanged when the update is rejected', async () => {
    const before = await server.api('/api/settings');
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { currency: 'EUR', locale: 'pt-BR' },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['currency']);

    const current = await server.api('/api/settings');
    assert.deepEqual(current.body, before.body);
  });

  it('stores valid manual exchange rates', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { fxRates: { USD: 1, BRL: 5 } },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.fxRates, { USD: 1, BRL: 5 });

    const current = await server.api('/api/settings');
    assert.deepEqual(current.body.fxRates, { USD: 1, BRL: 5 });
  });

  const invalidRates = [
    { label: 'a zero rate', value: { USD: 1, BRL: 0 } },
    { label: 'a negative rate', value: { USD: 1, BRL: -2 } },
    { label: 'a missing USD key', value: { BRL: 5 } },
    { label: 'an extra key', value: { USD: 1, BRL: 5, EUR: 4 } },
    { label: 'a USD rate other than 1', value: { USD: 2, BRL: 5 } },
    { label: 'a rate with 7 decimals', value: { USD: 1, BRL: 5.1234567 } },
    { label: 'a non-numeric rate', value: { USD: 1, BRL: '5' } },
    { label: 'a non-object value', value: [1, 5] },
  ];

  for (const { label, value } of invalidRates) {
    it(`rejects ${label}`, async () => {
      const response = await server.api('/api/settings', {
        method: 'PUT',
        body: { fxRates: value },
      });

      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(detailFields(response), ['fxRates']);
    });
  }

  it('keeps the stored rates after a rejected update', async () => {
    const current = await server.api('/api/settings');
    assert.deepEqual(current.body.fxRates, { USD: 1, BRL: 5 });
  });

  it('stores the onboarded flag', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { onboarded: true },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.onboarded, true);
  });
});

describe('base currency switching', () => {
  let server;

  before(async () => {
    server = await startTestServer({ dataset: demoDataset(), now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('changes the base currency and keeps the export importable', async () => {
    const response = await server.api('/api/settings', {
      method: 'PUT',
      body: { currency: 'BRL' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.currency, 'BRL');

    const current = await server.api('/api/settings');
    assert.equal(current.body.currency, 'BRL');

    const exported = await server.api('/api/export');
    assert.equal(exported.body.data.settings.currency, 'BRL');
    assert.deepEqual(
      {
        ...exported.body.data,
        settings: { ...exported.body.data.settings, currency: 'USD' },
      },
      demoData(),
    );
    assert.doesNotThrow(() => validateStore(exported.body.data));

    const imported = await server.api('/api/import', {
      method: 'POST',
      body: exported.body,
    });
    assert.equal(imported.status, 200);

    const after = await server.api('/api/settings');
    assert.equal(after.body.currency, 'BRL');
  });
});

describe('categories API', () => {
  let server;
  let createdId;

  before(async () => {
    server = await startTestServer({ dataset: demoDataset(), now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('creates a category and lists its reference counts', async () => {
    const response = await createResponse(server.api);

    assert.equal(response.status, 201);
    assert.equal(response.body.name, 'Custom API');
    assert.equal(response.body.isDefault, false);
    assert.equal(response.body.archived, false);
    assert.equal(response.body.createdAt, NOW().toISOString());
    createdId = response.body.id;

    const list = await server.api('/api/categories');
    assert.equal(list.status, 200);
    assert.equal(
      list.body.items.length,
      createEmptyStore().categories.length + 1,
    );
    const created = list.body.items.find((item) => item.id === createdId);
    assert.deepEqual(created, {
      ...customCategory({
        id: createdId,
        name: 'Custom API',
        group: 'Custom',
        essential: false,
        createdAt: NOW().toISOString(),
        updatedAt: NOW().toISOString(),
      }),
      inUse: {
        transactions: 0,
        budgets: 0,
        recurring: 0,
        categoryRules: 0,
      },
    });
  });

  it('reports reference counts derived from the dataset', async () => {
    const list = await server.api('/api/categories');
    const data = demoData();

    assert.equal(list.status, 200);
    assert.equal(list.body.items.length, data.categories.length + 1);
    for (const item of list.body.items) {
      assert.deepEqual(
        item.inUse,
        {
          transactions: data.transactions.filter(
            (transaction) => transaction.categoryId === item.id,
          ).length,
          budgets: data.budgets.filter(
            (budget) =>
              budget.scopeType === 'category' && budget.scopeId === item.id,
          ).length,
          recurring: data.recurring.filter(
            (rule) => rule.categoryId === item.id,
          ).length,
          categoryRules: data.categoryRules.filter(
            (rule) => rule.categoryId === item.id,
          ).length,
        },
        item.name,
      );
    }

    const groceries = list.body.items.find((item) => item.name === 'Groceries');
    assert.ok(Object.values(groceries.inUse).some((count) => count > 0));
  });

  it('renames, recolors and moves a category', async () => {
    const response = await server.api(`/api/categories/${createdId}`, {
      method: 'PUT',
      body: { name: 'Renamed API', color: '#112233', group: 'Moved group' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.name, 'Renamed API');
    assert.equal(response.body.color, '#112233');
    assert.equal(response.body.group, 'Moved group');
    assert.equal(response.body.updatedAt, NOW().toISOString());

    const list = await server.api('/api/categories');
    const stored = list.body.items.find((item) => item.id === createdId);
    assert.equal(stored.name, 'Renamed API');
  });

  it('changes the kind of an unreferenced category', async () => {
    const response = await server.api(`/api/categories/${createdId}`, {
      method: 'PUT',
      body: { kind: 'income' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.kind, 'income');
  });

  it('rejects unknown and invalid category fields', async () => {
    const managed = await server.api('/api/categories', {
      method: 'POST',
      body: newCategory('Managed', { isDefault: true }),
    });

    assert.equal(managed.status, 400);
    assert.equal(managed.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(detailFields(managed), ['isDefault']);

    const invalid = await server.api('/api/categories', {
      method: 'POST',
      body: newCategory('Invalid', { kind: 'savings', color: 'blue' }),
    });

    assert.equal(invalid.status, 400);
    assert.deepEqual(detailFields(invalid).sort(), ['color', 'kind']);
  });

  function usedFields(category) {
    return Object.entries(category.inUse)
      .filter(([, count]) => count > 0)
      .map(([field]) => field);
  }

  it('rejects a kind change on a used category', async () => {
    const list = await server.api('/api/categories');
    const used = list.body.items.find((item) => item.name === 'Groceries');
    const fields = usedFields(used);
    assert.ok(fields.length > 0);

    const response = await server.api(`/api/categories/${used.id}`, {
      method: 'PUT',
      body: { kind: 'income' },
    });

    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'IN_USE');
    assert.deepEqual(detailFields(response), fields);
    for (const detail of response.body.error.details) {
      assert.equal(detail.count, used.inUse[detail.field]);
    }

    const after = await server.api('/api/categories');
    const stored = after.body.items.find((item) => item.id === used.id);
    assert.equal(stored.kind, 'expense');
  });

  it('refuses to delete a default category', async () => {
    const list = await server.api('/api/categories');
    const seeded = list.body.items.find((item) => item.name === 'Groceries');

    const response = await server.api(`/api/categories/${seeded.id}`, {
      method: 'DELETE',
    });

    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'IN_USE');
    assert.deepEqual(detailFields(response), [
      'isDefault',
      ...usedFields(seeded),
    ]);

    const after = await server.api('/api/categories');
    assert.equal(
      after.body.items.some((item) => item.id === seeded.id),
      true,
    );
  });

  it('archives and unarchives a category', async () => {
    const archived = await server.api(`/api/categories/${createdId}/archive`, {
      method: 'POST',
      body: { archived: true },
    });
    assert.equal(archived.status, 200);
    assert.equal(archived.body.archived, true);

    const restored = await server.api(`/api/categories/${createdId}/archive`, {
      method: 'POST',
      body: { archived: false },
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.archived, false);
  });

  it('rejects an archive request without a boolean flag', async () => {
    const response = await server.api(`/api/categories/${createdId}/archive`, {
      method: 'POST',
      body: { archived: 'yes' },
    });

    assert.equal(response.status, 400);
    assert.deepEqual(detailFields(response), ['archived']);
  });

  it('answers 404 for an unknown category on every id route', async () => {
    const path = `/api/categories/${UNKNOWN_ACCOUNT_ID}`;
    const responses = [
      await server.api(path, { method: 'PUT', body: { name: 'Missing' } }),
      await server.api(path, { method: 'DELETE' }),
      await server.api(`${path}/archive`, {
        method: 'POST',
        body: { archived: true },
      }),
    ];

    for (const response of responses) {
      assert.equal(response.status, 404);
      assert.equal(response.body.error.code, 'NOT_FOUND');
    }
  });

  it('deletes an unreferenced custom category and exports cleanly', async () => {
    const created = await createResponse(server.api, 'Temporary category');

    const removed = await server.api(`/api/categories/${created.body.id}`, {
      method: 'DELETE',
    });
    assert.equal(removed.status, 204);
    assert.equal(removed.text, '');

    const list = await server.api('/api/categories');
    assert.equal(
      list.body.items.some((item) => item.id === created.body.id),
      false,
    );

    const exported = await server.api('/api/export');
    assert.doesNotThrow(() => validateStore(exported.body.data));
    const imported = await server.api('/api/import', {
      method: 'POST',
      body: exported.body,
    });
    assert.equal(imported.status, 200);
  });
});

describe('category deletion guards', () => {
  async function expectInUse(dataset, field) {
    const server = await startTestServer({ dataset, now: NOW });

    try {
      const response = await server.api(
        `/api/categories/${CUSTOM_CATEGORY_ID}`,
        { method: 'DELETE' },
      );
      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
      assert.deepEqual(detailFields(response), [field]);
      assert.equal(response.body.error.details[0].count, 1);

      const list = await server.api('/api/categories');
      const category = list.body.items.find(
        (item) => item.id === CUSTOM_CATEGORY_ID,
      );
      assert.equal(category.inUse[field], 1);
      assert.equal(
        list.body.items.some((item) => item.id === CUSTOM_CATEGORY_ID),
        true,
      );
    } finally {
      await server.close();
    }
  }

  it('rejects deletion when only a transaction references the category', async () => {
    await expectInUse(
      demoWithCategory((data) => {
        const transaction = data.transactions.find(
          (item) => item.kind === 'expense',
        );
        transaction.categoryId = CUSTOM_CATEGORY_ID;
      }),
      'transactions',
    );
  });

  it('rejects deletion when only a budget references the category', async () => {
    await expectInUse(
      demoWithCategory((data) => {
        data.budgets.push({
          ...groupBudgetFor(data),
          scopeType: 'category',
          scopeId: CUSTOM_CATEGORY_ID,
        });
      }),
      'budgets',
    );
  });

  it('rejects deletion when only a recurring rule references the category', async () => {
    await expectInUse(
      demoWithCategory((data) => {
        const rule = data.recurring.find(
          (item) => item.categoryId && item.type !== 'income',
        );
        rule.categoryId = CUSTOM_CATEGORY_ID;
      }),
      'recurring',
    );
  });

  it('rejects deletion when only a category rule references the category', async () => {
    await expectInUse(
      demoWithCategory((data) => {
        data.categoryRules.push(categoryRule());
      }),
      'categoryRules',
    );
  });

  it('rejects a kind change when a category rule references the category', async () => {
    const server = await startTestServer({
      dataset: demoWithCategory((data) => {
        data.categoryRules.push(categoryRule());
      }),
      now: NOW,
    });

    try {
      const response = await server.api(
        `/api/categories/${CUSTOM_CATEGORY_ID}`,
        { method: 'PUT', body: { kind: 'income' } },
      );

      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
      assert.deepEqual(detailFields(response), ['categoryRules']);
      assert.equal(response.body.error.details[0].count, 1);

      const list = await server.api('/api/categories');
      const category = list.body.items.find(
        (item) => item.id === CUSTOM_CATEGORY_ID,
      );
      assert.equal(category.kind, 'expense');
      assert.equal(category.inUse.categoryRules, 1);
    } finally {
      await server.close();
    }
  });

  it('refuses to delete a default category that nothing references', async () => {
    const server = await startTestServer({
      dataset: () => createEmptyStore(),
      now: NOW,
    });

    try {
      const list = await server.api('/api/categories');
      const seeded = list.body.items[0];
      assert.equal(seeded.isDefault, true);
      assert.deepEqual(seeded.inUse, {
        transactions: 0,
        budgets: 0,
        recurring: 0,
        categoryRules: 0,
      });

      const response = await server.api(`/api/categories/${seeded.id}`, {
        method: 'DELETE',
      });

      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
      assert.deepEqual(detailFields(response), ['isDefault']);

      const after = await server.api('/api/categories');
      assert.equal(after.body.items.length, list.body.items.length);
    } finally {
      await server.close();
    }
  });

  it('rejects deletion when only a group budget depends on the category', async () => {
    await expectInUse(
      demoWithCategory((data) => {
        data.budgets.push(groupBudgetFor(data));
      }),
      'budgets',
    );
  });

  it('rejects a group change that would orphan a group budget', async () => {
    const server = await startTestServer({
      dataset: demoWithCategory((data) => {
        data.budgets.push(groupBudgetFor(data));
      }),
      now: NOW,
    });

    try {
      const response = await server.api(
        `/api/categories/${CUSTOM_CATEGORY_ID}`,
        { method: 'PUT', body: { group: 'Another group' } },
      );

      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, 'IN_USE');
      assert.deepEqual(detailFields(response), ['budgets']);

      const list = await server.api('/api/categories');
      const category = list.body.items.find(
        (item) => item.id === CUSTOM_CATEGORY_ID,
      );
      assert.equal(category.group, 'Custom group');
    } finally {
      await server.close();
    }
  });

  it('allows deleting a custom category that only shares a budgeted group', async () => {
    const otherCategoryId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const server = await startTestServer({
      dataset: demoWithCategory((data) => {
        data.budgets.push(groupBudgetFor(data));
        data.categories.push(
          customCategory({ id: otherCategoryId, name: 'Sibling category' }),
        );
      }),
      now: NOW,
    });

    try {
      const response = await server.api(`/api/categories/${otherCategoryId}`, {
        method: 'DELETE',
      });

      assert.equal(response.status, 204);

      const exported = await server.api('/api/export');
      assert.doesNotThrow(() => validateStore(exported.body.data));
    } finally {
      await server.close();
    }
  });
});

describe('export and import', () => {
  let server;
  let exported;

  before(async () => {
    server = await startTestServer({
      dataset: withSampleBatch(demoDataset()),
      now: NOW,
    });
    exported = await server.api('/api/export');
  });

  after(async () => {
    await server.close();
  });

  it('exports the schema version, timestamp and complete data', async () => {
    assert.equal(exported.status, 200);
    assert.deepEqual(exported.body, {
      schemaVersion: EXPORT_SCHEMA_VERSION,
      exportedAt: NOW().toISOString(),
      data: {
        ...demoData(),
        sampleBatches: [sampleBatch()],
      },
    });
    assert.doesNotThrow(() => validateStore(exported.body.data));
  });

  it('imports an export, writes a backup and returns counts', async () => {
    const response = await server.api('/api/import', {
      method: 'POST',
      body: exported.body,
    });

    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(response.body), ['counts']);
    assert.deepEqual(response.body.counts, {
      categories: exported.body.data.categories.length,
      accounts: exported.body.data.accounts.length,
      cardReductionPlans: exported.body.data.cardReductionPlans.length,
      creditInstallments: exported.body.data.creditInstallments.length,
      transactions: exported.body.data.transactions.length,
      recurring: exported.body.data.recurring.length,
      recurringDismissals: exported.body.data.recurringDismissals.length,
      budgets: exported.body.data.budgets.length,
      budgetCarryovers: exported.body.data.budgetCarryovers.length,
      monthlyReviews: exported.body.data.monthlyReviews.length,
      customReports: exported.body.data.customReports.length,
      financialScenarios: exported.body.data.financialScenarios.length,
      goals: exported.body.data.goals.length,
      debtGoals: exported.body.data.debtGoals.length,
      contributions: exported.body.data.contributions.length,
      transactionTemplates: exported.body.data.transactionTemplates.length,
      batchReceipts: exported.body.data.batchReceipts.length,
      holdings: exported.body.data.holdings.length,
      activities: exported.body.data.activities.length,
      investmentLots: exported.body.data.investmentLots.length,
      investmentEvents: exported.body.data.investmentEvents.length,
      investmentValuations: exported.body.data.investmentValuations.length,
      indexObservations: exported.body.data.indexObservations.length,
      fxObservations: exported.body.data.fxObservations.length,
      sampleBatches: 1,
      categoryRules: exported.body.data.categoryRules.length,
      prices: Object.keys(exported.body.data.prices).length,
    });

    const files = backupFiles(server.dataDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^pre-import-\d{8}-\d{6}\.db$/);

    const info = await server.api('/api/data/info');
    assert.equal(info.body.backups.length, 1);
    assert.equal(info.body.backups[0].file, files[0]);
  });

  it('rejects a wrong schema version and leaves the store unchanged', async () => {
    const before = backupFiles(server.dataDir);
    const result = await server.api('/api/import', {
      method: 'POST',
      body: {
        schemaVersion: EXPORT_SCHEMA_VERSION + 1,
        data: exported.body.data,
      },
    });

    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'UNPROCESSABLE');
    assert.deepEqual(detailFields(result), ['schemaVersion']);

    const current = await server.api('/api/export');
    assert.deepEqual(current.body.data, exported.body.data);
    assert.deepEqual(backupFiles(server.dataDir), before);
  });

  it('rejects a dangling reference and leaves the store unchanged', async () => {
    const invalid = structuredClone(exported.body.data);
    invalid.transactions[0].accountId = UNKNOWN_ACCOUNT_ID;

    const result = await server.api('/api/import', {
      method: 'POST',
      body: { schemaVersion: 1, data: invalid },
    });

    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'UNPROCESSABLE');
    assert.ok(detailFields(result).includes('transactions[0].accountId'));

    const current = await server.api('/api/export');
    assert.deepEqual(current.body.data, exported.body.data);
  });

  it('rejects a category rule with an unknown category', async () => {
    const invalid = structuredClone(exported.body.data);
    invalid.categoryRules.push(categoryRule(UNKNOWN_CATEGORY_ID));

    const result = await server.api('/api/import', {
      method: 'POST',
      body: { schemaVersion: 1, data: invalid },
    });

    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'UNPROCESSABLE');
    assert.ok(detailFields(result).includes('categoryRules[0].categoryId'));
  });

  it('rejects a currency mismatch and leaves the store unchanged', async () => {
    const invalid = structuredClone(exported.body.data);
    invalid.accounts[0].currency = 'BRL';

    const result = await server.api('/api/import', {
      method: 'POST',
      body: { schemaVersion: 1, data: invalid },
    });

    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'UNPROCESSABLE');
    assert.ok(
      result.body.error.details.some((detail) =>
        detail.field.endsWith('.currency'),
      ),
    );

    const current = await server.api('/api/export');
    assert.deepEqual(current.body.data, exported.body.data);
  });

  it('rejects a store with a missing collection', async () => {
    const invalid = structuredClone(exported.body.data);
    delete invalid.goals;

    const result = await server.api('/api/import', {
      method: 'POST',
      body: { schemaVersion: 1, data: invalid },
    });

    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'UNPROCESSABLE');
    assert.ok(detailFields(result).includes('goals'));

    const current = await server.api('/api/export');
    assert.deepEqual(current.body.data, exported.body.data);
  });

  it('imports a store without categoryRules as an empty collection', async () => {
    const legacy = structuredClone(exported.body);
    legacy.schemaVersion = 1;
    delete legacy.data.categoryRules;

    const result = await server.api('/api/import', {
      method: 'POST',
      body: legacy,
    });

    assert.equal(result.status, 200);
    const current = await server.api('/api/export');
    assert.deepEqual(current.body.data.categoryRules, []);
    assert.equal(
      current.body.data.investmentLots.length,
      legacy.data.holdings.length,
    );
    await server.api('/api/import', { method: 'POST', body: exported.body });
  });

  it('rejects a payload without data', async () => {
    for (const body of [{}, { schemaVersion: 1, data: [] }, []]) {
      const result = await server.api('/api/import', {
        method: 'POST',
        body,
      });

      assert.equal(result.status, 422, JSON.stringify(body));
      assert.equal(result.body.error.code, 'UNPROCESSABLE');
    }

    const current = await server.api('/api/export');
    assert.deepEqual(current.body.data, exported.body.data);
  });
});

describe('data info', () => {
  let server;

  before(async () => {
    server = await startTestServer({ now: NOW });
  });

  after(async () => {
    await server.close();
  });

  it('reports the data directory with no backups on a fresh store', async () => {
    const response = await server.api('/api/data/info');

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { dataDir: server.dataDir, backups: [] });
  });

  it('lists the backup written before a mutation', async () => {
    await server.api('/api/settings', {
      method: 'PUT',
      body: { currency: 'BRL' },
    });

    const response = await server.api('/api/data/info');

    assert.equal(response.status, 200);
    assert.equal(response.body.backups.length, 1);
    assert.match(response.body.backups[0].file, /^gold-\d{4}-\d{2}-\d{2}\.db$/);
    assert.ok(response.body.backups[0].size > 0);
    assert.deepEqual(Object.keys(response.body.backups[0]), [
      'file',
      'date',
      'size',
    ]);
  });

  it('lists every backup file newest first', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-meta-backups-'));
    const backupsDir = join(dataDir, 'backups');
    const older = new Date('2026-06-13T08:00:00.000Z');
    const newer = new Date('2026-06-15T08:00:00.000Z');
    const olderContent = 'old';
    const newerContent = 'newer content';
    let server;

    try {
      await mkdir(backupsDir, { recursive: true });
      const olderFile = join(backupsDir, 'gold-2026-06-13.db');
      const newerFile = join(backupsDir, 'pre-import-20260615-080000.db');
      await writeFile(olderFile, olderContent);
      await writeFile(newerFile, newerContent);
      await writeFile(join(backupsDir, 'notes.txt'), 'ignored');
      await utimes(olderFile, older, older);
      await utimes(newerFile, newer, newer);

      server = await startTestServer({ dataDir, now: NOW });
      const response = await server.api('/api/data/info');

      assert.equal(response.status, 200);
      assert.equal(response.body.dataDir, dataDir);
      assert.equal(response.body.backups.length, 2);
      const [newest, oldest] = response.body.backups;
      assert.equal(newest.file, 'pre-import-20260615-080000.db');
      assert.equal(newest.date, newer.toISOString());
      assert.equal(newest.size, Buffer.byteLength(newerContent));
      assert.equal(oldest.file, 'gold-2026-06-13.db');
      assert.equal(oldest.date, older.toISOString());
      assert.equal(oldest.size, Buffer.byteLength(olderContent));
    } finally {
      await server?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('reset and demo', () => {
  it('resets every collection while keeping settings and onboarding off', async () => {
    const server = await startTestServer({
      dataset: withSampleBatch(demoDataset()),
      now: NOW,
    });

    try {
      const patch = { currency: 'BRL', fxRates: { USD: 1, BRL: 5 } };
      await server.api('/api/settings', { method: 'PUT', body: patch });

      const response = await server.api('/api/data/reset', { method: 'POST' });
      assert.equal(response.status, 200);

      const exported = await server.api('/api/export');
      const { data } = exported.body;
      assert.deepEqual(data, {
        ...createEmptyStore(),
        settings: {
          ...createEmptyStore().settings,
          ...patch,
          onboarded: false,
        },
      });
      assert.deepEqual(data.sampleBatches, []);
      assert.deepEqual(data.categories, createEmptyStore().categories);
      assert.equal(response.body.settings.demoProfile, null);
      assert.equal(response.body.settings.onboarded, false);
      assert.doesNotThrow(() => validateStore(data));
    } finally {
      await server.close();
    }
  });

  it('loads demo data while keeping the current settings', async () => {
    const server = await startTestServer({
      dataset: withSampleBatch(() => createEmptyStore()),
      now: NOW,
    });

    try {
      const patch = {
        currency: 'BRL',
        fxRates: { USD: 1, BRL: 5 },
        locale: 'pt-BR',
        theme: 'dark',
        accent: 'rose',
        firstDayOfWeek: 1,
      };
      await server.api('/api/settings', { method: 'PUT', body: patch });

      const response = await server.api('/api/data/demo', { method: 'POST' });
      assert.equal(response.status, 200);

      const exported = await server.api('/api/export');
      assert.deepEqual(exported.body.data, {
        ...createDemoData({ today: today(NOW()), seed: 1 }),
        settings: {
          ...createEmptyStore().settings,
          ...patch,
          currency: 'USD',
          fxRates: { USD: 1, BRL: 5.4, JPY: 150 },
          demoProfile: 'usd',
          onboarded: true,
        },
      });
      assert.equal(response.body.profile, 'usd');
      assert.deepEqual(exported.body.data.sampleBatches, []);
      assert.doesNotThrow(() => validateStore(exported.body.data));

      const files = backupFiles(server.dataDir).filter((file) =>
        file.startsWith('pre-demo-'),
      );
      assert.deepEqual(files.length, 1);
      assert.match(files[0], /^pre-demo-\d{8}-\d{6}(?:-\d+)?\.db$/);
    } finally {
      await server.close();
    }
  });

  it('loads a selected demo profile with fixed rates and retained preferences', async () => {
    const server = await startTestServer({
      dataset: () => createEmptyStore(),
      now: NOW,
    });

    try {
      const patch = {
        locale: 'pt-BR',
        theme: 'dark',
        accent: 'rose',
        firstDayOfWeek: 1,
        fxRates: { USD: 1, BRL: 6.1 },
      };
      await server.api('/api/settings', { method: 'PUT', body: patch });

      const before = await server.api('/api/data/demo-profiles');
      assert.deepEqual(
        before.body.profiles.map(({ id }) => id),
        ['usd', 'brl', 'mixed'],
      );
      assert.equal(before.body.current, null);

      const response = await server.api('/api/data/demo', {
        method: 'POST',
        body: { profile: 'mixed' },
      });
      assert.equal(response.status, 200);
      assert.equal(response.body.profile, 'mixed');
      assert.deepEqual(response.body.settings, {
        ...createEmptyStore().settings,
        ...patch,
        currency: 'BRL',
        fxRates: { USD: 1, BRL: 5.4, JPY: 150 },
        demoProfile: 'mixed',
        onboarded: true,
      });

      const exported = await server.api('/api/export');
      const { data } = exported.body;
      assert.doesNotThrow(() => validateStore(data));
      const crossCurrencyTransfer = data.transactions.find(
        (transaction) =>
          transaction.kind === 'transfer' &&
          transaction.currency !== transaction.toCurrency,
      );
      assert.ok(crossCurrencyTransfer);
      assert.equal(
        crossCurrencyTransfer.toAmount,
        convertMinor(
          crossCurrencyTransfer.amount,
          crossCurrencyTransfer.currency,
          crossCurrencyTransfer.toCurrency,
          { USD: 1, BRL: 5.4, JPY: 150 },
        ),
      );

      const after = await server.api('/api/data/demo-profiles');
      assert.equal(after.body.current, 'mixed');

      const markerUpdate = await server.api('/api/settings', {
        method: 'PUT',
        body: { demoProfile: 'usd' },
      });
      assert.equal(markerUpdate.status, 200);
      assert.equal(markerUpdate.body.demoProfile, 'mixed');
      assert.equal(
        (await server.api('/api/export')).body.data.settings.demoProfile,
        'mixed',
      );
    } finally {
      await server.close();
    }
  });

  it('rejects an unknown demo profile and accepts legacy stores without a marker', async () => {
    const legacyStore = createEmptyStore();
    delete legacyStore.settings.demoProfile;
    assert.doesNotThrow(() => validateStore(legacyStore));

    const server = await startTestServer({
      dataset: () => createEmptyStore(),
      now: NOW,
    });
    try {
      const response = await server.api('/api/data/demo', {
        method: 'POST',
        body: { profile: 'unknown' },
      });
      assert.equal(response.status, 400);
      assert.ok(detailFields(response).includes('profile'));
    } finally {
      await server.close();
    }
  });
});

describe('data persistence', () => {
  it('opens a book without newer collections and accepts a write', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-meta-category-rules-'));
    let server;

    try {
      const legacy = createEmptyStore();
      delete legacy.categoryRules;
      delete legacy.cardReductionPlans;
      for (const name of [
        'investmentLots',
        'investmentEvents',
        'investmentValuations',
        'indexObservations',
        'fxObservations',
      ]) {
        delete legacy[name];
      }
      const store = await openStore({ dataDir, now: NOW });
      await store.replace(legacy);
      await store.close();

      server = await startTestServer({ dataDir, now: NOW });
      const exported = await server.api('/api/export');
      assert.equal(exported.status, 200);
      assert.deepEqual(exported.body.data.categoryRules, []);
      assert.deepEqual(exported.body.data.cardReductionPlans, []);
      for (const name of [
        'investmentLots',
        'investmentEvents',
        'investmentValuations',
        'indexObservations',
        'fxObservations',
      ]) {
        assert.deepEqual(exported.body.data[name], []);
      }

      const update = await server.api('/api/settings', {
        method: 'PUT',
        body: { locale: 'pt-BR' },
      });
      assert.equal(update.status, 200);
      assert.equal(update.body.locale, 'pt-BR');
    } finally {
      await server?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('backfills legacy imports, reports all investment counts, and round-trips observations', async () => {
    const server = await startTestServer({
      dataset: () => createEmptyStore(),
      now: NOW,
    });
    try {
      const oldData = createEmptyStore();
      for (const name of [
        'investmentLots',
        'investmentEvents',
        'investmentValuations',
        'indexObservations',
        'fxObservations',
      ])
        delete oldData[name];
      const imported = await server.api('/api/import', {
        method: 'POST',
        body: { schemaVersion: 1, data: oldData },
      });
      assert.equal(imported.status, 200);
      for (const name of [
        'investmentLots',
        'investmentEvents',
        'investmentValuations',
        'indexObservations',
        'fxObservations',
      ]) {
        assert.equal(imported.body.counts[name], 0);
      }
      assert.equal(
        (
          await server.api('/api/settings', {
            method: 'PUT',
            body: { locale: 'pt-BR' },
          })
        ).status,
        200,
      );

      const payload = await server.api('/api/export');
      const data = payload.body.data;
      data.indexObservations.push({
        id: '00000000-0000-4000-8000-000000000001',
        index: 'CDI',
        date: '2026-01-01',
        value: '1.05',
        source: 'official',
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      });
      data.fxObservations.push({
        id: '00000000-0000-4000-8000-000000000002',
        currency: 'BRL',
        date: '2026-01-01',
        rate: '5.400000',
        source: 'official',
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      });
      const roundTrip = await server.api('/api/import', {
        method: 'POST',
        body: { schemaVersion: 1, data },
      });
      assert.equal(roundTrip.status, 200);
      assert.equal(roundTrip.body.counts.indexObservations, 1);
      assert.equal(roundTrip.body.counts.fxObservations, 1);
      assert.deepEqual(
        (await server.api('/api/export')).body.data.indexObservations,
        data.indexObservations,
      );
      assert.deepEqual(
        (await server.api('/api/export')).body.data.fxObservations,
        data.fxObservations,
      );
    } finally {
      await server.close();
    }
  });

  it('reopens with the state committed by every mutating call', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-meta-persist-'));
    let categoryId;

    async function assertCommitted(label, mutate) {
      const server = await startTestServer({ dataDir, now: NOW });
      let expected;

      try {
        const response = await mutate(server.api);
        assert.ok(
          response.status >= 200 && response.status < 300,
          `${label} should succeed, received ${response.status}.`,
        );
        expected = (await server.api('/api/export')).body.data;
      } finally {
        await server.close();
      }

      const reopened = await openStore({ dataDir, now: NOW });
      try {
        assert.deepEqual(reopened.data, expected, label);
      } finally {
        await reopened.close();
      }
      return expected;
    }

    try {
      await assertCommitted('settings update', async (api) => {
        return api('/api/settings', {
          method: 'PUT',
          body: { locale: 'pt-BR' },
        });
      });
      await assertCommitted('category create', async (api) => {
        const created = await api('/api/categories', {
          method: 'POST',
          body: newCategory('Persistent category'),
        });
        categoryId = created.body.id;
        return created;
      });
      await assertCommitted('category update', async (api) => {
        return api(`/api/categories/${categoryId}`, {
          method: 'PUT',
          body: { name: 'Renamed category' },
        });
      });
      await assertCommitted('category archive', async (api) => {
        return api(`/api/categories/${categoryId}/archive`, {
          method: 'POST',
          body: { archived: true },
        });
      });
      await assertCommitted('category delete', async (api) => {
        return api(`/api/categories/${categoryId}`, { method: 'DELETE' });
      });
      await assertCommitted('import', async (api) => {
        const exported = await api('/api/export');
        return api('/api/import', { method: 'POST', body: exported.body });
      });
      await assertCommitted('demo load', async (api) => {
        return api('/api/data/demo', { method: 'POST' });
      });
      const reset = await assertCommitted('reset', async (api) => {
        return api('/api/data/reset', { method: 'POST' });
      });
      assert.deepEqual(reset.accounts, []);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('server handle', () => {
  it('closes the store through close and cleanup', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-meta-shutdown-'));

    try {
      const handle = await startServer({
        host: TEST_HOST,
        port: 0,
        dataDir,
        now: NOW,
      });
      assert.equal(typeof handle.token, 'string');
      assert.ok(handle.token.length >= 32);

      await handle.cleanup();
      await assert.rejects(
        handle.store.update(() => {}),
        { code: 'BOOK_CLOSED', status: 409 },
      );
      await handle.close();
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite records that have no settings', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-meta-no-settings-'));
    const partial = { accounts: [{ id: UNKNOWN_ACCOUNT_ID }] };

    try {
      const store = await openStore({ dataDir, now: NOW });
      await store.replace(partial);
      await store.close();

      const handle = await startServer({
        host: TEST_HOST,
        port: 0,
        dataDir,
        now: NOW,
      });
      try {
        const listing = await handle.store.list();
        assert.equal(listing.activeId, null);
        assert.equal(listing.openingError.code, 'BOOK_UPGRADE_FAILED');
        assert.match(listing.openingError.message, /without settings/);
      } finally {
        await handle.close();
      }

      const reopened = await openStore({ dataDir, now: NOW });
      try {
        assert.deepEqual(reopened.data, partial);
      } finally {
        await reopened.close();
      }
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('startup recovery', () => {
  it('recovers a corrupt database from the newest daily backup', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-meta-recover-'));
    const dayOne = () => new Date('2026-06-14T12:00:00.000Z');
    let server;
    let messages = [];

    try {
      server = await startTestServer({ dataDir, now: dayOne });
      await server.api('/api/settings', {
        method: 'PUT',
        body: { locale: 'fr-FR', currency: 'BRL' },
      });
      await server.close();

      server = await startTestServer({ dataDir, now: NOW });
      await server.api('/api/settings', {
        method: 'PUT',
        body: { theme: 'dark', currency: 'USD' },
      });
      await server.close();

      const daily = backupFiles(dataDir).filter((file) =>
        file.startsWith('gold-'),
      );
      assert.equal(daily.length, 2);

      await writeFile(join(dataDir, 'gold.db'), 'not a database');

      messages = await capturingLog(async () => {
        server = await startTestServer({ dataDir, now: NOW });
      });

      const settings = await server.api('/api/settings');
      assert.equal(settings.body.locale, 'fr-FR');
      assert.equal(settings.body.theme, 'dark');
      assert.equal(settings.body.currency, 'BRL');
      assert.ok(
        messages.some(
          (message) =>
            message.includes('recovered') && message.includes('backup'),
        ),
      );
    } finally {
      await server?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('seeds the defaults after a recovery that finds no backup', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-meta-reset-recovery-'));
    let server;
    let messages = [];

    try {
      await writeFile(join(dataDir, 'gold.db'), 'not a database');

      messages = await capturingLog(async () => {
        server = await startTestServer({ dataDir, now: NOW });
      });

      const settings = await server.api('/api/settings');
      assert.deepEqual(settings.body, createEmptyStore().settings);

      const exported = await server.api('/api/export');
      assert.deepEqual(exported.body.data, createEmptyStore());
      assert.doesNotThrow(() => validateStore(exported.body.data));

      const info = await server.api('/api/data/info');
      assert.equal(info.body.backups.length, 1);
      assert.match(info.body.backups[0].file, /^corrupt-.*\.db$/);
      assert.ok(
        messages.some(
          (message) =>
            message.includes('recovered') && message.includes('reset'),
        ),
      );
    } finally {
      await server?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

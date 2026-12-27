import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { createBusiness } from '../../server/domain/business/templates.js';
import { validateStore } from '../../server/store/schema.js';
import { migrateStore } from '../../server/store/migrations.js';
import {
  executeBusiness,
  previewBusiness,
} from '../../server/services/business/commands.js';
import { businessReport } from '../../server/domain/business/reports.js';
import { startTestServer } from '../helpers.js';

const day = '2026-12-10';
const now = () => new Date(day + 'T12:00:00.000Z');
function fixture(templateId = 'general') {
  const data = createEmptyStore();
  data.settings.bookType = 'business';
  data.business = createBusiness({
    templateId,
    openingDate: '2026-12-01',
    name: 'Test shop',
  });
  let queue = Promise.resolve();
  const store = {
    data,
    update(fn) {
      const next = queue.then(async () => {
        const draft = structuredClone(this.data);
        await fn(draft);
        validateStore(draft);
        this.data = draft;
      });
      queue = next.catch(() => {});
      return next;
    },
  };
  const run = (action, input = {}, requestId = randomUUID()) =>
    executeBusiness({ store, now }, { action, input, requestId });
  return { store, run };
}
const line = (price = 1000, extra = {}) => ({
  description: 'Service',
  quantity: '1',
  unitPrice: price,
  discount: 0,
  ...extra,
});
const sale = (extra = {}) => ({
  kind: 'sale',
  date: day,
  streamId: 'main',
  lines: [line()],
  tenders: [{ accountId: 'cash', amount: 1000 }],
  ...extra,
});

describe('business bookkeeping', () => {
  it('applies selected template defaults without replacing owner settings', async () => {
    const { store, run } = fixture();
    await run('settings', {
      templateId: 'services',
      typeName: 'Consultancy',
      applyTemplateDefaults: true,
      templateFieldIds: [],
    });
    assert.equal(store.data.business.typeName, 'Consultancy');
    assert.equal(store.data.business.fields.length, 0);
    await run('settings', {
      templateId: 'services',
      applyTemplateDefaults: true,
      templateFieldIds: ['project'],
    });
    assert.equal(store.data.business.fields[0].id, 'project');
    assert.equal(store.data.business.typeName, 'Consultancy');
    await assert.rejects(
      run('settings', {
        templateId: 'services',
        applyTemplateDefaults: true,
        templateFieldIds: ['unknown'],
      }),
      /Invalid template fields/,
    );
  });

  it('migrates personal books and preserves source data', () => {
    const old = createEmptyStore();
    delete old.settings.bookType;
    delete old.business;
    const migrated = migrateStore(old, 10);
    assert.equal(migrated.settings.bookType, 'personal');
    assert.equal(migrated.business, null);
    assert.equal(old.business, undefined);
  });

  it('balances sales, settlement, tax, reversals and coverage atomically', async () => {
    const { store, run } = fixture();
    await run('settings', {
      capabilities: ['tax'],
      tax: { basisPoints: 1000, inclusive: false },
    });
    await run('finishSetup');
    const input = sale({
      lines: [line(1000, { discount: 100, taxable: true })],
      tenders: [
        { accountId: 'cash', amount: 500, change: 10 },
        { accountId: 'clearing', amount: 500 },
      ],
    });
    const before = structuredClone(store.data);
    const preview = previewBusiness(store, { action: 'post', input });
    assert.equal(preview.entries.length, 1);
    assert.deepEqual(store.data, before);
    const request = randomUUID();
    const [doc, replay] = await Promise.all([
      run('post', input, request),
      run('post', input, request),
    ]);
    assert.equal(doc.id, replay.id);
    assert.equal(doc.total, 990);
    await assert.rejects(run('post', sale(), request), /different data/);
    await assert.rejects(
      run('post', {
        kind: 'daily',
        date: day,
        streamId: 'main',
        breakdown: { gross: 990 },
        tenders: [{ accountId: 'cash', amount: 990 }],
      }),
      /overlapping/,
    );
    await run('settlement', { date: day, amount: 500, fee: 15 });
    const report = businessReport(
      store.data.business,
      'USD',
      { kind: 'balance', end: day },
      day,
    );
    assert.equal(
      report.assets,
      report.liabilities + report.equity + report.earnings,
    );
    const profit = businessReport(
      store.data.business,
      'USD',
      { kind: 'profit', end: day },
      day,
    );
    assert.equal(profit.revenue, 900);
    assert.equal(profit.profit, 885);
    await run('refund', {
      documentId: doc.id,
      amount: 110,
      date: day,
      accountId: 'cash',
      reason: 'Return',
    });
    await assert.rejects(
      run('reverse', { id: doc.id, date: day, reason: 'Correction' }),
      /linked refunds/,
    );
    const snapshot = structuredClone(store.data);
    await assert.rejects(
      run('post', sale({ tenders: [{ accountId: 'cash', amount: 1 }] })),
      /Tender/,
    );
    assert.deepEqual(store.data, snapshot);
  });

  it('allocates invoices and bills, credits, reverses and ages as of date', async () => {
    const { store, run } = fixture();
    const customer = await run('reference', {
      collection: 'contacts',
      name: 'Customer',
    });
    const vendor = await run('reference', {
      collection: 'contacts',
      name: 'Vendor',
    });
    await run('opening', { lines: [{ accountId: 'bank', amount: 5000 }] });
    await run('finishSetup');
    const invoice = await run('post', {
      kind: 'invoice',
      date: day,
      dueDate: '2026-12-12',
      contactId: customer.id,
      lines: [line()],
    });
    const bill = await run('post', {
      kind: 'bill',
      date: day,
      contactId: vendor.id,
      lines: [line(400)],
      categoryId: 'expense',
    });
    const payment = await run('payment', {
      kind: 'invoice',
      date: day,
      contactId: customer.id,
      accountId: 'bank',
      amount: 600,
      allocations: [{ documentId: invoice.id, amount: 500 }],
    });
    await run('allocate', {
      paymentId: payment.id,
      documentId: invoice.id,
      date: day,
      amount: 100,
    });
    await run('credit', {
      documentId: invoice.id,
      date: day,
      amount: 100,
      reason: 'Credit',
    });
    await run('payment', {
      kind: 'bill',
      date: day,
      contactId: vendor.id,
      accountId: 'bank',
      amount: 400,
      allocations: [{ documentId: bill.id, amount: 400 }],
    });
    const aging = businessReport(
      store.data.business,
      'USD',
      { kind: 'receivables', end: day },
      day,
    );
    assert.equal(aging.documents[0].balance, 300);
    await assert.rejects(
      run('reverse', { id: invoice.id, date: day, reason: 'Void' }),
      /allocated/,
    );
    await run('reverse', {
      id: payment.id,
      date: '2026-12-11',
      reason: 'Payment correction',
    });
    assert.equal(
      businessReport(
        store.data.business,
        'USD',
        { kind: 'receivables', end: day },
        day,
      ).documents[0].balance,
      300,
    );
    assert.equal(
      businessReport(
        store.data.business,
        'USD',
        { kind: 'receivables', end: '2026-12-11' },
        day,
      ).documents[0].balance,
      900,
    );
  });

  it('tracks weighted stock, counts and rejects unsafe inventory and malformed restores', async () => {
    const { store, run } = fixture('retail');
    const item = await run('reference', {
      collection: 'items',
      name: 'Item',
      tracked: true,
      price: 500,
    });
    await run('openingStock', { itemId: item.id, quantity: '2', value: 400 });
    await run('finishSetup');
    await run('post', {
      kind: 'sale',
      date: day,
      lines: [line(500, { itemId: item.id })],
      tenders: [{ accountId: 'cash', amount: 500 }],
    });
    const report = businessReport(
      store.data.business,
      'USD',
      { kind: 'inventory', end: day },
      day,
    );
    assert.equal(report.items[0].quantity, 1000);
    assert.equal(report.items[0].value, 200);
    await assert.rejects(
      run('post', {
        kind: 'sale',
        date: day,
        lines: [line(500, { itemId: item.id, quantity: '2' })],
        tenders: [{ accountId: 'cash', amount: 1000 }],
      }),
      /Insufficient stock/,
    );
    await run('stockCount', {
      itemId: item.id,
      date: day,
      quantity: '0',
      reason: 'Count',
    });
    const bad = structuredClone(store.data);
    bad.business.journal[0].lines[0].debit++;
    assert.throws(() => validateStore(bad), /not valid|valid/i);
  });

  it('locks reconciled accounts and periods, and preserves custom field history', async () => {
    const { store, run } = fixture();
    const field = await run('field', {
      label: 'Shift',
      scope: 'sales',
      type: 'text',
      required: true,
    });
    await run('finishSetup');
    await assert.rejects(run('post', sale()), /Complete Shift/);
    await run('post', sale({ fields: { [field.id]: 'Morning' } }));
    await run('field', { ...field, label: 'Shift name', retired: true });
    const r = await run('reconcile', {
      accountId: 'cash',
      start: '2026-12-01',
      end: day,
      opening: 0,
      closing: 1000,
      lines: [store.data.business.journal[0].id + ':0'],
    });
    await assert.rejects(
      run('owner', {
        date: day,
        accountId: 'cash',
        amount: 1,
        direction: 'funding',
      }),
      /reconciliation/,
    );
    await run('reopenReconciliation', { id: r.id, reason: 'Review' });
    const lock = await run('closePeriod', { end: day, reason: 'Reviewed' });
    await assert.rejects(
      run('owner', {
        date: day,
        accountId: 'bank',
        amount: 1,
        direction: 'funding',
      }),
      /closed/,
    );
    await run('reopenPeriod', { id: lock.id, reason: 'Correction' });
    await run('owner', {
      date: day,
      accountId: 'bank',
      amount: 1,
      direction: 'funding',
    });
  });

  it('creates isolated books and round trips validated exports through the API', async () => {
    const server = await startTestServer({ now });
    try {
      const created = await server.api('/api/books', {
        method: 'POST',
        body: {
          name: 'Shop',
          bookType: 'business',
          templateId: 'general',
          openingDate: '2026-12-01',
          financialYearStart: '01-01',
          currency: 'USD',
          source: { type: 'empty' },
        },
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.bookType, 'business');
      await server.api('/api/books/' + created.body.id + '/open', {
        method: 'POST',
      });
      const action = (action, input) =>
        server.api('/api/business/actions', {
          method: 'POST',
          body: { action, input, requestId: randomUUID() },
        });
      assert.equal((await action('finishSetup', {})).status, 200);
      assert.equal((await action('post', sale())).status, 200);
      const exported = await server.api('/api/export');
      assert.equal(
        (
          await server.api('/api/import', {
            method: 'POST',
            body: exported.body,
          })
        ).status,
        200,
      );
      exported.body.data.business.journal[0].lines[0].debit++;
      assert.equal(
        (
          await server.api('/api/import', {
            method: 'POST',
            body: exported.body,
          })
        ).status,
        422,
      );
    } finally {
      await server.close();
    }
  });
});

describe('business operational controls', () => {
  it('links drawer counts, deposits, adjustments and recurring drafts', async () => {
    const { store, run } = fixture();
    const vendor = await run('reference', {
      collection: 'contacts',
      name: 'Landlord',
      kind: 'vendor',
    });
    await run('finishSetup');
    await run('post', sale());
    const close = await run('drawerClose', {
      date: day,
      accountId: 'cash',
      streamId: 'main',
      counted: 980,
      reason: 'Counted short',
      deposit: 900,
      bankId: 'bank',
    });
    assert.equal(close.difference, -20);
    assert.ok(close.transferId);
    await assert.rejects(run('post', sale()), /cash drawer/);
    await run('reopenDrawer', { id: close.id, reason: 'Review' });
    const template = await run('recurring', {
      date: day,
      contactId: vendor.id,
      lines: [line(500)],
      categoryId: 'expense',
      frequency: 'monthly',
    });
    const draft = await run('useRecurring', { id: template.id, date: day });
    assert.equal(draft.status, 'draft');
    assert.equal(
      store.data.business.documents.find((d) => d.id === template.id).nextDue,
      '2027-01-10',
    );
    await assert.rejects(
      run('useRecurring', { id: template.id, date: day }),
      /not due/,
    );
    const posted = await run('post', {
      kind: 'bill',
      id: draft.id,
      revision: draft.revision,
      date: day,
      contactId: vendor.id,
      lines: [line(500)],
      categoryId: 'expense',
    });
    assert.equal(posted.status, 'posted');
  });

  it('persists indexed records across reopening and verifies complete business backups', async () => {
    const server = await startTestServer({ now });
    try {
      const created = await server.api('/api/books', {
        method: 'POST',
        body: {
          name: 'Retail example',
          bookType: 'business',
          templateId: 'retail',
          openingDate: day,
          example: true,
          source: { type: 'empty' },
        },
      });
      assert.equal(created.status, 201);
      const bookId = created.body.id;
      await server.api('/api/books/' + bookId + '/open', { method: 'POST' });
      const exported = await server.api('/api/export');
      assert.equal(exported.body.data.business.documents.length, 1);
      await server.api('/api/books/close', { method: 'POST' });
      await server.api('/api/books/' + bookId + '/open', { method: 'POST' });
      assert.deepEqual(
        (await server.api('/api/export')).body.data.business,
        exported.body.data.business,
      );
      const imported = await server.api('/api/import', {
        method: 'POST',
        body: exported.body,
      });
      assert.equal(imported.status, 200);
      const backups = await server.api('/api/data/backups');
      const backup = backups.body.backups.find((b) => b.type === 'pre-import');
      assert.ok(backup);
      assert.equal(
        (
          await server.api('/api/data/backups/' + backup.id + '/verify', {
            method: 'POST',
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await server.api('/api/data/backups/' + backup.id + '/restore', {
            method: 'POST',
            body: { confirm: true },
          })
        ).status,
        200,
      );
      assert.deepEqual(
        (await server.api('/api/export')).body.data.business,
        exported.body.data.business,
      );
      assert.equal((await server.api('/api/transactions')).status, 409);
    } finally {
      await server.close();
    }
  });
});

it('replaces daily coverage atomically and preserves the reversal', async () => {
  const { store, run } = fixture();
  await run('finishSetup');
  const summary = await run('post', {
    kind: 'daily',
    date: day,
    breakdown: { gross: 1000 },
    tenders: [{ accountId: 'cash', amount: 1000 }],
  });
  const before = structuredClone(store.data);
  await assert.rejects(
    run('replaceCoverage', {
      documentId: summary.id,
      reason: 'Correction',
      replacements: [
        sale(),
        sale({ tenders: [{ accountId: 'cash', amount: 1 }] }),
      ],
    }),
    /Tender/,
  );
  assert.deepEqual(store.data, before);
  const correction = await run('replaceCoverage', {
    documentId: summary.id,
    reason: 'Correction',
    replacements: [sale()],
  });
  assert.equal(correction.replacements.length, 1);
  assert.equal(
    store.data.business.documents.find((d) => d.id === summary.id).status,
    'reversed',
  );
  assert.equal(
    businessReport(
      store.data.business,
      'USD',
      { kind: 'profit', end: day },
      day,
    ).revenue,
    1000,
  );
});

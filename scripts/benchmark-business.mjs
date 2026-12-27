import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createEmptyStore } from '../server/store/empty-store.js';
import {
  BUSINESS_TABLE_SQL,
  writeBusinessRows,
} from '../server/store/business-sqlite.js';
import { createBusiness } from '../server/domain/business/templates.js';
import { executeBusiness } from '../server/services/business/commands.js';
import { businessReport } from '../server/domain/business/reports.js';

const count = Number(process.argv[2] ?? 1000);
if (!Number.isSafeInteger(count) || count < 1 || count > 100000)
  throw new Error('Provide a count from 1 to 100000.');
const day = '2026-12-10';
const data = createEmptyStore();
data.settings.bookType = 'business';
data.business = createBusiness({ openingDate: day });
const db = new DatabaseSync(':memory:');
db.exec(
  'CREATE TABLE store_entries(key TEXT PRIMARY KEY, value TEXT NOT NULL)',
);
db.exec(BUSINESS_TABLE_SQL);
writeBusinessRows(db, data.business);
const store = {
  data,
  async update(fn) {
    const draft = structuredClone(this.data);
    await fn(draft);
    db.exec('BEGIN');
    try {
      writeBusinessRows(db, draft.business, this.data.business);
      db.exec('COMMIT');
      this.data = draft;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  },
};
const run = (action, input = {}) =>
  executeBusiness({ store }, { action, input, requestId: randomUUID() });
await run('finishSetup');
const start = performance.now();
for (let i = 0; i < count; i++)
  await run('post', {
    kind: 'sale',
    date: day,
    lines: [{ description: 'Example', quantity: '1', unitPrice: 100 }],
    tenders: [{ accountId: 'cash', amount: 100 }],
  });
const posted = performance.now();
for (const kind of ['profit', 'trial', 'ledger', 'sales'])
  businessReport(
    store.data.business,
    'USD',
    { kind, start: day, end: day, accountId: 'cash' },
    day,
  );
console.log(
  JSON.stringify(
    {
      count,
      postingMs: Math.round(posted - start),
      reportsMs: Math.round(performance.now() - posted),
      databaseBytes:
        db.prepare('PRAGMA page_count').get().page_count *
        db.prepare('PRAGMA page_size').get().page_size,
      note: 'In-memory SQLite, including validation and row updates. Disk latency excluded.',
    },
    null,
    2,
  ),
);
db.close();

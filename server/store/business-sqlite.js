// The public store remains a complete book object. Large business collections
// are stored as indexed rows so posting does not rewrite the entire ledger.
const COLLECTIONS = [
  'documents',
  'payments',
  'allocations',
  'journal',
  'stock',
  'reconciliations',
  'locks',
  'audit',
  'requests',
  'drawerCloses',
];
const MARKER = '_businessRows';

export const BUSINESS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS business_records (
    collection TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL,
    accounting_date TEXT, value TEXT NOT NULL, PRIMARY KEY (collection, id)
  );
  CREATE INDEX IF NOT EXISTS business_record_order ON business_records(collection, position);
  CREATE INDEX IF NOT EXISTS business_record_date ON business_records(collection, accounting_date);
`;

function hasTable(db) {
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'business_records'",
      )
      .get(),
  );
}

export function readStoredRows(db) {
  const data = Object.fromEntries(
    db
      .prepare('SELECT key, value FROM store_entries')
      .all()
      .map(({ key, value }) => [key, JSON.parse(value)]),
  );
  if (data.business?.[MARKER] === 1) {
    if (!hasTable(db)) throw new Error('Business records table is missing.');
    delete data.business[MARKER];
    for (const collection of COLLECTIONS) data.business[collection] = [];
    for (const row of db
      .prepare(
        'SELECT collection, id, value FROM business_records ORDER BY collection, position',
      )
      .all()) {
      if (!COLLECTIONS.includes(row.collection))
        throw new Error('Unknown business collection.');
      const value = JSON.parse(row.value);
      if (value.id !== row.id)
        throw new Error('Business record identity mismatch.');
      data.business[row.collection].push(value);
    }
  }
  return data;
}

function header(business) {
  if (!business) return business;
  const result = { ...business, [MARKER]: 1 };
  for (const key of COLLECTIONS) delete result[key];
  return result;
}

export function writeBusinessRows(db, next, previous = null) {
  const upsert = db.prepare(
    'INSERT INTO business_records(collection,id,position,accounting_date,value) VALUES (?,?,?,?,?) ON CONFLICT(collection,id) DO UPDATE SET position=excluded.position, accounting_date=excluded.accounting_date, value=excluded.value',
  );
  const remove = db.prepare(
    'DELETE FROM business_records WHERE collection=? AND id=?',
  );
  if (!previous) db.exec('DELETE FROM business_records');
  for (const collection of COLLECTIONS) {
    const before = new Map(
      (previous?.[collection] ?? []).map((r, i) => [
        r.id,
        { position: i, value: JSON.stringify(r) },
      ]),
    );
    for (const [position, row] of (next?.[collection] ?? []).entries()) {
      const value = JSON.stringify(row);
      const old = before.get(row.id);
      if (!old || old.position !== position || old.value !== value)
        upsert.run(collection, row.id, position, row.date ?? null, value);
      before.delete(row.id);
    }
    for (const key of before.keys()) remove.run(collection, key);
  }
  db.prepare(
    'INSERT INTO store_entries(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
  ).run('business', JSON.stringify(header(next)));
}

export function clearBusinessRows(db) {
  db.exec('DELETE FROM business_records');
}

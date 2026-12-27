import assert from 'node:assert/strict';
import { it } from 'node:test';
import { generateSampleDataset } from '../../server/store/samples.js';
import { listTransactions } from '../../server/services/transactions.js';

it('keeps sorted and filtered page boundaries stable on a large ledger', () => {
  const data = generateSampleDataset('family', { today: '2026-06-15' });
  const originals = data.transactions;
  data.transactions = Array.from({ length: 30000 }, (_, index) => ({
    ...originals[index % originals.length],
    id: `test-${String(index).padStart(6, '0')}`,
  }));
  const store = { data };
  const ids = new Set();
  for (let page = 1; page <= 3; page += 1) {
    const result = listTransactions(
      { store },
      { page: String(page), limit: '200', sort: 'amount,desc' },
    );
    assert.equal(result.total, 30000);
    for (const item of result.items) {
      assert.equal(ids.has(item.id), false);
      ids.add(item.id);
    }
  }
  assert.equal(ids.size, 600);
  const filtered = listTransactions(
    { store },
    { q: 'a-no-matching-payee', page: '1', limit: '200' },
  );
  assert.equal(filtered.total, 0);
  assert.deepEqual(filtered.items, []);
});

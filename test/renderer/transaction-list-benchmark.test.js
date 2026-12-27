import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { describe, it } from 'vitest';
import { generateSampleDataset } from '../../server/store/samples.js';
import { listTransactions } from '../../server/services/transactions.js';
import TransactionTable from '../../src/components/transactions/TransactionTable.vue';

describe('transaction list measurements', () => {
  it.runIf(process.env.GOLD_BENCHMARK === '1')(
    'measures a synthetic ledger',
    async () => {
      const data = generateSampleDataset('family', { today: '2026-06-15' });
      const source = data.transactions;
      data.transactions = Array.from({ length: 30000 }, (_, index) => ({
        ...source[index % source.length],
        id: `synthetic-${String(index).padStart(6, '0')}`,
      }));
      const store = { data };
      const started = performance.now();
      const page = listTransactions(
        { store },
        { page: '1', limit: '50', sort: 'date,desc' },
      );
      const selected = performance.now();
      const pinia = createPinia();
      setActivePinia(pinia);
      const wrapper = mount(TransactionTable, {
        props: { items: page.items },
        global: { plugins: [pinia] },
      });
      const mounted = performance.now();
      await wrapper.trigger('scroll');
      const scrolled = performance.now();
      wrapper.unmount();
      const windowStarted = performance.now();
      const largePage = listTransactions(
        { store },
        { page: '1', limit: '200', sort: 'date,desc' },
      );
      const windowSelected = performance.now();
      const windowed = mount(TransactionTable, {
        props: {
          items: largePage.items,
          windowed: true,
          total: data.transactions.length,
        },
        global: { plugins: [pinia] },
      });
      const windowMounted = performance.now();
      const initialRows = windowed.findAll(
        'tbody tr[data-transaction-id]',
      ).length;
      const viewport = windowed.get('.windowed-table');
      viewport.element.scrollTop = 5000;
      await viewport.trigger('scroll');
      const windowScrolled = performance.now();
      console.log(
        JSON.stringify({
          ledger: data.transactions.length,
          page: page.items.length,
          selectionMs: +(selected - started).toFixed(2),
          mountMs: +(mounted - selected).toFixed(2),
          scrollEventMs: +(scrolled - mounted).toFixed(2),
          renderedRows: wrapper.findAll('tbody tr[data-transaction-id]').length,
          heapUsedMiB: +(process.memoryUsage().heapUsed / 1048576).toFixed(1),
          windowPage: largePage.items.length,
          windowSelectionMs: +(windowSelected - windowStarted).toFixed(2),
          windowMountMs: +(windowMounted - windowSelected).toFixed(2),
          windowScrollMs: +(windowScrolled - windowMounted).toFixed(2),
          windowRows: initialRows,
          scrolledRows: windowed.findAll('tbody tr[data-transaction-id]')
            .length,
        }),
      );
      windowed.unmount();
    },
  );
});

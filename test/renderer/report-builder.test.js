import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const api = vi.hoisted(() => ({
  reports: {
    builder: {
      list: vi.fn(),
      preview: vi.fn(),
      drill: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      duplicate: vi.fn(),
      remove: vi.fn(),
    },
  },
}));
vi.mock('../../src/api/index.js', () => ({ default: api }));
import ReportBuilderTab from '../../src/components/reports/ReportBuilderTab.vue';
import { useReferenceStore } from '../../src/stores/reference.js';

function result(definition) {
  const entry = {
    row: [{ dimension: 'month', id: '2026-01', label: '2026-01' }],
    column: [],
    currency: 'USD',
    values: { sum: 1200, count: 1 },
    denominator: 1,
  };
  entry.key = { row: entry.row, column: [], currency: 'USD' };
  return {
    definition: structuredClone(definition),
    range: { from: '2026-01-01', to: '2026-01-15' },
    filters: definition.filters,
    currencyPolicy: { description: 'Native currencies' },
    policy: { average: 'allocations' },
    cells: [entry],
    subtotals: [],
    rowTotals: [entry],
    columnTotals: [],
    totals: [entry],
  };
}

async function render() {
  const pinia = createPinia();
  setActivePinia(pinia);
  useReferenceStore().loaded = true;
  const wrapper = mount(ReportBuilderTab, {
    global: { plugins: [pinia], stubs: { BarChart: true } },
  });
  await flushPromises();
  return wrapper;
}
function button(wrapper, text) {
  return wrapper.findAll('button').find((b) => b.text() === text);
}

describe('report builder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.reports.builder.list.mockResolvedValue({ reports: [], presets: [] });
    api.reports.builder.preview.mockImplementation(async (d) => result(d));
    api.reports.builder.drill.mockResolvedValue({
      items: [],
      transactionCount: 1,
      total: 1,
      page: 1,
      truncated: false,
    });
    api.reports.builder.create.mockResolvedValue({
      id: 'saved',
      name: 'Spending',
    });
  });

  it('runs edited queries, indicates stale results and drills into the displayed snapshot', async () => {
    const wrapper = await render();
    expect(wrapper.text()).toContain('2026-01-01');
    await wrapper.findAll('select')[3].setValue('income');
    expect(wrapper.text()).toContain('Query changed');
    await button(wrapper, '2026-01').trigger('click');
    await flushPromises();
    expect(api.reports.builder.drill.mock.calls[0][0].kind).toBe('expense');
    expect(wrapper.text()).toContain('1 transactions');
    await button(wrapper, 'Run report').trigger('click');
    await flushPromises();
    expect(api.reports.builder.preview.mock.lastCall[0].kind).toBe('income');
    expect(wrapper.text()).not.toContain('Query changed');
    wrapper.unmount();
  });

  it('saves definitions and reports preview failures', async () => {
    const wrapper = await render();
    await wrapper.get('input[type="text"]').setValue('Spending');
    await button(wrapper, 'Save report').trigger('click');
    await flushPromises();
    expect(api.reports.builder.create.mock.calls[0][0].name).toBe('Spending');
    api.reports.builder.preview.mockRejectedValueOnce(
      new Error('Narrow the range'),
    );
    await button(wrapper, 'Run report').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Narrow the range');
    wrapper.unmount();
  });
});

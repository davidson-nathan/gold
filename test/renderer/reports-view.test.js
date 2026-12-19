import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  reports: {
    cashFlow: vi.fn(),
    spending: vi.fn(),
    spendingTrend: vi.fn(),
    income: vi.fn(),
    netWorth: vi.fn(),
    health: vi.fn(),
  },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { resetToastState } from '../../src/composables/useToast.js';
import { addMonths, monthOf, monthRange, today } from '../../src/lib/date.js';
import { useAppStore } from '../../src/stores/app.js';
import ReportsView from '../../src/views/ReportsView.vue';

const CASH_FLOW = {
  currency: 'USD',
  items: [
    {
      month: '2026-11',
      income: 500000,
      expenses: 300000,
      net: 200000,
      savingsRate: 0.4,
    },
    {
      month: '2026-12',
      income: 600000,
      expenses: 350000,
      net: 250000,
      savingsRate: 0.4167,
    },
  ],
};

const SPENDING = {
  currency: 'USD',
  from: '2026-12-01',
  to: '2026-12-16',
  groupBy: 'category',
  total: 350000,
  previousTotal: 300000,
  items: [
    {
      id: 'cat-food',
      name: 'Food',
      group: 'Living',
      amount: 200000,
      pct: 0.5714,
      previousAmount: 150000,
      changePct: 0.3333,
    },
    {
      id: 'cat-rent',
      name: 'Rent',
      group: 'Housing',
      amount: 150000,
      pct: 0.4286,
      previousAmount: 150000,
      changePct: 0,
    },
  ],
};

const TREND = {
  currency: 'USD',
  months: 6,
  top: 6,
  series: [
    {
      categoryId: 'cat-food',
      name: 'Food',
      group: 'Living',
      total: 200000,
      points: [
        { month: '2026-11', amount: 100000 },
        { month: '2026-12', amount: 100000 },
      ],
    },
  ],
};

const INCOME = {
  currency: 'USD',
  items: [
    {
      month: '2026-11',
      total: 500000,
      bySource: [{ categoryId: 'salary', name: 'Salary', amount: 500000 }],
    },
    {
      month: '2026-12',
      total: 600000,
      bySource: [
        { categoryId: 'salary', name: 'Salary', amount: 500000 },
        { categoryId: 'bonus', name: 'Bonus', amount: 100000 },
      ],
    },
  ],
};

const NET_WORTH = {
  currency: 'USD',
  items: [
    {
      month: '2026-11',
      assets: 1000000,
      liabilities: 200000,
      netWorth: 800000,
    },
    {
      month: '2026-12',
      assets: 1100000,
      liabilities: 250000,
      netWorth: 850000,
    },
  ],
};

const HEALTH = {
  score: 82,
  factors: [
    { id: 'savingsRate', score: 90, label: 'Savings rate', value: 27 },
    { id: 'budgets', score: 75, label: 'Budgets on pace', value: 75 },
    {
      id: 'emergencyFund',
      score: 80,
      label: 'Emergency fund coverage',
      value: 80,
    },
    { id: 'debt', score: 85, label: 'Credit utilization', value: 15 },
    {
      id: 'bills',
      score: 80,
      label: 'Upcoming bills',
      value: { balance: 300000, expected: 60000 },
    },
  ],
};

const chartStubs = {
  BarChart: {
    name: 'BarChart',
    props: [
      'categories',
      'series',
      'stacked',
      'currency',
      'locale',
      'height',
      'theme',
      'label',
    ],
    template: `<div class="bar-stub" :data-series="series.map((entry) => entry.name).join(',')"><canvas /></div>`,
  },
  LineChart: {
    name: 'LineChart',
    props: [
      'points',
      'series',
      'currency',
      'locale',
      'height',
      'theme',
      'label',
    ],
    template: `<div class="line-stub" :data-points="points ? points.length : 0" :data-series="series ? series.length : 0"><canvas /></div>`,
  },
  DonutChart: {
    name: 'DonutChart',
    props: ['segments', 'currency', 'locale', 'height', 'theme', 'label'],
    template: `<div class="donut-stub" :data-segments="segments.length"><canvas /></div>`,
  },
};

async function mountView(path = '/reports?tab=overview') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/reports', name: 'reports', component: ReportsView }],
  });
  await router.push(path);
  await router.isReady();

  const wrapper = mount(ReportsView, {
    global: { plugins: [router], stubs: chartStubs },
  });
  await flushPromises();
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  setActivePinia(createPinia());
  const app = useAppStore();
  app.settings = {
    locale: 'en-US',
    currency: 'USD',
    fxRates: { USD: 1, BRL: 5.4 },
  };

  vi.clearAllMocks();
  api.reports.cashFlow.mockResolvedValue(CASH_FLOW);
  api.reports.spending.mockResolvedValue(SPENDING);
  api.reports.spendingTrend.mockResolvedValue(TREND);
  api.reports.income.mockResolvedValue(INCOME);
  api.reports.netWorth.mockResolvedValue(NET_WORTH);
  api.reports.health.mockResolvedValue(HEALTH);
});

afterEach(() => {
  resetToastState();
});

describe('ReportsView', () => {
  it('opens the tab named by the route query', async () => {
    const { wrapper } = await mountView('/reports?tab=spending');

    expect(wrapper.find('[data-report-tab="spending"]').exists()).toBe(true);
    expect(wrapper.find('[data-report-tab="overview"]').exists()).toBe(false);
  });

  it('exports the active report tab as a PDF', async () => {
    window.gold = { printPdf: vi.fn().mockResolvedValue({ canceled: true }) };
    const { wrapper } = await mountView('/reports?tab=net-worth');

    await wrapper.get('button').trigger('click');

    expect(window.gold.printPdf).toHaveBeenCalledWith({
      defaultName: 'report-net-worth.pdf',
    });
  });

  it('renders the Overview bar, line and doughnut charts without interaction', async () => {
    const { wrapper } = await mountView();

    expect(
      wrapper.findAll('[data-report-chart]').length,
    ).toBeGreaterThanOrEqual(3);
    expect(wrapper.find('[data-report-chart] .bar-stub canvas').exists()).toBe(
      true,
    );
    expect(wrapper.find('[data-report-chart] .line-stub canvas').exists()).toBe(
      true,
    );
    expect(
      wrapper.find('[data-report-chart] .donut-stub canvas').exists(),
    ).toBe(true);
  });

  it('states the base currency in every tab header', async () => {
    for (const tab of [
      'overview',
      'spending',
      'income',
      'net-worth',
      'health',
    ]) {
      const { wrapper } = await mountView(`/reports?tab=${tab}`);
      expect(wrapper.text(), tab).toContain('Amounts in USD');
      wrapper.unmount();
    }
  });

  it('renders the health score and one row for every factor', async () => {
    const { wrapper } = await mountView('/reports?tab=health');

    expect(wrapper.get('.health-score').text()).toContain('82');
    expect(wrapper.findAll('.factor-row')).toHaveLength(5);
    expect(wrapper.text()).toContain('Savings rate');
    expect(wrapper.text()).toContain('Balance $3,000.00, upcoming $600.00');
  });

  it('explains why the health score is unavailable when it is null', async () => {
    api.reports.health.mockResolvedValue({ score: null, factors: [] });

    const { wrapper } = await mountView('/reports?tab=health');

    expect(wrapper.get('[data-report-empty]').text()).toContain(
      'at least one account and build 30 days of history',
    );
    expect(wrapper.find('.health-score').exists()).toBe(false);
  });

  it('sends the preset range and the grouping to the spending query', async () => {
    const { wrapper } = await mountView('/reports?tab=spending');
    const current = today();
    const previous = monthRange(
      monthOf(addMonths(`${monthOf(current)}-01`, -1)),
    );

    const lastMonth = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Last month');
    await lastMonth.trigger('click');
    await flushPromises();

    expect(api.reports.spending.mock.calls.at(-1)[0]).toEqual({
      from: previous.start,
      to: previous.end,
      groupBy: 'category',
    });

    const byGroup = wrapper
      .findAll('button')
      .find((button) => button.text() === 'By group');
    await byGroup.trigger('click');
    await flushPromises();

    expect(api.reports.spending.mock.calls.at(-1)[0].groupBy).toBe('group');
  });

  it('shows the amount, the share and the change of a spending row', async () => {
    const { wrapper } = await mountView('/reports?tab=spending');

    const row = wrapper.get('[data-spending-id="cat-food"]');
    expect(row.text()).toContain('$2,000.00');
    expect(row.text()).toContain('57.1%');
    expect(row.text()).toContain('+33.3%');
  });

  it('builds one stacked series per income source', async () => {
    const { wrapper } = await mountView('/reports?tab=income');

    expect(wrapper.get('.bar-stub').attributes('data-series')).toBe(
      'Salary,Bonus',
    );
  });

  it('renders the empty state when a report has no activity', async () => {
    api.reports.cashFlow.mockResolvedValue({
      currency: 'USD',
      items: [
        {
          month: '2026-12',
          income: 0,
          expenses: 0,
          net: 0,
          savingsRate: null,
        },
      ],
    });
    api.reports.spending.mockResolvedValue({
      ...SPENDING,
      total: 0,
      previousTotal: 0,
      items: [],
    });

    const { wrapper } = await mountView();

    expect(wrapper.find('[data-report-empty]').exists()).toBe(true);
  });

  it('renders the error state with a retry when the API fails', async () => {
    api.reports.cashFlow.mockRejectedValue(new Error('The report failed.'));

    const { wrapper } = await mountView();

    const error = wrapper.get('[data-report-error]');
    expect(error.text()).toContain('The report failed.');
    expect(error.text()).toContain('Retry');
  });
});

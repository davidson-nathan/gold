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
    performance: vi.fn(),
    health: vi.fn(),
  },
  forecast: {
    get: vi.fn(),
    whatIf: vi.fn(),
    balances: vi.fn(),
    balancesWhatIf: vi.fn(),
  },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { resetToastState } from '../../src/composables/useToast.js';
import {
  addMonths,
  monthOf,
  monthRange,
  quarterRange,
  today,
} from '../../src/lib/date.js';
import { useAppStore } from '../../src/stores/app.js';
import { useReferenceStore } from '../../src/stores/reference.js';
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
      changePct: 0.5,
      bySource: [
        {
          categoryId: 'salary',
          name: 'Salary',
          amount: 500000,
          changePct: 0.25,
        },
        {
          categoryId: 'bonus',
          name: 'Bonus',
          amount: 100000,
          changePct: null,
        },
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

const PERFORMANCE = {
  currency: 'USD',
  months: 12,
  from: '2025-01',
  to: '2025-12',
  portfolio: {
    items: [
      {
        month: '2025-12',
        value: 100000,
        flows: 0,
        gain: 10000,
        return: 0.1,
      },
    ],
    return: 0.1,
    annualized: null,
    gain: 10000,
    netFlows: 0,
    lastPriceDate: '2025-12-20',
    unpricedHoldings: 0,
  },
  budgets: {
    items: [
      { month: '2025-10', budgets: [], over: 0, worst: null, current: false },
      { month: '2025-11', budgets: [], over: 0, worst: null, current: false },
      { month: '2025-12', budgets: [], over: 0, worst: null, current: true },
    ],
    monthsWithBudgets: 3,
    monthsOnBudget: 2,
  },
  savingsRate: {
    average: 0.4,
    latest: 0.5,
    items: [
      { month: '2025-12', income: 100000, expenses: 50000, savingsRate: 0.5 },
    ],
  },
  goals: { items: [], total: 0, onTrack: 0, behind: 0, achieved: 0 },
};

const FORECAST_BALANCES = {
  currency: 'USD',
  from: today(),
  to: today(),
  days: 90,
  assumptions: {
    historyDays: 30,
    dailyRates: [{ accountId: 'checking-id', amount: 125 }],
    overdue: 1,
    estimated: 1,
  },
  accounts: [
    {
      id: 'checking-id',
      name: 'Checking',
      currency: 'USD',
      current: 10000,
      end: 8000,
      lowest: { date: today(), balance: 7000 },
      flag: null,
      series: [{ date: today(), balance: 10000 }],
    },
  ],
  liquid: {
    current: 10000,
    end: 8000,
    lowest: { date: today(), balance: 7000 },
    negative: false,
    series: [{ date: today(), balance: 10000 }],
    monthEnds: [{ month: monthOf(today()), date: today(), balance: 8000 }],
  },
  flows: [
    {
      date: today(),
      name: 'Past rent',
      accountId: 'checking-id',
      accountName: 'Checking',
      amount: 2500,
      currency: 'USD',
      source: 'recurring',
      overdue: true,
      estimated: false,
    },
    {
      date: today(),
      name: 'Variable bill',
      accountId: 'checking-id',
      accountName: 'Checking',
      amount: 1200,
      currency: 'USD',
      source: 'pending',
      overdue: false,
      estimated: true,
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
  api.reports.performance.mockResolvedValue(PERFORMANCE);
  api.reports.health.mockResolvedValue(HEALTH);
  api.forecast.get.mockResolvedValue({
    currency: 'USD',
    expenses: { projected: 0 },
    liquid: { projected: 0 },
  });
  api.forecast.balances.mockResolvedValue(FORECAST_BALANCES);
  api.forecast.balancesWhatIf.mockResolvedValue({
    before: {
      currency: 'USD',
      liquid: {
        lowest: { date: today(), balance: 7000 },
        end: 8000,
        negative: false,
      },
    },
    after: {
      currency: 'USD',
      liquid: {
        lowest: { date: today(), balance: 2000 },
        end: 3000,
        negative: false,
      },
    },
  });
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
      'performance',
      'forecast',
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

  it('renders performance figures, charts and budget coverage', async () => {
    const { wrapper } = await mountView('/reports?tab=performance');

    expect(wrapper.get('[data-report-tab="performance"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Amounts in USD');
    expect(wrapper.get('[data-performance="return"]').text()).toContain(
      '10.0%',
    );
    expect(wrapper.get('[data-performance="annualized"]').text()).toContain(
      'Needs a year of history',
    );
    expect(wrapper.get('[data-performance="budgets"]').text()).toContain(
      '2 of 3 months on budget',
    );
    expect(
      wrapper
        .find('[data-report-chart="portfolio-returns"] .bar-stub canvas')
        .exists(),
    ).toBe(true);
    expect(
      wrapper
        .find('[data-report-chart="savings-rate"] .line-stub canvas')
        .exists(),
    ).toBe(true);
  });

  it('loads the selected performance window and renders an empty state', async () => {
    const { wrapper } = await mountView('/reports?tab=performance');

    expect(api.reports.performance).toHaveBeenCalledWith(12);
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '6 months')
      .trigger('click');
    await flushPromises();
    expect(api.reports.performance).toHaveBeenLastCalledWith(6);

    api.reports.performance.mockResolvedValue({
      ...PERFORMANCE,
      portfolio: {
        ...PERFORMANCE.portfolio,
        items: PERFORMANCE.portfolio.items.map((item) => ({
          ...item,
          value: 0,
          flows: 0,
          gain: 0,
          return: 0,
        })),
        return: 0,
        gain: 0,
        netFlows: 0,
      },
      budgets: {
        items: PERFORMANCE.budgets.items.map((item) => ({
          ...item,
          budgets: [],
        })),
        monthsWithBudgets: 0,
        monthsOnBudget: 0,
      },
      savingsRate: {
        average: null,
        latest: null,
        items: PERFORMANCE.savingsRate.items.map((item) => ({
          ...item,
          income: 0,
          expenses: 0,
          savingsRate: null,
        })),
      },
      goals: { items: [], total: 0, onTrack: 0, behind: 0, achieved: 0 },
    });
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '12 months')
      .trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-report-empty]').exists()).toBe(true);
  });

  it('renders forecast balances and marked upcoming flows', async () => {
    const { wrapper } = await mountView('/reports?tab=forecast');
    const rows = wrapper
      .findAll('[data-report-tab="forecast"] .table-scroll')
      .at(0)
      .findAll('tbody tr');

    expect(wrapper.text()).toContain('Amounts in USD');
    expect(wrapper.get('[data-balance="now"]').text()).toContain('$100.00');
    expect(wrapper.get('[data-balance="end"]').text()).toContain('$80.00');
    expect(wrapper.get('[data-balance="lowest"]').text()).toContain('$70.00');
    expect(rows).toHaveLength(2);
    expect(rows[0].text()).toContain('Overdue');
    expect(rows[1].text()).toContain('Estimate');
  });

  it('loads the selected horizon and account filters', async () => {
    const reference = useReferenceStore();
    reference.accounts = [{ id: 'checking-id', name: 'Checking' }];
    const { wrapper } = await mountView('/reports?tab=forecast');

    await wrapper
      .findAll('button')
      .find((button) => button.text() === '30 days')
      .trigger('click');
    await flushPromises();
    expect(api.forecast.balances).toHaveBeenLastCalledWith({ days: 30 });

    await wrapper.get('select').setValue('checking-id');
    await flushPromises();
    expect(api.forecast.balances).toHaveBeenLastCalledWith({
      days: 30,
      accountId: 'checking-id',
    });
  });

  it('loads day and account filters from the route query', async () => {
    const { wrapper } = await mountView(
      '/reports?tab=forecast&days=180&accountId=checking-id',
    );

    expect(wrapper.get('[data-report-tab="forecast"]').exists()).toBe(true);
    expect(api.forecast.balances).toHaveBeenCalledWith({
      days: 180,
      accountId: 'checking-id',
    });
  });

  it('renders an empty forecast as zero balances', async () => {
    api.forecast.balances.mockResolvedValue({
      ...FORECAST_BALANCES,
      accounts: [],
      liquid: {
        current: 0,
        end: 0,
        lowest: { date: today(), balance: 0 },
        negative: false,
        series: [],
        monthEnds: [],
      },
      flows: [],
    });
    const { wrapper } = await mountView('/reports?tab=forecast');

    expect(wrapper.get('[data-balance="now"]').text()).toContain('$0.00');
    expect(wrapper.get('[data-balance="end"]').text()).toContain('$0.00');
    expect(wrapper.get('[data-balance="lowest"]').text()).toContain('$0.00');
    expect(wrapper.text()).toContain('No upcoming flows.');
  });

  it('submits a what-if and shows before and after balances', async () => {
    const reference = useReferenceStore();
    reference.accounts = [
      { id: 'checking-id', name: 'Checking', currency: 'USD' },
    ];
    api.forecast.balancesWhatIf.mockResolvedValue({
      before: {
        currency: 'USD',
        liquid: {
          lowest: { date: today(), balance: 7000 },
          end: 8000,
          negative: false,
        },
      },
      after: {
        currency: 'USD',
        liquid: {
          lowest: { date: today(), balance: -3000 },
          end: -2000,
          negative: true,
        },
      },
    });
    const { wrapper } = await mountView('/reports?tab=forecast&days=180');

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'What if')
      .trigger('click');
    await wrapper.get('.drawer-panel select').setValue('checking-id');
    await wrapper.get('.amount-input').setValue('50.00');
    await wrapper
      .findAll('.drawer-panel button')
      .find((button) => button.text() === 'Income')
      .trigger('click');
    await wrapper
      .findAll('.drawer-panel button')
      .find((button) => button.text() === 'Monthly')
      .trigger('click');
    await wrapper.get('form.what-if-form').trigger('submit');
    await flushPromises();

    expect(api.forecast.balancesWhatIf).toHaveBeenCalledOnce();
    expect(api.forecast.balancesWhatIf).toHaveBeenCalledWith(
      {
        kind: 'income',
        amount: 5000,
        currency: 'USD',
        accountId: 'checking-id',
        date: today(),
        repeat: 'monthly',
      },
      { days: 180 },
    );
    expect(wrapper.get('.comparison').text()).toContain('$70.00');
    expect(wrapper.get('.comparison').text()).toContain('-$30.00');
    expect(wrapper.get('.shortfall-warning').text()).toContain(
      'could take your liquid balance below zero',
    );
  });

  it('omits the shortfall warning when the forecast is already negative', async () => {
    const reference = useReferenceStore();
    reference.accounts = [
      { id: 'checking-id', name: 'Checking', currency: 'USD' },
    ];
    api.forecast.balancesWhatIf.mockResolvedValue({
      before: {
        currency: 'USD',
        liquid: {
          lowest: { date: today(), balance: -1000 },
          end: -500,
          negative: true,
        },
      },
      after: {
        currency: 'USD',
        liquid: {
          lowest: { date: today(), balance: -2000 },
          end: -1500,
          negative: true,
        },
      },
    });
    const { wrapper } = await mountView('/reports?tab=forecast');

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'What if')
      .trigger('click');
    await wrapper.get('.drawer-panel select').setValue('checking-id');
    await wrapper.get('.amount-input').setValue('10.00');
    await wrapper.get('form.what-if-form').trigger('submit');
    await flushPromises();

    expect(api.forecast.balancesWhatIf).toHaveBeenCalledOnce();
    expect(wrapper.find('.shortfall-warning').exists()).toBe(false);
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

  it('uses the current and previous calendar quarter spending ranges', async () => {
    const { wrapper } = await mountView('/reports?tab=spending');
    const current = today();
    const currentQuarter = quarterRange(monthOf(current));

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'This quarter')
      .trigger('click');
    await flushPromises();

    expect(api.reports.spending.mock.calls.at(-1)[0]).toMatchObject({
      from: currentQuarter.start,
      to: current,
    });

    const previousQuarterMonth = monthOf(addMonths(currentQuarter.start, -1));
    const previousQuarter = quarterRange(previousQuarterMonth);
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Last quarter')
      .trigger('click');
    await flushPromises();

    expect(api.reports.spending.mock.calls.at(-1)[0]).toMatchObject({
      from: previousQuarter.start,
      to: previousQuarter.end,
    });
  });

  it('filters spending by account and omits the account for all accounts', async () => {
    const reference = useReferenceStore();
    reference.accounts = [{ id: 'checking-id', name: 'Checking' }];
    const { wrapper } = await mountView('/reports?tab=spending');
    const select = wrapper.get('select');

    await select.setValue('checking-id');
    await flushPromises();
    expect(api.reports.spending.mock.calls.at(-1)[0].accountId).toBe(
      'checking-id',
    );

    await select.setValue('');
    await flushPromises();
    expect(api.reports.spending.mock.calls.at(-1)[0]).not.toHaveProperty(
      'accountId',
    );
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

  it('uses one income period for both reports and displays monthly changes', async () => {
    const { wrapper } = await mountView('/reports?tab=income');

    expect(api.reports.income).toHaveBeenCalledWith(12);
    expect(api.reports.cashFlow).toHaveBeenCalledWith(12);
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '6 months')
      .trigger('click');
    await flushPromises();
    expect(api.reports.income).toHaveBeenLastCalledWith(6);
    expect(api.reports.cashFlow).toHaveBeenLastCalledWith(6);

    expect(wrapper.get('[data-summary="income"]').text()).toContain('+50.0%');
    expect(wrapper.get('[data-summary="income"] .badge').exists()).toBe(true);
    expect(wrapper.get('[data-income-source="bonus"]').text()).toContain('-');
  });

  it('uses the selected net worth window and renders period changes', async () => {
    api.reports.netWorth.mockResolvedValue({
      ...NET_WORTH,
      since: '2025-07',
      change: 50000,
      changePct: 0.1,
      previousChange: 10000,
      previousChangePct: null,
    });
    const { wrapper } = await mountView('/reports?tab=net-worth');

    expect(api.reports.netWorth).toHaveBeenCalledWith(12);
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '24 months')
      .trigger('click');
    await flushPromises();
    expect(api.reports.netWorth).toHaveBeenLastCalledWith(24);
    expect(wrapper.text()).toContain('last 24 months');
    expect(wrapper.get('[data-summary="change-since"]').text()).toContain(
      'Change since Jul 2025',
    );
    expect(wrapper.get('[data-summary="change-since"]').text()).toContain(
      '$500.00',
    );
    expect(
      wrapper.find('[data-summary="change-previous"] .badge').exists(),
    ).toBe(false);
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
    expect(error.text()).toContain('Unable to load overview');
    expect(error.text()).not.toContain('The report failed.');
    expect(error.text()).toContain('Retry');
  });
});

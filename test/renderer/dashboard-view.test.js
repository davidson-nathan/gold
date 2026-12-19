import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
  dashboard: { get: vi.fn() },
  forecast: { get: vi.fn() },
  reports: { health: vi.fn() },
  recurring: { post: vi.fn(), skip: vi.fn(), reminders: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { useAppStore } from '../../src/stores/app.js';
import DashboardView from '../../src/views/DashboardView.vue';

function makeTransaction(overrides = {}) {
  return {
    id: 'tx-1',
    date: '2026-12-15',
    kind: 'expense',
    amount: 4500,
    currency: 'USD',
    payee: 'Corner Market',
    categoryId: 'cat-food',
    accountId: 'account-1',
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    status: 'cleared',
    ...overrides,
  };
}

const HISTORY = Array.from({ length: 12 }, (_, index) => ({
  month: `2026-${String(index + 1).padStart(2, '0')}`,
  assets: 100000 + index * 1000,
  liabilities: 20000,
  netWorth: 80000 + index * 1000,
}));

const DASHBOARD = {
  asOf: '2026-12-16',
  currency: 'USD',
  netWorth: 1250000,
  netWorthChange30d: -25000,
  assets: 2000000,
  liabilities: 750000,
  byCurrency: {
    USD: { assets: 1500000, liabilities: 500000, netWorth: 1000000 },
    BRL: { assets: 2700000, liabilities: 1350000, netWorth: 1350000 },
  },
  groups: { cash: 300000, investments: 900000, debt: 75000 },
  month: {
    income: 500000,
    expenses: 320000,
    budgetTotal: 400000,
    budgetSpent: 250000,
    savingsRate: 0.36,
  },
  recentTransactions: [
    makeTransaction(),
    makeTransaction({
      id: 'tx-2',
      date: '2026-12-14',
      kind: 'income',
      amount: 200000,
      payee: 'Salary',
      categoryId: null,
    }),
  ],
  upcoming: [
    {
      ruleId: 'rule-1',
      name: 'Rent',
      type: 'bill',
      date: '2026-12-20',
      daysUntil: 4,
      amount: 150000,
      currency: 'USD',
    },
  ],
  goals: [
    {
      id: 'goal-1',
      name: 'Emergency fund',
      currency: 'USD',
      targetAmount: 1000000,
      saved: 400000,
      progress: 0.4,
      status: 'on-track',
    },
  ],
  budgetsNearLimit: [
    {
      id: 'budget-1',
      scopeType: 'category',
      scopeId: 'cat-food',
      scopeName: 'Food',
      amount: 100000,
      spent: 90000,
      currency: 'USD',
      progress: 0.9,
      status: 'warning',
    },
  ],
  insights: [
    {
      id: 'card-utilization',
      severity: 'alert',
      message: 'Gold Rewards is using 92% of its limit.',
      action: { label: 'View cards', route: '/cards' },
    },
  ],
  netWorthHistory: HISTORY,
};

const EMPTY = {
  ...DASHBOARD,
  recentTransactions: [],
  upcoming: [],
  goals: [],
  budgetsNearLimit: [],
  insights: [],
};

const FORECAST = {
  month: '2026-12',
  currency: 'USD',
  expenses: {
    spent: 320000,
    committed: 150000,
    runRate: 10000,
    projected: 480000,
    daysLeft: 15,
  },
  liquid: { current: 300000, projected: 275000 },
  budgets: { month: '2026-12', currency: 'USD', items: [], unbudgeted: [] },
};

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dashboard', name: 'dashboard', component: DashboardView },
      {
        path: '/transactions/new',
        name: 'transaction-new',
        component: { template: '<div />' },
      },
    ],
  });
}

async function mountView(payload = DASHBOARD) {
  api.dashboard.get.mockResolvedValue(payload);
  const router = makeRouter();
  await router.push('/dashboard');
  await router.isReady();
  const wrapper = mount(DashboardView, {
    global: {
      plugins: [router],
      stubs: {
        Sparkline: { template: '<div class="sparkline-stub" />' },
      },
    },
  });
  await flushPromises();
  return wrapper;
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
  api.accounts.list.mockResolvedValue({ items: [] });
  api.categories.list.mockResolvedValue({ items: [] });
  api.recurring.post.mockResolvedValue({});
  api.recurring.skip.mockResolvedValue({});
  api.recurring.reminders.mockResolvedValue({
    items: [
      {
        ruleId: 'rule-1',
        name: 'Rent',
        type: 'bill',
        date: '2026-12-20',
        daysUntil: 4,
        amount: 150000,
        currency: 'USD',
      },
    ],
  });
  api.dashboard.get.mockResolvedValue(DASHBOARD);
  api.forecast.get.mockResolvedValue(FORECAST);
  api.reports.health.mockResolvedValue({
    score: 82,
    factors: [],
  });
});

describe('DashboardView', () => {
  it('renders four base-currency stat cards and the net worth code', async () => {
    const wrapper = await mountView();

    const stats = wrapper.findAll('[data-stat]');
    expect(stats).toHaveLength(4);
    for (const stat of stats) {
      expect(stat.text()).toContain('$');
    }
    expect(wrapper.get('[data-stat="net-worth"]').text()).toContain('USD');
    expect(wrapper.get('[data-stat="net-worth"]').text()).toContain(
      '$12,500.00',
    );
  });

  it('hides the per-currency line for a single currency', async () => {
    const wrapper = await mountView({
      ...DASHBOARD,
      byCurrency: {
        USD: { assets: 1500000, liabilities: 500000, netWorth: 1000000 },
      },
    });

    expect(wrapper.findAll('[data-by-currency]')).toHaveLength(0);
  });

  it('lists one per-currency entry per currency', async () => {
    const wrapper = await mountView();

    const entries = wrapper.findAll('[data-by-currency]');
    expect(entries).toHaveLength(2);
    expect(entries[0].text()).toContain('USD');
    expect(entries[1].text()).toContain('BRL');
    expect(entries[1].text()).toContain('R$13,500.00');
  });

  it('shows the month summary strip values', async () => {
    const wrapper = await mountView();

    expect(wrapper.get('[data-month="income"]').text()).toBe('$5,000.00');
    expect(wrapper.get('[data-month="expenses"]').text()).toBe('$3,200.00');
    expect(wrapper.get('[data-month="budget-remaining"]').text()).toBe(
      '$1,500.00',
    );
    expect(wrapper.get('[data-month="savings-rate"]').text()).toBe('36.0%');
  });

  it('renders projected expenses and liquid balance', async () => {
    const wrapper = await mountView();

    expect(wrapper.get('[data-forecast="expenses"]').text()).toContain(
      '$4,800.00',
    );
    expect(wrapper.get('[data-forecast="liquid"]').text()).toContain(
      '$2,750.00',
    );
  });

  it('renders zero forecasts without an error for an empty store', async () => {
    api.forecast.get.mockResolvedValue({
      ...FORECAST,
      expenses: {
        spent: 0,
        committed: 0,
        runRate: 0,
        projected: 0,
        daysLeft: 31,
      },
      liquid: { current: 0, projected: 0 },
    });
    const wrapper = await mountView(EMPTY);

    expect(wrapper.get('[data-forecast="expenses"]').text()).toContain('$0.00');
    expect(wrapper.get('[data-forecast="liquid"]').text()).toContain('$0.00');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it('links recent transactions to their edit routes', async () => {
    const wrapper = await mountView();

    const links = wrapper.findAll('.recent-row');
    expect(links).toHaveLength(2);
    expect(links[0].attributes('href')).toBe('#/transactions/tx-1/edit');
    expect(links[1].attributes('href')).toBe('#/transactions/tx-2/edit');
  });

  it('lists reminders in date order with links to recurring rules', async () => {
    api.recurring.reminders.mockResolvedValue({
      items: [
        {
          ruleId: 'rule-early',
          name: 'Internet',
          type: 'subscription',
          date: '2026-12-19',
          daysUntil: 3,
          amount: 5000,
          currency: 'USD',
        },
        {
          ruleId: 'rule-late',
          name: 'Rent',
          type: 'bill',
          date: '2026-12-22',
          daysUntil: 6,
          amount: 150000,
          currency: 'USD',
        },
      ],
    });
    const wrapper = await mountView();

    const rows = wrapper.findAll('.snapshot-row');
    expect(rows.map((row) => row.text().match(/(Internet|Rent)/)?.[0])).toEqual(
      ['Internet', 'Rent'],
    );
    expect(rows.map((row) => row.attributes('href'))).toEqual([
      '#/recurring',
      '#/recurring',
    ]);
  });

  it('posts the rule and reloads when a bill is marked paid', async () => {
    const wrapper = await mountView();

    await wrapper.get('[data-action="mark-paid"]').trigger('click');
    await flushPromises();
    await flushPromises();

    expect(api.recurring.post).toHaveBeenCalledWith('rule-1');
    expect(api.dashboard.get).toHaveBeenCalledTimes(2);
    expect(api.accounts.list).toHaveBeenCalledTimes(2);
  });

  it('renders insight severity and its action link', async () => {
    const wrapper = await mountView();

    const insight = wrapper.get('[data-severity="alert"]');
    expect(insight.text()).toContain('Gold Rewards is using 92% of its limit.');
    const action = insight.get('a');
    expect(action.text()).toBe('View cards');
    expect(action.attributes('href')).toBe('#/cards');
  });

  it('shows the financial health score from the reports response', async () => {
    const wrapper = await mountView();

    expect(wrapper.get('[data-health-score]').text()).toContain('82');
    expect(wrapper.get('.health-link').attributes('href')).toBe(
      '#/reports?tab=health',
    );
  });

  it('shows an empty state for every empty section', async () => {
    const wrapper = await mountView(EMPTY);
    const text = wrapper.text();

    expect(text).toContain('No transactions yet');
    expect(text).toContain('No upcoming bills');
    expect(text).toContain('No insights right now');
    expect(text).toContain('No budgets to watch');
    expect(text).toContain('No goals yet');
    expect(wrapper.findAll('.empty-state').length).toBeGreaterThanOrEqual(5);
  });
});

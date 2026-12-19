import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const api = vi.hoisted(() => ({
  reports: {
    netWorth: vi.fn(),
    performance: vi.fn(),
    insights: vi.fn(),
  },
  forecast: {
    balances: vi.fn(),
  },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import OverviewView from '../../src/views/OverviewView.vue';
import { useAppStore } from '../../src/stores/app.js';

const NET_WORTH = {
  currency: 'USD',
  change: 25000,
  changePct: 0.1,
  items: [
    { month: '2026-05', assets: 200000, liabilities: 50000, netWorth: 150000 },
    { month: '2026-06', assets: 300000, liabilities: 75000, netWorth: 225000 },
  ],
};

const PERFORMANCE = {
  currency: 'USD',
  portfolio: { return: 0.125, gain: 18000, netFlows: 5000, items: [] },
  budgets: { monthsOnBudget: 4, monthsWithBudgets: 6, items: [] },
  savingsRate: { average: 0.32, latest: 0.4, items: [] },
};

const FORECAST = {
  currency: 'USD',
  accounts: [{ id: 'checking', name: 'Checking', flag: 'negative' }],
  liquid: {
    end: 89000,
    lowest: { balance: 72000, date: '2026-07-14' },
    series: [
      { date: '2026-06-15', balance: 100000 },
      { date: '2026-09-13', balance: 89000 },
    ],
  },
};

const chartStubs = {
  Sparkline: {
    props: ['points', 'height', 'label'],
    template: '<div class="sparkline-stub" :data-points="points.length" />',
  },
  LineChart: {
    props: ['points', 'currency', 'locale', 'height', 'label'],
    template: '<div class="line-stub" :data-points="points.length" />',
  },
};

function insight(index) {
  return {
    id: `insight-${index}`,
    severity: 'info',
    message: `Insight number ${index}`,
  };
}

async function mountView() {
  const wrapper = mount(OverviewView, { global: { stubs: chartStubs } });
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
  api.reports.netWorth.mockResolvedValue(NET_WORTH);
  api.reports.performance.mockResolvedValue(PERFORMANCE);
  api.reports.insights.mockResolvedValue([insight(1)]);
  api.forecast.balances.mockResolvedValue(FORECAST);
});

describe('OverviewView', () => {
  it('loads each section independently with its default window', async () => {
    await mountView();

    expect(api.reports.netWorth).toHaveBeenCalledWith(12);
    expect(api.reports.performance).toHaveBeenCalledWith(12);
    expect(api.forecast.balances).toHaveBeenCalledWith({ days: 90 });
    expect(api.reports.insights).toHaveBeenCalledTimes(1);
  });

  it('updates both report sections when the window changes', async () => {
    const wrapper = await mountView();
    const sixMonths = wrapper
      .findAll('button')
      .find((button) => button.text() === '6 months');
    await sixMonths.trigger('click');
    await flushPromises();

    expect(api.reports.netWorth).toHaveBeenLastCalledWith(6);
    expect(api.reports.performance).toHaveBeenLastCalledWith(6);
  });

  it('renders the headline figures from each response', async () => {
    const wrapper = await mountView();

    expect(wrapper.get('[data-overview="net-worth"]').text()).toContain(
      '$2,250.00',
    );
    expect(wrapper.get('[data-overview="change"]').text()).toContain('$250.00');
    expect(wrapper.get('[data-overview="change"]').text()).toContain('10.0%');
    expect(wrapper.get('[data-overview="return"]').text()).toContain('12.5%');
    expect(wrapper.get('[data-overview="gain"]').text()).toContain('$180.00');
    expect(wrapper.get('[data-overview="gain"]').text()).toContain('$50.00');
    expect(wrapper.get('[data-overview="savings-rate"]').text()).toContain(
      '32.0%',
    );
    expect(wrapper.get('[data-overview="budgets"]').text()).toContain(
      '4 of 6 months on budget',
    );
    expect(wrapper.get('[data-overview="forecast"]').text()).toContain(
      '$890.00',
    );
    expect(wrapper.get('[data-overview="lowest"]').text()).toContain('$720.00');
    expect(wrapper.get('[data-overview="lowest"]').text()).toContain(
      '2026-07-14',
    );
    expect(wrapper.findAll('.line-stub')).toHaveLength(1);
    expect(wrapper.find('.sparkline-stub').attributes('data-points')).toBe('2');
  });

  it('shows zero figures and the empty insights state for an empty book', async () => {
    api.reports.netWorth.mockResolvedValue({
      currency: 'USD',
      change: 0,
      changePct: null,
      items: [{ month: '2026-06', assets: 0, liabilities: 0, netWorth: 0 }],
    });
    api.reports.performance.mockResolvedValue({
      currency: 'USD',
      portfolio: { return: 0, gain: 0, netFlows: 0, items: [] },
      budgets: { monthsOnBudget: 0, monthsWithBudgets: 0, items: [] },
      savingsRate: { average: null, latest: null, items: [] },
    });
    api.forecast.balances.mockResolvedValue({
      currency: 'USD',
      accounts: [],
      liquid: {
        end: 0,
        lowest: { balance: 0, date: '2026-06-15' },
        series: [],
      },
    });
    api.reports.insights.mockResolvedValue([]);

    const wrapper = await mountView();

    expect(wrapper.text()).toContain('$0.00');
    expect(wrapper.get('[data-overview="return"]').text()).toContain('0.0%');
    expect(wrapper.get('[data-overview="savings-rate"]').text()).toContain(
      '0.0%',
    );
    expect(wrapper.text()).toContain('No insights right now');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it('limits the attention list to the first eight insights', async () => {
    api.reports.insights.mockResolvedValue(
      Array.from({ length: 10 }, (_, index) => insight(index + 1)),
    );

    const wrapper = await mountView();

    expect(wrapper.findAll('.insight-row')).toHaveLength(8);
    expect(wrapper.text()).toContain('Insight number 8');
    expect(wrapper.text()).not.toContain('Insight number 9');
  });

  it('keeps other sections visible when performance fails and retries locally', async () => {
    api.reports.performance
      .mockRejectedValueOnce(new Error('Performance unavailable'))
      .mockResolvedValueOnce(PERFORMANCE);

    const wrapper = await mountView();

    expect(wrapper.text()).toContain('Performance unavailable');
    expect(wrapper.get('[data-overview="net-worth"]').exists()).toBe(true);
    expect(wrapper.get('[data-overview="forecast"]').exists()).toBe(true);
    const retry = wrapper
      .findAll('[role="alert"]')
      .find((alert) => alert.text().includes('Performance unavailable'))
      .get('button');
    await retry.trigger('click');
    await flushPromises();

    expect(api.reports.performance).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-overview="return"]').exists()).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
  investments: {
    portfolio: vi.fn(),
    history: vi.fn(),
    activities: vi.fn(),
    createHolding: vi.fn(),
    updateHolding: vi.fn(),
    removeHolding: vi.fn(),
    addActivity: vi.fn(),
  },
  prices: { update: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { resetToastState } from '../../src/composables/useToast.js';
import { today } from '../../src/lib/date.js';
import { useAppStore } from '../../src/stores/app.js';
import ActivityDrawer from '../../src/components/investments/ActivityDrawer.vue';
import AllocationDonut from '../../src/components/investments/AllocationDonut.vue';
import PriceModal from '../../src/components/investments/PriceModal.vue';
import InvestmentsView from '../../src/views/InvestmentsView.vue';

const ACCOUNTS = [
  { id: 'inv-1', name: 'Brokerage', type: 'investment', currency: 'USD' },
];

const CATEGORIES = [
  { id: 'cat-inv', name: 'Investment income', kind: 'income' },
];

const USD_HOLDING = {
  id: 'usd-1',
  accountId: 'inv-1',
  symbol: 'AAPL',
  name: 'Apple Inc.',
  assetClass: 'stock',
  currency: 'USD',
  quantity: '10',
  avgCost: 8000,
  since: '2026-01-01',
  price: 10000,
  value: 100000,
  costBasis: 80000,
  gain: 20000,
  gainPct: 0.25,
  valueBase: 100000,
  costBasisBase: 80000,
  gainBase: 20000,
  weight: 0.6,
};

const BRL_HOLDING = {
  ...USD_HOLDING,
  id: 'brl-1',
  symbol: 'VALE3',
  name: 'Vale',
  currency: 'BRL',
  quantity: '9',
  avgCost: 2500,
  price: 3000,
  value: 27000,
  costBasis: 22500,
  gain: 4500,
  gainPct: 0.2,
  valueBase: 5000,
  costBasisBase: 4167,
  gainBase: 833,
  weight: 0.4,
};

const ALLOCATION = {
  byAssetClass: [{ assetClass: 'stock', value: 105000, weight: 1 }],
  byHolding: [
    {
      holdingId: 'usd-1',
      symbol: 'AAPL',
      name: 'Apple',
      value: 100000,
      weight: 0.9524,
    },
    {
      holdingId: 'brl-1',
      symbol: 'VALE3',
      name: 'Vale',
      value: 5000,
      weight: 0.0476,
    },
  ],
};

function makePortfolio(overrides = {}) {
  return {
    currency: 'USD',
    holdings: [USD_HOLDING, BRL_HOLDING],
    totalValue: 105000,
    totalCost: 90000,
    totalGain: 15000,
    totalGainPct: 0.1667,
    cash: 25000,
    allocation: ALLOCATION,
    ...overrides,
  };
}

const HISTORY = {
  currency: 'USD',
  months: 12,
  items: [{ month: '2026-01', value: 95000, cost: 90000, gain: 5000 }],
};

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/investments',
        name: 'investments',
        component: InvestmentsView,
      },
      {
        path: '/transactions/new',
        name: 'transaction-new',
        component: { template: '<div />' },
      },
      {
        path: '/accounts',
        name: 'accounts',
        component: { template: '<div />' },
      },
    ],
  });
}

async function mountView() {
  const router = makeRouter();
  await router.push('/investments');
  await router.isReady();

  const wrapper = mount(InvestmentsView, {
    global: {
      plugins: [router],
      stubs: {
        LineChart: { props: ['points'], template: '<div class="line-stub" />' },
        DonutChart: {
          props: ['segments'],
          template: '<div class="donut-stub" />',
        },
        PortfolioHistory: { template: '<div class="history-stub" />' },
        AllocationDonut: { template: '<div class="allocation-stub" />' },
      },
    },
  });
  await flushPromises();
  return { wrapper, router };
}

function inputByLabel(wrapper, label) {
  const labelElement = wrapper
    .findAll('label')
    .find((element) => element.text() === label);
  expect(labelElement, label).toBeTruthy();
  return wrapper.get(`#${labelElement.attributes('for')}`);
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
  api.accounts.list.mockResolvedValue({ items: ACCOUNTS });
  api.categories.list.mockResolvedValue({ items: CATEGORIES });
  api.investments.portfolio.mockResolvedValue(makePortfolio());
  api.investments.history.mockResolvedValue(HISTORY);
  api.investments.activities.mockResolvedValue({ items: [] });
  api.investments.createHolding.mockResolvedValue({ id: 'created-holding' });
  api.investments.updateHolding.mockResolvedValue({ id: 'usd-1' });
  api.investments.removeHolding.mockResolvedValue(null);
  api.investments.addActivity.mockResolvedValue({ id: 'activity-1' });
  api.prices.update.mockResolvedValue({
    currency: 'USD',
    price: 10000,
    updatedAt: `${today()}T12:00:00.000Z`,
    source: 'manual',
    history: [],
  });
});

afterEach(() => {
  resetToastState();
});

describe('InvestmentsView', () => {
  it('shows the base currency totals and the per-currency line for two currencies', async () => {
    const { wrapper } = await mountView();

    expect(wrapper.get('[data-summary="total-value"]').text()).toContain(
      '$1,050.00',
    );
    expect(wrapper.get('[data-summary="total-cost"]').text()).toContain(
      '$900.00',
    );
    expect(wrapper.get('[data-summary="gain"]').text()).toContain('+$150.00');
    expect(wrapper.get('[data-summary="gain"]').text()).toContain('16.7%');

    const line = wrapper.get('[data-currency-line]');
    expect(line.text()).toContain('USD $1,000.00');
    expect(line.text()).toContain('BRL R$270.00');
  });

  it('omits the per-currency line for a single currency', async () => {
    api.investments.portfolio.mockResolvedValue(
      makePortfolio({ holdings: [USD_HOLDING] }),
    );

    const { wrapper } = await mountView();

    expect(wrapper.find('[data-currency-line]').exists()).toBe(false);
  });

  it('never mentions a price refresh', async () => {
    const { wrapper } = await mountView();

    expect(wrapper.text()).not.toMatch(/refresh prices|auto-refresh/i);
    expect(wrapper.text()).toContain(
      'prices change only when a quote is updated manually',
    );
    expect(wrapper.text()).not.toMatch(/live prices/i);
  });

  it('renders valuation basis, freshness, missing data, maturities, returns and FX', async () => {
    api.investments.portfolio.mockResolvedValue(
      makePortfolio({
        asOf: '2026-04-01',
        basisSummary: { actualCount: 1, estimatedCount: 1 },
        perCurrency: [
          { currency: 'USD', valueMinor: 105000 },
          { currency: 'BRL', valueMinor: 27000 },
          { currency: 'JPY', valueMinor: 1200 },
        ],
        holdings: [
          {
            ...USD_HOLDING,
            freshness: { stale: true, latestPriceDate: '2026-03-20' },
            warnings: ['Quote is old'],
          },
          {
            ...BRL_HOLDING,
            freshness: { stale: false, latestPriceDate: '2026-04-01' },
            valueMinor: 27000,
          },
        ],
        upcomingMaturities: [
          {
            id: 'bond-1',
            symbol: 'BOND',
            date: '2026-04-15',
            daysRemaining: 14,
          },
        ],
        returns: {
          period: 'Year to date',
          boundary: 'Return starts at the first available valuation.',
          economicGainMinor: 8000,
          netExternalFlowsMinor: 2000,
          timeWeighted: {
            available: true,
            value: 0.125,
            period: 'Year to date',
          },
          moneyWeighted: {
            available: false,
            reason: 'Insufficient cash-flow history.',
          },
        },
        fxEffects: {
          items: [
            {
              currency: 'BRL',
              nativeValueMinor: 27000,
              baseValueMinor: 5000,
              rate: 0.185,
              observationDate: '2026-04-01',
              source: 'official',
              effect: {
                available: true,
                totalBaseGainMinor: 500,
                assetLocalGainMinor: 300,
                fxImpactMinor: 150,
                crossTermMinor: 50,
              },
            },
            {
              currency: 'JPY',
              nativeValueMinor: 120000,
              baseValueMinor: 800,
              rate: 150,
              observationDate: null,
              source: 'settings',
              effect: {
                available: false,
                reason: 'No historical rate.',
              },
            },
          ],
        },
      }),
    );

    const { wrapper } = await mountView();
    expect(wrapper.get('[data-basis-summary]').text()).toContain('Actual: 1');
    expect(wrapper.text()).toContain('Estimated: 1');
    expect(wrapper.text()).toContain('Recorded valuations are actual');
    expect(wrapper.get('[data-holding-id="usd-1"]').text()).toContain('Stale');
    expect(wrapper.get('[data-holding-id="usd-1"]').text()).toContain(
      '2026-03-20',
    );
    expect(wrapper.get('[data-missing-data]').text()).toContain('AAPL');
    expect(wrapper.get('[data-maturities]').text()).toContain(
      '14 days remaining',
    );
    expect(wrapper.get('[data-returns]').text()).toContain('12.5%');
    expect(wrapper.get('[data-returns]').text()).toContain(
      'Insufficient cash-flow history.',
    );
    expect(wrapper.get('[data-fx-effects]').text()).toContain('FX effect');
    expect(wrapper.get('[data-fx-effects]').text()).toContain('$1.50');
    expect(wrapper.get('[data-fx-effects]').text()).toContain('$50.00');
    expect(wrapper.get('[data-fx-effects]').text()).toContain('$8.00');
    expect(wrapper.get('[data-fx-effects]').text()).toContain(
      'No historical rate.',
    );
    expect(wrapper.get('[data-currency-line]').text()).toContain('JPY');
  });

  it('formats gross, net and income amounts in USD, BRL and JPY', async () => {
    api.investments.portfolio.mockResolvedValue(
      makePortfolio({
        grossMinor: 123450,
        netMinor: 100000,
        incomeNetMinor: 2500,
        perCurrency: [
          { currency: 'USD', valueMinor: 123450 },
          { currency: 'BRL', valueMinor: 27000 },
          { currency: 'JPY', valueMinor: 1200 },
        ],
      }),
    );
    const { wrapper } = await mountView();
    expect(wrapper.get('[data-summary="gross-value"]').text()).toContain(
      '$1,234.50',
    );
    expect(wrapper.get('[data-summary="net-value"]').text()).toContain(
      '$1,000.00',
    );
    expect(wrapper.get('[data-summary="income"]').text()).toContain('$25.00');
    expect(wrapper.get('[data-currency-line]').text()).toContain('R$270.00');
    expect(wrapper.get('[data-currency-line]').text()).toContain('¥1,200');
  });

  it('shows empty returns and FX states, including unavailable reasons', async () => {
    api.investments.portfolio.mockResolvedValue(
      makePortfolio({
        returns: {
          timeWeighted: { available: false, reason: 'No valuation boundary.' },
          moneyWeighted: { available: false, reason: 'No cash flows.' },
        },
        fxEffects: [],
        upcomingMaturities: [],
      }),
    );
    const { wrapper } = await mountView();
    expect(wrapper.get('[data-returns]').text()).toContain(
      'No valuation boundary.',
    );
    expect(wrapper.get('[data-returns]').text()).toContain('No cash flows.');
    expect(wrapper.get('[data-fx-effects]').text()).toContain(
      'No FX effects to report.',
    );
    expect(wrapper.get('[data-maturities]').text()).toContain(
      'No upcoming maturities.',
    );
  });

  it('reloads portfolio and history on the timer and stops after unmount', async () => {
    vi.useFakeTimers();
    const { wrapper } = await mountView();
    const portfolioCalls = api.investments.portfolio.mock.calls.length;
    const historyCalls = api.investments.history.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000);
    await flushPromises();
    expect(api.investments.portfolio).toHaveBeenCalledTimes(portfolioCalls + 1);
    expect(api.investments.history).toHaveBeenCalledTimes(historyCalls + 1);
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(120000);
    expect(api.investments.portfolio).toHaveBeenCalledTimes(portfolioCalls + 1);
    expect(api.investments.history).toHaveBeenCalledTimes(historyCalls + 1);
    vi.useRealTimers();
  });

  it('gives every holding row a price control and native amounts', async () => {
    const { wrapper } = await mountView();

    expect(wrapper.findAll('[data-price-edit]')).toHaveLength(2);

    const usdRow = wrapper.get('[data-holding-id="usd-1"]');
    expect(usdRow.text()).toContain('$100.00');
    expect(usdRow.text()).toContain('$1,000.00');

    const brlRow = wrapper.get('[data-holding-id="brl-1"]');
    expect(brlRow.text()).toContain('R$30.00');
    expect(brlRow.text()).toContain('R$270.00');
  });

  it('toggles the allocation between asset class and holding', async () => {
    const wrapper = mount(AllocationDonut, {
      props: { allocation: ALLOCATION, currency: 'USD' },
      global: {
        stubs: {
          DonutChart: {
            props: ['segments'],
            template: '<div class="donut-stub" />',
          },
        },
      },
    });

    expect(wrapper.find('[data-legend="stock"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Stock');

    const toggle = wrapper
      .findAll('button')
      .find((button) => button.text() === 'By holding');
    await toggle.trigger('click');

    expect(wrapper.find('[data-legend="brl-1"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('VALE3');
  });

  it('links Record dividend to the prefilled income route', async () => {
    const { wrapper } = await mountView();

    const href = wrapper.get('[data-record-dividend]').attributes('href');
    const url = new URL(href, 'http://localhost');

    expect(url.pathname).toBe('/transactions/new');
    expect(url.searchParams.get('kind')).toBe('income');
    expect(url.searchParams.get('account')).toBe('inv-1');
    expect(url.searchParams.get('category')).toBe('cat-inv');
  });
});

describe('PriceModal', () => {
  it('updates the price in the holding currency and shows the updated note', async () => {
    api.prices.update.mockResolvedValue({
      currency: 'USD',
      price: 12345,
      updatedAt: `${today()}T12:00:00.000Z`,
      source: 'manual',
      history: [],
    });

    const wrapper = mount(PriceModal, {
      props: { open: true, holding: USD_HOLDING },
    });

    await wrapper.get('input[aria-label="Price per unit"]').setValue('123.45');
    const save = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save price');
    await save.trigger('click');
    await flushPromises();

    expect(api.prices.update).toHaveBeenCalledWith({
      symbol: 'AAPL',
      price: 12345,
      currency: 'USD',
    });
    expect(wrapper.get('[data-price-updated]').text()).toBe('Updated today');
  });
});

describe('ActivityDrawer', () => {
  it('reports insufficient cash inline with a Record transfer link', async () => {
    api.investments.addActivity.mockRejectedValue({
      name: 'ApiError',
      code: 'UNPROCESSABLE',
      status: 422,
      message: 'Insufficient cash.',
      details: [
        {
          field: 'amount',
          message: 'INSUFFICIENT_CASH: the account does not have enough cash.',
        },
      ],
    });

    const router = makeRouter();
    await router.push('/investments');
    await router.isReady();

    const wrapper = mount(ActivityDrawer, {
      props: {
        open: true,
        holdings: [USD_HOLDING],
        accounts: ACCOUNTS,
      },
      global: { plugins: [router] },
    });
    await flushPromises();

    await inputByLabel(wrapper, 'Quantity').setValue('2');
    await wrapper.get('input[aria-label="Price per unit"]').setValue('100.00');
    await wrapper.get('form[data-activity-form]').trigger('submit');
    await flushPromises();

    const inline = wrapper.get('[data-inline-error="INSUFFICIENT_CASH"]');
    expect(inline.text()).toContain('Not enough cash');

    const link = inline.get('[data-record-transfer]');
    const url = new URL(link.attributes('href'), 'http://localhost');
    expect(url.pathname).toBe('/transactions/new');
    expect(url.searchParams.get('kind')).toBe('transfer');
    expect(url.searchParams.get('toAccountId')).toBe('inv-1');
  });
});

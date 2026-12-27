import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  investments: {
    getHolding: vi.fn(),
    valuations: vi.fn(),
    updateTerms: vi.fn(),
    createValuation: vi.fn(),
    updateValuation: vi.fn(),
    removeValuation: vi.fn(),
    createEvent: vi.fn(),
    addActivity: vi.fn(),
    dividend: vi.fn(),
    updateEvent: vi.fn(),
    removeEvent: vi.fn(),
    redeem: vi.fn(),
  },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { resetToastState, toastState } from '../../src/composables/useToast.js';
import InvestmentDetailView from '../../src/views/InvestmentDetailView.vue';
import { useAppStore } from '../../src/stores/app.js';

const DETAIL = {
  id: 'holding-1',
  symbol: 'BOND1',
  name: 'Government Bond',
  currency: 'USD',
  productType: 'bond',
  institution: 'Example Bank',
  accountName: 'Brokerage',
  quantity: '3',
  updatedAt: '2026-01-01T12:00:00.000Z',
  terms: {
    valuationMode: 'fixed-rate',
    annualRate: '8',
    indexMultiplier: '100',
    dayCount: '252',
    taxMode: 'none',
  },
  lots: [
    {
      id: 'lot-1',
      acquiredDate: '2025-01-01',
      quantity: '3',
      remainingQuantity: '3',
      costMinor: 12000,
    },
  ],
  events: [
    {
      id: 'event-1',
      date: '2025-01-01',
      type: 'buy',
      quantity: '3',
      amountMinor: 12000,
      feeMinor: 0,
      taxMinor: 0,
    },
  ],
  valuations: [],
  income: { grossMinor: 500, netMinor: 450 },
  grossMinor: 15000,
  deductionsMinor: 200,
  netMinor: 14800,
  realizedGainMinor: 100,
  unrealizedGainMinor: 2600,
  asOf: '2026-01-01',
  calculation: {
    basis: 'estimated',
    grossMinor: 15000,
    accruedIncomeMinor: 500,
    deductionsMinor: 200,
    netMinor: 14800,
    warnings: ['Index observation is stale.'],
    assumptions: ['Daily compounding used.'],
    explanation: ['Applied the annual rate.'],
    calculationVersion: 'fixed-income-1',
  },
  history: [
    { date: '2025-02-28', valueMinor: 13000, basis: 'estimated' },
    { date: '2025-03-31', valueMinor: null, basis: 'unavailable' },
  ],
};

function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/investments/:id', component: InvestmentDetailView }],
  });
  return router.push('/investments/holding-1').then(async () => {
    await router.isReady();
    const wrapper = mount(InvestmentDetailView, {
      global: {
        plugins: [createPinia(), router],
        stubs: {
          LineChart: {
            props: ['points'],
            template:
              '<div class="line-chart" :data-points="JSON.stringify(points)" />',
          },
        },
      },
    });
    await flushPromises();
    return wrapper;
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  const app = useAppStore();
  app.settings = { locale: 'en-US', currency: 'USD', fxRates: { USD: 1 } };
  vi.clearAllMocks();
  api.investments.getHolding.mockResolvedValue(DETAIL);
  api.investments.valuations.mockResolvedValue({ items: [] });
  api.investments.updateTerms.mockResolvedValue(DETAIL);
  api.investments.createValuation.mockResolvedValue({});
  api.investments.updateValuation.mockResolvedValue({});
  api.investments.removeValuation.mockResolvedValue(null);
  api.investments.createEvent.mockResolvedValue({});
  api.investments.redeem.mockResolvedValue({});
  api.investments.addActivity.mockResolvedValue({});
  api.investments.dividend.mockResolvedValue({});
  api.investments.updateEvent.mockResolvedValue({});
});

afterEach(() => resetToastState());

describe('InvestmentDetailView', () => {
  it('renders holding metadata, valuation basis, gross, net, and warnings', async () => {
    const wrapper = await mountView();
    expect(wrapper.text()).toContain('Government Bond');
    expect(wrapper.text()).toContain('BOND1');
    expect(wrapper.get('[data-valuation-basis]').text()).toContain('estimated');
    expect(wrapper.text()).toContain('$150.00');
    expect(wrapper.text()).toContain('$148.00');
    expect(wrapper.text()).toContain('Index observation is stale.');
  });

  it('does not fabricate amounts when valuation is unavailable', async () => {
    api.investments.getHolding.mockResolvedValue({
      ...DETAIL,
      calculation: {
        ...DETAIL.calculation,
        basis: 'unavailable',
        grossMinor: null,
        netMinor: null,
      },
    });
    const wrapper = await mountView();
    expect(wrapper.get('[data-valuation-basis]').text()).toContain(
      'unavailable',
    );
    expect(wrapper.text()).toContain('Gross valueUnavailable');
    expect(wrapper.text()).toContain('Net valueUnavailable');
  });

  it('updates terms with the optimistic timestamp', async () => {
    const wrapper = await mountView();
    const edit = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Edit terms');
    await edit.trigger('click');
    await wrapper.get('input[aria-label="Annual rate"]').setValue('9');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save')
      .trigger('click');
    await flushPromises();
    expect(api.investments.updateTerms).toHaveBeenCalledWith(
      'holding-1',
      expect.objectContaining({
        expectedUpdatedAt: DETAIL.updatedAt,
        terms: expect.objectContaining({ annualRate: '9' }),
      }),
    );
  });

  it('creates valuations, events, and redemptions using their API methods', async () => {
    const wrapper = await mountView();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Add valuation')
      .trigger('click');
    await wrapper
      .get('input[aria-label="Valuation amount"]')
      .setValue('125.00');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save')
      .trigger('click');
    await flushPromises();
    expect(api.investments.createValuation).toHaveBeenCalled();

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Record purchase')
      .trigger('click');
    await wrapper.get('input[aria-label="Quantity"]').setValue('2');
    await wrapper.get('input[aria-label="Price per unit"]').setValue('50.00');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save')
      .trigger('click');
    await flushPromises();
    expect(api.investments.addActivity).toHaveBeenCalledWith(
      'holding-1',
      expect.objectContaining({ type: 'buy' }),
    );

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Sell')
      .trigger('click');
    await wrapper.get('input[aria-label="Quantity"]').setValue('1');
    await wrapper.get('input[aria-label="Price per unit"]').setValue('50.00');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save')
      .trigger('click');
    await flushPromises();
    expect(api.investments.addActivity).toHaveBeenLastCalledWith(
      'holding-1',
      expect.objectContaining({ type: 'sell', quantity: '1' }),
    );
  });

  it('records a dividend with withholding and linked reinvestment', async () => {
    const wrapper = await mountView();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Record dividend')
      .trigger('click');
    await wrapper.get('input[aria-label="Gross dividend"]').setValue('10.00');
    await wrapper.get('input[aria-label="Withholding"]').setValue('1.50');
    await wrapper.get('input[type="checkbox"]').setValue(true);
    await wrapper
      .get('input[aria-label="Reinvestment quantity"]')
      .setValue('4');
    await wrapper
      .get('input[aria-label="Reinvestment price per unit"]')
      .setValue('2.00');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save')
      .trigger('click');
    await flushPromises();
    expect(api.investments.dividend).toHaveBeenCalledWith(
      'holding-1',
      expect.objectContaining({
        amountMinor: 1000,
        withholdingMinor: 150,
        reinvest: { quantity: '4', price: 200, fee: 0 },
      }),
    );
  });

  it('asks for confirmation before a full redemption', async () => {
    const wrapper = await mountView();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Sell')
      .trigger('click');
    await wrapper.get('input[aria-label="Quantity"]').setValue('3');
    await wrapper.get('input[aria-label="Price per unit"]').setValue('50.00');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save')
      .trigger('click');
    await flushPromises();
    expect(toastState.confirm?.title).toBe('Sell entire position?');
    expect(api.investments.addActivity).not.toHaveBeenCalled();
  });

  it('hides write actions for archived holdings', async () => {
    api.investments.getHolding.mockResolvedValue({
      ...DETAIL,
      archivedAt: '2025-12-01',
      quantity: '0',
      lots: [],
    });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain('Archived 2025-12-01');
    expect(wrapper.text()).not.toContain('Record contribution');
    expect(wrapper.text()).not.toContain('Edit terms');
    expect(wrapper.text()).not.toContain('Add valuation');
  });

  it('renders 404 and API error states', async () => {
    api.investments.getHolding.mockRejectedValueOnce({
      status: 404,
      code: 'NOT_FOUND',
    });
    api.investments.valuations.mockResolvedValue({ items: [] });
    const missing = await mountView();
    expect(missing.text()).toContain('Holding not found');
    api.investments.getHolding.mockRejectedValue({
      status: 500,
      message: 'Service unavailable',
    });
    const failed = await mountView();
    expect(failed.get('[role="alert"]').text()).toContain(
      'Service unavailable',
    );
  });

  it('passes dated history to the chart and displays basis indicators', async () => {
    const wrapper = await mountView();
    expect(wrapper.get('.line-chart').attributes('data-points')).toContain(
      '"y":13000',
    );
    expect(wrapper.text()).toContain('2025-03-31: unavailable');
  });
});

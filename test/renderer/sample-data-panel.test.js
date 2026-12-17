import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  samples: {
    list: vi.fn(),
    load: vi.fn(),
    addAll: vi.fn(),
    removeBatch: vi.fn(),
    removeAll: vi.fn(),
  },
  settings: { get: vi.fn(), update: vi.fn() },
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { resetToastState, toastState } from '../../src/composables/useToast.js';
import { useAppStore } from '../../src/stores/app.js';
import SampleDataPanel from '../../src/components/settings/SampleDataPanel.vue';
import WelcomeDialog from '../../src/components/onboarding/WelcomeDialog.vue';

const SETTINGS = {
  currency: 'USD',
  fxRates: { USD: 1, BRL: 5.4 },
  locale: 'en-US',
  theme: 'dark',
  accent: 'gold',
  firstDayOfWeek: 0,
  onboarded: true,
};

const DATASETS = [
  {
    id: 'young-professional',
    name: 'Young professional',
    description: 'A single earner covering rent and first investments.',
    currency: 'USD',
    counts: {
      accounts: 12,
      transactions: 240,
      recurring: 9,
      budgets: 6,
      goals: 3,
      holdings: 4,
      contributions: 5,
      activities: 8,
      prices: 4,
      categories: 14,
    },
    currencies: ['USD'],
  },
  {
    id: 'family',
    name: 'Family',
    description: 'A two-income household with a mortgage and childcare.',
    currency: 'USD',
    counts: {
      accounts: 8,
      transactions: 310,
      recurring: 14,
      budgets: 10,
      goals: 4,
      holdings: 2,
      contributions: 6,
      activities: 3,
      prices: 2,
      categories: 16,
    },
    currencies: ['USD'],
  },
  {
    id: 'freelancer',
    name: 'Freelancer',
    description: 'Irregular invoice income across USD and BRL accounts.',
    currency: 'USD',
    counts: {
      accounts: 6,
      transactions: 180,
      recurring: 7,
      budgets: 4,
      goals: 2,
      holdings: 3,
      contributions: 2,
      activities: 5,
      prices: 3,
      categories: 12,
    },
    currencies: ['USD', 'BRL'],
  },
  {
    id: 'debt-payoff-investor',
    name: 'Debt payoff investor',
    description: 'Aggressive payoff alongside monthly portfolio contributions.',
    currency: 'USD',
    counts: {
      accounts: 7,
      transactions: 200,
      recurring: 11,
      budgets: 5,
      goals: 3,
      holdings: 5,
      contributions: 4,
      activities: 9,
      prices: 5,
      categories: 13,
    },
    currencies: ['USD'],
  },
];

const FREELANCER_BATCH = {
  id: 'batch-freelancer',
  sampleId: 'freelancer',
  loadedAt: '2026-12-15T10:30:00.000Z',
  mode: 'append',
  records: {
    accounts: ['account-1'],
    categories: ['category-1'],
    transactions: ['transaction-1', 'transaction-2'],
    recurring: [],
    budgets: [],
    goals: [],
    contributions: [],
    holdings: [],
    activities: [],
    prices: [],
  },
};

/**
 * @param {object} [overrides] replaced top-level fields
 * @returns {object} a GET /api/samples body
 */
function sampleResponse(overrides = {}) {
  return {
    currency: 'USD',
    hasData: false,
    datasets: DATASETS.map((dataset) => ({
      ...dataset,
      loaded: false,
      batchId: null,
    })),
    batches: [],
    ...overrides,
  };
}

async function mountPanel() {
  const wrapper = mount(SampleDataPanel);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  setActivePinia(createPinia());
  const app = useAppStore();
  app.settings = { ...SETTINGS };

  vi.clearAllMocks();
  api.samples.list.mockResolvedValue(sampleResponse());
  api.samples.load.mockResolvedValue({
    batch: FREELANCER_BATCH,
    counts: { accounts: 2, transactions: 10 },
  });
  api.samples.addAll.mockResolvedValue({ batches: [], skipped: [] });
  api.samples.removeBatch.mockResolvedValue({
    removed: { transactions: 2, accounts: 1 },
    kept: { accounts: 0, categories: 0 },
  });
  api.samples.removeAll.mockResolvedValue({
    removed: { batches: 1, transactions: 2 },
  });
  api.settings.get.mockResolvedValue({ ...SETTINGS });
  api.settings.update.mockImplementation(async (partial) => ({
    ...SETTINGS,
    ...partial,
  }));
  api.accounts.list.mockResolvedValue({ items: [] });
  api.categories.list.mockResolvedValue({ items: [] });
});

afterEach(() => {
  resetToastState();
});

describe('SampleDataPanel', () => {
  it('renders four dataset cards with counts and currencies', async () => {
    const wrapper = await mountPanel();

    expect(wrapper.findAll('[data-sample-card]')).toHaveLength(4);

    const young = wrapper.get('[data-sample-card="young-professional"]');
    expect(young.text()).toContain('Young professional');
    expect(young.text()).toMatch(/Accounts\s+12/);
    expect(young.text()).toMatch(/Transactions\s+240/);

    const freelancer = wrapper.get('[data-sample-card="freelancer"]');
    expect(freelancer.text()).toContain('BRL');
    expect(freelancer.text()).toContain('USD');
  });

  it('calls the API in append mode and refreshes both stores', async () => {
    const wrapper = await mountPanel();

    await wrapper
      .get(
        '[data-sample-card="young-professional"] [data-sample-action="append"]',
      )
      .trigger('click');
    await flushPromises();

    expect(api.samples.load).toHaveBeenCalledWith(
      'young-professional',
      'append',
    );
    expect(api.settings.get).toHaveBeenCalled();
    expect(api.accounts.list).toHaveBeenCalled();
    expect(api.categories.list).toHaveBeenCalled();
    expect(api.samples.list).toHaveBeenCalledTimes(2);
  });

  it('disables Load and shows Loaded once a batch exists', async () => {
    api.samples.list.mockResolvedValue(
      sampleResponse({ batches: [FREELANCER_BATCH] }),
    );
    const wrapper = await mountPanel();

    const card = wrapper.get('[data-sample-card="freelancer"]');
    expect(
      card.get('[data-sample-action="load"]').attributes('disabled'),
    ).toBeDefined();
    const append = card.get('[data-sample-action="append"]');
    expect(append.attributes('disabled')).toBeDefined();
    expect(append.text()).toContain('Loaded');
  });

  it('asks for confirmation before replacing data', async () => {
    api.samples.list.mockResolvedValue(sampleResponse({ hasData: true }));
    const wrapper = await mountPanel();

    await wrapper
      .get(
        '[data-sample-card="young-professional"] [data-sample-action="load"]',
      )
      .trigger('click');
    await flushPromises();

    expect(api.samples.load).not.toHaveBeenCalled();
    expect(wrapper.find('[data-dialog="confirm"]').exists()).toBe(true);

    await wrapper
      .get('[data-dialog="confirm"] .confirm-accept')
      .trigger('click');
    await flushPromises();

    expect(api.samples.load).toHaveBeenCalledWith(
      'young-professional',
      'replace',
    );
  });

  it('confirms before removing a batch and reloads the panel', async () => {
    api.samples.list.mockResolvedValue(
      sampleResponse({ hasData: true, batches: [FREELANCER_BATCH] }),
    );
    const wrapper = await mountPanel();

    await wrapper
      .get('[data-sample-batch="freelancer"] [data-sample-action="remove"]')
      .trigger('click');
    await flushPromises();

    expect(api.samples.removeBatch).not.toHaveBeenCalled();

    await wrapper
      .get('[data-dialog="confirm"] .confirm-accept')
      .trigger('click');
    await flushPromises();

    expect(api.samples.removeBatch).toHaveBeenCalledWith('batch-freelancer');
    expect(api.samples.list).toHaveBeenCalledTimes(2);
  });

  it('renders Remove all only while a batch exists', async () => {
    const empty = await mountPanel();
    expect(empty.find('[data-sample-action="remove-all"]').exists()).toBe(
      false,
    );
    empty.unmount();

    api.samples.list.mockResolvedValue(
      sampleResponse({ batches: [FREELANCER_BATCH] }),
    );
    const loaded = await mountPanel();
    expect(loaded.find('[data-sample-action="remove-all"]').exists()).toBe(
      true,
    );
  });

  it('opens Settings from the welcome samples action', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/settings', component: { template: '<div />' } },
      ],
    });
    await router.push('/');
    await router.isReady();

    const app = useAppStore();
    app.ready = true;
    app.settings = { ...SETTINGS, onboarded: false };
    api.settings.update.mockResolvedValue({
      ...SETTINGS,
      currency: 'BRL',
      onboarded: true,
    });

    const wrapper = mount(WelcomeDialog, { global: { plugins: [router] } });
    await flushPromises();

    await wrapper.get('[data-field="currency"]').setValue('BRL');
    await wrapper.get('[data-welcome-action="samples"]').trigger('click');
    await flushPromises();

    expect(api.settings.update).toHaveBeenCalledWith({
      currency: 'BRL',
      onboarded: true,
    });
    expect(router.currentRoute.value.path).toBe('/settings');
    expect(router.currentRoute.value.query.section).toBe('data');
  });

  it('surfaces an API error as a toast and stops loading', async () => {
    api.samples.list.mockRejectedValue(new Error('Samples unavailable'));
    const wrapper = await mountPanel();

    expect(
      toastState.toasts.some(
        (toast) =>
          toast.type === 'error' && toast.message === 'Samples unavailable',
      ),
    ).toBe(true);
    expect(wrapper.find('[data-loading]').exists()).toBe(false);
  });
});

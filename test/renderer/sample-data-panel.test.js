import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  samples: {
    list: vi.fn(),
    removeBatch: vi.fn(),
    removeAll: vi.fn(),
  },
  settings: { get: vi.fn(), update: vi.fn() },
  data: { demo: vi.fn() },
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
    counts: { accounts: 12, transactions: 240 },
    currencies: ['USD'],
  },
  {
    id: 'freelancer',
    name: 'Freelancer',
    description: 'Irregular invoice income across USD and BRL accounts.',
    currency: 'USD',
    counts: { accounts: 6, transactions: 180 },
    currencies: ['USD', 'BRL'],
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

const FAMILY_BATCH = {
  ...FREELANCER_BATCH,
  id: 'batch-family',
  sampleId: 'young-professional',
  mode: 'replace',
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
  it('renders no panel content when the active book holds no batch', async () => {
    const wrapper = await mountPanel();

    expect(wrapper.find('[data-sample-panel]').exists()).toBe(false);
    expect(wrapper.find('[data-sample-batch]').exists()).toBe(false);
  });

  it('lists the existing batches without any sample dataset card', async () => {
    api.samples.list.mockResolvedValue(
      sampleResponse({ batches: [FREELANCER_BATCH, FAMILY_BATCH] }),
    );
    const wrapper = await mountPanel();

    const rows = wrapper.findAll('[data-sample-batch]');
    expect(rows).toHaveLength(2);
    expect(wrapper.findAll('[data-sample-card]')).toHaveLength(0);
    expect(wrapper.get('[data-sample-batch="freelancer"]').text()).toContain(
      'Freelancer',
    );
    expect(wrapper.get('[data-sample-batch="freelancer"]').text()).toContain(
      'Append',
    );
    expect(
      wrapper.get('[data-sample-batch="young-professional"]').text(),
    ).toContain('Replace');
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

  it('keeps the remove-all action for every loaded batch', async () => {
    api.samples.list.mockResolvedValue(
      sampleResponse({ batches: [FREELANCER_BATCH] }),
    );
    const wrapper = await mountPanel();

    await wrapper.get('[data-sample-action="remove-all"]').trigger('click');
    await flushPromises();
    await wrapper
      .get('[data-dialog="confirm"] .confirm-accept')
      .trigger('click');
    await flushPromises();

    expect(api.samples.removeAll).toHaveBeenCalled();
    expect(api.samples.list).toHaveBeenCalledTimes(2);
  });

  it('surfaces an API error as a toast and renders nothing', async () => {
    api.samples.list.mockRejectedValue(new Error('Samples unavailable'));
    const wrapper = await mountPanel();

    expect(
      toastState.toasts.some(
        (toast) =>
          toast.type === 'error' && toast.message === 'Samples unavailable',
      ),
    ).toBe(true);
    expect(wrapper.find('[data-sample-panel]').exists()).toBe(false);
  });
});

describe('WelcomeDialog', () => {
  async function mountWelcome() {
    const app = useAppStore();
    app.ready = true;
    app.settings = { ...SETTINGS, onboarded: false };

    const wrapper = mount(WelcomeDialog);
    await flushPromises();
    return wrapper;
  }

  it('renders the demo profile cards in order', async () => {
    const wrapper = await mountWelcome();

    expect(
      wrapper
        .findAll('[data-demo-profile]')
        .map((card) => card.attributes('data-demo-profile')),
    ).toEqual(['usd', 'brl', 'mixed']);
  });

  it('sets the currency to BRL when the mixed profile is selected', async () => {
    const wrapper = await mountWelcome();

    await wrapper.get('[data-demo-profile="mixed"]').trigger('click');

    expect(wrapper.get('[data-field="currency"]').element.value).toBe('BRL');
  });

  it('loads the selected demo profile', async () => {
    const wrapper = await mountWelcome();

    await wrapper.get('[data-demo-profile="mixed"]').trigger('click');
    await wrapper.get('[data-welcome-action="demo"]').trigger('click');
    await flushPromises();

    expect(api.data.demo).toHaveBeenCalledWith('mixed');
  });

  it('routes to the books screen from the samples action', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/books', component: { template: '<div />' } },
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

    const action = wrapper.get('[data-welcome-action="samples"]');
    expect(action.text()).toBe('Try a sample book (ledger)');

    await wrapper.get('[data-field="currency"]').setValue('BRL');
    await action.trigger('click');
    await flushPromises();

    expect(api.settings.update).toHaveBeenCalledWith({
      currency: 'BRL',
      onboarded: true,
    });
    expect(router.currentRoute.value.path).toBe('/books');
  });
});

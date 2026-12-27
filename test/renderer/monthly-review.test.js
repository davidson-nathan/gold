import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  reports: {
    monthlyReview: vi.fn(),
    saveReviewNote: vi.fn(),
    reviewMonth: vi.fn(),
    reopenMonth: vi.fn(),
    setCarryover: vi.fn(),
    removeCarryover: vi.fn(),
  },
}));
vi.mock('../../src/api/index.js', () => ({ default: api }));
import MonthlyReviewTab from '../../src/components/reports/MonthlyReviewTab.vue';

function model(overrides = {}) {
  const link = { path: '/transactions', query: { categoryId: 'food' } };
  return {
    month: '2026-03',
    start: '2026-03-01',
    end: '2026-03-31',
    cutoff: '2026-03-15',
    partial: true,
    currency: 'USD',
    income: 100000,
    expenses: 42000,
    cashFlow: 58000,
    debtPayments: 0,
    savings: 0,
    native: { USD: { income: 100000, expenses: 42000 } },
    prior: null,
    ytd: { income: 100000, expenses: 42000 },
    hasBudget: true,
    totalBudget: null,
    items: [
      {
        categoryId: 'food',
        name: 'Food',
        budgeted: true,
        opening: 0,
        allocation: 50000,
        available: 50000,
        actual: 42000,
        variance: 8000,
        percent: 0.84,
        link,
      },
    ],
    groups: [],
    unbudgeted: [],
    policies: [],
    categories: [{ id: 'food', name: 'Food' }],
    checklist: {
      uncategorized: [],
      pending: [],
      future: [],
      overBudget: [],
      obligations: [],
      goals: [],
    },
    review: null,
    history: [],
    fingerprint: 'a'.repeat(64),
    missingRates: [],
    ...overrides,
  };
}

async function render() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/reports', component: MonthlyReviewTab },
      { path: '/transactions', component: { template: '<div />' } },
    ],
  });
  await router.push('/reports?month=2026-03');
  const wrapper = mount(MonthlyReviewTab, {
    global: { plugins: [pinia, router] },
  });
  await flushPromises();
  return { wrapper, router };
}

describe('monthly review tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.reports.monthlyReview.mockResolvedValue(model());
  });

  it('shows cleared variance and submits the note with the displayed fingerprint', async () => {
    api.reports.reviewMonth.mockResolvedValue(
      model({
        review: {
          state: 'reviewed',
          note: 'Plan next month',
          reviewedAt: '2026-03-15',
        },
      }),
    );
    const { wrapper } = await render();
    expect(wrapper.text()).toContain('Current month results are partial');
    expect(wrapper.text()).toContain('$80.00');
    await wrapper.get('textarea').setValue('Plan next month');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Mark reviewed')
      .trigger('click');
    await flushPromises();
    expect(api.reports.reviewMonth).toHaveBeenCalledWith('2026-03', {
      note: 'Plan next month',
      fingerprint: 'a'.repeat(64),
    });
    expect(wrapper.text()).toContain('Reviewed');
    wrapper.unmount();
  });

  it('reloads the selected month and shows a stale review', async () => {
    api.reports.monthlyReview.mockResolvedValue(
      model({ review: { state: 'reviewed', stale: true, note: 'Earlier' } }),
    );
    const { wrapper, router } = await render();
    expect(wrapper.text()).toContain('Review is stale');
    await router.replace('/reports?month=2026-04');
    await flushPromises();
    expect(api.reports.monthlyReview).toHaveBeenLastCalledWith('2026-04');
    wrapper.unmount();
  });
});

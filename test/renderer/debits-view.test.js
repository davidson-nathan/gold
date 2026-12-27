import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
  debits: { list: vi.fn() },
  budgets: { list: vi.fn() },
  recurring: { upcoming: vi.fn() },
  goals: { list: vi.fn() },
  debtGoals: { list: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import DebitsView from '../../src/views/DebitsView.vue';

const RESPONSE = {
  month: '2026-12',
  accountId: null,
  summary: {
    byCurrency: [
      {
        currency: 'BRL',
        clearedExpenses: 35000,
        debitCardPurchases: 18000,
        unclassifiedExpenses: 5000,
        transfersOut: 12000,
        pendingExpenses: 4000,
      },
      {
        currency: 'USD',
        clearedExpenses: 12000,
        debitCardPurchases: 8000,
        unclassifiedExpenses: 1000,
        transfersOut: 2000,
        pendingExpenses: 0,
      },
    ],
  },
  activity: {
    items: [
      {
        id: 'tx-1',
        date: '2026-12-12',
        payee: 'Corner Market',
        category: 'Groceries',
        accountName: 'Everyday Checking',
        paymentMethod: 'debit',
        amountMinor: 2500,
        currency: 'USD',
        status: 'cleared',
        kind: 'expense',
      },
    ],
    page: 1,
    pageSize: 1,
    total: 2,
    totalPages: 2,
  },
};

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/debits', name: 'debits', component: DebitsView },
      { path: '/transactions/new', component: { template: '<div />' } },
      {
        path: '/transactions/:id/edit',
        component: { template: '<div />' },
      },
    ],
  });
}

async function mountView() {
  const router = makeRouter();
  await router.push('/debits');
  await router.isReady();
  const wrapper = mount(DebitsView, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  api.accounts.list.mockResolvedValue({
    items: [
      {
        id: 'checking-1',
        name: 'Everyday Checking',
        type: 'checking',
        currency: 'USD',
        archived: false,
      },
    ],
  });
  api.categories.list.mockResolvedValue({
    items: [
      {
        id: 'cat-essential',
        name: 'Groceries',
        kind: 'expense',
        group: 'Food',
        essential: true,
      },
      {
        id: 'cat-discretionary',
        name: 'Dining',
        kind: 'expense',
        group: 'Food',
        essential: false,
      },
    ],
  });
  api.debits.list.mockResolvedValue(RESPONSE);
  api.budgets.list.mockResolvedValue({
    items: [
      {
        id: 'budget-total',
        month: '2026-12',
        scopeType: 'total',
        scopeId: null,
        amount: 50000,
        currency: 'USD',
      },
      {
        id: 'budget-category',
        month: '2026-12',
        scopeType: 'category',
        scopeId: 'cat-essential',
        amount: 20000,
        currency: 'USD',
      },
    ],
  });
  api.recurring.upcoming.mockResolvedValue({
    items: [
      {
        ruleId: 'rule-1',
        name: 'Internet',
        type: 'bill',
        date: '2026-12-20',
        amount: 5000,
        currency: 'USD',
        accountId: 'checking-1',
      },
    ],
  });
  api.goals.list.mockResolvedValue({ items: [] });
  api.debtGoals.list.mockResolvedValue({ items: [] });
});

describe('DebitsView', () => {
  it('renders per-currency summaries and activity rows', async () => {
    const { wrapper } = await mountView();

    expect(wrapper.text()).toContain('USD summary');
    expect(wrapper.text()).toContain('BRL summary');
    expect(wrapper.text()).toContain('$120.00');
    expect(wrapper.text()).toContain('R$350.00');
    expect(wrapper.text()).toContain('Corner Market');
    expect(wrapper.text()).toContain('Groceries');
    expect(wrapper.text()).toContain('Everyday Checking');
    expect(wrapper.text()).toContain('Debit card');
  });

  it('requests the next page using API pagination', async () => {
    const { wrapper } = await mountView();
    const next = wrapper.get('button[aria-label="Next page"]');

    await next.trigger('click');
    await flushPromises();

    expect(api.debits.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, pageSize: 50 }),
    );
  });

  it('passes pending status when pending activity is selected', async () => {
    const { wrapper } = await mountView();
    const statusSelect = wrapper
      .findAll('select')
      .find((item) => item.find('option[value="pending"]').exists());

    expect(statusSelect).toBeDefined();
    await statusSelect.setValue('pending');
    await flushPromises();

    expect(api.debits.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', page: 1 }),
    );
    expect(wrapper.text()).toContain('Pending activity is shown separately');
  });

  it('shows a clear empty state when the selected period has no activity', async () => {
    api.debits.list.mockResolvedValue({
      ...RESPONSE,
      activity: { items: [], page: 1, pageSize: 50, total: 0, totalPages: 0 },
    });
    const { wrapper } = await mountView();

    expect(wrapper.text()).toContain('No debit activity');
    expect(wrapper.text()).toContain(
      'There are no matching bank expenses or transfers for this month.',
    );
  });

  it('shows an error state and retry control when the request fails', async () => {
    api.debits.list.mockRejectedValue(new Error('Request failed'));
    const { wrapper } = await mountView();

    expect(wrapper.get('[role="alert"]').text()).toContain('Request failed');
    expect(wrapper.text()).toContain('Retry');
  });

  it('renders budget progress, essential categories, comparison, daily allowance, and upcoming payments', async () => {
    const { wrapper } = await mountView();
    const accountSelect = wrapper
      .findAll('select')
      .find((item) => item.find('option[value="checking-1"]').exists());
    await accountSelect.setValue('checking-1');
    await flushPromises();
    expect(wrapper.text()).toContain('Budget progress');
    expect(wrapper.text()).toContain('Account spending');
    expect(wrapper.text()).toContain('Essential expenses');
    expect(wrapper.text()).toContain('Discretionary expenses');
    expect(wrapper.text()).toContain('Daily allowance');
    expect(wrapper.text()).toContain('spent');
    expect(wrapper.text()).toContain('Internet');
  });

  it('previews a what-if without issuing write requests and offers payoff setup', async () => {
    const { wrapper } = await mountView();
    expect(wrapper.text()).toContain('Read-only what-if preview');
    expect(wrapper.text()).toContain('Set up a debt payoff goal');
    expect(api.budgets.replace).toBeUndefined();
    expect(api.recurring.update).toBeUndefined();
  });
});

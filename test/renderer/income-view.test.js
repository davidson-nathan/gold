import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  income: { plan: vi.fn() },
  recurring: {
    list: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    applyAllocations: vi.fn(),
  },
  transactions: { list: vi.fn() },
  goals: { list: vi.fn() },
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { resetToastState, toastState } from '../../src/composables/useToast.js';
import { useAppStore } from '../../src/stores/app.js';
import AllocationPlan from '../../src/components/income/AllocationPlan.vue';
import IncomeView from '../../src/views/IncomeView.vue';

const BarChartStub = defineComponent({
  name: 'BarChart',
  props: {
    categories: { type: Array, default: () => [] },
    series: { type: Array, default: () => [] },
    stacked: { type: Boolean, default: false },
    currency: { type: String, default: '' },
    locale: { type: String, default: 'en-US' },
    height: { type: String, default: '' },
    label: { type: String, default: '' },
  },
  template: '<div data-chart-stub />',
});

function makeRule(overrides = {}) {
  return {
    id: 'rule-1',
    type: 'income',
    name: 'Salary',
    amount: 200000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-15',
    dayOfMonth: 15,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: true,
    notifyDaysBefore: 3,
    accountId: 'acc-1',
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: 'cat-income',
    payee: 'Acme Corp',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-15', amount: 200000 }],
    nextDue: '2026-12-15',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makePlanRule(overrides = {}) {
  return {
    ruleId: 'rule-1',
    name: 'Salary',
    accountId: 'acc-1',
    currency: 'USD',
    amount: 200000,
    occurrences: [{ date: '2026-12-15', amount: 200000 }],
    expected: 200000,
    expectedBase: 200000,
    split: [],
    splitTotal: 0,
    ...overrides,
  };
}

function makePlan(overrides = {}) {
  return {
    month: '2026-12',
    currency: 'USD',
    expected: 123456,
    posted: 50000,
    oneOff: 20000,
    rules: [makePlanRule()],
    ...overrides,
  };
}

function makeTransaction(overrides = {}) {
  return {
    id: 'tx-1',
    date: '2026-12-15',
    kind: 'income',
    amount: 200000,
    currency: 'USD',
    accountId: 'acc-1',
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: 'cat-income',
    payee: 'Acme Corp',
    note: null,
    status: 'cleared',
    recurringId: 'rule-1',
    tags: [],
    ...overrides,
  };
}

async function mountView(path = '/income?month=2026-12') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/income', name: 'income', component: IncomeView },
      {
        path: '/transactions/new',
        name: 'transaction-new',
        component: { template: '<div />' },
      },
    ],
  });
  await router.push(path);
  await router.isReady();

  const wrapper = mount(IncomeView, {
    global: {
      plugins: [router],
      stubs: { BarChart: BarChartStub },
    },
  });
  await flushPromises();
  return { wrapper, router };
}

async function mountAllocation(rule, props = {}) {
  const wrapper = mount(AllocationPlan, {
    props: {
      open: true,
      rule,
      paycheckDate: '2026-12-31',
      ...props,
    },
    global: { stubs: { BarChart: BarChartStub } },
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
  api.income.plan.mockResolvedValue(makePlan());
  api.recurring.list.mockResolvedValue({ items: [makeRule()] });
  api.recurring.get.mockResolvedValue(makeRule());
  api.recurring.create.mockResolvedValue(makeRule());
  api.recurring.update.mockResolvedValue(makeRule());
  api.recurring.applyAllocations.mockResolvedValue({
    transaction: makeTransaction(),
    contributionIds: ['contribution-1', 'contribution-2'],
  });
  api.transactions.list.mockResolvedValue({
    items: [makeTransaction()],
    page: 1,
    limit: 50,
    total: 1,
  });
  api.goals.list.mockResolvedValue({ items: [] });
});

afterEach(() => {
  resetToastState();
});

describe('IncomeView', () => {
  it('shows the expected, posted and one-off figures in the base currency', async () => {
    api.income.plan.mockResolvedValue(
      makePlan({ expected: 123456, posted: 50000, oneOff: 20000 }),
    );

    const { wrapper } = await mountView();

    expect(wrapper.get('[data-summary="expected"]').text()).toContain(
      '$1,234.56',
    );
    expect(wrapper.get('[data-summary="posted"]').text()).toContain('$500.00');
    expect(wrapper.get('[data-summary="one-off"]').text()).toContain('$200.00');
  });

  it('lists rules with their native amount, payday and next pay date', async () => {
    api.income.plan.mockResolvedValue(
      makePlan({
        rules: [makePlanRule({ currency: 'BRL', amount: 540000 })],
      }),
    );
    api.recurring.list.mockResolvedValue({
      items: [
        makeRule({
          currency: 'BRL',
          amount: 540000,
          nextDue: '2026-12-15',
        }),
      ],
    });

    const { wrapper } = await mountView();
    const table = wrapper.get('[data-income-rules]');

    expect(table.text()).toContain('R$5,400.00');
    expect(table.text()).toContain('Monthly on the 15th');
    expect(table.text()).toContain('Dec 15, 2026');
    expect(wrapper.get('[data-monthly-equivalent]').text()).toContain(
      'R$5,400.00',
    );
  });

  it('distributes percent buckets within the paycheck and caps the total', async () => {
    const rule = makeRule({
      amount: 100000,
      allocations: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          label: 'Savings',
          mode: 'percent',
          value: 50,
          goalId: null,
        },
        {
          id: '00000000-0000-4000-8000-000000000002',
          label: 'Rent',
          mode: 'fixed',
          value: 90000,
          goalId: null,
        },
      ],
    });

    const wrapper = await mountAllocation(rule);
    const chart = wrapper.findComponent(BarChartStub);

    expect(chart.props('series').map((entry) => entry.values[0])).toEqual([
      50000, 50000,
    ]);
    const preview = wrapper.findAll('[data-preview-bucket]');
    expect(preview).toHaveLength(2);
    expect(preview.every((entry) => entry.text().includes('$500.00'))).toBe(
      true,
    );
  });

  it('shows an inline message when percent buckets exceed 100', async () => {
    const rule = makeRule({
      amount: 100000,
      allocations: [
        {
          id: '00000000-0000-4000-8000-000000000003',
          label: 'First',
          mode: 'percent',
          value: 60,
          goalId: null,
        },
        {
          id: '00000000-0000-4000-8000-000000000004',
          label: 'Second',
          mode: 'percent',
          value: 50,
          goalId: null,
        },
      ],
    });

    const wrapper = await mountAllocation(rule);

    expect(wrapper.text()).toContain('at most 100');
  });

  it('applies the allocation on the latest paycheck date and toasts the funded goals', async () => {
    const rule = makeRule({
      amount: 100000,
      allocations: [
        {
          id: '00000000-0000-4000-8000-000000000005',
          label: 'Savings',
          mode: 'percent',
          value: 10,
          goalId: 'goal-1',
        },
      ],
    });

    const wrapper = await mountAllocation(rule, { paycheckDate: '2026-12-31' });
    const apply = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Apply allocation'));
    await apply.trigger('click');
    await flushPromises();

    expect(api.recurring.applyAllocations).toHaveBeenCalledWith('rule-1', {
      date: '2026-12-31',
    });
    expect(
      toastState.toasts.some((entry) =>
        entry.message.includes('2 goal contributions'),
      ),
    ).toBe(true);
  });

  it('marks rule-driven paychecks and links to the prefilled income form', async () => {
    api.transactions.list.mockResolvedValue({
      items: [
        makeTransaction({ id: 'tx-rule', recurringId: 'rule-1' }),
        makeTransaction({
          id: 'tx-one-off',
          recurringId: null,
          amount: 5000,
          currency: 'BRL',
          payee: 'Gift',
        }),
      ],
      page: 1,
      limit: 50,
      total: 2,
    });

    const { wrapper } = await mountView();
    const rows = wrapper.findAll('[data-paycheck-id]');

    expect(rows).toHaveLength(2);
    expect(rows[0].text()).toContain('Recurring');
    expect(rows[1].text()).not.toContain('Recurring');
    expect(rows[1].text()).toContain('R$50.00');

    const link = wrapper.get('a.record-link');
    expect(link.attributes('href')).toContain('/transactions/new');
    expect(link.attributes('href')).toContain('kind=income');
  });
});

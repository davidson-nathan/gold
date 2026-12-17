import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  recurring: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    post: vi.fn(),
    skip: vi.fn(),
    upcoming: vi.fn(),
  },
  transactions: { list: vi.fn() },
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { resetToastState } from '../../src/composables/useToast.js';
import { addDays, today } from '../../src/lib/date.js';
import { useAppStore } from '../../src/stores/app.js';
import RecurringFormModal from '../../src/components/recurring/RecurringFormModal.vue';
import RecurringView from '../../src/views/RecurringView.vue';

const ACCOUNTS = [
  { id: 'acc-usd', name: 'Checking', currency: 'USD', type: 'checking' },
  { id: 'acc-usd-2', name: 'Savings', currency: 'USD', type: 'savings' },
  { id: 'acc-brl', name: 'Conta BRL', currency: 'BRL', type: 'checking' },
];

const CATEGORIES = [
  {
    id: 'cat-rent',
    name: 'Rent',
    group: 'Home',
    kind: 'expense',
    color: '#d9534f',
    icon: 'house',
  },
  {
    id: 'cat-salary',
    name: 'Salary',
    group: 'Income',
    kind: 'income',
    color: '#1f9d6a',
    icon: 'banknote',
  },
];

function makeRule(overrides = {}) {
  return {
    id: 'rule-rent',
    type: 'bill',
    name: 'Rent',
    amount: 100000,
    currency: 'USD',
    variable: false,
    frequency: 'monthly',
    startDate: '2026-01-01',
    dayOfMonth: 1,
    secondDayOfMonth: null,
    endDate: null,
    autoPost: true,
    notifyDaysBefore: 3,
    accountId: 'acc-usd',
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: 'cat-rent',
    payee: 'Landlord',
    note: null,
    url: null,
    allocations: [],
    amountHistory: [{ date: '2026-01-01', amount: 100000 }],
    nextDue: '2026-12-01',
    lastPostedDate: null,
    postedCount: 0,
    active: true,
    monthlyEquivalent: 100000,
    monthlyEquivalentBase: 100000,
    ...overrides,
  };
}

function makeUpcoming(overrides = {}) {
  return {
    ruleId: 'rule-rent',
    name: 'Rent',
    type: 'bill',
    date: addDays(today(), 2),
    daysUntil: 2,
    amount: 100000,
    currency: 'USD',
    variable: false,
    accountId: 'acc-usd',
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: 'cat-rent',
    payee: 'Landlord',
    monthlyEquivalent: 100000,
    ...overrides,
  };
}

async function mountView(path = '/recurring') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/recurring', name: 'recurring', component: RecurringView },
    ],
  });
  await router.push(path);
  await router.isReady();

  const wrapper = mount(RecurringView, {
    global: { plugins: [router] },
  });
  await flushPromises();
  return { wrapper, router };
}

function selectByLabel(wrapper, label) {
  const labelElement = wrapper
    .findAll('label')
    .find((element) => element.text() === label);
  expect(labelElement, label).toBeTruthy();
  return wrapper.find(`#${labelElement.attributes('for')}`);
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
  api.recurring.list.mockResolvedValue({ items: [makeRule()] });
  api.recurring.upcoming.mockResolvedValue({ items: [] });
  api.transactions.list.mockResolvedValue({ items: [] });
  api.recurring.post.mockResolvedValue({});
  api.recurring.skip.mockResolvedValue({});
  api.recurring.update.mockResolvedValue(makeRule());
  api.recurring.remove.mockResolvedValue(null);
  api.recurring.create.mockResolvedValue(makeRule());
});

afterEach(() => {
  resetToastState();
});

describe('RecurringView', () => {
  it('selects the tab from the route query and writes it back', async () => {
    const { wrapper, router } = await mountView('/recurring?tab=bills');
    expect(wrapper.find('[data-recurring-table="bills"]').exists()).toBe(true);

    const subscriptions = wrapper
      .findAll('[role="tab"]')
      .find((tab) => tab.text().includes('Subscriptions'));
    await subscriptions.trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.query.tab).toBe('subscriptions');
    expect(
      wrapper.find('[data-recurring-table="subscriptions"]').exists(),
    ).toBe(true);
  });

  it('groups upcoming occurrences by week with day badges and native amounts', async () => {
    api.recurring.upcoming.mockResolvedValue({
      items: [
        makeUpcoming({ daysUntil: 0, date: addDays(today(), 0) }),
        makeUpcoming({
          ruleId: 'rule-net',
          name: 'Internet',
          daysUntil: 1,
          date: addDays(today(), 1),
          amount: 54000,
          currency: 'BRL',
        }),
        makeUpcoming({
          ruleId: 'rule-gym',
          name: 'Gym',
          daysUntil: 9,
          date: addDays(today(), 9),
          amount: 2000,
        }),
      ],
    });

    const { wrapper } = await mountView();

    const firstWeek = wrapper.get('[data-week="0"]');
    expect(firstWeek.text()).toContain('This week');
    expect(firstWeek.text()).toContain('Today');
    expect(firstWeek.text()).toContain('Tomorrow');
    expect(firstWeek.text()).toContain('$1,000.00');
    expect(firstWeek.text()).toContain('R$540.00');

    const secondWeek = wrapper.get('[data-week="1"]');
    expect(secondWeek.text()).toContain('Next week');
    expect(secondWeek.text()).toContain('in 9 days');
    expect(secondWeek.text()).toContain('$20.00');
  });

  it('posts and skips one occurrence through the API, then reloads', async () => {
    api.recurring.upcoming.mockResolvedValue({ items: [makeUpcoming()] });

    const { wrapper } = await mountView();
    expect(api.recurring.list).toHaveBeenCalledTimes(1);

    await wrapper.get('button[aria-label="Mark Rent paid"]').trigger('click');
    await flushPromises();

    expect(api.recurring.post).toHaveBeenCalledWith('rule-rent');
    expect(api.recurring.list).toHaveBeenCalledTimes(2);

    await wrapper.get('button[aria-label="Skip Rent"]').trigger('click');
    await flushPromises();

    expect(api.recurring.skip).toHaveBeenCalledWith('rule-rent');
  });

  it('posts a variable amount through the API module', async () => {
    api.recurring.upcoming.mockResolvedValue({
      items: [makeUpcoming({ variable: true, amount: 100000 })],
    });

    const { wrapper } = await mountView();
    await wrapper.get('button[aria-label="Mark Rent paid"]').trigger('click');
    await flushPromises();

    await wrapper
      .get('[data-dialog="variable-amount"] input')
      .setValue('1500.00');
    await flushPromises();

    const footer = wrapper.findAll('.modal-footer button');
    await footer[footer.length - 1].trigger('click');
    await flushPromises();

    expect(api.recurring.post).toHaveBeenCalledWith('rule-rent', {
      amount: 150000,
    });
    expect(api.recurring.list).toHaveBeenCalledTimes(2);
  });

  it('sends both amounts for a cross-currency variable transfer', async () => {
    api.recurring.upcoming.mockResolvedValue({
      items: [
        makeUpcoming({
          ruleId: 'rule-fx',
          name: 'FX move',
          type: 'transfer',
          variable: true,
          amount: 100000,
          currency: 'USD',
          toAccountId: 'acc-brl',
          toAmount: 540000,
          toCurrency: 'BRL',
        }),
      ],
    });

    const { wrapper } = await mountView();
    await wrapper
      .get('button[aria-label="Mark FX move paid"]')
      .trigger('click');
    await flushPromises();

    const inputs = wrapper.findAll('[data-dialog="variable-amount"] input');
    expect(inputs).toHaveLength(2);
    await inputs[0].setValue('1200.00');
    await inputs[1].setValue('6480.00');
    await flushPromises();

    const footer = wrapper.findAll('.modal-footer button');
    await footer[footer.length - 1].trigger('click');
    await flushPromises();

    expect(api.recurring.post).toHaveBeenCalledWith('rule-fx', {
      amount: 120000,
      toAmount: 648000,
    });
  });

  it('sends a single amount for a same-currency variable transfer', async () => {
    api.recurring.upcoming.mockResolvedValue({
      items: [
        makeUpcoming({
          ruleId: 'rule-savings',
          name: 'Savings move',
          type: 'transfer',
          variable: true,
          amount: 100000,
          currency: 'USD',
          toAccountId: 'acc-usd-2',
          toAmount: 100000,
          toCurrency: 'USD',
        }),
      ],
    });

    const { wrapper } = await mountView();
    await wrapper
      .get('button[aria-label="Mark Savings move paid"]')
      .trigger('click');
    await flushPromises();

    const inputs = wrapper.findAll('[data-dialog="variable-amount"] input');
    expect(inputs).toHaveLength(1);
    await inputs[0].setValue('900.00');
    await flushPromises();

    const footer = wrapper.findAll('.modal-footer button');
    await footer[footer.length - 1].trigger('click');
    await flushPromises();

    expect(api.recurring.post).toHaveBeenCalledWith('rule-savings', {
      amount: 90000,
    });
  });

  it('sums the base monthly fields into the subscription summary', async () => {
    api.recurring.list.mockResolvedValue({
      items: [
        makeRule({
          id: 'sub-music',
          type: 'subscription',
          name: 'Music',
          amount: 1000,
          monthlyEquivalent: 1000,
          monthlyEquivalentBase: 1000,
        }),
        makeRule({
          id: 'sub-cloud',
          type: 'subscription',
          name: 'Cloud',
          amount: 12000,
          currency: 'BRL',
          accountId: 'acc-brl',
          frequency: 'yearly',
          monthlyEquivalent: 1000,
          monthlyEquivalentBase: 2500,
        }),
      ],
    });

    const { wrapper } = await mountView('/recurring?tab=subscriptions');

    expect(
      wrapper.get('[data-summary="subscriptions-monthly"]').text(),
    ).toContain('$35.00');
    expect(
      wrapper.get('[data-summary="subscriptions-yearly"]').text(),
    ).toContain('$420.00');
  });

  it('derives the price change badge from the last amount history entry', async () => {
    api.recurring.list.mockResolvedValue({
      items: [
        makeRule({
          id: 'sub-up',
          type: 'subscription',
          name: 'Streaming',
          amount: 2000,
          amountHistory: [{ date: '2026-01-01', amount: 1500 }],
        }),
        makeRule({
          id: 'sub-down',
          type: 'subscription',
          name: 'Storage',
          amount: 1000,
          amountHistory: [{ date: '2026-01-01', amount: 2000 }],
        }),
      ],
    });

    const { wrapper } = await mountView('/recurring?tab=subscriptions');

    const up = wrapper.get('[data-subscription-id="sub-up"]');
    expect(up.text()).toContain('Up');
    expect(up.text()).toContain('$5.00');
    expect(up.find('.badge-warning').exists()).toBe(true);

    const down = wrapper.get('[data-subscription-id="sub-down"]');
    expect(down.text()).toContain('Down');
    expect(down.text()).toContain('$10.00');
    expect(down.find('.badge-success').exists()).toBe(true);
  });

  it('shows the destination amount only for different-currency transfer legs', async () => {
    const wrapper = mount(RecurringFormModal, {
      props: {
        open: true,
        rule: makeRule({
          type: 'transfer',
          categoryId: null,
          toAccountId: 'acc-usd-2',
          toAmount: 100000,
        }),
        accounts: ACCOUNTS,
        expenseCategories: CATEGORIES.filter(
          (category) => category.kind === 'expense',
        ),
        incomeCategories: CATEGORIES.filter(
          (category) => category.kind === 'income',
        ),
        baseCurrency: 'USD',
      },
    });
    await flushPromises();

    expect(wrapper.find('[data-field="to-amount"]').exists()).toBe(false);

    await selectByLabel(wrapper, 'Destination account').setValue('acc-brl');
    await flushPromises();

    expect(wrapper.find('[data-field="to-amount"]').exists()).toBe(true);
  });

  it('clears the destination amount when an edited rule switches currency', async () => {
    const wrapper = mount(RecurringFormModal, {
      props: {
        open: true,
        rule: makeRule({
          type: 'transfer',
          categoryId: null,
          toAccountId: 'acc-usd-2',
          toAmount: 100000,
        }),
        accounts: ACCOUNTS,
        baseCurrency: 'USD',
      },
    });
    await flushPromises();

    await selectByLabel(wrapper, 'Destination account').setValue('acc-brl');
    await flushPromises();

    const destination = wrapper.get('[data-field="to-amount"]');
    expect(destination.get('input').element.value).toBe('');

    const footer = wrapper.findAll('.modal-footer button');
    await footer[footer.length - 1].trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-field="to-amount"]').text()).toContain(
      'Enter the destination amount.',
    );
    expect(api.recurring.update).not.toHaveBeenCalled();
  });

  it('pauses a rule from the row menu and reloads the list', async () => {
    const { wrapper } = await mountView('/recurring?tab=bills');

    await wrapper.get('button[aria-label="Actions for Rent"]').trigger('click');
    await flushPromises();

    const pause = wrapper
      .findAll('[role="menuitem"]')
      .find((item) => item.text().includes('Pause'));
    await pause.trigger('click');
    await flushPromises();

    expect(api.recurring.update).toHaveBeenCalledWith('rule-rent', {
      active: false,
    });
    expect(api.recurring.list).toHaveBeenCalledTimes(2);
  });

  it('renders the empty state of every tab', async () => {
    api.recurring.list.mockResolvedValue({ items: [] });
    api.recurring.upcoming.mockResolvedValue({ items: [] });

    const { wrapper, router } = await mountView('/recurring?tab=upcoming');
    expect(wrapper.text()).toContain('Nothing due in the next 30 days');

    await router.push('/recurring?tab=subscriptions');
    await flushPromises();
    expect(wrapper.text()).toContain('No subscriptions yet');

    await router.push('/recurring?tab=bills');
    await flushPromises();
    expect(wrapper.text()).toContain('No bills yet');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  transactions: {
    list: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    payees: vi.fn(),
  },
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
  settings: { get: vi.fn(), update: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { ApiError } from '../../src/api/client.js';
import { useAppStore } from '../../src/stores/app.js';
import TransactionDrawer from '../../src/components/transactions/TransactionDrawer.vue';
import TransactionFilters from '../../src/components/transactions/TransactionFilters.vue';
import TransactionTable from '../../src/components/transactions/TransactionTable.vue';
import TransactionsView from '../../src/views/TransactionsView.vue';

const USD_CHECKING = {
  id: 'account-usd',
  name: 'Everyday Checking',
  type: 'checking',
  currency: 'USD',
  archived: false,
};
const USD_CARD = {
  id: 'card-usd',
  name: 'Gold Rewards Card',
  type: 'credit',
  currency: 'USD',
  archived: false,
};
const BRL_SAVINGS = {
  id: 'account-brl',
  name: 'Reserva',
  type: 'savings',
  currency: 'BRL',
  archived: false,
};

function makeItem(overrides = {}) {
  return {
    id: 'tx-1',
    date: '2026-12-10',
    kind: 'expense',
    amount: 5000,
    currency: 'USD',
    accountId: USD_CHECKING.id,
    toAccountId: null,
    toAmount: null,
    toCurrency: null,
    categoryId: null,
    categoryName: null,
    categoryColor: null,
    categoryIcon: null,
    accountName: USD_CHECKING.name,
    toAccountName: null,
    payee: 'Corner Market',
    note: null,
    status: 'cleared',
    tags: [],
    amountBase: 5000,
    ...overrides,
  };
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
  api.transactions.create.mockReset();
  api.transactions.create.mockResolvedValue({ id: 'created' });
  api.transactions.payees.mockResolvedValue({ items: [] });
  api.transactions.list.mockResolvedValue({
    items: [],
    page: 1,
    limit: 50,
    total: 0,
  });
  api.accounts.list.mockResolvedValue({
    items: [USD_CHECKING, USD_CARD, BRL_SAVINGS],
  });
  api.categories.list.mockResolvedValue({ items: [] });
});

describe('TransactionTable', () => {
  it('renders signed amounts in the transaction currency with their tone', () => {
    const wrapper = mount(TransactionTable, {
      props: {
        items: [
          makeItem({ id: 'income', kind: 'income', amount: 12345 }),
          makeItem({ id: 'expense', kind: 'expense', amount: 5000 }),
        ],
        baseCurrency: 'USD',
      },
    });

    const amounts = wrapper.findAll('.amount');
    expect(amounts[0].text()).toBe('+$123.45');
    expect(amounts[0].classes()).toContain('amount-income');
    expect(amounts[1].text()).toBe('-$50.00');
    expect(amounts[1].classes()).toContain('amount-expense');
  });

  it('renders both legs of a cross-currency transfer', () => {
    const wrapper = mount(TransactionTable, {
      props: {
        items: [
          makeItem({
            kind: 'transfer',
            amount: 10000,
            currency: 'USD',
            toAmount: 54000,
            toCurrency: 'BRL',
            toAccountName: BRL_SAVINGS.name,
          }),
        ],
        baseCurrency: 'USD',
      },
    });

    const amount = wrapper.get('.amount');
    expect(amount.text()).toContain('-$100.00');
    expect(amount.text()).toContain('R$540.00');
    expect(amount.classes()).toContain('amount-transfer');
  });

  it('renders one amount for a same-currency transfer', () => {
    const wrapper = mount(TransactionTable, {
      props: {
        items: [
          makeItem({
            kind: 'transfer',
            amount: 10000,
            toAmount: 10000,
            toCurrency: 'USD',
            toAccountName: USD_CARD.name,
          }),
        ],
        baseCurrency: 'USD',
      },
    });

    const amount = wrapper.get('.amount');
    expect(amount.text()).toBe('-$100.00');
    expect(wrapper.get('a[data-edit-transaction]').attributes('href')).toBe(
      '#/transactions/tx-1/edit',
    );
  });
});

describe('TransactionFilters', () => {
  it('emits the chosen account', async () => {
    const wrapper = mount(TransactionFilters, {
      props: { filters: {}, accounts: [USD_CHECKING], categories: [] },
    });

    await selectByLabel(wrapper, 'Account').setValue(USD_CHECKING.id);

    expect(wrapper.emitted('change')).toEqual([
      [{ accountId: USD_CHECKING.id }],
    ]);
  });

  it('emits the selected date preset', async () => {
    const wrapper = mount(TransactionFilters, {
      props: { filters: { preset: 'all' }, accounts: [], categories: [] },
    });

    await selectByLabel(wrapper, 'Date range').setValue('this-month');

    expect(wrapper.emitted('change')).toEqual([[{ preset: 'this-month' }]]);
  });
});

describe('TransactionDrawer', () => {
  const accountsByType = {
    checking: [USD_CHECKING],
    credit: [USD_CARD],
    savings: [BRL_SAVINGS],
  };

  it('hides the destination amount for same-currency accounts', async () => {
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories: [],
        prefill: {
          kind: 'transfer',
          accountId: USD_CHECKING.id,
          toAccountId: USD_CARD.id,
        },
      },
    });
    await flushPromises();

    expect(wrapper.find('[data-field="toAccountId"]').exists()).toBe(true);
    expect(wrapper.find('[data-field="toAmount"]').exists()).toBe(false);
  });

  it('shows the destination amount in the destination currency', async () => {
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories: [],
        prefill: {
          kind: 'transfer',
          accountId: USD_CHECKING.id,
          toAccountId: BRL_SAVINGS.id,
        },
      },
    });
    await flushPromises();

    const destination = wrapper.get('[data-field="toAmount"]');
    expect(destination.exists()).toBe(true);
    expect(destination.text()).toContain('R$');
  });

  it('clears the destination amount when the destination switches currency', async () => {
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories: [],
        prefill: {
          kind: 'transfer',
          accountId: USD_CHECKING.id,
          toAccountId: USD_CARD.id,
        },
      },
    });
    await flushPromises();

    await wrapper.get('[data-field="amount"] input').setValue('100.00');
    await flushPromises();
    expect(wrapper.find('[data-field="toAmount"]').exists()).toBe(false);

    await selectByLabel(wrapper, 'Destination account').setValue(
      BRL_SAVINGS.id,
    );
    await flushPromises();

    const destination = wrapper.get('[data-field="toAmount"]');
    expect(destination.get('input').element.value).toBe('');

    const save = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Save transaction'));
    await save.trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-field="toAmount"]').text()).toContain(
      'Enter the destination amount.',
    );
    expect(api.transactions.create).not.toHaveBeenCalled();
  });

  it('prefills both legs when the source shares the destination currency', async () => {
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories: [],
        prefill: {
          kind: 'transfer',
          accountId: USD_CHECKING.id,
          toAccountId: USD_CARD.id,
          toAmount: '7500',
        },
      },
    });
    await flushPromises();

    expect(wrapper.get('[data-field="amount"] input').element.value).toBe(
      '75.00',
    );
    expect(wrapper.find('[data-field="toAmount"]').exists()).toBe(false);
  });

  it('prefills only the destination leg when the currencies differ', async () => {
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories: [],
        prefill: {
          kind: 'transfer',
          accountId: USD_CHECKING.id,
          toAccountId: BRL_SAVINGS.id,
          toAmount: '54000',
        },
      },
    });
    await flushPromises();

    expect(wrapper.get('[data-field="amount"] input').element.value).toBe('');
    expect(wrapper.get('[data-field="toAmount"] input').element.value).toBe(
      '540.00',
    );
  });

  it('keeps the stored destination amount when editing a cross-currency transfer', async () => {
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        transaction: makeItem({
          kind: 'transfer',
          accountId: USD_CHECKING.id,
          toAccountId: BRL_SAVINGS.id,
          amount: 10000,
          toAmount: 54000,
          toCurrency: 'BRL',
        }),
        accountsByType,
        categories: [],
      },
    });
    await flushPromises();

    expect(wrapper.get('[data-field="amount"] input').element.value).toBe(
      '100.00',
    );
    expect(wrapper.get('[data-field="toAmount"] input').element.value).toBe(
      '540.00',
    );
  });

  it('renders API validation details under their field', async () => {
    api.transactions.create.mockRejectedValue(
      new ApiError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Transaction is not valid.',
        details: [{ field: 'payee', message: 'Payee is too long.' }],
      }),
    );

    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories: [],
        prefill: { accountId: USD_CHECKING.id },
      },
    });
    await flushPromises();

    const save = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Save transaction'));
    await save.trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-field="payee"]').text()).toContain(
      'Payee is too long.',
    );
    expect(api.transactions.create).toHaveBeenCalledTimes(1);
  });
});

describe('TransactionsView', () => {
  it('writes a filter change to the route query', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/transactions',
          name: 'transactions',
          component: TransactionsView,
        },
        {
          path: '/transactions/new',
          name: 'transaction-new',
          component: TransactionsView,
        },
        {
          path: '/transactions/:id/edit',
          name: 'transaction-edit',
          component: TransactionsView,
        },
      ],
    });
    await router.push('/transactions');
    await router.isReady();

    const wrapper = mount(TransactionsView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    await selectByLabel(wrapper, 'Account').setValue(USD_CHECKING.id);
    await flushPromises();

    expect(router.currentRoute.value.query.accountId).toBe(USD_CHECKING.id);
  });

  async function mountAt(path) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/transactions',
          name: 'transactions',
          component: TransactionsView,
        },
        {
          path: '/transactions/new',
          name: 'transaction-new',
          component: TransactionsView,
        },
        {
          path: '/transactions/:id/edit',
          name: 'transaction-edit',
          component: TransactionsView,
        },
      ],
    });
    await router.push(path);
    await router.isReady();

    const wrapper = mount(TransactionsView, {
      global: { plugins: [router] },
    });
    await flushPromises();
    return { wrapper, router };
  }

  it('prefills the destination account and amount from the route', async () => {
    const { wrapper } = await mountAt(
      `/transactions/new?kind=transfer&toAccountId=${USD_CARD.id}&toAmount=60000`,
    );

    const prefill = wrapper.findComponent(TransactionDrawer).props('prefill');
    expect(prefill.kind).toBe('transfer');
    expect(prefill.toAccountId).toBe(USD_CARD.id);
    expect(prefill.toAmount).toBe('60000');
  });

  it('does not treat the date range end as a destination account', async () => {
    const { wrapper } = await mountAt('/transactions?to=2026-12-31');

    const prefill = wrapper.findComponent(TransactionDrawer).props('prefill');
    expect(prefill.toAccountId).toBe('');
    expect(wrapper.findComponent(TransactionFilters).props('filters').to).toBe(
      '2026-12-31',
    );
  });

  it('drops the drawer prefill keys when returning to the list', async () => {
    const { wrapper, router } = await mountAt(
      `/transactions/new?kind=transfer&accountId=${USD_CHECKING.id}` +
        `&toAccountId=${USD_CARD.id}&toAmount=60000`,
    );

    wrapper.findComponent(TransactionDrawer).vm.$emit('close');
    await flushPromises();

    expect(router.currentRoute.value.path).toBe('/transactions');
    expect(router.currentRoute.value.query.accountId).toBeUndefined();
    expect(router.currentRoute.value.query.toAccountId).toBeUndefined();
    expect(router.currentRoute.value.query.toAmount).toBeUndefined();
  });
});

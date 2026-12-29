import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  categorization: {
    suggest: vi.fn(),
    saveRule: vi.fn(),
    removeRule: vi.fn(),
  },
  reference: { previewTransactionFx: vi.fn() },
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
  settings: { get: vi.fn(), update: vi.fn() },
  export: { transactionsCsv: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { ApiError } from '../../src/api/client.js';
import { resetToastState, toastState } from '../../src/composables/useToast.js';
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
  api.categorization.suggest.mockResolvedValue({
    categoryId: null,
    source: null,
    rule: null,
  });
  api.categorization.saveRule.mockResolvedValue({
    id: 'rule-1',
    payee: 'Corner Market',
    kind: 'expense',
    categoryId: 'category-food',
  });
  api.categorization.removeRule.mockResolvedValue(undefined);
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
  api.export.transactionsCsv.mockResolvedValue({
    fileName: 'transactions.csv',
    content: 'date,amount\n',
  });
});

afterEach(() => {
  delete window.gold;
  resetToastState();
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
  const categories = [
    { id: 'category-food', name: 'Food', kind: 'expense', archived: false },
    { id: 'category-home', name: 'Home', kind: 'expense', archived: false },
    { id: 'category-income', name: 'Salary', kind: 'income', archived: false },
  ];

  async function advanceSuggestion() {
    await vi.advanceTimersByTimeAsync(150);
    await flushPromises();
  }

  function deferred() {
    let resolve;
    const promise = new Promise((accept) => {
      resolve = accept;
    });
    return { promise, resolve };
  }

  it('validates split amounts and converts a split back to one category', async () => {
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories,
        transaction: makeItem({
          categoryId: null,
          amount: 5000,
          categoryAllocations: [
            { categoryId: 'category-food', amount: 3000 },
            { categoryId: 'category-home', amount: 1000 },
          ],
        }),
      },
    });
    await wrapper.get('[data-form="transaction"]').trigger('submit');
    expect(api.transactions.update).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('positive amounts');
    await wrapper.get('input[type="checkbox"]').setValue(false);
    await wrapper.get('[data-form="transaction"]').trigger('submit');
    await flushPromises();
    expect(api.transactions.update).toHaveBeenCalledWith(
      'tx-1',
      expect.objectContaining({
        categoryId: 'category-food',
        categoryAllocations: null,
      }),
    );
    wrapper.unmount();
  });

  it('previews and saves an explicit exchange rate in the selected direction', async () => {
    vi.useFakeTimers();
    api.reference.previewTransactionFx.mockResolvedValue({
      convertedMinor: 2500,
      rate: {
        from: 'BRL',
        to: 'USD',
        value: '0.25',
        source: 'override',
        observations: [],
      },
    });
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories,
        transaction: makeItem({
          accountId: BRL_SAVINGS.id,
          currency: 'BRL',
          amount: 10000,
          categoryId: 'category-food',
        }),
      },
    });
    await wrapper
      .get('[aria-label="Use an explicit exchange rate"]')
      .trigger('click');
    await selectByLabel(wrapper, 'Rate (1 BRL in USD)').setValue('0.25');
    await vi.advanceTimersByTimeAsync(200);
    await flushPromises();
    expect(api.reference.previewTransactionFx).toHaveBeenCalledWith({
      from: 'BRL',
      to: 'USD',
      date: '2026-12-10',
      amountMinor: 10000,
      rate: '0.25',
    });
    expect(wrapper.get('[data-transaction-fx-preview]').text()).toContain(
      'override',
    );
    await wrapper.get('[data-form="transaction"]').trigger('submit');
    await flushPromises();
    expect(api.transactions.update).toHaveBeenCalledWith(
      'tx-1',
      expect.objectContaining({
        fxOverride: { from: 'BRL', to: 'USD', rate: '0.25' },
      }),
    );
    wrapper.unmount();
  });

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

  it('suggests and preselects a category for a typed payee', async () => {
    vi.useFakeTimers();
    api.categorization.suggest.mockResolvedValue({
      categoryId: 'category-food',
      source: 'history',
      rule: null,
    });
    const wrapper = mount(TransactionDrawer, {
      props: { open: true, accountsByType, categories },
    });
    await selectByLabel(wrapper, 'Payee').setValue('Corner Market');
    await advanceSuggestion();

    expect(api.categorization.suggest).toHaveBeenCalledWith(
      'Corner Market',
      'expense',
    );
    expect(selectByLabel(wrapper, 'Category').element.value).toBe('Food');
    vi.useRealTimers();
  });

  it('does not replace a stored category when opening the drawer', async () => {
    vi.useFakeTimers();
    api.categorization.suggest.mockResolvedValue({
      categoryId: 'category-food',
      source: 'history',
      rule: null,
    });
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories,
        transaction: makeItem({
          categoryId: 'category-home',
          payee: 'Corner Market',
        }),
      },
    });
    await advanceSuggestion();

    expect(selectByLabel(wrapper, 'Category').element.value).toBe('Home');
    vi.useRealTimers();
  });

  it('does not replace a manually changed category with a later suggestion', async () => {
    vi.useFakeTimers();
    const result = deferred();
    api.categorization.suggest.mockReturnValue(result.promise);
    const wrapper = mount(TransactionDrawer, {
      props: { open: true, accountsByType, categories },
    });
    await selectByLabel(wrapper, 'Payee').setValue('Corner Market');
    await advanceSuggestion();
    await selectByLabel(wrapper, 'Category').trigger('focus');
    await wrapper
      .findAll('[role=option]')
      .find((option) => option.text() === 'Home')
      .trigger('click');
    result.resolve({
      categoryId: 'category-food',
      source: 'history',
      rule: null,
    });
    await flushPromises();

    expect(selectByLabel(wrapper, 'Category').element.value).toBe('Home');
    vi.useRealTimers();
  });

  it('ignores a suggestion response for an earlier payee', async () => {
    vi.useFakeTimers();
    const first = deferred();
    const second = deferred();
    api.categorization.suggest
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const wrapper = mount(TransactionDrawer, {
      props: { open: true, accountsByType, categories },
    });
    await selectByLabel(wrapper, 'Payee').setValue('First Payee');
    await advanceSuggestion();
    await selectByLabel(wrapper, 'Payee').setValue('Second Payee');
    await advanceSuggestion();
    second.resolve({
      categoryId: 'category-home',
      source: 'history',
      rule: null,
    });
    await flushPromises();
    first.resolve({
      categoryId: 'category-food',
      source: 'history',
      rule: null,
    });
    await flushPromises();

    expect(selectByLabel(wrapper, 'Category').element.value).toBe('Home');
    vi.useRealTimers();
  });

  it('creates and removes a payee category rule from the pin toggle', async () => {
    vi.useFakeTimers();
    const rule = {
      id: 'rule-1',
      payee: 'Corner Market',
      kind: 'expense',
      categoryId: 'category-food',
    };
    api.categorization.saveRule.mockResolvedValue(rule);
    api.categorization.suggest.mockResolvedValue({
      categoryId: 'category-food',
      source: 'rule',
      rule: null,
    });
    const wrapper = mount(TransactionDrawer, {
      props: {
        open: true,
        accountsByType,
        categories,
        prefill: { payee: 'Corner Market' },
      },
    });
    await advanceSuggestion();
    const toggle = () => wrapper.get('[role="switch"]');
    expect(toggle().attributes('aria-label')).toBe(
      'Always use this category for Corner Market',
    );
    await toggle().trigger('click');
    await flushPromises();

    expect(api.categorization.saveRule).toHaveBeenCalledWith({
      payee: 'Corner Market',
      kind: 'expense',
      categoryId: 'category-food',
    });
    expect(toggle().attributes('aria-checked')).toBe('true');
    await toggle().trigger('click');
    await flushPromises();

    expect(api.categorization.removeRule).toHaveBeenCalledWith('rule-1');
    expect(toggle().attributes('aria-checked')).toBe('false');
    vi.useRealTimers();
  });
});

describe('TransactionsView', () => {
  it('exports all active filters and saves the returned CSV', async () => {
    const saveFile = vi.fn().mockResolvedValue({ canceled: false });
    window.gold = { saveFile };
    const { wrapper } = await mountAt(
      '/transactions?q=market&accountId=account-usd&categoryId=food' +
        '&kind=expense&status=cleared&tag=monthly&min=10&max=50' +
        '&from=2026-12-01&to=2026-12-31',
    );

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Export CSV'));
    await exportButton.trigger('click');
    await flushPromises();

    expect(api.export.transactionsCsv).toHaveBeenCalledWith({
      q: 'market',
      accountId: 'account-usd',
      categoryId: 'food',
      kind: 'expense',
      status: 'cleared',
      tag: 'monthly',
      min: '10',
      max: '50',
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(saveFile).toHaveBeenCalledWith({
      defaultName: 'transactions.csv',
      content: 'date,amount\n',
    });
    expect(toastState.toasts.at(-1)).toMatchObject({
      type: 'success',
      message: 'Transactions exported.',
    });
  });

  it('does not show a toast when the CSV save dialog is canceled', async () => {
    window.gold = {
      saveFile: vi.fn().mockResolvedValue({ canceled: true }),
    };
    const { wrapper } = await mountAt('/transactions');

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Export CSV'));
    await exportButton.trigger('click');
    await flushPromises();

    expect(toastState.toasts).toHaveLength(0);
  });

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

  it('aborts stale requests and keeps the newest filtered result', async () => {
    let finishOld;
    api.transactions.list.mockReset();
    api.transactions.list
      .mockImplementationOnce(
        () => new Promise((resolve) => (finishOld = resolve)),
      )
      .mockResolvedValueOnce({
        items: [makeItem({ payee: 'New result' })],
        total: 1,
      });
    const { wrapper, router } = await mountAt('/transactions?q=old');
    const oldSignal = api.transactions.list.mock.calls[0][1].signal;
    await router.push('/transactions?q=new');
    await flushPromises();
    expect(oldSignal.aborted).toBe(true);
    finishOld({ items: [makeItem({ payee: 'Old result' })], total: 1 });
    await flushPromises();
    expect(wrapper.text()).toContain('New result');
    expect(wrapper.text()).not.toContain('Old result');
    wrapper.unmount();
  });

  it('keeps the previous list when refreshing the same query fails', async () => {
    api.transactions.list.mockResolvedValueOnce({
      items: [makeItem()],
      total: 1,
    });
    const { wrapper, router } = await mountAt('/transactions');
    api.transactions.list.mockRejectedValueOnce(new Error('private details'));
    await router.push('/transactions/new');
    await flushPromises();
    expect(wrapper.text()).toContain('Corner Market');
    expect(wrapper.get('[data-resource-error]').text()).toContain(
      'Could not refresh transactions',
    );
    expect(wrapper.text()).not.toContain('private details');
    wrapper.unmount();
  });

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

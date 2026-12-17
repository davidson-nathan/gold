import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const api = vi.hoisted(() => ({
  accounts: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    archive: vi.fn(),
  },
  categories: { list: vi.fn() },
  transactions: {
    list: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
  dashboard: { get: vi.fn() },
  settings: { get: vi.fn(), update: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { ApiError } from '../../src/api/client.js';
import { useAppStore } from '../../src/stores/app.js';
import AccountFormModal from '../../src/components/accounts/AccountFormModal.vue';
import AccountsSummary from '../../src/components/accounts/AccountsSummary.vue';
import AccountsView from '../../src/views/AccountsView.vue';

function makeAccount(overrides = {}) {
  return {
    id: 'account-1',
    name: 'Everyday Checking',
    type: 'checking',
    currency: 'USD',
    archived: false,
    note: null,
    balance: 123400,
    balanceBase: 123400,
    owed: 0,
    owedBase: 0,
    available: 0,
    availableBase: 0,
    utilization: 0,
    cash: 0,
    cashBase: 0,
    holdingsValue: 0,
    holdingsValueBase: 0,
    references: { transactions: 0, recurring: 0, holdings: 0, goals: 0 },
    ...overrides,
  };
}

const DASHBOARD = {
  asOf: '2026-12-16',
  currency: 'USD',
  netWorth: 150000,
  assets: 200000,
  liabilities: 50000,
  byCurrency: {
    USD: { assets: 120000, liabilities: 20000, netWorth: 100000 },
    BRL: { assets: 432000, liabilities: 162000, netWorth: 270000 },
  },
};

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
  api.accounts.list.mockResolvedValue({ items: [] });
  api.accounts.get.mockResolvedValue(makeAccount());
  api.accounts.create.mockResolvedValue(makeAccount());
  api.accounts.update.mockResolvedValue(makeAccount());
  api.categories.list.mockResolvedValue({ items: [] });
  api.transactions.list.mockResolvedValue({ items: [], total: 0 });
  api.dashboard.get.mockResolvedValue(DASHBOARD);
});

describe('AccountsView', () => {
  it('groups accounts by type with native balances', async () => {
    api.accounts.list.mockResolvedValue({
      items: [
        makeAccount(),
        makeAccount({
          id: 'account-brl',
          name: 'Reserva',
          type: 'savings',
          currency: 'BRL',
          balance: 54000,
          balanceBase: 100000,
        }),
      ],
    });

    const wrapper = mount(AccountsView);
    await flushPromises();

    const text = wrapper.text();
    expect(text).toContain('Cash and bank');
    expect(text).toContain('$1,234.00');
    expect(text).toContain('R$540.00');
  });

  it('shows a base-currency equivalent only for a non-base account', async () => {
    api.accounts.list.mockResolvedValue({
      items: [
        makeAccount(),
        makeAccount({
          id: 'account-brl',
          name: 'Reserva',
          type: 'savings',
          currency: 'BRL',
          balance: 54000,
          balanceBase: 100000,
        }),
      ],
    });

    const wrapper = mount(AccountsView);
    await flushPromises();

    const values = wrapper.findAll('[data-base-value]');
    expect(values).toHaveLength(1);
    expect(values[0].text()).toBe('$1,000.00');
  });

  it('disables Delete and names the blocker when references are non-zero', async () => {
    api.accounts.list.mockResolvedValue({
      items: [
        makeAccount({
          references: { transactions: 2, recurring: 0, holdings: 0, goals: 0 },
        }),
      ],
    });

    const wrapper = mount(AccountsView);
    await flushPromises();

    await wrapper.get('button[aria-label="Account actions"]').trigger('click');
    const deleteItem = wrapper
      .findAll('[role="menuitem"]')
      .find((item) => item.text().startsWith('Delete'));

    expect(deleteItem.text()).toBe('Delete (2 transactions)');
    expect(deleteItem.attributes('disabled')).toBeDefined();
  });
});

describe('AccountsSummary', () => {
  it('renders net worth with the currency label and the byCurrency line', async () => {
    const wrapper = mount(AccountsSummary);
    await flushPromises();

    const netWorth = wrapper.get('[data-summary="net-worth"]');
    expect(netWorth.text()).toContain('USD');
    expect(netWorth.text()).toContain('$1,500.00');

    const byCurrency = wrapper.get('.summary-by-currency');
    expect(byCurrency.text()).toContain('USD');
    expect(byCurrency.text()).toContain('BRL');
    expect(byCurrency.text()).toContain('R$2,700.00');
  });

  it('degrades without figures when the dashboard request rejects', async () => {
    api.dashboard.get.mockRejectedValue(
      new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Not found.' }),
    );

    const wrapper = mount(AccountsSummary);
    await flushPromises();

    const netWorth = wrapper.get('[data-summary="net-worth"]');
    expect(netWorth.text()).toContain('USD');
    expect(netWorth.text()).not.toContain('$');
    expect(wrapper.find('.summary-by-currency').exists()).toBe(false);
  });
});

describe('AccountFormModal', () => {
  it('shows the credit fields only for credit accounts', async () => {
    const credit = mount(AccountFormModal, {
      props: {
        open: true,
        baseCurrency: 'USD',
        account: makeAccount({
          type: 'credit',
          creditLimit: 900000,
          statementDay: 5,
          dueDay: 25,
          minPaymentRate: 0.02,
          minPaymentFloor: 2500,
        }),
      },
    });
    await flushPromises();
    expect(credit.text()).toContain('Credit limit');
    expect(credit.text()).toContain('Statement day');
    expect(credit.text()).toContain('Due day');
    expect(credit.text()).toContain('Minimum payment rate (%)');
    expect(credit.text()).toContain('Minimum payment floor');

    const checking = mount(AccountFormModal, {
      props: { open: true, baseCurrency: 'USD', account: makeAccount() },
    });
    await flushPromises();
    expect(checking.text()).not.toContain('Credit limit');
    expect(checking.text()).not.toContain('Statement day');
  });

  it('disables the currency with a hint when the account is referenced', async () => {
    const wrapper = mount(AccountFormModal, {
      props: {
        open: true,
        baseCurrency: 'USD',
        account: makeAccount({
          references: { transactions: 1, recurring: 0, holdings: 0, goals: 0 },
        }),
      },
    });
    await flushPromises();

    const currency = selectByLabel(wrapper, 'Currency');
    expect(currency.attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain(
      'Currency is locked while the account is referenced.',
    );
  });

  it('renders a 409 on a guarded currency change as an inline message', async () => {
    api.accounts.update.mockRejectedValue(
      new ApiError({
        status: 409,
        code: 'IN_USE',
        message: 'The account currency cannot change while it is referenced.',
      }),
    );

    const wrapper = mount(AccountFormModal, {
      props: { open: true, baseCurrency: 'USD', account: makeAccount() },
    });
    await flushPromises();

    await selectByLabel(wrapper, 'Currency').setValue('BRL');
    const save = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save account');
    await save.trigger('click');
    await flushPromises();

    expect(api.accounts.update).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain(
      'The account currency cannot change while it is referenced.',
    );
  });
});

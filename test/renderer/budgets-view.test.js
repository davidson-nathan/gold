import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  budgets: {
    list: vi.fn(),
    replace: vi.fn(),
    copyPrevious: vi.fn(),
    move: vi.fn(),
  },
  categories: { list: vi.fn() },
  accounts: { list: vi.fn() },
  forecast: { whatIf: vi.fn() },
  export: { budgetsCsv: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import {
  resetToastState,
  resolveConfirm,
  toastState,
} from '../../src/composables/useToast.js';
import { useAppStore } from '../../src/stores/app.js';
import BudgetsView from '../../src/views/BudgetsView.vue';

const CATEGORIES = [
  {
    id: 'cat-1',
    name: 'Dining',
    group: 'Living',
    kind: 'expense',
    color: '#d9534f',
    icon: 'utensils',
  },
  {
    id: 'cat-2',
    name: 'Groceries',
    group: 'Living',
    kind: 'expense',
    color: '#1f9d6a',
    icon: 'shopping-cart',
  },
];

function makeItem(overrides = {}) {
  return {
    id: 'budget-1',
    month: '2026-12',
    scopeType: 'category',
    scopeId: 'cat-1',
    amount: 20000,
    currency: 'USD',
    scopeName: 'Dining',
    spent: 8000,
    remaining: 12000,
    progress: 0.4,
    pace: 0.8,
    status: 'ok',
    dailyRemaining: 1000,
    previousSpent: 7000,
    amountBase: 20000,
    spentBase: 8000,
    remainingBase: 12000,
    ...overrides,
  };
}

function makeResponse(overrides = {}) {
  return {
    month: '2026-12',
    currency: 'USD',
    items: [makeItem()],
    unbudgeted: [],
    ...overrides,
  };
}

async function mountView(path = '/budgets?month=2026-12') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/budgets', name: 'budgets', component: BudgetsView }],
  });
  await router.push(path);
  await router.isReady();

  const wrapper = mount(BudgetsView, {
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
  api.categories.list.mockResolvedValue({ items: CATEGORIES });
  api.accounts.list.mockResolvedValue({ items: [] });
  api.budgets.list.mockResolvedValue(makeResponse());
  api.budgets.replace.mockResolvedValue(makeResponse());
  api.budgets.copyPrevious.mockResolvedValue(makeResponse());
  api.budgets.move.mockResolvedValue(makeResponse());
  api.forecast.whatIf.mockResolvedValue({
    before: { currency: 'USD', liquid: { projected: 30000 } },
    after: { currency: 'USD', liquid: { projected: 25000 } },
  });
  api.export.budgetsCsv.mockResolvedValue({
    fileName: 'budgets.csv',
    content: 'month,amount\n',
  });
  window.gold = {
    saveFile: vi.fn().mockResolvedValue({ canceled: false }),
  };
});

afterEach(() => {
  delete window.gold;
  resetToastState();
});

describe('BudgetsView', () => {
  it('exports the budgets CSV through the save bridge', async () => {
    const { wrapper } = await mountView();

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Export CSV'));
    await exportButton.trigger('click');
    await flushPromises();

    expect(api.export.budgetsCsv).toHaveBeenCalledWith();
    expect(window.gold.saveFile).toHaveBeenCalledWith({
      defaultName: 'budgets.csv',
      content: 'month,amount\n',
    });
  });

  it('sums the base fields into the summary cards', async () => {
    api.budgets.list.mockResolvedValue(
      makeResponse({
        items: [
          makeItem({
            id: 'budget-usd',
            amountBase: 20000,
            spentBase: 8000,
            remainingBase: 12000,
          }),
          makeItem({
            id: 'budget-brl',
            scopeId: 'cat-2',
            scopeName: 'Groceries',
            currency: 'BRL',
            amountBase: 10000,
            spentBase: 2000,
            remainingBase: 8000,
          }),
        ],
      }),
    );

    const { wrapper } = await mountView();

    expect(wrapper.get('[data-summary="total-budget"]').text()).toContain(
      '$300.00',
    );
    expect(wrapper.get('[data-summary="spent"]').text()).toContain('$100.00');
    expect(wrapper.get('[data-summary="remaining"]').text()).toContain(
      '$200.00',
    );
  });

  it('groups rows as Total, Groups and Categories with native amounts', async () => {
    api.budgets.list.mockResolvedValue(
      makeResponse({
        items: [
          makeItem({
            id: 'budget-total',
            scopeType: 'total',
            scopeId: null,
            scopeName: 'Total',
            spent: 15000,
          }),
          makeItem({
            id: 'budget-group',
            scopeType: 'group',
            scopeId: 'Living',
            scopeName: 'Living',
            currency: 'BRL',
            amount: 54000,
            spent: 54000,
            remaining: 0,
            amountBase: 10000,
            spentBase: 10000,
            remainingBase: 0,
          }),
          makeItem({
            id: 'budget-category',
            scopeType: 'category',
            scopeId: 'cat-1',
            scopeName: 'Dining',
            spent: 4000,
          }),
        ],
      }),
    );

    const { wrapper } = await mountView();

    expect(wrapper.get('[data-budget-section="total"]').text()).toContain(
      'Total',
    );
    expect(wrapper.get('[data-budget-section="group"]').text()).toContain(
      'Groups',
    );
    expect(wrapper.get('[data-budget-section="category"]').text()).toContain(
      'Categories',
    );
    expect(wrapper.text()).toContain('R$540.00');

    const bases = wrapper.findAll('[data-base-value]');
    expect(bases).toHaveLength(1);
    expect(bases[0].text()).toBe('$100.00');
  });

  it('follows the status of each budget with the badge tone', async () => {
    api.budgets.list.mockResolvedValue(
      makeResponse({
        items: [
          makeItem({ id: 'budget-ok', scopeName: 'Ok scope', status: 'ok' }),
          makeItem({
            id: 'budget-warning',
            scopeName: 'Warning scope',
            status: 'warning',
          }),
          makeItem({
            id: 'budget-over',
            scopeName: 'Over scope',
            status: 'over',
          }),
        ],
      }),
    );

    const { wrapper } = await mountView();

    expect(wrapper.findAll('.badge-success')).toHaveLength(1);
    expect(wrapper.findAll('.badge-warning')).toHaveLength(1);
    expect(wrapper.findAll('.badge-danger')).toHaveLength(1);
    expect(wrapper.text()).toContain('Ok');
    expect(wrapper.text()).toContain('Warning');
    expect(wrapper.text()).toContain('Over');
  });

  it('saves the whole month set when an inline limit changes', async () => {
    const { wrapper } = await mountView();

    const input = wrapper.get('input[aria-label="Limit for Dining"]');
    await input.setValue('250.00');
    await input.trigger('keydown.enter');
    await flushPromises();

    expect(api.budgets.replace).toHaveBeenCalledWith('2026-12', {
      items: [
        {
          scopeType: 'category',
          scopeId: 'cat-1',
          amount: 25000,
          currency: 'USD',
        },
      ],
    });
  });

  it('confirms before copying the previous month and toasts the result', async () => {
    const { wrapper } = await mountView();

    const copy = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Copy previous month'));
    await copy.trigger('click');
    await flushPromises();
    expect(api.budgets.copyPrevious).not.toHaveBeenCalled();

    resolveConfirm(true);
    await flushPromises();

    expect(api.budgets.copyPrevious).toHaveBeenCalledWith('2026-12');
    expect(
      toastState.toasts.some((entry) =>
        entry.message.includes('Budgets copied'),
      ),
    ).toBe(true);
  });

  it('opens the editor prefilled from the unbudgeted Add shortcut', async () => {
    api.budgets.list.mockResolvedValue(
      makeResponse({
        items: [],
        unbudgeted: [
          {
            categoryId: 'cat-2',
            name: 'Groceries',
            group: 'Living',
            color: '#1f9d6a',
            icon: 'shopping-cart',
            currency: 'USD',
            spent: 5000,
          },
        ],
      }),
    );

    const { wrapper } = await mountView();

    await wrapper
      .get('button[aria-label="Add budget for Groceries"]')
      .trigger('click');
    await flushPromises();

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(selectByLabel(wrapper, 'Category').element.value).toBe('cat-2');
  });

  it('moves money from a row to a selected budget', async () => {
    api.budgets.list.mockResolvedValue(
      makeResponse({
        items: [
          makeItem(),
          makeItem({
            id: 'budget-2',
            scopeId: 'cat-2',
            scopeName: 'Groceries',
            amount: 30000,
          }),
        ],
      }),
    );
    const { wrapper } = await mountView();

    await wrapper
      .get('button[aria-label="Move money from Dining"]')
      .trigger('click');
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

    await selectByLabel(wrapper, 'Destination').setValue(
      JSON.stringify({ scopeType: 'category', scopeId: 'cat-2' }),
    );
    await wrapper.get('input[aria-label="Amount"]').setValue('25.00');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Move money')
      .trigger('click');
    await flushPromises();

    expect(api.budgets.move).toHaveBeenCalledWith('2026-12', {
      from: { scopeType: 'category', scopeId: 'cat-1' },
      to: { scopeType: 'category', scopeId: 'cat-2' },
      amount: 2500,
    });
  });

  it('keeps the move dialog open and shows a server validation error', async () => {
    api.budgets.list.mockResolvedValue(
      makeResponse({
        items: [
          makeItem(),
          makeItem({
            id: 'budget-2',
            scopeId: 'cat-2',
            scopeName: 'Groceries',
          }),
        ],
      }),
    );
    api.budgets.move.mockRejectedValue(
      Object.assign(
        new Error('The amount must be less than the source limit.'),
        {
          status: 400,
        },
      ),
    );
    const { wrapper } = await mountView();

    await wrapper
      .get('button[aria-label="Move money from Dining"]')
      .trigger('click');
    await selectByLabel(wrapper, 'Destination').setValue(
      JSON.stringify({ scopeType: 'category', scopeId: 'cat-2' }),
    );
    await wrapper.get('input[aria-label="Amount"]').setValue('25.00');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Move money')
      .trigger('click');
    await flushPromises();

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(wrapper.find('[role="alert"]').text()).toContain(
      'The amount must be less than the source limit.',
    );
  });

  it('closes the move dialog and reloads the budget list after success', async () => {
    api.budgets.list.mockResolvedValue(
      makeResponse({
        items: [
          makeItem(),
          makeItem({
            id: 'budget-2',
            scopeId: 'cat-2',
            scopeName: 'Groceries',
          }),
        ],
      }),
    );
    const { wrapper } = await mountView();
    const initialListCalls = api.budgets.list.mock.calls.length;

    await wrapper
      .get('button[aria-label="Move money from Dining"]')
      .trigger('click');
    await selectByLabel(wrapper, 'Destination').setValue(
      JSON.stringify({ scopeType: 'category', scopeId: 'cat-2' }),
    );
    await wrapper.get('input[aria-label="Amount"]').setValue('25.00');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Move money')
      .trigger('click');
    await flushPromises();

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(api.budgets.list.mock.calls.length).toBeGreaterThan(
      initialListCalls,
    );
  });

  it('offers the first budget from the empty state', async () => {
    api.budgets.list.mockResolvedValue(makeResponse({ items: [] }));

    const { wrapper } = await mountView();

    expect(wrapper.text()).toContain('No budgets yet');
    expect(wrapper.text()).toContain('Add first budget');
  });

  it('submits a what-if expense for the shown month and shows the result', async () => {
    api.accounts.list.mockResolvedValue({
      items: [
        {
          id: 'account-checking',
          name: 'Checking',
          currency: 'USD',
          type: 'checking',
        },
      ],
    });
    const { wrapper } = await mountView();

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'What if')
      .trigger('click');
    await selectByLabel(wrapper, 'Account').setValue('account-checking');
    await selectByLabel(wrapper, 'Expense category').trigger('focus');
    await wrapper
      .findAll('[role=option]')
      .find((option) => option.text() === 'Dining')
      .trigger('click');
    await wrapper.get('input[aria-label="Amount"]').setValue('50.00');
    await wrapper.get('input[type="date"]').setValue('2026-12-18');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Calculate')
      .trigger('click');
    await flushPromises();

    expect(api.forecast.whatIf).toHaveBeenCalledTimes(1);
    expect(api.forecast.whatIf).toHaveBeenCalledWith(
      {
        amount: 5000,
        currency: 'USD',
        accountId: 'account-checking',
        categoryId: 'cat-1',
        date: '2026-12-18',
      },
      '2026-12',
    );
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('$300.00');
    expect(wrapper.text()).toContain('$250.00');
  });
});

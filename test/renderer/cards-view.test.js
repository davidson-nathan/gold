import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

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
  credit: { cards: vi.fn(), statements: vi.fn() },
  transactions: { list: vi.fn() },
  settings: { get: vi.fn(), update: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { useAppStore } from '../../src/stores/app.js';
import { useReferenceStore } from '../../src/stores/reference.js';
import CreditCardPanel from '../../src/components/cards/CreditCardPanel.vue';
import StatementTable from '../../src/components/cards/StatementTable.vue';
import UtilizationGauge from '../../src/components/cards/UtilizationGauge.vue';
import CardsView from '../../src/views/CardsView.vue';

function makeCard(overrides = {}) {
  return {
    id: 'card-usd',
    name: 'Gold Rewards',
    currency: 'USD',
    limit: 500000,
    owed: 100000,
    available: 400000,
    utilization: 0.2,
    lastStatementDate: '2026-11-05',
    nextStatementDate: '2026-12-05',
    nextDueDate: '2026-11-25',
    daysUntilDue: 5,
    statementBalance: 80000,
    minPayment: 2500,
    remainingStatementBalance: 60000,
    currentCharges: 20000,
    ...overrides,
  };
}

function makeAccount(card) {
  return {
    id: card.id,
    name: card.name,
    type: 'credit',
    currency: card.currency,
    archived: false,
    creditLimit: card.limit,
    statementDay: 5,
    dueDay: 25,
    minPaymentRate: 0.02,
    minPaymentFloor: 2500,
    references: { transactions: 0, recurring: 0, holdings: 0, goals: 0 },
  };
}

const STATEMENT = {
  startDate: '2026-11-06',
  endDate: '2026-12-05',
  openingBalance: 10000,
  charges: 5000,
  payments: 2000,
  closingBalance: 13000,
  items: [
    {
      id: 'tx-1',
      date: '2026-11-10',
      kind: 'expense',
      amount: 5000,
      currency: 'USD',
      accountId: 'card-usd',
      toAccountId: null,
      toAmount: null,
      toCurrency: null,
      categoryId: 'cat-1',
      payee: 'Corner Market',
    },
    {
      id: 'tx-2',
      date: '2026-11-20',
      kind: 'transfer',
      amount: 2000,
      currency: 'USD',
      accountId: 'account-1',
      toAccountId: 'card-usd',
      toAmount: 2000,
      toCurrency: 'USD',
      categoryId: null,
      payee: 'Card payment',
    },
  ],
};

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/cards', name: 'cards', component: CardsView },
      {
        path: '/accounts',
        name: 'accounts',
        component: { template: '<div />' },
      },
      {
        path: '/accounts/:id',
        name: 'account-detail',
        component: { template: '<div />' },
      },
      {
        path: '/transactions/new',
        name: 'transaction-new',
        component: { template: '<div />' },
      },
    ],
  });
}

async function mountView() {
  const router = makeRouter();
  await router.push('/cards');
  await router.isReady();
  const wrapper = mount(CardsView, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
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
  const cards = [makeCard()];
  api.accounts.list.mockResolvedValue({ items: cards.map(makeAccount) });
  api.categories.list.mockResolvedValue({ items: [] });
  api.credit.cards.mockResolvedValue({ items: cards });
  api.credit.statements.mockResolvedValue({ items: [] });
});

describe('UtilizationGauge', () => {
  it('colors the fill by utilization band', () => {
    const bands = [
      [0.2, 'gauge-fill-income'],
      [0.5, 'gauge-fill-warning'],
      [0.8, 'gauge-fill-expense'],
    ];

    for (const [value, expected] of bands) {
      const wrapper = mount(UtilizationGauge, { props: { value } });
      const meter = wrapper.get('[role="meter"]');
      expect(meter.attributes('aria-valuenow')).toBe(
        String(Math.round(value * 100)),
      );
      expect(wrapper.get('.gauge-fill').classes()).toContain(expected);
    }
  });
});

describe('CreditCardPanel', () => {
  it('disables Record payment at zero remaining balance', async () => {
    const zero = mount(CreditCardPanel, {
      props: { card: makeCard({ remainingStatementBalance: 0 }) },
    });
    const disabled = zero
      .findAll('button')
      .find((button) => button.text().includes('Record payment'));
    expect(disabled.attributes('disabled')).toBeDefined();
    await disabled.trigger('click');
    expect(zero.emitted('payment')).toBeUndefined();

    const open = mount(CreditCardPanel, { props: { card: makeCard() } });
    const enabled = open
      .findAll('button')
      .find((button) => button.text().includes('Record payment'));
    expect(enabled.attributes('disabled')).toBeUndefined();
    await enabled.trigger('click');
    expect(open.emitted('payment')).toHaveLength(1);
  });
});

describe('StatementTable', () => {
  it('renders the periods and items of the selected card', async () => {
    const reference = useReferenceStore();
    reference.$patch({
      categories: [{ id: 'cat-1', name: 'Groceries', kind: 'expense' }],
    });

    const wrapper = mount(StatementTable, {
      props: {
        cards: [makeCard()],
        selectedCardId: 'card-usd',
        periods: 3,
        currency: 'USD',
        statements: [STATEMENT],
      },
    });
    await flushPromises();

    const text = wrapper.text();
    expect(text).toContain('Opening balance');
    expect(text).toContain('$100.00');
    expect(text).toContain('Corner Market');
    expect(text).toContain('Groceries');
    expect(text).toContain('-$50.00');
    expect(text).toContain('+$20.00');
  });
});

describe('CardsView', () => {
  it('renders one panel per card with native amounts', async () => {
    api.credit.cards.mockResolvedValue({
      items: [
        makeCard(),
        makeCard({
          id: 'card-brl',
          name: 'Reserva',
          currency: 'BRL',
          limit: 100000,
          owed: 25000,
          available: 75000,
          utilization: 0.25,
        }),
      ],
    });

    const { wrapper } = await mountView();
    const panels = wrapper.findAll('[data-card-panel]');

    expect(panels).toHaveLength(2);
    expect(panels[0].text()).toContain('$5,000.00');
    expect(panels[1].text()).toContain('R$1,000.00');
  });

  it('opens the prefilled transfer route for a payment', async () => {
    const { wrapper, router } = await mountView();
    const button = wrapper
      .findAll('button')
      .find((item) => item.text().includes('Record payment'));

    await button.trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.path).toBe('/transactions/new');
    expect(router.currentRoute.value.query).toEqual({
      kind: 'transfer',
      toAccountId: 'card-usd',
      toAmount: '60000',
    });
    expect(router.currentRoute.value.query.amount).toBeUndefined();
  });

  it('prefers a same-currency non-card account as the payment source', async () => {
    api.accounts.list.mockResolvedValue({
      items: [
        makeAccount(makeCard()),
        {
          id: 'account-usd',
          name: 'Everyday Checking',
          type: 'checking',
          currency: 'USD',
          archived: false,
        },
      ],
    });

    const { wrapper, router } = await mountView();
    const button = wrapper
      .findAll('button')
      .find((item) => item.text().includes('Record payment'));

    await button.trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.query).toEqual({
      kind: 'transfer',
      accountId: 'account-usd',
      toAccountId: 'card-usd',
      toAmount: '60000',
    });
  });

  it('links the empty state to the accounts view', async () => {
    api.credit.cards.mockResolvedValue({ items: [] });

    const { wrapper } = await mountView();
    const link = wrapper.get('a[href="#/accounts"]');

    expect(link.text()).toContain('Go to accounts');
  });
});

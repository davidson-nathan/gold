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
  installments: { list: vi.fn() },
  credit: {
    cards: vi.fn(),
    statements: vi.fn(),
    reduction: vi.fn(),
    reductionPlan: vi.fn(),
    saveReductionPlan: vi.fn(),
  },
  transactions: { list: vi.fn() },
  budgets: { list: vi.fn(), replace: vi.fn() },
  goals: {
    list: vi.fn(),
    contributions: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  debtGoals: { list: vi.fn() },
  recurring: { list: vi.fn(), update: vi.fn() },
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
  api.budgets.list.mockResolvedValue({ items: [] });
  api.goals.list.mockResolvedValue({ items: [] });
  api.debtGoals.list.mockResolvedValue({ items: [] });
  api.goals.contributions.mockResolvedValue({ items: [] });
  api.recurring.list.mockResolvedValue({ items: [] });
  api.installments.list.mockResolvedValue({ items: [] });
  api.credit.cards.mockResolvedValue({ items: cards });
  api.credit.statements.mockResolvedValue({ items: [] });
  api.credit.reduction.mockResolvedValue({
    month: '2026-12',
    today: '2026-12-19',
    isPastMonth: false,
    cards: [
      {
        cardId: 'card-usd',
        name: 'Gold Rewards',
        currency: 'USD',
        issuerLimitMinor: 500000,
        utilization: 0.2,
        currentBalanceMinor: 100000,
        balanceAsOf: '2026-12-19',
        statementBalanceMinor: 80000,
        minimumPaymentMinor: 2500,
        statementDate: '2026-12-05',
        dueDate: '2026-12-25',
        grossPurchasesMinor: 12000,
        otherDebtIncreasesMinor: 1000,
        combinedUsageMinor: 13000,
        refundsMinor: 500,
        paymentsMinor: 2000,
        targetMinor: null,
        remainingMinor: null,
        reductionNeededMinor: null,
        status: 'none',
        plan: null,
        schedule: [
          {
            month: '2026-12',
            targetMinor: null,
            actualMinor: null,
            projectedUsageMinor: 13000,
          },
        ],
        commitments: {
          clearedActualMinor: 13000,
          pendingMinor: 1000,
          scheduledMinor: 500,
          projectedMinor: 14500,
          items: [],
        },
        recurringCharges: [],
        categoryBreakdown: [],
        largestDiscretionary: [],
      },
    ],
    totals: {
      byCurrency: [
        {
          currency: 'USD',
          targetMinor: 0,
          combinedUsageMinor: 13000,
          remainingMinor: 0,
          paymentsMinor: 2000,
          balanceMinor: 100000,
        },
      ],
    },
  });
  api.credit.reductionPlan.mockResolvedValue({
    cardId: 'card-usd',
    currency: 'USD',
    versions: [],
  });
  api.credit.saveReductionPlan.mockResolvedValue({
    effectiveMonth: '2026-12',
    startMonth: '2026-12',
    startTargetMinor: 10000,
    zeroMonth: '2027-02',
    updatedAt: 'now',
  });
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
  it('renders category charges, discretionary purchases, and recurring links', async () => {
    api.credit.reduction.mockResolvedValue({
      month: '2026-12',
      cards: [
        {
          cardId: 'card-usd',
          name: 'Gold Rewards',
          currency: 'USD',
          utilization: 0.2,
          currentBalanceMinor: 100000,
          balanceAsOf: '2026-12-19',
          statementDate: '2026-12-05',
          dueDate: '2026-12-25',
          minimumPaymentMinor: 2500,
          combinedUsageMinor: 20000,
          commitments: { projectedMinor: 24000 },
          categoryBreakdown: [
            { categoryId: 'food', name: 'Food', amountMinor: 5000 },
          ],
          largestDiscretionary: [
            {
              transactionId: 'tx-1',
              payee: 'Bookshop',
              categoryName: 'Shopping',
              amountMinor: 3200,
            },
          ],
          recurringCharges: [
            {
              recurringId: 'rule-1',
              name: 'Music',
              date: '2026-12-10',
              amountMinor: 1000,
            },
          ],
          schedule: [],
        },
      ],
      totals: { byCurrency: [] },
    });
    const { wrapper } = await mountView();
    await wrapper.get('.card-select').trigger('click');
    expect(wrapper.text()).toContain('Food');
    expect(wrapper.text()).toContain('Bookshop');
    expect(wrapper.get('a[href="/transactions/tx-1/edit"]').text()).toContain(
      'View transaction',
    );
    expect(wrapper.text()).toContain('Music');
    expect(wrapper.get('a[href="/recurring?edit=rule-1"]').text()).toContain(
      'Edit recurring rule',
    );
    expect(wrapper.text()).toContain('not only this card');
  });

  it('keeps what-if previews read-only and describes moving a charge to a bank', async () => {
    api.recurring.list.mockResolvedValue({
      items: [{ id: 'rule-1', name: 'Music', amount: 1000, currency: 'USD' }],
    });
    const { wrapper } = await mountView();
    const change = wrapper.get('.what-if select');
    await change.setValue('move');
    const subscription = wrapper.findAll('.what-if select')[1];
    await subscription.setValue('rule-1');
    await wrapper.get('.what-if button').trigger('click');
    expect(wrapper.text()).toContain('Projected card usage');
    expect(wrapper.text()).toContain('Total spending change');
    expect(wrapper.text()).toContain('No decrease');
    expect(api.budgets.replace).not.toHaveBeenCalled();
    expect(api.recurring.update).not.toHaveBeenCalled();
    expect(api.credit.saveReductionPlan).not.toHaveBeenCalled();
  });

  it('shows payoff estimates, goal links, schedule and payment links', async () => {
    const account = makeAccount(makeCard());
    api.accounts.list.mockResolvedValue({ items: [{ ...account, apr: 18 }] });
    api.debtGoals.list.mockResolvedValue({
      items: [
        {
          id: 'goal-1',
          name: 'Clear card',
          accountId: 'card-usd',
          account: { name: 'Clear card' },
          minimumPayment: 2500,
          plannedPayment: 5000,
          estimatedPayoffMonth: 8,
          currency: 'USD',
          contributions: [
            { date: '2026-12-10', amount: 5000, currency: 'USD' },
          ],
        },
      ],
    });
    api.goals.contributions.mockResolvedValue({
      items: [{ date: '2026-12-10', amount: 5000, currency: 'USD' }],
    });
    const { wrapper, router } = await mountView();
    expect(wrapper.text()).toContain('Estimated payoff: 8 months');
    expect(wrapper.text()).toContain('Planned payment estimate');
    expect(wrapper.get('a[href="/goals?tab=debt&focus=goal-1"]').exists()).toBe(
      true,
    );
    expect(wrapper.get('a[href="#monthly-schedule"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Record card payment');
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Record card payment'))
      .trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/transactions/new');
  });

  it('shows missing terms and goal setup when payoff inputs are absent', async () => {
    const { wrapper } = await mountView();
    expect(wrapper.text()).toContain('Missing terms');
    expect(wrapper.get('a[href="/goals?tab=debt"]').text()).toContain(
      'Set up a debt payoff goal',
    );
  });
  it('loads the selected month and renders comparison and schedule with no-target state', async () => {
    const { wrapper } = await mountView();
    expect(api.credit.reduction).toHaveBeenCalledWith(
      expect.stringMatching(/^\d{4}-\d{2}$/),
    );
    expect(wrapper.text()).toContain('Card comparison');
    expect(wrapper.text()).toContain('Gold Rewards');
    expect(wrapper.text()).toContain('No target');
    expect(wrapper.text()).toContain('Monthly schedule');
    expect(wrapper.text()).toContain('USD totals');
  });

  it('saves a plan using the expected API body and refreshes monthly data', async () => {
    const { wrapper } = await mountView();
    const fields = wrapper.findAll('.plan-fields input');
    await fields[0].setValue('100');
    await fields[1].setValue('2026-12');
    await fields[2].setValue('2027-02');
    await fields[3].setValue('2026-12');
    const save = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Create plan version'));
    await save.trigger('click');
    await flushPromises();
    expect(api.credit.saveReductionPlan).toHaveBeenCalledWith('card-usd', {
      effectiveMonth: '2026-12',
      startMonth: '2026-12',
      startTargetMinor: 10000,
      zeroMonth: '2027-02',
    });
    expect(api.credit.reduction).toHaveBeenCalledTimes(4);
  });

  it('keeps USD and BRL totals in separate labeled groups', async () => {
    api.credit.reduction.mockResolvedValue({
      cards: [],
      totals: {
        byCurrency: [
          {
            currency: 'USD',
            combinedUsageMinor: 100,
            paymentsMinor: 0,
            balanceMinor: 100,
          },
          {
            currency: 'BRL',
            combinedUsageMinor: 200,
            paymentsMinor: 0,
            balanceMinor: 200,
          },
        ],
      },
    });
    const { wrapper } = await mountView();
    expect(wrapper.text()).toContain('USD totals');
    expect(wrapper.text()).toContain('BRL totals');
  });

  it('renders a reduction error state', async () => {
    api.credit.reduction.mockRejectedValue(new Error('Reduction unavailable'));
    const { wrapper } = await mountView();
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Reduction unavailable',
    );
  });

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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  debtGoals: {
    list: vi.fn().mockResolvedValue({ items: [] }),
    review: vi.fn().mockResolvedValue({ items: [] }),
  },
  plan: {
    updateSettings: vi.fn().mockResolvedValue({}),
    settings: vi.fn().mockResolvedValue({
      id: 'plan-settings',
      debtStrategy: 'highest-interest',
      cashBuffer: { amount: 0, currency: 'USD' },
      plannedSavings: 0,
      plannedExtraDebt: 0,
      fundingAccountIds: [],
      goalPriority: [],
    }),
    previewWith: vi.fn().mockResolvedValue({
      month: '2026-06',
      asOf: '2026-06-15',
      currency: 'USD',
      currencies: [],
      goals: [],
      debts: [],
      warnings: [],
      buffer: 0,
      available: 0,
      availableToSave: 0,
      shortfall: 0,
      extraDebt: 0,
      savings: 0,
      unallocated: 0,
    }),
  },
  goals: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    contributions: vi.fn(),
    addContribution: vi.fn(),
    addWithdrawal: vi.fn(),
    removeContribution: vi.fn(),
    roundUp: vi.fn(),
    applyRoundUp: vi.fn(),
  },
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
  export: { goalsCsv: vi.fn(), contributionsCsv: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { resetToastState, toastState } from '../../src/composables/useToast.js';
import { useAppStore } from '../../src/stores/app.js';
import ContributionDrawer from '../../src/components/goals/ContributionDrawer.vue';
import GoalCard from '../../src/components/goals/GoalCard.vue';
import GoalFormModal from '../../src/components/goals/GoalFormModal.vue';
import GoalsView from '../../src/views/GoalsView.vue';

function makeGoal(overrides = {}) {
  return {
    id: 'goal-1',
    name: 'Emergency fund',
    targetAmount: 100000,
    currency: 'USD',
    targetDate: '2027-06-30',
    linkedAccountId: null,
    color: '#c9951b',
    icon: 'piggy-bank',
    archived: false,
    saved: 40000,
    progress: 0.4,
    remaining: 60000,
    monthsLeft: 6,
    requiredMonthly: 10000,
    requiredWeekly: null,
    predictedDate: null,
    challengeStatus: null,
    status: 'on-track',
    targetBase: 100000,
    savedBase: 40000,
    remainingBase: 60000,
    ...overrides,
  };
}

const ACCOUNTS = [
  { id: 'usd-account', name: 'USD Checking', currency: 'USD' },
  { id: 'brl-account', name: 'Reserva', currency: 'BRL' },
];
const mountedViews = [];

function selectByLabel(wrapper, label) {
  const labelElement = wrapper
    .findAll('label')
    .find((element) => element.text() === label);
  expect(labelElement, label).toBeTruthy();
  return wrapper.find(`#${labelElement.attributes('for')}`);
}

async function mountView(path = '/goals') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/goals', name: 'goals', component: GoalsView }],
  });
  await router.push(path);
  await router.isReady();

  const wrapper = mount(GoalsView, {
    attachTo: document.body,
    global: { plugins: [router] },
  });
  mountedViews.push(wrapper);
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
  api.goals.list.mockResolvedValue({ items: [] });
  api.goals.contributions.mockResolvedValue({ items: [] });
  api.goals.roundUp.mockResolvedValue({
    amount: 105,
    currency: 'USD',
    transactionCount: 3,
    since: null,
  });
  api.goals.create.mockResolvedValue(makeGoal());
  api.goals.update.mockResolvedValue(makeGoal());
  api.accounts.list.mockResolvedValue({ items: ACCOUNTS });
  api.categories.list.mockResolvedValue({ items: [] });
  api.export.goalsCsv.mockResolvedValue({
    fileName: 'goals.csv',
    content: 'name,target\n',
  });
  api.export.contributionsCsv.mockResolvedValue({
    fileName: 'contributions.csv',
    content: 'date,amount\n',
  });
  window.gold = {
    saveFile: vi.fn().mockResolvedValue({ canceled: false }),
  };
});

afterEach(() => {
  for (const wrapper of mountedViews.splice(0)) wrapper.unmount();
  delete window.gold;
  resetToastState();
});

describe('GoalCard', () => {
  it('shows saved of target and the status badge', () => {
    const wrapper = mount(GoalCard, {
      props: { goal: makeGoal(), baseCurrency: 'USD' },
    });

    expect(wrapper.text()).toContain('$400.00');
    expect(wrapper.text()).toContain('of $1,000.00');
    expect(wrapper.get('.badge').text()).toBe('On track');
    expect(
      wrapper.get('[data-goal-id="goal-1"]').attributes('data-status'),
    ).toBe('on-track');
  });

  it('shows weekly requirement, estimated completion and challenge progress', () => {
    const wrapper = mount(GoalCard, {
      props: {
        goal: makeGoal({
          requiredWeekly: 2500,
          predictedDate: '2026-08-07',
          challengeStatus: {
            period: 4,
            periodsTotal: 52,
            dueAmount: 400,
            contributed: 0,
            met: false,
          },
        }),
      },
    });

    expect(wrapper.text()).toContain('Required weekly');
    expect(wrapper.text()).toContain('$25.00');
    expect(wrapper.text()).toContain('Estimated completion');
    expect(wrapper.text()).toContain('estimate');
    expect(wrapper.text()).toContain('Period 4 of 52');
    expect(wrapper.text()).toContain('$4.00 due');
    expect(wrapper.text()).toContain('Not met');
  });

  it('shows a base equivalent only for a non-base goal', () => {
    const brl = mount(GoalCard, {
      props: {
        goal: makeGoal({
          id: 'goal-brl',
          currency: 'BRL',
          saved: 54000,
          targetAmount: 540000,
          savedBase: 10000,
          targetBase: 100000,
          remainingBase: 90000,
        }),
        baseCurrency: 'USD',
      },
    });
    expect(brl.findAll('[data-base-value]')).toHaveLength(1);
    expect(brl.get('[data-base-value]').text()).toBe('$100.00');

    const usd = mount(GoalCard, {
      props: { goal: makeGoal(), baseCurrency: 'USD' },
    });
    expect(usd.find('[data-base-value]').exists()).toBe(false);
  });
});

describe('GoalFormModal', () => {
  it('filters the linked account options to the goal currency', () => {
    const wrapper = mount(GoalFormModal, {
      props: {
        open: true,
        baseCurrency: 'USD',
        accounts: ACCOUNTS,
        goal: makeGoal({ currency: 'BRL', linkedAccountId: null }),
      },
    });

    const select = selectByLabel(wrapper, 'Linked account');
    const values = [...select.element.options].map((option) => option.value);
    expect(values).toContain('brl-account');
    expect(values).not.toContain('usd-account');
  });

  it.each(['create', 'update'])(
    'submits round-ups and challenge fields on %s',
    async (operation) => {
      const goal =
        operation === 'update'
          ? makeGoal({
              roundUpStep: 100,
              roundUpAccountId: 'usd-account',
              challenge: {
                kind: 'fixed-weekly',
                startDate: '2026-06-01',
                amount: 2500,
              },
            })
          : null;
      const wrapper = mount(GoalFormModal, {
        props: {
          open: true,
          goal,
          baseCurrency: 'USD',
          accounts: ACCOUNTS,
        },
      });

      if (operation === 'create') {
        await selectByLabel(wrapper, 'Name').setValue('New goal');
        await wrapper
          .get('input[aria-label="Target amount"]')
          .setValue('1000.00');
        await selectByLabel(wrapper, 'Round-up account').setValue(
          'usd-account',
        );
        await selectByLabel(wrapper, 'Challenge type').setValue('fixed-weekly');
        await selectByLabel(wrapper, 'Challenge start date').setValue(
          '2026-06-01',
        );
        await wrapper.get('input[aria-label="Round-up step"]').setValue('1.00');
        await wrapper
          .get('input[aria-label="Weekly challenge amount"]')
          .setValue('25.00');
      }

      await wrapper.get('form[data-form="goal"]').trigger('submit');
      await flushPromises();
      const request =
        operation === 'create' ? api.goals.create : api.goals.update;
      const body = request.mock.calls[0][operation === 'create' ? 0 : 1];
      expect(body.roundUpStep).toBe(100);
      expect(body.roundUpAccountId).toBe('usd-account');
      expect(body.challenge).toEqual({
        kind: 'fixed-weekly',
        startDate: '2026-06-01',
        amount: 2500,
      });
    },
  );

  it('requires a round-up account when a step is set', async () => {
    const wrapper = mount(GoalFormModal, {
      props: { open: true, accounts: ACCOUNTS },
    });
    await selectByLabel(wrapper, 'Name').setValue('New goal');
    await wrapper.get('input[aria-label="Round-up step"]').setValue('1.00');
    await wrapper.get('form[data-form="goal"]').trigger('submit');
    await flushPromises();

    expect(wrapper.text()).toContain('Choose an account for round-ups.');
    expect(api.goals.create).not.toHaveBeenCalled();
  });

  it('clears a round-up account that does not match the changed currency', async () => {
    const wrapper = mount(GoalFormModal, {
      props: {
        open: true,
        goal: makeGoal({
          roundUpStep: 100,
          roundUpAccountId: 'usd-account',
        }),
        accounts: ACCOUNTS,
      },
    });

    await selectByLabel(wrapper, 'Currency').setValue('BRL');
    expect(selectByLabel(wrapper, 'Round-up account').element.value).toBe('');
  });

  it('keeps template amounts empty while prefilling editable template names', async () => {
    const wrapper = mount(GoalFormModal, {
      props: { open: true, accounts: ACCOUNTS, baseCurrency: 'USD' },
    });
    await selectByLabel(wrapper, 'Template').setValue('emergency');
    expect(selectByLabel(wrapper, 'Name').element.value).toBe('Emergency fund');
    expect(wrapper.get('input[aria-label="Target amount"]').element.value).toBe(
      '',
    );
    await selectByLabel(wrapper, 'Template').setValue('custom');
    expect(selectByLabel(wrapper, 'Name').element.value).toBe('');
    expect(wrapper.get('input[aria-label="Target amount"]').element.value).toBe(
      '',
    );
  });
});

describe('ContributionDrawer', () => {
  it('shows the source amount field only for a different-currency account', async () => {
    const wrapper = mount(ContributionDrawer, {
      props: { open: true, goal: makeGoal(), accounts: ACCOUNTS },
    });
    await flushPromises();

    expect(wrapper.text()).not.toContain('Source amount');

    await selectByLabel(wrapper, 'Transfer from account').setValue(
      'brl-account',
    );
    await flushPromises();
    expect(wrapper.text()).toContain('Source amount (BRL)');

    await selectByLabel(wrapper, 'Transfer from account').setValue(
      'usd-account',
    );
    await flushPromises();
    expect(wrapper.text()).not.toContain('Source amount');
  });

  it('loads and applies a pending round-up', async () => {
    const wrapper = mount(ContributionDrawer, {
      props: {
        open: true,
        goal: makeGoal({ roundUpStep: 100, roundUpAccountId: 'usd-account' }),
        accounts: ACCOUNTS,
      },
    });
    await flushPromises();

    expect(api.goals.roundUp).toHaveBeenCalledTimes(1);
    expect(api.goals.roundUp).toHaveBeenCalledWith('goal-1');
    expect(wrapper.text()).toContain('$1.05');
    const applyButton = wrapper
      .findAll('button')
      .find((element) => element.text().includes('Apply round-ups'));
    await applyButton.trigger('click');
    await flushPromises();
    expect(api.goals.applyRoundUp).toHaveBeenCalledWith('goal-1', {});
  });

  it('disables apply when the pending round-up is zero', async () => {
    api.goals.roundUp.mockResolvedValue({
      amount: 0,
      currency: 'USD',
      transactionCount: 0,
      since: null,
    });
    const wrapper = mount(ContributionDrawer, {
      props: {
        open: true,
        goal: makeGoal({ roundUpStep: 100 }),
        accounts: ACCOUNTS,
      },
    });
    await flushPromises();

    const button = wrapper
      .findAll('button')
      .find((element) => element.text().includes('Apply round-ups'));
    expect(button.attributes('disabled')).toBeDefined();
    await button.trigger('click');
    expect(api.goals.applyRoundUp).not.toHaveBeenCalled();
  });

  it('does not request round-ups for goals without a round-up step', async () => {
    mount(ContributionDrawer, {
      props: { open: true, goal: makeGoal(), accounts: ACCOUNTS },
    });
    await flushPromises();
    expect(api.goals.roundUp).not.toHaveBeenCalled();
  });

  it('requires review before recording a withdrawal', async () => {
    api.goals.contributions.mockResolvedValue({
      items: [
        {
          id: 'contribution-1',
          goalId: 'goal-1',
          date: '2026-06-01',
          amount: 40000,
          currency: 'USD',
          kind: 'contribution',
        },
      ],
    });
    const wrapper = mount(ContributionDrawer, {
      props: { open: true, goal: makeGoal(), accounts: ACCOUNTS },
    });
    await flushPromises();
    await wrapper.get('button[aria-pressed="false"]').trigger('click');
    await wrapper.get('input[aria-label="Amount"]').setValue('100.00');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('Review withdrawal');
    expect(wrapper.text()).toContain('Saved balance on that date');
    expect(api.goals.addWithdrawal).not.toHaveBeenCalled();
    const confirmButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Confirm withdrawal');
    await confirmButton.trigger('click');
    await flushPromises();
    expect(api.goals.addWithdrawal).toHaveBeenCalledWith(
      'goal-1',
      expect.objectContaining({ amount: 10000 }),
    );
  });
});

describe('GoalsView', () => {
  it('exports the goals CSV through the save bridge', async () => {
    const { wrapper } = await mountView();

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Export CSV'));
    await exportButton.trigger('click');
    await flushPromises();

    expect(api.export.goalsCsv).toHaveBeenCalledWith();
    expect(window.gold.saveFile).toHaveBeenCalledWith({
      defaultName: 'goals.csv',
      content: 'name,target\n',
    });
  });

  it('exports the contributions CSV through the save bridge', async () => {
    const { wrapper } = await mountView();

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Export contributions CSV'));
    await exportButton.trigger('click');
    await flushPromises();

    expect(api.export.contributionsCsv).toHaveBeenCalledWith();
    expect(window.gold.saveFile).toHaveBeenCalledWith({
      defaultName: 'contributions.csv',
      content: 'date,amount\n',
    });
  });

  it('sums the base values of active goals in the summary strip', async () => {
    api.goals.list.mockResolvedValue({
      items: [
        makeGoal({ id: 'goal-a', savedBase: 10000 }),
        makeGoal({ id: 'goal-b', savedBase: 5000 }),
        makeGoal({ id: 'goal-archived', savedBase: 99999, archived: true }),
      ],
    });

    const { wrapper } = await mountView();

    expect(wrapper.get('[data-summary="total-saved"]').text()).toContain(
      '$150.00',
    );
  });

  it('asks for confirmation before deleting a goal and mentions the cascade', async () => {
    api.goals.list.mockResolvedValue({ items: [makeGoal()] });

    const { wrapper } = await mountView();

    await wrapper
      .get('button[aria-label="Actions for Emergency fund"]')
      .trigger('click');
    const deleteItem = wrapper
      .findAll('[role="menuitem"]')
      .find((item) => item.text() === 'Delete');
    await deleteItem.trigger('click');
    await flushPromises();

    expect(api.goals.remove).not.toHaveBeenCalled();
    expect(toastState.confirm).not.toBeNull();
    expect(toastState.confirm.message).toContain('contributions');
    expect(toastState.confirm.message).toContain('transfer transactions');
  });

  it('highlights the goal named by the focus query', async () => {
    api.goals.list.mockResolvedValue({
      items: [makeGoal({ id: 'goal-1' }), makeGoal({ id: 'goal-2' })],
    });

    const { wrapper } = await mountView('/goals?focus=goal-2');

    expect(wrapper.get('[data-goal-id="goal-2"]').classes()).toContain(
      'is-highlighted',
    );
    expect(wrapper.get('[data-goal-id="goal-1"]').classes()).not.toContain(
      'is-highlighted',
    );
  });

  it('navigates tabs with roving keyboard focus and updates the query', async () => {
    const { wrapper, router } = await mountView();
    const savings = wrapper.get('#goals-tab-savings');
    await savings.trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(wrapper.get('#goals-tab-debt').attributes('aria-selected')).toBe(
      'true',
    );
    expect(document.activeElement).toBe(wrapper.get('#goals-tab-debt').element);
    expect(router.currentRoute.value.query.tab).toBe('debt');
    await wrapper.get('#goals-tab-debt').trigger('keydown', { key: 'End' });
    await flushPromises();
    expect(wrapper.get('#goals-tab-plan').attributes('aria-selected')).toBe(
      'true',
    );
    expect(router.currentRoute.value.query.tab).toBe('plan');
  });

  it('loads tabs from deep links and falls back to savings for unknown tabs', async () => {
    const { wrapper } = await mountView('/goals?tab=debt');
    expect(wrapper.get('#goals-tab-debt').attributes('aria-selected')).toBe(
      'true',
    );
    const fallback = await mountView('/goals?tab=unknown');
    expect(
      fallback.wrapper.get('#goals-tab-savings').attributes('aria-selected'),
    ).toBe('true');
  });

  it('previews and saves monthly preferences without recording contributions', async () => {
    const { wrapper } = await mountView('/goals?tab=plan');
    expect(wrapper.text()).toContain('Cash allocation');
    const bufferLabel = wrapper
      .findAll('label')
      .find((label) => label.text() === 'Cash buffer');
    await wrapper.get(`#${bufferLabel.attributes('for')}`).setValue('25.00');
    expect(wrapper.text()).toContain('Preferences changed');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Preview plan')
      .trigger('click');
    await flushPromises();
    expect(api.plan.previewWith).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cashBuffer: { amount: 2500, currency: 'USD' },
      }),
    );
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save preferences')
      .trigger('click');
    await flushPromises();
    expect(api.plan.updateSettings).toHaveBeenCalled();
    expect(api.goals.addContribution).not.toHaveBeenCalled();
  });

  it('marks overdue goals without displaying any future completion date', async () => {
    api.goals.list.mockResolvedValue({
      items: [
        makeGoal({
          overdue: true,
          targetDate: '2026-01-01',
          estimatedCompletionMonth: null,
          predictedDate: '2027-04-01',
          remaining: 60000,
          suggestedMonthly: null,
        }),
      ],
    });
    const { wrapper } = await mountView();
    const card = wrapper.get('[data-goal-id="goal-1"]');
    expect(card.text()).toContain('Overdue');
    expect(card.text()).not.toContain('Estimated completion');
    expect(card.text()).not.toContain('2027');
  });
});

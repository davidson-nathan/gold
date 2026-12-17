import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  goals: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    contributions: vi.fn(),
    addContribution: vi.fn(),
    removeContribution: vi.fn(),
  },
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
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
    global: { plugins: [router] },
  });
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
  api.accounts.list.mockResolvedValue({ items: ACCOUNTS });
  api.categories.list.mockResolvedValue({ items: [] });
});

afterEach(() => {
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
});

describe('GoalsView', () => {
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
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  recurring: {
    calendar: vi.fn(),
  },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { addMonths, daysInMonth, monthOf, today } from '../../src/lib/date.js';
import { useAppStore } from '../../src/stores/app.js';
import CalendarView from '../../src/views/CalendarView.vue';

const shownMonth = monthOf(today());
const dayWithItems = `${shownMonth}-15`;
const occurrences = [
  {
    ruleId: 'income',
    name: 'Salary',
    type: 'income',
    amount: 10000,
    currency: 'USD',
  },
  {
    ruleId: 'rent',
    name: 'Rent',
    type: 'bill',
    amount: 3000,
    currency: 'USD',
  },
  {
    ruleId: 'music',
    name: 'Music',
    type: 'subscription',
    amount: 1000,
    currency: 'USD',
  },
];

function makeCalendar(month = shownMonth) {
  const count = daysInMonth(month);
  return {
    month,
    currency: 'USD',
    days: Array.from({ length: count }, (_, index) => {
      const number = index + 1;
      const date = `${month}-${String(number).padStart(2, '0')}`;
      return {
        date,
        items: date === dayWithItems ? occurrences : [],
        expectedBalance: 200000 + number * 100,
      };
    }),
  };
}

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/calendar', name: 'calendar', component: CalendarView }],
  });
  await router.push('/calendar');
  await router.isReady();
  const wrapper = mount(CalendarView, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  setActivePinia(createPinia());
  const app = useAppStore();
  app.settings = {
    locale: 'en-US',
    currency: 'USD',
    firstDayOfWeek: 0,
  };
  vi.clearAllMocks();
  api.recurring.calendar.mockImplementation(async (month) =>
    makeCalendar(month),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CalendarView', () => {
  it('renders one grid cell for every day of the shown month', async () => {
    const { wrapper } = await mountView();

    expect(wrapper.findAll('[data-calendar-day]')).toHaveLength(
      daysInMonth(shownMonth),
    );
  });

  it('shows the count and net amount for a day with three occurrences', async () => {
    const { wrapper } = await mountView();
    const cell = wrapper.get(`[data-calendar-day="15"]`);

    expect(cell.text()).toContain('3 items');
    expect(cell.text()).toContain('+$60.00');
  });

  it('lists every occurrence with its type and amount when a day is opened', async () => {
    const { wrapper } = await mountView();
    await wrapper.get(`[data-calendar-day="15"]`).trigger('click');

    const drawer = wrapper.get('[role="dialog"]');
    expect(drawer.text()).toContain('Salary');
    expect(drawer.text()).toContain('income');
    expect(drawer.text()).toContain('+$100.00');
    expect(drawer.text()).toContain('Rent');
    expect(drawer.text()).toContain('bill');
    expect(drawer.text()).toContain('-$30.00');
    expect(drawer.text()).toContain('Music');
    expect(drawer.text()).toContain('subscription');
    expect(drawer.text()).toContain('-$10.00');
  });

  it('requests the API month after month navigation', async () => {
    const { wrapper } = await mountView();
    const nextMonth = monthOf(addMonths(`${shownMonth}-01`, 1));
    api.recurring.calendar.mockClear();

    await wrapper.get('button[aria-label="Next month"]').trigger('click');
    await flushPromises();

    expect(api.recurring.calendar).toHaveBeenCalledWith(nextMonth);
  });
});

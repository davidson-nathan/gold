import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  recurring: { reminders: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

vi.mock('../../src/stores/books.js', async () => {
  const { reactive } = await import('vue');
  const state = reactive({ books: [], activeId: null });
  const open = vi.fn();
  const exit = vi.fn();
  const store = {
    get books() {
      return state.books;
    },
    get activeId() {
      return state.activeId;
    },
    get active() {
      return state.books.find((book) => book.id === state.activeId) ?? null;
    },
    open,
    exit,
  };
  return { useBooksStore: () => store, booksMock: { state, open, exit } };
});

vi.mock('../../src/stores/app.js', async () => {
  const { reactive } = await import('vue');
  const state = reactive({ settings: { theme: 'system' } });
  const applyAppearance = vi.fn();
  const store = {
    get settings() {
      return state.settings;
    },
    get theme() {
      return state.settings.theme;
    },
    applyAppearance,
  };
  return { useAppStore: () => store };
});

import AppShell from '../../src/layouts/AppShell.vue';
import { navItems } from '../../src/nav.js';
import { routes } from '../../src/router.js';
import { useAppStore } from '../../src/stores/app.js';
import { booksMock } from '../../src/stores/books.js';

const ENTRIES = [
  { label: 'Alpha', icon: 'house', route: '/alpha' },
  { label: 'Beta', icon: 'wallet', route: '/beta' },
];

const BOOKS = [
  { id: 'book-usd', name: 'Dollars', currencies: ['USD'] },
  { id: 'book-brl', name: 'Reais', currencies: ['BRL'] },
  { id: 'book-mixed', name: 'Mixed', currencies: ['BRL', 'USD'] },
];

const NAV_ORDER = navItems.map((item) => item.route);
const nativeMatchMedia = window.matchMedia;

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/alpha',
        name: 'alpha',
        component: { template: '<div />' },
        meta: { title: 'Alpha page' },
      },
      { path: '/beta', name: 'beta', component: { template: '<div />' } },
      { path: '/books', name: 'books', component: { template: '<div />' } },
      {
        path: '/:pathMatch(.*)*',
        name: 'fallback',
        component: { template: '<div />' },
      },
    ],
  });
}

async function mountShell(path = '/alpha') {
  const router = makeRouter();
  await router.push(path);
  await router.isReady();
  const wrapper = mount(AppShell, {
    global: {
      plugins: [router],
      stubs: {
        RouterView: { template: '<div class="router-view-stub" />' },
      },
    },
  });
  return { wrapper, router };
}

beforeEach(() => {
  navItems.splice(0, navItems.length);
  localStorage.clear();
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const store = useAppStore();
  store.settings.theme = 'system';
  store.applyAppearance.mockClear();

  booksMock.state.books = BOOKS.map((book) => ({ ...book }));
  booksMock.state.activeId = 'book-mixed';
  booksMock.open.mockReset().mockResolvedValue({ id: 'book-brl' });
  booksMock.exit.mockReset().mockResolvedValue(undefined);
  api.recurring.reminders.mockReset().mockResolvedValue({ items: [] });
});

afterEach(() => {
  window.matchMedia = nativeMatchMedia;
});

describe('application router', () => {
  it('redirects the root path to the dashboard', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes,
    });
    await router.push('/');
    await router.isReady();

    expect(router.currentRoute.value.path).toBe('/dashboard');
  });

  it('resolves an unknown path to the not-found view', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes,
    });
    await router.push('/does-not-exist');
    await router.isReady();

    expect(router.currentRoute.value.name).toBe('not-found');
  });
});

describe('sidebar navigation', () => {
  it('lists the views in display order', () => {
    expect(NAV_ORDER).toEqual([
      '/dashboard',
      '/overview',
      '/transactions',
      '/accounts',
      '/cards',
      '/debits',
      '/investments',
      '/budgets',
      '/goals',
      '/income',
      '/calendar',
      '/recurring',
      '/reports',
      '/settings',
    ]);
  });
});

describe('AppShell', () => {
  it('shows the reminder count when reminders are available', async () => {
    api.recurring.reminders.mockResolvedValue({
      items: [
        {
          ruleId: 'rule-1',
          name: 'Rent',
          type: 'bill',
          date: '2026-12-20',
          daysUntil: 1,
          amount: 150000,
          currency: 'USD',
        },
        {
          ruleId: 'rule-2',
          name: 'Internet',
          type: 'subscription',
          date: '2026-12-21',
          daysUntil: 2,
          amount: 5000,
          currency: 'USD',
        },
      ],
    });
    const { wrapper } = await mountShell();
    await flushPromises();

    expect(wrapper.get('.reminders-count').text()).toBe('2');
  });

  it('hides the reminder count when there are no reminders', async () => {
    const { wrapper } = await mountShell();
    await flushPromises();

    expect(wrapper.find('.reminders-count').exists()).toBe(false);
  });

  it('renders cleanly without navigation entries', async () => {
    const { wrapper } = await mountShell();

    expect(wrapper.findAll('nav a')).toHaveLength(0);
    expect(wrapper.find('main').exists()).toBe(true);
  });

  it('renders one hash link per navigation entry', async () => {
    navItems.push(...ENTRIES);
    const { wrapper } = await mountShell();

    const links = wrapper.findAll('nav a');
    expect(links).toHaveLength(ENTRIES.length);
    expect(links.map((link) => link.attributes('href'))).toEqual([
      '#/alpha',
      '#/beta',
    ]);
  });

  it('marks only the active link with aria-current', async () => {
    navItems.push(...ENTRIES);
    const { wrapper } = await mountShell('/alpha');
    const links = wrapper.findAll('nav a');

    expect(links[0].attributes('aria-current')).toBe('page');
    expect(links[1].attributes('aria-current')).toBeUndefined();
  });

  it('shows the route title in the top bar', async () => {
    const { wrapper } = await mountShell('/alpha');

    expect(wrapper.get('.shell-title').text()).toBe('Alpha page');
  });

  it('cycles the theme through the shared appearance handler', async () => {
    const store = useAppStore();
    const { wrapper } = await mountShell();
    const toggle = wrapper.get('button.shell-theme');

    await toggle.trigger('click');
    expect(store.settings.theme).toBe('light');

    await toggle.trigger('click');
    expect(store.settings.theme).toBe('dark');
    expect(store.applyAppearance).toHaveBeenCalledTimes(2);
  });

  it('keeps the collapsed state in localStorage', async () => {
    const first = (await mountShell()).wrapper;
    const toggle = first.get('button.shell-collapse');
    expect(toggle.attributes('aria-expanded')).toBe('true');

    await toggle.trigger('click');
    expect(localStorage.getItem('gold.sidebar.collapsed')).toBe('true');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    first.unmount();

    const second = (await mountShell()).wrapper;
    expect(second.classes()).toContain('shell-rail');
  });

  it('shows the active book name and one currency icon per active currency', async () => {
    const { wrapper } = await mountShell();
    const trigger = wrapper.get('[data-switcher-trigger]');

    expect(trigger.text()).toContain('Mixed');
    expect(
      trigger
        .findAll('[data-currency]')
        .map((icon) => icon.attributes('data-currency')),
    ).toEqual(['BRL', 'USD']);
  });

  it('heads the switcher menu with Books (ledgers) and lists every book', async () => {
    const { wrapper } = await mountShell();

    await wrapper.get('[data-switcher-trigger]').trigger('click');

    expect(wrapper.get('[data-switcher-heading]').text()).toBe(
      'Books (ledgers)',
    );
    expect(
      wrapper
        .findAll('[data-switcher-book]')
        .map((entry) => entry.attributes('data-switcher-book')),
    ).toEqual(['book-usd', 'book-brl', 'book-mixed']);
  });

  it('opens a book chosen in the switcher menu', async () => {
    const { wrapper } = await mountShell();

    await wrapper.get('[data-switcher-trigger]').trigger('click');
    await wrapper.get('[data-switcher-book="book-brl"]').trigger('click');
    await flushPromises();

    expect(booksMock.open).toHaveBeenCalledWith('book-brl');
  });

  it('closes the book and routes to the books screen', async () => {
    const { wrapper, router } = await mountShell();

    await wrapper.get('[data-switcher-trigger]').trigger('click');
    await wrapper.get('[data-switcher-action="close-book"]').trigger('click');
    await flushPromises();

    expect(booksMock.exit).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.path).toBe('/books');
  });

  it('routes to all books without closing the active book', async () => {
    const { wrapper, router } = await mountShell();

    await wrapper.get('[data-switcher-trigger]').trigger('click');
    await wrapper.get('[data-switcher-action="all-books"]').trigger('click');
    await flushPromises();

    expect(booksMock.exit).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe('/books');
  });

  it('collapses to the rail on narrow windows and still expands on request', async () => {
    const listeners = new Set();
    const media = {
      matches: true,
      addEventListener: (type, listener) => listeners.add(listener),
      removeEventListener: (type, listener) => listeners.delete(listener),
    };
    window.matchMedia = vi.fn(() => media);

    const { wrapper } = await mountShell();
    const toggle = wrapper.get('button.shell-collapse');
    expect(wrapper.classes()).toContain('shell-rail');
    expect(toggle.attributes('aria-expanded')).toBe('false');

    await toggle.trigger('click');
    expect(wrapper.classes()).not.toContain('shell-rail');
    expect(wrapper.classes()).toContain('shell-narrow-expanded');
    expect(wrapper.get('.shell-mobile-menu').attributes('aria-expanded')).toBe(
      'true',
    );
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(localStorage.getItem('gold.sidebar.collapsed')).toBeNull();

    await wrapper.get('.shell-nav-backdrop').trigger('click');
    expect(wrapper.classes()).toContain('shell-rail');
    await wrapper.get('.shell-mobile-menu').trigger('click');
    expect(wrapper.classes()).toContain('shell-narrow-expanded');

    media.matches = false;
    for (const listener of listeners) {
      listener({ matches: false });
    }
    await wrapper.vm.$nextTick();
    expect(wrapper.classes()).not.toContain('shell-rail');
    wrapper.unmount();
  });
});

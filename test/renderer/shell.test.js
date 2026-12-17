import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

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

const ENTRIES = [
  { label: 'Alpha', icon: 'house', route: '/alpha' },
  { label: 'Beta', icon: 'wallet', route: '/beta' },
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
      '/transactions',
      '/accounts',
      '/cards',
      '/investments',
      '/budgets',
      '/goals',
      '/income',
      '/recurring',
      '/reports',
      '/settings',
    ]);
  });
});

describe('AppShell', () => {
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
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(localStorage.getItem('gold.sidebar.collapsed')).toBeNull();

    media.matches = false;
    for (const listener of listeners) {
      listener({ matches: false });
    }
    await wrapper.vm.$nextTick();
    expect(wrapper.classes()).not.toContain('shell-rail');
    wrapper.unmount();
  });
});

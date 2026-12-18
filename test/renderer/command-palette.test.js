import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  search: { query: vi.fn() },
  data: { demo: vi.fn() },
  settings: { get: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import CommandPalette from '../../src/components/CommandPalette.vue';
import { resetToastState, toastState } from '../../src/composables/useToast.js';
import { useAppStore } from '../../src/stores/app.js';
import { useBooksStore } from '../../src/stores/books.js';

const ROUTES = [
  { path: '/', redirect: '/dashboard' },
  { path: '/dashboard', name: 'dashboard', component: { template: '<div />' } },
  {
    path: '/transactions',
    name: 'transactions',
    component: { template: '<div />' },
  },
  {
    path: '/transactions/new',
    name: 'transaction-new',
    component: { template: '<div />' },
  },
  {
    path: '/transactions/:id/edit',
    name: 'transaction-edit',
    component: { template: '<div />' },
  },
  {
    path: '/accounts/:id',
    name: 'account-detail',
    component: { template: '<div />' },
  },
  { path: '/goals', name: 'goals', component: { template: '<div />' } },
  {
    path: '/investments',
    name: 'investments',
    component: { template: '<div />' },
  },
  { path: '/recurring', name: 'recurring', component: { template: '<div />' } },
  { path: '/books', name: 'books', component: { template: '<div />' } },
];

const BOOKS = [
  { id: 'book-usd', name: 'Dollars', currencies: ['USD'] },
  { id: 'book-brl', name: 'Reais', currencies: ['BRL'] },
];

const SETTINGS = {
  onboarded: true,
  locale: 'en-US',
  currency: 'USD',
  fxRates: { USD: 1, BRL: 5.4 },
  theme: 'system',
  accent: 'gold',
};

let wrapper = null;

function emptyResponse() {
  return {
    transactions: [],
    accounts: [],
    categories: [],
    recurring: [],
    goals: [],
    holdings: [],
  };
}

function makeTransaction(overrides = {}) {
  return {
    id: 'txn-1',
    date: '2026-06-01',
    kind: 'expense',
    payee: 'Rent',
    note: null,
    amount: -120000,
    currency: 'USD',
    accountId: 'acc-1',
    categoryId: null,
    ...overrides,
  };
}

function makeAccount(overrides = {}) {
  return {
    id: 'acc-1',
    name: 'Checking',
    type: 'checking',
    currency: 'USD',
    ...overrides,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function mountPalette({ onboarded = true } = {}) {
  const pinia = createPinia();
  setActivePinia(pinia);

  const app = useAppStore();
  app.settings = { ...SETTINGS, onboarded };

  const books = useBooksStore();
  books.books = BOOKS.map((book) => ({ ...book }));
  books.activeId = 'book-usd';

  const router = createRouter({
    history: createMemoryHistory(),
    routes: ROUTES,
  });
  await router.push('/dashboard');
  await router.isReady();

  wrapper = mount(CommandPalette, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  });
  return { wrapper, router, app };
}

async function openPalette() {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }),
  );
  await nextTick();
}

function searchInput() {
  return wrapper.get('input[role="combobox"]');
}

function rowByLabel(label) {
  return wrapper
    .findAll('[role="option"]')
    .find((row) => row.get('.palette-row-label').text() === label);
}

async function typeAndSearch(text) {
  await searchInput().setValue(text);
  await new Promise((resolve) => setTimeout(resolve, 180));
  await flushPromises();
}

async function settlePromises() {
  for (let index = 0; index < 4; index += 1) {
    await Promise.resolve();
  }
  await nextTick();
}

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();

  api.search.query.mockResolvedValue(emptyResponse());
  api.data.demo.mockResolvedValue({});
  api.settings.get.mockResolvedValue({ ...SETTINGS, onboarded: true });
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  document.body.innerHTML = '';
  resetToastState();
  vi.useRealTimers();
});

describe('CommandPalette', () => {
  it('opens on Ctrl+K with its root and results container and closes on Esc', async () => {
    await mountPalette();

    expect(wrapper.find('[data-command-palette]').exists()).toBe(false);

    await openPalette();
    expect(wrapper.find('[data-command-palette]').exists()).toBe(true);
    expect(wrapper.find('[data-palette-results]').exists()).toBe(true);

    await searchInput().trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(wrapper.find('[data-command-palette]').exists()).toBe(false);
  });

  it('waits 150 ms before searching and ignores a stale response', async () => {
    await mountPalette();
    await openPalette();
    vi.useFakeTimers();

    const first = deferred();
    const second = deferred();
    api.search.query
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    await searchInput().setValue('rent');
    await vi.advanceTimersByTimeAsync(149);
    expect(api.search.query).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(api.search.query).toHaveBeenCalledWith('rent');

    await searchInput().setValue('renta');
    await vi.advanceTimersByTimeAsync(150);
    expect(api.search.query).toHaveBeenLastCalledWith('renta');

    second.resolve({
      ...emptyResponse(),
      transactions: [makeTransaction({ id: 'second', payee: 'Second result' })],
    });
    await settlePromises();

    first.resolve({
      ...emptyResponse(),
      transactions: [makeTransaction({ id: 'first', payee: 'Stale result' })],
    });
    await settlePromises();

    expect(wrapper.text()).toContain('Second result');
    expect(wrapper.text()).not.toContain('Stale result');
  });

  it('merges static actions with entity results grouped by kind', async () => {
    api.search.query.mockResolvedValue({
      ...emptyResponse(),
      transactions: [makeTransaction()],
      accounts: [makeAccount()],
    });

    await mountPalette();
    await openPalette();
    await typeAndSearch('acc');

    const titles = wrapper
      .findAll('.palette-group-title')
      .map((element) => element.text());
    expect(titles).toEqual(['Actions', 'Transactions', 'Accounts']);
    expect(wrapper.findAll('[role="option"]')).toHaveLength(3);
    expect(wrapper.text()).toContain('Checking');
  });

  it('navigates a transaction to its edit drawer and an account to its detail', async () => {
    const { router } = await mountPalette();

    api.search.query.mockResolvedValue({
      ...emptyResponse(),
      transactions: [makeTransaction({ id: 'txn-9' })],
    });
    await openPalette();
    await typeAndSearch('rent');
    await searchInput().trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/transactions/txn-9/edit');
    expect(wrapper.find('[data-command-palette]').exists()).toBe(false);

    api.search.query.mockResolvedValue({
      ...emptyResponse(),
      accounts: [makeAccount({ id: 'acc-9' })],
    });
    await openPalette();
    await typeAndSearch('check');
    await searchInput().trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/accounts/acc-9');
  });

  it('navigates goals with the focus query and holdings to investments', async () => {
    const { router } = await mountPalette();

    api.search.query.mockResolvedValue({
      ...emptyResponse(),
      goals: [
        { id: 'goal-9', name: 'Trip', targetAmount: 100000, currency: 'USD' },
      ],
    });
    await openPalette();
    await typeAndSearch('trip');
    await searchInput().trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/goals');
    expect(router.currentRoute.value.query.focus).toBe('goal-9');

    api.search.query.mockResolvedValue({
      ...emptyResponse(),
      holdings: [
        {
          id: 'hold-9',
          symbol: 'VTI',
          name: 'Total market',
          accountId: 'acc-1',
          currency: 'USD',
        },
      ],
    });
    await openPalette();
    await typeAndSearch('vti');
    await searchInput().trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/investments');
  });

  it('lists one open action per book and one close action', async () => {
    await mountPalette();
    await openPalette();

    const labels = wrapper
      .findAll('.palette-row-label')
      .map((element) => element.text());
    expect(
      labels.filter((label) => label.startsWith('Open book (ledger):')),
    ).toEqual(['Open book (ledger): Dollars', 'Open book (ledger): Reais']);
    expect(
      labels.filter((label) => label === 'Close book (ledger)'),
    ).toHaveLength(1);
  });

  it('opens a book and closes the book from the palette', async () => {
    const { router } = await mountPalette();
    const books = useBooksStore();
    const open = vi.spyOn(books, 'open').mockResolvedValue({ id: 'book-brl' });
    const exit = vi.spyOn(books, 'exit').mockResolvedValue(undefined);

    await openPalette();
    await rowByLabel('Open book (ledger): Reais').trigger('click');
    await flushPromises();
    expect(open).toHaveBeenCalledWith('book-brl');

    await openPalette();
    await rowByLabel('Close book (ledger)').trigger('click');
    await flushPromises();
    expect(exit).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.path).toBe('/books');
  });

  it('moves the active row with the arrow keys and wraps at both ends', async () => {
    await mountPalette();
    await openPalette();

    const options = () => wrapper.findAll('[role="option"]');
    expect(options()[0].attributes('aria-selected')).toBe('true');

    await searchInput().trigger('keydown', { key: 'ArrowDown' });
    expect(options()[1].attributes('aria-selected')).toBe('true');
    expect(options()[0].attributes('aria-selected')).toBe('false');

    await searchInput().trigger('keydown', { key: 'ArrowUp' });
    await searchInput().trigger('keydown', { key: 'ArrowUp' });
    expect(options()[options().length - 1].attributes('aria-selected')).toBe(
      'true',
    );
  });

  it('offers Load demo data only while not onboarded and reloads the app state', async () => {
    const { app } = await mountPalette({ onboarded: true });
    await openPalette();
    await typeAndSearch('demo');
    expect(wrapper.text()).not.toContain('Load demo data');

    await searchInput().trigger('keydown', { key: 'Escape' });
    await nextTick();

    app.settings.onboarded = false;
    await openPalette();
    await typeAndSearch('demo');
    expect(wrapper.text()).toContain('Load demo data');

    await searchInput().trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(api.data.demo).toHaveBeenCalledTimes(1);
    expect(api.settings.get).toHaveBeenCalledTimes(1);
  });

  it('surfaces a search error as a toast and keeps the palette usable', async () => {
    api.search.query.mockRejectedValue(new Error('Search failed'));

    await mountPalette();
    await openPalette();
    await typeAndSearch('rent');

    expect(toastState.toasts).toHaveLength(1);
    expect(toastState.toasts[0]).toMatchObject({
      type: 'error',
      message: 'Search failed',
    });
    expect(wrapper.find('[data-command-palette]').exists()).toBe(true);
  });
});

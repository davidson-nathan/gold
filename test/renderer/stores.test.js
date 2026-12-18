import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../../src/api/index.js', () => {
  const mockApi = {
    settings: { get: vi.fn(), update: vi.fn() },
    accounts: { list: vi.fn() },
    categories: { list: vi.fn() },
    books: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      open: vi.fn(),
      close: vi.fn(),
      remove: vi.fn(),
    },
    device: { get: vi.fn() },
  };
  return { default: mockApi, api: mockApi };
});

vi.mock('../../src/api/client.js', () => ({
  loadServerInfo: vi.fn(),
  request: vi.fn(),
}));

vi.mock('../../src/router.js', () => ({ default: { push: vi.fn() } }));

import api from '../../src/api/index.js';
import { loadServerInfo, request } from '../../src/api/client.js';
import router from '../../src/router.js';
import { useAppStore } from '../../src/stores/app.js';
import { useBooksStore } from '../../src/stores/books.js';
import { useReferenceStore } from '../../src/stores/reference.js';
import { useMoney } from '../../src/composables/useMoney.js';

const SETTINGS = {
  currency: 'USD',
  fxRates: { USD: 1, BRL: 5.4 },
  locale: 'en-US',
  theme: 'dark',
  accent: 'emerald',
  onboarded: false,
};

const ACCOUNTS = [
  { id: 'acc-1', name: 'Checking', type: 'checking', currency: 'USD' },
  { id: 'acc-2', name: 'Savings', type: 'savings', currency: 'BRL' },
  { id: 'acc-3', name: 'Card', type: 'credit', currency: 'BRL' },
];

const CATEGORIES = [
  { id: 'cat-1', name: 'Salary', kind: 'income' },
  { id: 'cat-2', name: 'Rent', kind: 'expense' },
  { id: 'cat-3', name: 'Groceries', kind: 'expense' },
];

function seedReference() {
  const store = useReferenceStore();
  store.$patch({ accounts: ACCOUNTS, categories: CATEGORIES });
  return store;
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.resetAllMocks();
  window.gold = undefined;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.accent;
});

describe('useAppStore', () => {
  it('stores server information and settings and becomes ready', async () => {
    const info = {
      port: 4321,
      token: 'token',
      version: '0.1.0',
      isPackaged: false,
    };
    loadServerInfo.mockResolvedValue(info);
    api.settings.get.mockResolvedValue(SETTINGS);

    const store = useAppStore();
    await expect(store.init()).resolves.toBe(true);

    expect(store.ready).toBe(true);
    expect(store.serverInfo).toEqual(info);
    expect(store.settings).toEqual(SETTINGS);
    expect(store.error).toBeNull();
  });

  it('stays not ready and exposes the error when initialization fails', async () => {
    const failure = new Error('bridge unavailable');
    loadServerInfo.mockRejectedValue(failure);

    const store = useAppStore();
    await expect(store.init()).resolves.toBe(false);

    expect(store.ready).toBe(false);
    expect(store.error).toBe(failure);
    expect(api.settings.get).not.toHaveBeenCalled();
  });

  it('writes the theme and accent and forwards the theme source', async () => {
    window.gold = { setThemeSource: vi.fn() };
    api.settings.get.mockResolvedValue(SETTINGS);

    const store = useAppStore();
    await store.reloadSettings();
    store.applyAppearance();

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.accent).toBe('emerald');
    expect(window.gold.setThemeSource).toHaveBeenCalledWith('dark');
  });

  it('applies the appearance without a desktop bridge', async () => {
    api.settings.get.mockResolvedValue({ ...SETTINGS, theme: 'light' });

    const store = useAppStore();
    await store.reloadSettings();

    expect(() => store.applyAppearance()).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('sends a partial settings body and replaces the settings', async () => {
    api.settings.get.mockResolvedValue(SETTINGS);
    api.settings.update.mockResolvedValue({ ...SETTINGS, currency: 'BRL' });

    const store = useAppStore();
    await store.reloadSettings();
    await store.updateSettings({ currency: 'BRL' });

    expect(api.settings.update).toHaveBeenCalledWith({ currency: 'BRL' });
    expect(store.settings.currency).toBe('BRL');
    expect(store.settings.locale).toBe('en-US');
  });

  it('computes the base currency and exchange rates from settings', () => {
    const store = useAppStore();
    store.$patch({
      settings: { currency: 'BRL', fxRates: { USD: 1, BRL: 6.1 } },
    });

    expect(store.baseCurrency).toBe('BRL');
    expect(store.fxRates).toEqual({ USD: 1, BRL: 6.1 });
  });

  it('follows the onboarded flag of the settings', () => {
    const store = useAppStore();

    store.$patch({ settings: { onboarded: true } });
    expect(store.onboarded).toBe(true);

    store.$patch({ settings: { onboarded: false } });
    expect(store.onboarded).toBe(false);
  });
});

describe('useReferenceStore', () => {
  it('loads accounts and categories on refresh', async () => {
    api.accounts.list.mockResolvedValue({ items: ACCOUNTS });
    api.categories.list.mockResolvedValue({ items: CATEGORIES });

    const store = useReferenceStore();
    await store.refresh();

    expect(store.accounts).toEqual(ACCOUNTS);
    expect(store.categories).toEqual(CATEGORIES);
    expect(store.loaded).toBe(true);
  });

  it('filters categories by kind', () => {
    const store = seedReference();

    expect(store.expenseCategories.map((entry) => entry.id)).toEqual([
      'cat-2',
      'cat-3',
    ]);
    expect(store.incomeCategories.map((entry) => entry.id)).toEqual(['cat-1']);
  });

  it('groups accounts by type', () => {
    const store = seedReference();

    expect(Object.keys(store.accountsByType).sort()).toEqual([
      'checking',
      'credit',
      'savings',
    ]);
    expect(store.accountsByType.credit.map((entry) => entry.id)).toEqual([
      'acc-3',
    ]);
  });

  it('returns only the accounts of a currency', () => {
    const store = seedReference();

    expect(store.accountsByCurrency('BRL').map((entry) => entry.id)).toEqual([
      'acc-2',
      'acc-3',
    ]);
    expect(store.accountsByCurrency('USD').map((entry) => entry.id)).toEqual([
      'acc-1',
    ]);
  });

  it('resolves accounts and categories by id', () => {
    const store = seedReference();

    expect(store.accountById('acc-2').name).toBe('Savings');
    expect(store.accountById('missing')).toBeNull();
    expect(store.categoryById('cat-2').name).toBe('Rent');
    expect(store.categoryById('missing')).toBeNull();
  });
});

describe('books API client', () => {
  it('posts a new book to /api/books with the body', async () => {
    request.mockResolvedValue({ id: 'book-1' });
    const { api: actualApi } = await vi.importActual('../../src/api/index.js');
    const body = { source: { type: 'sample', sampleId: 'family' } };

    await actualApi.books.create(body);

    expect(request).toHaveBeenCalledWith('/api/books', {
      method: 'POST',
      body,
    });
  });
});

describe('useBooksStore', () => {
  const BOOKS = [
    { id: 'book-1', name: 'Personal', currencies: ['USD'] },
    { id: 'book-2', name: 'Mixed', currencies: ['BRL', 'USD'] },
  ];
  const SAMPLES = [{ id: 'family', name: 'Family', bookId: null }];

  it('loads books, samples and the active id', async () => {
    api.books.list.mockResolvedValue({
      activeId: 'book-2',
      books: BOOKS,
      samples: SAMPLES,
    });

    const store = useBooksStore();
    await store.load();

    expect(store.books).toEqual(BOOKS);
    expect(store.samples).toEqual(SAMPLES);
    expect(store.activeId).toBe('book-2');
    expect(store.active).toEqual(BOOKS[1]);
    expect(api.device.get).not.toHaveBeenCalled();
  });

  it('creates a book with the form body and reloads the list', async () => {
    const form = { source: { type: 'sample', sampleId: 'family' } };
    api.books.create.mockResolvedValue({ id: 'book-3' });
    api.books.list.mockResolvedValue({
      activeId: 'book-3',
      books: [{ id: 'book-3' }],
      samples: [],
    });

    const store = useBooksStore();
    await store.create(form);

    expect(api.books.create).toHaveBeenCalledWith(form);
    expect(api.books.list).toHaveBeenCalledTimes(1);
  });

  it('opens a book and reloads dependent state in order', async () => {
    const order = [];
    api.books.open.mockImplementation(async () => {
      order.push('open');
      return { id: 'book-2' };
    });
    const app = useAppStore();
    const reference = useReferenceStore();
    vi.spyOn(app, 'reloadSettings').mockImplementation(async () => {
      order.push('settings');
    });
    vi.spyOn(app, 'applyAppearance').mockImplementation(() => {
      order.push('appearance');
    });
    vi.spyOn(reference, 'refresh').mockImplementation(async () => {
      order.push('reference');
    });
    router.push.mockImplementation(async () => {
      order.push('route');
    });

    const store = useBooksStore();
    await store.open('book-2');

    expect(api.books.open).toHaveBeenCalledWith('book-2');
    expect(store.activeId).toBe('book-2');
    expect(order).toEqual([
      'open',
      'settings',
      'appearance',
      'reference',
      'route',
    ]);
    expect(router.push).toHaveBeenCalledWith('/dashboard');
  });

  it('closes the book and clears the active id', async () => {
    api.books.close.mockResolvedValue({ closed: true });

    const store = useBooksStore();
    store.activeId = 'book-2';
    await store.exit();

    expect(api.books.close).toHaveBeenCalledTimes(1);
    expect(store.activeId).toBeNull();
  });

  it('removes a book and reloads the list', async () => {
    api.books.remove.mockResolvedValue({ removed: 'book-2' });
    api.books.list.mockResolvedValue({
      activeId: 'book-1',
      books: [BOOKS[0]],
      samples: [],
    });

    const store = useBooksStore();
    await store.remove('book-2');

    expect(api.books.remove).toHaveBeenCalledWith('book-2');
    expect(api.books.list).toHaveBeenCalledTimes(1);
  });

  it('bootstraps appearance from device when no book is open', async () => {
    const device = {
      theme: 'dark',
      accent: 'emerald',
      locale: 'pt-BR',
      firstDayOfWeek: 1,
    };
    api.books.list.mockResolvedValue({
      activeId: null,
      books: [],
      samples: [],
    });
    api.device.get.mockResolvedValue(device);

    const app = useAppStore();
    const store = useBooksStore();
    await store.load();

    expect(api.device.get).toHaveBeenCalledTimes(1);
    expect(api.settings.get).not.toHaveBeenCalled();
    expect(app.settings).toEqual(device);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.accent).toBe('emerald');
  });
});

describe('useMoney', () => {
  it('formats BRL with the locale of the app store', () => {
    const app = useAppStore();
    app.$patch({ settings: { locale: 'en-US' } });

    const { money } = useMoney();

    expect(money(123456, 'BRL')).toBe('R$1,234.56');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const api = vi.hoisted(() => ({
  books: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    remove: vi.fn(),
    recovery: vi.fn(),
  },
  device: { get: vi.fn() },
  settings: { get: vi.fn(), update: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

const bridge = vi.hoisted(() => ({ loadServerInfo: vi.fn() }));

vi.mock('../../src/api/client.js', () => ({
  loadServerInfo: bridge.loadServerInfo,
  request: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

import App from '../../src/App.vue';
import BookCard from '../../src/components/books/BookCard.vue';
import BooksView from '../../src/views/BooksView.vue';
import { routes } from '../../src/router.js';
import { useBooksStore } from '../../src/stores/books.js';
import { resetToastState } from '../../src/composables/useToast.js';

const BOOKS = [
  {
    id: 'book-usd',
    name: 'Dollars',
    color: '#112233',
    sampleId: null,
    currencies: ['USD'],
  },
  {
    id: 'book-brl',
    name: 'Reais',
    color: '#445566',
    sampleId: null,
    currencies: ['BRL'],
  },
  {
    id: 'book-mixed',
    name: 'Mixed',
    color: '#778899',
    sampleId: 'freelancer',
    currencies: ['BRL', 'USD'],
  },
];

const SAMPLES = [
  {
    id: 'young-professional',
    name: 'Young professional',
    description: 'A single earner.',
    currency: 'USD',
    currencies: ['USD'],
    mix: 'usd',
    bookId: null,
  },
  {
    id: 'family',
    name: 'Family',
    description: 'A two-income household.',
    currency: 'USD',
    currencies: ['USD'],
    mix: 'usd',
    bookId: null,
  },
  {
    id: 'freelancer',
    name: 'Freelancer',
    description: 'Irregular invoice income.',
    currency: 'USD',
    currencies: ['BRL', 'USD'],
    mix: 'mixed',
    bookId: null,
  },
  {
    id: 'debt-payoff-investor',
    name: 'Debt payoff investor',
    description: 'Aggressive payoff.',
    currency: 'BRL',
    currencies: ['BRL'],
    mix: 'brl',
    bookId: null,
  },
  {
    id: 'real-with-dollars',
    name: 'Real with dollars',
    description: 'A Brazilian household.',
    currency: 'BRL',
    currencies: ['BRL', 'USD'],
    mix: 'mixed',
    bookId: null,
  },
];

const DEVICE = {
  theme: 'dark',
  accent: 'emerald',
  locale: 'pt-BR',
  firstDayOfWeek: 1,
};

const SETTINGS = {
  currency: 'USD',
  fxRates: { USD: 1, BRL: 5.4 },
  locale: 'en-US',
  theme: 'light',
  accent: 'gold',
  firstDayOfWeek: 0,
  onboarded: true,
};

function currencyCodes(wrapper) {
  return wrapper
    .findAll('[data-currency]')
    .map((icon) => icon.attributes('data-currency'));
}

function sampleIds(wrapper) {
  return wrapper
    .findAll('[data-group="sample-books"] [data-sample-card]')
    .map((card) => card.attributes('data-sample-card'));
}

async function mountView() {
  const wrapper = mount(BooksView);
  await flushPromises();
  return wrapper;
}

function mountApp() {
  return mount(App, {
    global: {
      stubs: {
        AppShell: true,
        BooksView: true,
        ToastHost: true,
        CommandPalette: true,
        WelcomeDialog: true,
      },
    },
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.accent;

  api.books.list.mockResolvedValue({
    activeId: 'book-usd',
    books: BOOKS,
    samples: SAMPLES,
  });
  api.books.create.mockResolvedValue({ id: 'book-new' });
  api.books.update.mockResolvedValue({ id: 'book-usd' });
  api.books.open.mockResolvedValue({ id: 'book-usd' });
  api.books.close.mockResolvedValue({ closed: true });
  api.books.remove.mockResolvedValue({ removed: 'book-usd' });
  api.books.recovery.mockResolvedValue({ items: [] });
  api.device.get.mockResolvedValue({ ...DEVICE });
  api.settings.get.mockResolvedValue({ ...SETTINGS });
  api.settings.update.mockImplementation(async (partial) => ({
    ...SETTINGS,
    ...partial,
  }));
  bridge.loadServerInfo.mockResolvedValue({
    port: 4321,
    token: 'token',
    version: '0.1.0',
    isPackaged: false,
  });
});

afterEach(() => {
  resetToastState();
});

describe('books route', () => {
  it('registers the books screen with its page title', () => {
    const route = routes.find((entry) => entry.path === '/books');

    expect(route?.name).toBe('books');
    expect(route?.meta?.title).toBe('Books (ledgers)');
  });
});

describe('BookCard', () => {
  it('renders one currency icon per currency in catalog order', () => {
    const usd = mount(BookCard, { props: { book: BOOKS[0] } });
    expect(currencyCodes(usd)).toEqual(['USD']);

    const brl = mount(BookCard, { props: { book: BOOKS[1] } });
    expect(currencyCodes(brl)).toEqual(['BRL']);

    const mixed = mount(BookCard, { props: { book: BOOKS[2] } });
    expect(currencyCodes(mixed)).toEqual(['BRL', 'USD']);
  });

  it('renders the Sample badge only for sample books', () => {
    const sample = mount(BookCard, { props: { book: BOOKS[2] } });
    expect(sample.text()).toContain('Sample');

    const regular = mount(BookCard, { props: { book: BOOKS[0] } });
    expect(regular.text()).not.toContain('Sample');
  });
});

describe('BooksView', () => {
  it('shows an opening error from startup while keeping the book list available', async () => {
    api.books.list.mockResolvedValue({
      activeId: null,
      books: BOOKS,
      samples: SAMPLES,
      openingError: {
        id: 'book-usd',
        code: 'BOOK_VERSION_UNSUPPORTED',
        message: 'Update Gold to open this book.',
      },
    });
    const wrapper = await mountView();
    expect(wrapper.get('[role="alert"]').text()).toContain('Update Gold');
    expect(wrapper.findAll('[data-book-card]')).toHaveLength(BOOKS.length);
  });

  it('keeps upgrade errors visible after a failed open and clears them on success', async () => {
    const wrapper = await mountView();
    const error = Object.assign(new Error('Retry the upgrade.'), {
      code: 'BOOK_UPGRADE_FAILED',
    });
    api.books.open.mockRejectedValueOnce(error);
    await wrapper.get('[data-action="enter"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Retry the upgrade.',
    );
    await wrapper.get('[data-action="enter"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it('shows the page heading and the five sample books', async () => {
    const wrapper = await mountView();

    expect(wrapper.get('h1').text()).toBe('Books (ledgers)');
    expect(sampleIds(wrapper)).toHaveLength(5);
  });

  it('filters the samples by currency mix', async () => {
    const wrapper = await mountView();

    await wrapper.get('[data-filter="mixed"]').trigger('click');

    expect(sampleIds(wrapper)).toEqual(['freelancer', 'real-with-dollars']);
  });

  it('opens the new-book dialog with its title', async () => {
    const wrapper = await mountView();

    await wrapper.get('[data-action="new-book"]').trigger('click');

    expect(wrapper.text()).toContain('New book (ledger)');
  });

  it('opens a book when Enter is pressed', async () => {
    const wrapper = await mountView();
    const store = useBooksStore();
    const open = vi.spyOn(store, 'open').mockResolvedValue({ id: 'book-usd' });

    await wrapper
      .get('[data-book-card="book-usd"] [data-action="enter"]')
      .trigger('click');
    await flushPromises();

    expect(open).toHaveBeenCalledWith('book-usd');
  });

  it('creates a book from a sample', async () => {
    const wrapper = await mountView();
    const store = useBooksStore();
    const create = vi.spyOn(store, 'create').mockResolvedValue({ id: 'new' });

    await wrapper.get('[data-action="new-book"]').trigger('click');
    await wrapper.get('[data-source="sample"]').trigger('click');
    await wrapper.get('[data-field="sample"] select').setValue('family');
    await wrapper.get('[data-action="create"]').trigger('click');
    await flushPromises();

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].source).toEqual({
      type: 'sample',
      sampleId: 'family',
    });
  });

  it('creates an empty book', async () => {
    const wrapper = await mountView();
    const store = useBooksStore();
    const create = vi.spyOn(store, 'create').mockResolvedValue({ id: 'new' });

    await wrapper.get('[data-action="new-book"]').trigger('click');
    await wrapper.get('[data-field="name"] input').setValue('Trip');
    await wrapper.get('[data-action="create"]').trigger('click');
    await flushPromises();

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toMatchObject({
      name: 'Trip',
      source: { type: 'empty' },
    });
  });

  it('loads books without requesting book settings and applies the device appearance', async () => {
    api.books.list.mockResolvedValue({
      activeId: null,
      books: [],
      samples: SAMPLES,
    });

    const wrapper = mount(BooksView);
    await flushPromises();

    expect(api.books.list).toHaveBeenCalledTimes(1);
    expect(api.settings.get).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe(DEVICE.theme);
    expect(document.documentElement.dataset.accent).toBe(DEVICE.accent);
    expect(wrapper.text()).toContain('Books (ledgers)');
  });
});

describe('App', () => {
  it('renders BooksView instead of AppShell when no book is open', async () => {
    api.books.list.mockResolvedValue({
      activeId: null,
      books: [],
      samples: SAMPLES,
    });

    const wrapper = mountApp();
    await flushPromises();

    expect(wrapper.find('books-view-stub').exists()).toBe(true);
    expect(wrapper.find('app-shell-stub').exists()).toBe(false);
    expect(api.settings.get).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe(DEVICE.theme);
    expect(document.documentElement.dataset.accent).toBe(DEVICE.accent);
  });

  it('renders AppShell when a book is open', async () => {
    const wrapper = mountApp();
    await flushPromises();

    expect(wrapper.find('app-shell-stub').exists()).toBe(true);
    expect(wrapper.find('books-view-stub').exists()).toBe(false);
    expect(api.settings.get).toHaveBeenCalledTimes(1);
  });
});

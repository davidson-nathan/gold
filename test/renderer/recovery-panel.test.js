import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  books: vi.fn(),
  list: vi.fn(),
  restore: vi.fn(),
  forget: vi.fn(),
  confirm: vi.fn(),
  refresh: vi.fn(),
  loadBooks: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../../src/api/index.js', () => ({
  default: {
    books: {
      recovery: mocks.books,
      restore: mocks.restore,
      forget: mocks.forget,
    },
    recovery: {
      list: mocks.list,
      restore: mocks.restore,
      forget: mocks.forget,
    },
  },
}));
vi.mock('../../src/composables/useAppRefresh.js', () => ({
  useAppRefresh: () => mocks.refresh,
}));
vi.mock('../../src/composables/useToast.js', () => ({
  useToast: () => ({
    toast: { success: mocks.success },
    confirm: mocks.confirm,
  }),
}));
vi.mock('../../src/stores/books.js', () => ({
  useBooksStore: () => ({ load: mocks.loadBooks }),
}));

import RecoveryPanel from '../../src/components/settings/RecoveryPanel.vue';

let wrapper;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.books.mockResolvedValue({
    items: [{ token: 'book-token', name: 'Family' }],
  });
  mocks.list.mockResolvedValue({
    items: [{ token: 'record-token', type: 'transaction', label: 'Salary' }],
  });
  mocks.confirm.mockResolvedValue(true);
});
afterEach(() => wrapper?.unmount());

describe('deleted item recovery', () => {
  it('restores a record with a keyboard-accessible button and refreshes the app', async () => {
    wrapper = mount(RecoveryPanel, { attachTo: document.body });
    await flushPromises();
    const row = wrapper
      .findAll('li')
      .find((item) => item.text().includes('Salary'));
    const restore = row.get('button');
    expect(restore.element.tagName).toBe('BUTTON');
    restore.element.focus();
    expect(document.activeElement).toBe(restore.element);
    await restore.trigger('click');
    await flushPromises();
    expect(mocks.restore).toHaveBeenCalledWith('record-token');
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('confirms permanent deletion and retains errors for retry', async () => {
    wrapper = mount(RecoveryPanel, { props: { booksOnly: true } });
    await flushPromises();
    expect(mocks.list).not.toHaveBeenCalled();
    mocks.forget.mockRejectedValueOnce(new Error('Cannot delete'));
    const buttons = wrapper.findAll('li button');
    await buttons[1].trigger('click');
    await flushPromises();
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(mocks.forget).toHaveBeenCalledWith('book-token');
    expect(wrapper.get('[role="alert"]').text()).toContain('Cannot delete');
    expect(wrapper.text()).toContain('Family');
  });
});

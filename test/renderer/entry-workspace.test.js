import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  transactions: {
    templates: vi.fn().mockResolvedValue({ items: [] }),
    entrySuggestions: vi.fn().mockResolvedValue({ payees: [], accounts: [] }),
    previewBatch: vi.fn().mockResolvedValue({ errors: [], duplicates: [] }),
    createBatch: vi.fn().mockResolvedValue({
      ids: ['saved'],
      receiptId: 'receipt',
      retentionDays: 30,
      maxReceipts: 100,
    }),
  },
  categorization: {
    suggest: vi.fn().mockResolvedValue({ categoryId: 'food' }),
  },
}));
vi.mock('../../src/api/index.js', () => ({ default: api }));
vi.mock('../../src/composables/useToast.js', () => ({
  useToast: () => ({
    toast: { success: vi.fn(), error: vi.fn() },
    confirm: vi.fn().mockResolvedValue(true),
  }),
}));
import EntryWorkspace from '../../src/components/transactions/EntryWorkspace.vue';

const props = {
  accounts: [
    { id: 'checking', name: 'Nubank', currency: 'BRL', archived: false },
  ],
  categories: [{ id: 'food', name: 'Food', kind: 'expense' }],
  accountId: 'checking',
  locale: 'pt-BR',
};

describe('entry workspace', () => {
  it('parses a quick line and requires review and confirmation', async () => {
    const wrapper = mount(EntryWorkspace, {
      props: { ...props, mode: 'quick' },
      attachTo: document.body,
    });
    await flushPromises();
    await wrapper
      .get('input[placeholder="185 mercado nubank"]')
      .setValue('39,90 Netflix Nubank');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Parse line')
      .trigger('click');
    await flushPromises();
    expect(
      wrapper.findAll('input').some((i) => i.element.value === 'Netflix'),
    ).toBe(true);
    expect(api.transactions.createBatch).not.toHaveBeenCalled();
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Review')
      .trigger('click');
    await flushPromises();
    expect(api.transactions.previewBatch).toHaveBeenCalledWith({
      rows: [
        expect.objectContaining({
          amount: 3990,
          accountId: 'checking',
          categoryId: 'food',
        }),
      ],
    });
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Confirm save')
      .trigger('click');
    await flushPromises();
    expect(wrapper.emitted('saved')).toBeTruthy();
    wrapper.unmount();
  });

  it('adds rows with Enter and warns before discarding drafts', async () => {
    const wrapper = mount(EntryWorkspace, {
      props: { ...props, mode: 'batch' },
      attachTo: document.body,
    });
    await wrapper
      .get('input[type="date"]')
      .trigger('keydown', { key: 'Enter' });
    expect(wrapper.findAll('input[type="date"]')).toHaveLength(2);
    expect(await wrapper.vm.canDiscard()).toBe(true);
    wrapper.unmount();
  });
});

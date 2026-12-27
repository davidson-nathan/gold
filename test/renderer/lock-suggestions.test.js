import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const api = vi.hoisted(() => ({
  recurring: {
    suggestions: vi.fn(),
    dismissSuggestion: vi.fn(),
    confirmSuggestion: vi.fn(),
  },
}));
vi.mock('../../src/api/index.js', () => ({ default: api }));
import AppLockSettings from '../../src/components/settings/AppLockSettings.vue';
import RecurringSuggestions from '../../src/components/recurring/RecurringSuggestions.vue';
import { useAppStore } from '../../src/stores/app.js';

beforeEach(() => {
  setActivePinia(createPinia());
  useAppStore().lockState = { enabled: false, locked: false, idleMinutes: 5 };
  window.gold = {
    configureLock: vi
      .fn()
      .mockResolvedValue({ enabled: true, locked: false, idleMinutes: 5 }),
  };
  api.recurring.suggestions.mockResolvedValue({ items: [] });
});
afterEach(() => {
  delete window.gold;
  vi.clearAllMocks();
});

describe('app lock settings', () => {
  it('requires matching passphrases and saves the device setting', async () => {
    const wrapper = mount(AppLockSettings);
    const passwords = wrapper.findAll('input[type="password"]');
    await passwords[0].setValue('long passphrase');
    await passwords[1].setValue('different passphrase');
    await wrapper.get('form').trigger('submit');
    expect(window.gold.configureLock).not.toHaveBeenCalled();
    await passwords[1].setValue('long passphrase');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(window.gold.configureLock).toHaveBeenCalledWith({
      currentPassphrase: undefined,
      passphrase: 'long passphrase',
      idleMinutes: 5,
    });
    expect(useAppStore().lockState.enabled).toBe(true);
    wrapper.unmount();
  });
});

describe('recurring suggestions', () => {
  it('only creates a rule after review and confirmation', async () => {
    api.recurring.suggestions.mockResolvedValue({
      items: [
        {
          suggestionKey: 'key',
          fingerprint: 'fingerprint',
          payee: 'Electric',
          accountId: 'account',
          categoryId: 'category',
          currency: 'USD',
          amount: 1000,
          frequency: 'monthly',
          dayOfMonth: 10,
          startDate: '2026-07-10',
          variable: true,
          samples: [
            { id: 'tx', date: '2026-06-10', amount: 1000, currency: 'USD' },
          ],
          evidence: 'Monthly expense.',
        },
      ],
    });
    const wrapper = mount(RecurringSuggestions);
    await flushPromises();
    expect(api.recurring.confirmSuggestion).not.toHaveBeenCalled();
    const review = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Review');
    await review.trigger('click');
    expect(api.recurring.confirmSuggestion).not.toHaveBeenCalled();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.recurring.confirmSuggestion).toHaveBeenCalledWith(
      expect.objectContaining({
        suggestionKey: 'key',
        fingerprint: 'fingerprint',
        rule: expect.objectContaining({ payee: 'Electric', autoPost: false }),
      }),
    );
    wrapper.unmount();
  });
});

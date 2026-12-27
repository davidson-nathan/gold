import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  verify: vi.fn(),
  restore: vi.fn(),
  refresh: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('../../src/api/index.js', () => ({
  default: {
    data: {
      backups: mocks.list,
      verifyBackup: mocks.verify,
      restoreBackup: mocks.restore,
    },
  },
}));
vi.mock('../../src/composables/useAppRefresh.js', () => ({
  useAppRefresh: () => mocks.refresh,
}));
vi.mock('../../src/composables/useToast.js', () => ({
  useToast: () => ({ toast: { success: mocks.success, error: mocks.error } }),
}));

import BackupsPanel from '../../src/components/settings/BackupsPanel.vue';

const backup = {
  id: 'opaque',
  name: 'gold-2026-12-27.db',
  type: 'daily',
  date: '2026-12-27T12:00:00Z',
  size: 2048,
};
const dialog = {
  props: ['open', 'title', 'message'],
  emits: ['confirm', 'cancel'],
  template:
    '<div v-if="open" data-dialog><slot/><button data-confirm @click="$emit(\'confirm\')">Confirm</button><button @click="$emit(\'cancel\')">Cancel</button></div>',
};
let wrapper;
function render() {
  wrapper = mount(BackupsPanel, {
    global: { stubs: { ConfirmDialog: dialog } },
  });
  return wrapper;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue({ backups: [backup] });
  mocks.verify.mockResolvedValue({
    status: 'verified',
    counts: { accounts: 2, transactions: 4 },
  });
  mocks.restore.mockResolvedValue({ counts: {} });
  mocks.refresh.mockResolvedValue();
});
afterEach(() => wrapper?.unmount());

describe('BackupsPanel', () => {
  it('shows loading, empty and list error states', async () => {
    let finish;
    mocks.list.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render();
    await nextTick();
    expect(wrapper.text()).toContain('Loading backups');
    finish({ backups: [] });
    await flushPromises();
    expect(wrapper.text()).toContain('No backups');
    mocks.list.mockRejectedValueOnce(new Error('List unavailable'));
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('List unavailable');
  });

  it('requires verification and confirmation, retaining the dialog on failure', async () => {
    render();
    await flushPromises();
    const buttons = () => wrapper.findAll('button');
    expect(buttons()[2].attributes('disabled')).toBeDefined();
    await buttons()[1].trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Verified');
    await buttons()[2].trigger('click');
    expect(wrapper.get('[data-dialog]').text()).toContain('Transactions · 4');
    expect(mocks.restore).not.toHaveBeenCalled();
    mocks.restore.mockRejectedValueOnce(new Error('Recovery copy failed'));
    await wrapper.get('[data-confirm]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Recovery copy failed',
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
    await wrapper.get('[data-confirm]').trigger('click');
    await flushPromises();
    expect(mocks.restore).toHaveBeenCalledWith('opaque');
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(wrapper.find('[data-dialog]').exists()).toBe(false);
    expect(wrapper.emitted('restored')).toHaveLength(1);
  });

  it('shows verification failures and prevents restore', async () => {
    mocks.verify.mockRejectedValueOnce(new Error('Corrupt backup'));
    render();
    await flushPromises();
    await wrapper.findAll('button')[1].trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('Corrupt backup');
    expect(wrapper.findAll('button')[2].attributes('disabled')).toBeDefined();
  });
});

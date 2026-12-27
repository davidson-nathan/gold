import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

const restore = vi.hoisted(() => vi.fn());
vi.mock('../../src/api/index.js', () => ({
  default: { recovery: { restore } },
}));

import ToastHost from '../../src/components/ui/ToastHost.vue';
import { useDeletionUndo } from '../../src/composables/useDeletionUndo.js';
import { resetToastState } from '../../src/composables/useToast.js';

afterEach(() => resetToastState());

describe('deletion notification', () => {
  it('offers a focusable undo action and refreshes after restoration', async () => {
    const refresh = vi.fn();
    const wrapper = mount(ToastHost, { attachTo: document.body });
    useDeletionUndo()({ token: 'opaque' }, 'transaction', refresh);
    await flushPromises();
    const button = wrapper.get('.toast-undo');
    button.element.focus();
    expect(document.activeElement).toBe(button.element);
    await button.trigger('click');
    await flushPromises();
    expect(restore).toHaveBeenCalledWith('opaque');
    expect(refresh).toHaveBeenCalledOnce();
    wrapper.unmount();
  });
});

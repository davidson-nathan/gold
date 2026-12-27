import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import AmountInput from '../../src/components/ui/AmountInput.vue';
import ConfirmDialog from '../../src/components/ui/ConfirmDialog.vue';
import DateInput from '../../src/components/ui/DateInput.vue';
import Drawer from '../../src/components/ui/Drawer.vue';
import Modal from '../../src/components/ui/Modal.vue';
import MonthInput from '../../src/components/ui/MonthInput.vue';
import SearchInput from '../../src/components/ui/SearchInput.vue';
import SelectInput from '../../src/components/ui/SelectInput.vue';
import TextInput from '../../src/components/ui/TextInput.vue';
import ToastHost from '../../src/components/ui/ToastHost.vue';
import {
  resetToastState,
  toastState,
  useToast,
} from '../../src/composables/useToast.js';

const CURRENCY_ENTRIES = [
  { id: 'USD', label: 'USD ($)' },
  { id: 'BRL', label: 'BRL (R$)' },
];

enableAutoUnmount(afterEach);

beforeEach(() => {
  resetToastState();
});

afterEach(() => {
  resetToastState();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('TextInput', () => {
  it('labels the field and emits the typed text', async () => {
    const wrapper = mount(TextInput, {
      props: { modelValue: '', label: 'Payee' },
    });
    const input = wrapper.find('input');
    const label = wrapper.find('label');

    expect(label.text()).toBe('Payee');
    expect(input.attributes('id')).toBe(label.attributes('for'));

    await input.setValue('Rent');

    expect(wrapper.emitted('update:modelValue')).toEqual([['Rent']]);
  });
});

describe('SelectInput', () => {
  it('renders one option per entry and emits the selected id', async () => {
    const wrapper = mount(SelectInput, {
      props: {
        modelValue: 'USD',
        entries: CURRENCY_ENTRIES,
        label: 'Currency',
      },
    });
    const options = wrapper.findAll('option');

    expect(wrapper.find('label').text()).toBe('Currency');
    expect(options).toHaveLength(CURRENCY_ENTRIES.length);
    expect(options.map((option) => option.text())).toEqual([
      'USD ($)',
      'BRL (R$)',
    ]);
    expect(options.map((option) => option.element.value)).toEqual([
      'USD',
      'BRL',
    ]);

    await wrapper.find('select').setValue('BRL');

    expect(wrapper.emitted('update:modelValue')).toEqual([['BRL']]);
  });
});

describe('AmountInput', () => {
  it('parses grouped USD text into minor units and displays the model', async () => {
    const wrapper = mount(AmountInput, {
      props: { modelValue: null, currency: 'USD' },
    });

    await wrapper.find('input').setValue('1,234.56');
    expect(wrapper.emitted('update:modelValue')).toEqual([[123456]]);

    const filled = mount(AmountInput, {
      props: { modelValue: 123456, currency: 'USD' },
    });
    expect(filled.find('input').element.value).toBe('1234.56');
  });

  it('rejects letters and a third decimal', async () => {
    const wrapper = mount(AmountInput, {
      props: { modelValue: null, currency: 'USD' },
    });
    const input = wrapper.find('input');

    await input.setValue('12ab');
    await input.setValue('1.234');

    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('emits null for an empty field and shows the BRL prefix', async () => {
    const wrapper = mount(AmountInput, {
      props: { modelValue: 500, currency: 'BRL' },
    });

    expect(wrapper.text()).toContain('R$');

    await wrapper.find('input').setValue('');

    expect(wrapper.emitted('update:modelValue')).toEqual([[null]]);
  });

  it('accepts whole JPY amounts and displays no decimal places', async () => {
    const wrapper = mount(AmountInput, {
      props: { modelValue: 1234, currency: 'JPY' },
    });
    expect(wrapper.text()).toContain('¥');
    expect(wrapper.find('input').element.value).toBe('1234');
    await wrapper.find('input').setValue('5678');
    expect(wrapper.emitted('update:modelValue')).toEqual([[5678]]);
    await wrapper.find('input').setValue('12.3');
    expect(wrapper.emitted('update:modelValue')).toEqual([[5678]]);
  });
});

describe('DateInput and MonthInput', () => {
  it('emits YYYY-MM-DD strings and an empty string when cleared', async () => {
    const wrapper = mount(DateInput, { props: { modelValue: '' } });
    const input = wrapper.find('input');

    expect(input.attributes('type')).toBe('date');

    await input.setValue('2026-12-16');
    await input.setValue('');

    expect(wrapper.emitted('update:modelValue')).toEqual([
      ['2026-12-16'],
      [''],
    ]);
  });

  it('emits YYYY-MM strings and an empty string when cleared', async () => {
    const wrapper = mount(MonthInput, { props: { modelValue: '' } });
    const input = wrapper.find('input');

    expect(input.attributes('type')).toBe('month');

    await input.setValue('2026-12');
    await input.setValue('');

    expect(wrapper.emitted('update:modelValue')).toEqual([['2026-12'], ['']]);
  });
});

describe('SearchInput', () => {
  it('emits on input and clears the query from the clear button', async () => {
    const wrapper = mount(SearchInput, { props: { modelValue: '' } });
    const input = wrapper.find('input');

    expect(input.attributes('aria-label')).toBe('Search');
    expect(wrapper.find('.search-icon svg').exists()).toBe(true);
    expect(wrapper.find('.search-clear').exists()).toBe(false);

    await input.setValue('coffee');
    expect(wrapper.emitted('update:modelValue')).toEqual([['coffee']]);

    const filled = mount(SearchInput, { props: { modelValue: 'coffee' } });
    await filled.find('.search-clear').trigger('click');

    expect(filled.emitted('update:modelValue')).toEqual([['']]);
  });
});

describe('Modal', () => {
  it('renders its content only while open', async () => {
    const wrapper = mount(Modal, {
      props: { open: false, title: 'Edit account' },
      slots: { default: '<p class="content">Body</p>' },
    });

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

    await wrapper.setProps({ open: true });

    const dialog = wrapper.find('[role="dialog"]');
    expect(dialog.exists()).toBe(true);
    expect(dialog.attributes('aria-modal')).toBe('true');
    expect(dialog.attributes('aria-labelledby')).toBe(
      wrapper.get('h2').attributes('id'),
    );
    expect(wrapper.find('.content').text()).toBe('Body');
  });

  it('moves focus into the dialog on open and restores it on close', async () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();

    const wrapper = mount(Modal, {
      attachTo: document.body,
      props: { open: true, title: 'Edit account' },
      slots: { default: '<button class="inside">Save</button>' },
    });
    await flushPromises();

    const dialog = wrapper.find('[role="dialog"]').element;
    expect(dialog.contains(document.activeElement)).toBe(true);

    await wrapper.setProps({ open: false });

    expect(document.activeElement).toBe(trigger);
  });

  it('closes on Esc and backdrop click, not on dialog click, and traps Tab', async () => {
    const wrapper = mount(Modal, {
      attachTo: document.body,
      props: { open: true, title: 'Edit account' },
      slots: {
        default:
          '<button class="first">First</button><button class="last">Last</button>',
      },
    });
    await flushPromises();

    await wrapper.find('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('close')).toHaveLength(1);

    await wrapper.find('.modal').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(2);

    await wrapper.find('[role="dialog"]').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(2);

    const first = wrapper.find('.modal-close').element;
    const last = wrapper.find('.last').element;

    last.focus();
    await wrapper.find('[role="dialog"]').trigger('keydown', { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    await wrapper
      .find('[role="dialog"]')
      .trigger('keydown', { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});

describe('Drawer', () => {
  it('renders only while open, focuses its panel and closes on Esc and backdrop click', async () => {
    const wrapper = mount(Drawer, {
      attachTo: document.body,
      props: { open: false, title: 'New transaction' },
      slots: { default: '<button class="inside">Save</button>' },
    });

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);

    await wrapper.setProps({ open: true });
    await flushPromises();

    const panel = wrapper.find('[role="dialog"]');
    expect(panel.exists()).toBe(true);
    expect(panel.classes()).toContain('drawer-right');
    expect(panel.attributes('aria-modal')).toBe('true');
    expect(panel.element.contains(document.activeElement)).toBe(true);

    await panel.trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('close')).toHaveLength(1);

    await wrapper.find('.drawer-backdrop').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(2);
  });
});

describe('ConfirmDialog', () => {
  it('renders title, message and buttons and emits confirm and cancel', async () => {
    const wrapper = mount(ConfirmDialog, {
      props: {
        open: true,
        title: 'Delete account',
        message: 'This cannot be undone.',
        confirmLabel: 'Delete',
        danger: true,
      },
    });

    expect(wrapper.find('[role="dialog"]').text()).toContain('Delete account');
    expect(wrapper.text()).toContain('This cannot be undone.');
    expect(wrapper.find('.confirm-accept').text()).toBe('Delete');
    expect(wrapper.find('.confirm-accept').classes()).toContain('btn-danger');

    await wrapper.find('.confirm-accept').trigger('click');
    await wrapper.find('.confirm-cancel').trigger('click');

    expect(wrapper.emitted('confirm')).toHaveLength(1);
    expect(wrapper.emitted('cancel')).toHaveLength(1);
  });
});

describe('ToastHost and useToast', () => {
  it('renders a toast pushed through useToast().toast.success', async () => {
    const wrapper = mount(ToastHost);
    const { toast } = useToast();

    toast.success('Changes saved');
    await nextTick();

    const toasts = wrapper.findAll('.toast');
    expect(toasts).toHaveLength(1);
    expect(toasts[0].text()).toContain('Changes saved');
    expect(toasts[0].classes()).toContain('toast-success');
  });

  it('auto-dismisses a toast after four seconds', async () => {
    vi.useFakeTimers();
    const wrapper = mount(ToastHost);

    useToast().toast.info('Synced');
    await nextTick();
    expect(wrapper.findAll('.toast')).toHaveLength(1);

    vi.advanceTimersByTime(3999);
    await nextTick();
    expect(wrapper.findAll('.toast')).toHaveLength(1);

    vi.advanceTimersByTime(1);
    await nextTick();
    expect(wrapper.findAll('.toast')).toHaveLength(0);
  });

  it('stacks at most five toasts and drops the oldest', async () => {
    vi.useFakeTimers();
    const wrapper = mount(ToastHost);
    const { toast } = useToast();

    for (let index = 1; index <= 6; index += 1) {
      toast.info(`Toast ${index}`);
    }
    await nextTick();

    const toasts = wrapper.findAll('.toast');
    expect(toasts).toHaveLength(5);
    expect(toasts.map((entry) => entry.text())).toEqual([
      'Toast 2',
      'Toast 3',
      'Toast 4',
      'Toast 5',
      'Toast 6',
    ]);
  });

  it('resolves confirm() with true when the dialog is confirmed', async () => {
    const wrapper = mount(ToastHost);
    const { confirm } = useToast();

    const answer = confirm({
      title: 'Delete goal',
      message: 'Its contributions are deleted too.',
    });
    await nextTick();

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(wrapper.find('[data-dialog="confirm"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Delete goal');
    expect(wrapper.text()).toContain('Its contributions are deleted too.');

    await wrapper.find('.confirm-accept').trigger('click');

    await expect(answer).resolves.toBe(true);
    expect(toastState.confirm).toBeNull();
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
  });

  it('resolves confirm() with false when the dialog is cancelled', async () => {
    const wrapper = mount(ToastHost);
    const { confirm } = useToast();

    const answer = confirm({ title: 'Discard changes?' });
    await nextTick();

    await wrapper.find('.confirm-cancel').trigger('click');

    await expect(answer).resolves.toBe(false);
    expect(toastState.confirm).toBeNull();
  });
});

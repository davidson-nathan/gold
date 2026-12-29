import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import SearchableSelect from '../../src/components/ui/SearchableSelect.vue';

const entries = [
  { id: 'food', label: 'Food' },
  { id: 'parking', label: 'Parking' },
];

describe('SearchableSelect', () => {
  it('filters and commits with the keyboard without changing the value while typing', async () => {
    const wrapper = mount(SearchableSelect, {
      props: { entries, modelValue: 'food', label: 'Category' },
    });
    const input = wrapper.get('[role=combobox]');
    expect(input.element.value).toBe('Food');
    await input.trigger('focus');
    await input.setValue('park');
    expect(
      wrapper.findAll('[role=option]').map((option) => option.text()),
    ).toEqual(['Parking']);
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await input.trigger('keydown', { key: 'ArrowDown' });
    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('update:modelValue')).toEqual([['parking']]);
    expect(input.attributes('aria-expanded')).toBe('false');
  });

  it('preserves the selection on Escape and supports clearing optional categories', async () => {
    const wrapper = mount(SearchableSelect, {
      props: { entries, modelValue: 'food', clearable: true },
    });
    const input = wrapper.get('[role=combobox]');
    await input.trigger('focus');
    await input.setValue('missing');
    expect(wrapper.text()).toContain('No matching options');
    await input.trigger('keydown', { key: 'Escape' });
    expect(input.element.value).toBe('Food');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await input.trigger('click');
    await wrapper
      .findAll('[role=option]')
      .find((option) => option.text() === 'Uncategorized')
      .trigger('click');
    expect(wrapper.emitted('update:modelValue')).toEqual([['']]);
  });

  it('does not open when disabled', async () => {
    const wrapper = mount(SearchableSelect, {
      props: { entries, disabled: true },
    });
    await wrapper.get('input').trigger('focus');
    expect(wrapper.find('[role=listbox]').exists()).toBe(false);
  });
});

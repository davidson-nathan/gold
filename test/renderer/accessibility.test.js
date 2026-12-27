/* eslint vue/one-component-per-file: off -- Dialog test fixtures use inline components. */
import { mount } from '@vue/test-utils';
import { defineComponent, nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import Modal from '../../src/components/ui/Modal.vue';
import Drawer from '../../src/components/ui/Drawer.vue';
import SelectInput from '../../src/components/ui/SelectInput.vue';
import DateInput from '../../src/components/ui/DateInput.vue';
import AmountInput from '../../src/components/ui/AmountInput.vue';
import ChartDataTable from '../../src/components/charts/ChartDataTable.vue';

let wrapper;
afterEach(() => wrapper?.unmount());

describe('accessible controls', () => {
  it('associates required fields with their errors', () => {
    for (const component of [SelectInput, DateInput, AmountInput]) {
      const field = mount(component, {
        props: { label: 'Value', required: true, error: 'Required' },
      });
      const control = field.get('input, select');
      expect(control.attributes('required')).toBeDefined();
      expect(control.attributes('aria-invalid')).toBe('true');
      expect(
        field.get(`#${control.attributes('aria-describedby')}`).text(),
      ).toBe('Required');
      expect(field.get('[role="alert"]').text()).toBe('Required');
      field.unmount();
    }
  });

  it('traps and restores focus through nested dialogs and Escape', async () => {
    wrapper = mount(
      defineComponent({
        components: { Modal, Drawer },
        data: () => ({ outer: false, inner: false }),
        template: `
        <main tabindex="-1">
          <button id="open" @click="outer = true">Open</button>
          <Drawer :open="outer" title="Editor" @close="outer = false">
            <button id="nested" @click="inner = true">Confirm</button>
          </Drawer>
          <Modal :open="inner" title="Confirm" @close="inner = false">
            <button id="last">Last</button>
          </Modal>
        </main>`,
      }),
      { attachTo: document.body },
    );
    const trigger = wrapper.get('#open');
    trigger.element.focus();
    await trigger.trigger('click');
    await nextTick();
    const nested = wrapper.get('#nested');
    nested.element.focus();
    await nested.trigger('click');
    await nextTick();
    const dialog = wrapper.get('.modal [role="dialog"]');
    wrapper.get('#last').element.focus();
    await wrapper.get('#last').trigger('keydown', { key: 'Tab' });
    expect(document.activeElement.getAttribute('aria-label')).toBe(
      'Close dialog',
    );
    await dialog.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(document.activeElement).toBe(nested.element);
    await wrapper.get('.drawer-panel').trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(document.activeElement).toBe(trigger.element);
  });

  it('provides a keyboard-expandable chart data table', async () => {
    wrapper = mount(ChartDataTable, {
      props: {
        label: 'Spending',
        labels: ['June'],
        series: [{ name: 'Food', values: [12345] }],
        currency: 'USD',
      },
    });
    expect(wrapper.get('summary').text()).toContain('Spending');
    wrapper.get('details').element.open = true;
    await wrapper.get('details').trigger('toggle');
    expect(wrapper.get('tbody').text()).toContain('$123.45');
  });

  it('returns focus to main when the dialog trigger has been removed', async () => {
    wrapper = mount(
      defineComponent({
        components: { Modal },
        data: () => ({ open: false, showTrigger: true }),
        template: `
          <main tabindex="-1">
            <button v-if="showTrigger" @click="open = true; showTrigger = false">Open</button>
            <Modal :open="open" title="Confirm" @close="open = false" />
          </main>`,
      }),
      { attachTo: document.body },
    );
    const trigger = wrapper.get('button');
    trigger.element.focus();
    await trigger.trigger('click');
    await nextTick();
    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    expect(document.activeElement).toBe(wrapper.get('main').element);
  });
});

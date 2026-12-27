import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it } from 'vitest';
import TransactionTable from '../../src/components/transactions/TransactionTable.vue';

const items = Array.from({ length: 200 }, (_, index) => ({
  id: `tx-${index}`,
  date: '2026-06-15',
  kind: 'expense',
  amount: 100,
  currency: 'USD',
  payee: `Payee ${index}`,
  status: 'cleared',
  accountName: 'Checking',
}));
const wrappers = [];
function render(key) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const wrapper = mount(TransactionTable, {
    attachTo: document.body,
    props: { items, windowed: true, scrollKey: key, total: 30000 },
    global: { plugins: [pinia] },
  });
  wrappers.push(wrapper);
  return wrapper;
}
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

describe('windowed transaction rows', () => {
  it('bounds DOM rows, restores scroll and exposes global row positions', async () => {
    const wrapper = render('windowed-test');
    expect(wrapper.findAll('[data-transaction-id]').length).toBeLessThan(30);
    const viewport = wrapper.get('.windowed-table');
    viewport.element.scrollTop = 5000;
    await viewport.trigger('scroll');
    expect(wrapper.find('[data-transaction-id="tx-0"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-transaction-id]').length).toBeLessThan(30);
    expect(wrapper.get('table').attributes('aria-rowcount')).toBe('30001');
    expect(
      Number(wrapper.get('[data-transaction-id]').attributes('aria-rowindex')),
    ).toBeGreaterThan(2);
    wrapper.unmount();
    const restored = render('windowed-test');
    await restored.vm.$nextTick();
    expect(restored.get('.windowed-table').element.scrollTop).toBe(5000);
  });

  it('moves focus into the next window when tabbing past the last rendered row', async () => {
    const wrapper = render('keyboard-test');
    const rows = wrapper.findAll('[data-transaction-id]');
    const trigger = rows.at(-1).get('button');
    trigger.element.focus();
    await trigger.trigger('keydown', { key: 'Tab' });
    await wrapper.vm.$nextTick();
    expect(
      document.activeElement
        .closest('[data-transaction-id]')
        ?.getAttribute('data-transaction-id'),
    ).toBe(`tx-${rows.length}`);
  });

  it('retains the scroll position when an edited row is refreshed', async () => {
    const wrapper = render('edit-test');
    const viewport = wrapper.get('.windowed-table');
    viewport.element.scrollTop = 5000;
    await viewport.trigger('scroll');
    const visibleId = wrapper
      .get('[data-transaction-id]')
      .attributes('data-transaction-id');
    await wrapper.setProps({
      items: items.map((item) =>
        item.id === visibleId ? { ...item, payee: 'Edited payee' } : item,
      ),
    });
    await wrapper.vm.$nextTick();
    expect(viewport.element.scrollTop).toBe(5000);
    expect(
      wrapper.get(`[data-transaction-id="${visibleId}"]`).text(),
    ).toContain('Edited payee');
  });

  it('positions row actions outside the scrolling table bounds', async () => {
    const wrapper = render('menu-test');
    await wrapper.get('.dropdown-trigger').trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.dropdown-menu').element.style.position).toBe('fixed');
  });
});

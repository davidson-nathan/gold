import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import InstallmentWorkspace from '../../src/components/cards/InstallmentWorkspace.vue';

const api = vi.hoisted(() => ({
  installments: {
    list: vi.fn(),
    preview: vi.fn(),
    create: vi.fn(),
    revise: vi.fn(),
    link: vi.fn(),
  },
  transactions: { list: vi.fn() },
}));
vi.mock('../../src/api/index.js', () => ({ default: api }));

const agreement = {
  id: 'agreement',
  cardId: 'card',
  categoryId: 'category',
  payee: 'Shop',
  currency: 'BRL',
  originalTotal: 10000,
  total: 10000,
  revision: 1,
  firstBillingMonth: '2026-12',
  billedTotal: 0,
  pendingTotal: 0,
  unbilledTotal: 10000,
  remainingMonths: 3,
  refunds: [],
  items: [3334, 3333, 3333].map((amount, index) => ({
    id: 'item-' + index,
    month: ['2026-12', '2027-01', '2027-02'][index],
    expectedDate: ['2026-12-10', '2027-01-10', '2027-02-10'][index],
    amount,
    status: 'unbilled',
    cancelled: false,
    transactionId: null,
  })),
};
agreement.next = agreement.items[0];

async function render() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/cards', component: { template: '<div />' } },
      { path: '/transactions/new', component: { template: '<div />' } },
    ],
  });
  await router.push('/cards');
  const wrapper = mount(InstallmentWorkspace, {
    props: {
      cards: [{ id: 'card', name: 'Brazil card', currency: 'BRL' }],
      categories: [{ id: 'category', name: 'Shopping', kind: 'expense' }],
      defaultCardId: 'card',
    },
    global: { plugins: [createPinia(), router] },
  });
  await flushPromises();
  return { wrapper, router };
}
function button(wrapper, label) {
  return wrapper.findAll('button').find((b) => b.text() === label);
}
describe('installment workspace', () => {
  beforeEach(() => {
    api.installments.list.mockResolvedValue({ items: [agreement] });
    api.installments.preview.mockResolvedValue(structuredClone(agreement));
    api.installments.create.mockResolvedValue(agreement);
    api.transactions.list.mockResolvedValue({ items: [] });
  });
  it('previews and saves an agreement', async () => {
    const { wrapper } = await render();
    await button(wrapper, 'New agreement').trigger('click');
    await button(wrapper, 'Preview schedule').trigger('click');
    await flushPromises();
    expect(api.installments.preview).toHaveBeenCalled();
    expect(wrapper.text()).toContain('Installment 1');
    await button(wrapper, 'Save agreement').trigger('click');
    await flushPromises();
    expect(api.installments.create).toHaveBeenCalledWith(
      expect.objectContaining({ amounts: [3334, 3333, 3333] }),
    );
    expect(wrapper.emitted('changed')).toBeTruthy();
    wrapper.unmount();
  });
  it('opens the transaction editor with the installment identity', async () => {
    const { wrapper, router } = await render();
    await button(wrapper, 'View schedule').trigger('click');
    await button(wrapper, 'Record').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({
      installmentAgreement: 'agreement',
      installmentItem: 'item-0',
      installmentRevision: '1',
      accountId: 'card',
      amount: '3334',
      prefillDate: '2026-12-10',
    });
    wrapper.unmount();
  });
});

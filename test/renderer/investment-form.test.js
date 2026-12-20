import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  investments: {
    createHolding: vi.fn(),
    updateTerms: vi.fn(),
    createValuation: vi.fn(),
    getHolding: vi.fn(),
  },
}));
vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import InvestmentFormModal from '../../src/components/investments/InvestmentFormModal.vue';

const ACCOUNTS = [{ id: 'account-1', name: 'Brokerage', currency: 'USD' }];
function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/accounts', component: { template: '<div />' } },
    ],
  });
}
function mountForm(accounts = ACCOUNTS) {
  return mount(InvestmentFormModal, {
    props: { open: true, accounts },
    global: { plugins: [makeRouter()] },
  });
}
function field(wrapper, name) {
  return wrapper.find(
    `[data-field="${name}"] input, [data-field="${name}"] select, input[data-field="${name}"], select[data-field="${name}"]`,
  );
}
async function continueStep(wrapper) {
  const button = wrapper
    .findAll('button')
    .find((item) => item.text() === 'Continue');
  await button.trigger('click');
}
async function enterFixedTerms(wrapper) {
  await field(wrapper, 'account').setValue('account-1');
  await field(wrapper, 'product-type').setValue('cdb');
  await field(wrapper, 'name').setValue('Test CDB');
  await field(wrapper, 'symbol').setValue('TEST');
  await continueStep(wrapper);
  await field(wrapper, 'valuation-mode').setValue('fixed-rate');
  await field(wrapper, 'principal').setValue('100.00');
  await field(wrapper, 'application-date').setValue('2026-01-01');
  await field(wrapper, 'maturity-date').setValue('2027-01-01');
  await field(wrapper, 'annual-rate').setValue('10');
  await continueStep(wrapper);
}

beforeEach(() => {
  vi.clearAllMocks();
  api.investments.createHolding.mockResolvedValue({
    id: 'holding-1',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  api.investments.updateTerms.mockResolvedValue({ id: 'holding-1' });
  api.investments.createValuation.mockResolvedValue({ id: 'quote-1' });
});
afterEach(() => vi.clearAllMocks());

describe('InvestmentFormModal', () => {
  it('fills fields from a Nubank preset and keeps them editable', async () => {
    const wrapper = mountForm();
    await field(wrapper, 'preset').setValue('nubank-cdb');
    expect(field(wrapper, 'institution').element.value).toBe('Nubank');
    await field(wrapper, 'name').setValue('My editable investment');
    expect(field(wrapper, 'name').element.value).toBe('My editable investment');
  });

  it('switches the conditional fields for product and valuation mode', async () => {
    const wrapper = mountForm();
    await field(wrapper, 'product-type').setValue('stock');
    await field(wrapper, 'account').setValue('account-1');
    await field(wrapper, 'name').setValue('Test stock');
    await field(wrapper, 'symbol').setValue('TEST');
    await continueStep(wrapper);
    expect(field(wrapper, 'quantity').exists()).toBe(true);
    expect(field(wrapper, 'acquisition-cost').exists()).toBe(true);
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Back')
      .trigger('click');
    await field(wrapper, 'product-type').setValue('cdb');
    await continueStep(wrapper);
    await field(wrapper, 'valuation-mode').setValue('fixed-rate');
    expect(field(wrapper, 'annual-rate').exists()).toBe(true);
  });

  it('shows selected product terms and assumptions in review', async () => {
    const wrapper = mountForm();
    await enterFixedTerms(wrapper);
    expect(wrapper.text()).toContain('Review investment');
    expect(wrapper.text()).toContain(
      'Currency is inherited from the selected investment account.',
    );
    expect(wrapper.text()).toContain('CDB');
  });

  it('renders required and numeric validation errors inline', async () => {
    const wrapper = mountForm();
    await continueStep(wrapper);
    expect(wrapper.text()).toContain('Enter an investment name.');
    await field(wrapper, 'account').setValue('account-1');
    await field(wrapper, 'product-type').setValue('cdb');
    await field(wrapper, 'name').setValue('Test');
    await field(wrapper, 'symbol').setValue('TEST');
    await continueStep(wrapper);
    await field(wrapper, 'valuation-mode').setValue('fixed-rate');
    await field(wrapper, 'principal').setValue('100.00');
    await field(wrapper, 'application-date').setValue('2026-01-01');
    await field(wrapper, 'maturity-date').setValue('2027-01-01');
    await field(wrapper, 'annual-rate').setValue('invalid');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Enter a valid non-negative annual rate.');
  });

  it('creates the holding, saves terms, then emits save', async () => {
    const wrapper = mountForm();
    await enterFixedTerms(wrapper);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.investments.createHolding).toHaveBeenCalledTimes(1);
    expect(api.investments.updateTerms).toHaveBeenCalledWith(
      'holding-1',
      expect.objectContaining({
        expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
      }),
    );
    expect(
      api.investments.createHolding.mock.invocationCallOrder[0],
    ).toBeLessThan(api.investments.updateTerms.mock.invocationCallOrder[0]);
    expect(wrapper.emitted('saved')).toBeTruthy();
  });

  it('creates a manual Meu Porquinho holding with a positive principal', async () => {
    const wrapper = mountForm();
    await field(wrapper, 'preset').setValue('inter-meu-porquinho');
    await field(wrapper, 'account').setValue('account-1');
    await field(wrapper, 'name').setValue('Meu Porquinho');
    await field(wrapper, 'symbol').setValue('PORQUINHO');
    await continueStep(wrapper);
    await field(wrapper, 'principal').setValue('250.00');
    await field(wrapper, 'maturity-date').setValue('2027-01-01');
    await continueStep(wrapper);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.investments.createHolding).toHaveBeenCalledWith(
      expect.objectContaining({ avgCost: 25000 }),
    );
    expect(
      api.investments.createHolding.mock.calls[0][0].avgCost,
    ).not.toBeNull();
  });

  it('keeps the created holding id and permits retry after terms failure', async () => {
    api.investments.updateTerms.mockRejectedValueOnce(
      new Error('Terms failed'),
    );
    const wrapper = mountForm();
    await enterFixedTerms(wrapper);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('holding-1');
    expect(wrapper.text()).toContain('Terms failed');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.investments.createHolding).toHaveBeenCalledTimes(1);
    expect(api.investments.updateTerms).toHaveBeenCalledTimes(2);
  });

  it('offers an investment-account creation link when none exist', () => {
    const wrapper = mountForm([]);
    expect(wrapper.get('a[href="/accounts"]').exists()).toBe(true);
  });

  it('supports keyboard focus and Escape dismissal through Modal', async () => {
    const wrapper = mountForm();
    const dialog = wrapper.get('[role="dialog"]');
    expect(document.activeElement).toBeTruthy();
    await dialog.trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('close')).toBeTruthy();
  });
});

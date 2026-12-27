import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const api = vi.hoisted(() => ({
  recurring: { list: vi.fn() },
  budgets: { list: vi.fn() },
  goals: { list: vi.fn() },
  scenarios: {
    list: vi.fn(),
    get: vi.fn(),
    preview: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    duplicate: vi.fn(),
    remove: vi.fn(),
    review: vi.fn(),
    apply: vi.fn(),
  },
}));
vi.mock('../../src/api/index.js', () => ({ default: api }));
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }) }));
import ScenariosTab from '../../src/components/reports/ScenariosTab.vue';
import { useReferenceStore } from '../../src/stores/reference.js';

function button(wrapper, label) {
  return wrapper.findAll('button').find((b) => b.text() === label);
}
async function render() {
  const pinia = createPinia();
  setActivePinia(pinia);
  useReferenceStore().loaded = true;
  const wrapper = mount(ScenariosTab, {
    global: { plugins: [pinia], stubs: { LineChart: true, RouterLink: true } },
  });
  await flushPromises();
  return wrapper;
}
beforeEach(() => {
  vi.resetAllMocks();
  api.recurring.list.mockResolvedValue({ items: [] });
  api.budgets.list.mockResolvedValue({ items: [] });
  api.goals.list.mockResolvedValue({ items: [] });
  api.scenarios.list.mockResolvedValue([]);
});
describe('scenario workspace', () => {
  it('discards a preview when the definition changes while it is loading', async () => {
    let finish;
    api.scenarios.preview.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const wrapper = await render();
    await button(wrapper, 'Compare').trigger('click');
    await wrapper.get('input[type="text"]').setValue('Changed');
    finish({
      complete: true,
      differences: [],
      assumptions: [],
      warnings: [],
      issues: [],
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="Comparison"]').exists()).toBe(false);
    wrapper.unmount();
  });
  it('requires a separate review and confirmation before applying', async () => {
    api.scenarios.preview.mockResolvedValue({
      complete: true,
      currency: 'USD',
      baseline: {},
      scenario: { lowest: { balance: 100, date: '2026-01-15' }, accounts: [] },
      differences: [],
      assumptions: [],
      warnings: [],
      issues: [],
      debts: [],
      goals: [],
      changes: [
        {
          id: 'change',
          kind: 'pause',
          date: '2026-01-20',
          affectedOccurrences: 1,
          expenseDifference: -100,
        },
      ],
    });
    api.scenarios.review.mockResolvedValue({
      name: 'Subscription',
      edit: { active: false },
      current: { active: true },
      token: 'token',
    });
    api.scenarios.apply.mockResolvedValue({ applied: true });
    const wrapper = await render();
    await button(wrapper, 'Compare').trigger('click');
    await flushPromises();
    await button(wrapper, 'Review real edit').trigger('click');
    await flushPromises();
    expect(api.scenarios.apply).not.toHaveBeenCalled();
    await button(wrapper, 'Confirm this edit').trigger('click');
    await flushPromises();
    expect(api.scenarios.apply.mock.calls[0][0]).toMatchObject({
      changeId: 'change',
      token: 'token',
      confirm: true,
    });
    wrapper.unmount();
  });
  it('saves an edited definition', async () => {
    api.scenarios.create.mockResolvedValue({ id: 'saved' });
    const wrapper = await render();
    await wrapper.get('input[type="text"]').setValue('Salary change');
    await button(wrapper, 'Save').trigger('click');
    await flushPromises();
    expect(api.scenarios.create.mock.calls[0][0].name).toBe('Salary change');
    expect(wrapper.text()).toContain('Scenario saved.');
    wrapper.unmount();
  });
});

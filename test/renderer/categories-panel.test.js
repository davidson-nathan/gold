import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { defaultCategories } from '../../server/store/default-categories.js';

const api = vi.hoisted(() => ({
  categories: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    archive: vi.fn(),
  },
  accounts: { list: vi.fn() },
  settings: { get: vi.fn(), update: vi.fn() },
  data: { info: vi.fn() },
  samples: { list: vi.fn() },
  transactions: { payees: vi.fn() },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import { ApiError } from '../../src/api/client.js';
import {
  resetToastState,
  resolveConfirm,
  toastState,
} from '../../src/composables/useToast.js';
import { useAppStore } from '../../src/stores/app.js';
import { useReferenceStore } from '../../src/stores/reference.js';
import BudgetEditor from '../../src/components/budgets/BudgetEditor.vue';
import CategoryFormModal from '../../src/components/settings/CategoryFormModal.vue';
import CategoriesPanel from '../../src/components/settings/CategoriesPanel.vue';
import TransactionDrawer from '../../src/components/transactions/TransactionDrawer.vue';
import TransactionFilters from '../../src/components/transactions/TransactionFilters.vue';
import SettingsView from '../../src/views/SettingsView.vue';

const SETTINGS = {
  currency: 'USD',
  fxRates: { USD: 1, BRL: 5.4 },
  locale: 'en-US',
  theme: 'dark',
  accent: 'gold',
  firstDayOfWeek: 0,
  onboarded: true,
};

const TIMESTAMP = '2025-01-01T00:00:00.000Z';

/**
 * @param {object} [overrides] replaced top-level fields
 * @returns {object} a category as GET /api/categories lists it
 */
function makeCategory(overrides = {}) {
  return {
    id: 'cat-groceries',
    name: 'Groceries',
    kind: 'expense',
    group: 'Groceries',
    color: '#1f9d6a',
    icon: 'shopping-cart',
    archived: false,
    isDefault: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    inUse: { transactions: 0, budgets: 0, recurring: 0 },
    ...overrides,
  };
}

const GROCERIES = makeCategory();
const SALARY = makeCategory({
  id: 'cat-salary',
  name: 'Salary',
  kind: 'income',
  group: 'Income',
  color: '#2f9e8f',
  icon: 'briefcase',
});
const PETS = makeCategory({
  id: 'cat-pets',
  name: 'Pets',
  group: 'Pets',
  color: '#d64570',
  icon: 'font-awesome:solid:cat',
  isDefault: false,
});
const OLD_HOBBY = makeCategory({
  id: 'cat-old-hobby',
  name: 'Old hobby',
  group: 'Hobbies',
  archived: true,
});

/**
 * @param {string} message request message of the server
 * @param {Array<object>} details reference counts the server reports
 * @returns {ApiError} the 409 the guards of the category routes raise
 */
function inUseError(message, details) {
  return new ApiError({ status: 409, code: 'IN_USE', message, details });
}

/**
 * @param {string} color CSS color
 * @returns {string} the color as the document engine serializes it
 */
function renderedColor(color) {
  const probe = document.createElement('span');
  probe.style.background = color;
  return probe.style.background;
}

function selectByLabel(wrapper, label) {
  const labelElement = wrapper
    .findAll('label')
    .find((element) => element.text() === label);
  expect(labelElement, label).toBeTruthy();
  return wrapper.find(`#${labelElement.attributes('for')}`);
}

function optionLabels(wrapper, label) {
  return [...selectByLabel(wrapper, label).element.options].map((option) =>
    option.textContent.trim(),
  );
}

function buttonByText(wrapper, text) {
  const button = wrapper
    .findAll('button')
    .find((element) => element.text() === text);
  expect(button, text).toBeTruthy();
  return button;
}

function colorOptions(wrapper) {
  return wrapper
    .findAll('[data-color-option]')
    .map((option) => option.attributes('data-color-option'));
}

function rowIds(wrapper, selector) {
  return wrapper
    .findAll(`${selector} [data-category-row]`)
    .map((row) => row.attributes('data-category-row'));
}

function successToasts() {
  return toastState.toasts
    .filter((toast) => toast.type === 'success')
    .map((toast) => toast.message);
}

async function clickSave(wrapper) {
  await buttonByText(wrapper, 'Save').trigger('click');
  await flushPromises();
}

/**
 * Opens the row menu of a category and chooses one entry.
 *
 * @param {import('@vue/test-utils').VueWrapper} wrapper mounted panel
 * @param {string} id category id
 * @param {string} label entry text
 */
async function chooseAction(wrapper, id, label) {
  await wrapper
    .get(`[data-category-row="${id}"] [aria-haspopup]`)
    .trigger('click');
  await buttonByText(wrapper.get(`[data-category-row="${id}"]`), label).trigger(
    'click',
  );
  await flushPromises();
}

function mountForm(props = {}) {
  return mount(CategoryFormModal, { props: { open: true, ...props } });
}

async function mountPanel() {
  const wrapper = mount(CategoriesPanel);
  await flushPromises();
  return wrapper;
}

async function mountSettings(path = '/settings') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/settings', name: 'settings', component: SettingsView }],
  });
  await router.push(path);
  await router.isReady();

  const wrapper = mount(SettingsView, {
    attachTo: document.body,
    global: { plugins: [router] },
  });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  setActivePinia(createPinia());
  const app = useAppStore();
  app.settings = { ...SETTINGS };

  vi.clearAllMocks();
  api.settings.get.mockResolvedValue({ ...SETTINGS });
  api.settings.update.mockImplementation(async (partial) => ({
    ...SETTINGS,
    ...partial,
  }));
  api.data.info.mockResolvedValue({
    dataDir: '/home/dev/.config/Gold/data',
    backups: [],
  });
  api.samples.list.mockResolvedValue({
    currency: 'USD',
    hasData: false,
    datasets: [],
    batches: [],
  });
  api.accounts.list.mockResolvedValue({ items: [] });
  api.categories.list.mockResolvedValue({ items: [GROCERIES, SALARY] });
  api.transactions.payees.mockResolvedValue({ items: [] });
});

afterEach(() => {
  resetToastState();
});

describe('CategoryFormModal', () => {
  it('emits the trimmed category on save', async () => {
    const wrapper = mountForm({ categories: [GROCERIES, SALARY] });

    await selectByLabel(wrapper, 'Name').setValue('  Pets  ');
    await selectByLabel(wrapper, 'Kind').setValue('income');
    await selectByLabel(wrapper, 'Group').setValue('  Animals  ');
    await wrapper.get('[data-color-option="#d64570"]').trigger('click');
    await selectByLabel(wrapper, 'Icon').setValue('wallet');
    await clickSave(wrapper);

    expect(wrapper.emitted('submit')).toEqual([
      [
        {
          name: 'Pets',
          kind: 'income',
          group: 'Animals',
          color: '#d64570',
          icon: 'wallet',
          essential: false,
        },
      ],
    ]);
  });

  it('blocks the submit while the name is empty', async () => {
    const wrapper = mountForm();

    await clickSave(wrapper);
    await wrapper.get('form[data-form="category"]').trigger('submit');

    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.text()).toContain('Name is required.');
    expect(api.categories.create).not.toHaveBeenCalled();
  });

  it('uses the name as the group and the default icon when left empty', async () => {
    const wrapper = mountForm();

    await selectByLabel(wrapper, 'Name').setValue('Pets');
    await clickSave(wrapper);

    expect(wrapper.emitted('submit')[0][0]).toEqual({
      name: 'Pets',
      kind: 'expense',
      group: 'Pets',
      color: '#1f9d6a',
      icon: 'tag',
      essential: false,
    });
  });

  it('offers the colors of the default categories and the current one', () => {
    const expected = [
      ...new Set(defaultCategories().map((category) => category.color)),
    ].sort();

    const create = mountForm();
    expect([...colorOptions(create)].sort()).toEqual(expected);

    const edit = mountForm({ category: { ...PETS, color: '#123456' } });
    const editOptions = colorOptions(edit);
    expect(editOptions.at(-1)).toBe('#123456');
    expect([...editOptions].sort()).toEqual([...expected, '#123456'].sort());
    expect(
      edit.get('[data-color-option="#123456"]').attributes('aria-pressed'),
    ).toBe('true');
  });

  it('prefills the edited category and keeps an icon that is not vendored', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const wrapper = mountForm({
      category: { ...PETS, icon: 'paw' },
      categories: [GROCERIES],
    });

    expect(selectByLabel(wrapper, 'Name').element.value).toBe('Pets');
    expect(selectByLabel(wrapper, 'Kind').element.value).toBe('expense');
    expect(selectByLabel(wrapper, 'Group').element.value).toBe('Pets');
    expect(selectByLabel(wrapper, 'Icon').element.value).toBe('paw');
    expect(optionLabels(wrapper, 'Icon').slice(0, 2)).toEqual([
      'Paw',
      'Arrow down',
    ]);
    expect(wrapper.get('[data-category-preview]').text()).toContain('Pets');
  });

  it('suggests the group names of the selected kind and accepts free text', async () => {
    const wrapper = mountForm({
      categories: [
        GROCERIES,
        makeCategory({ id: 'cat-rent', name: 'Rent', group: 'Housing' }),
        SALARY,
      ],
    });
    const suggestions = () =>
      wrapper
        .findAll('datalist option')
        .map((option) => option.attributes('value'));

    expect(suggestions()).toEqual(['Groceries', 'Housing']);

    await selectByLabel(wrapper, 'Name').setValue('Side gig');
    await selectByLabel(wrapper, 'Group').setValue('My own group');
    await selectByLabel(wrapper, 'Kind').setValue('income');
    expect(suggestions()).toEqual(['Income']);

    await clickSave(wrapper);
    expect(wrapper.emitted('submit')[0][0].group).toBe('My own group');
    expect(wrapper.emitted('submit')[0][0].kind).toBe('income');
  });

  it('shows the message and the details of a rejected save in the form', () => {
    const wrapper = mountForm({
      error: {
        message: 'The category kind cannot change while it is referenced.',
        details: [
          {
            field: 'transactions',
            count: 2,
            message: 'Referenced by 2 transactions.',
          },
        ],
      },
    });
    const alert = wrapper.get('[data-form-error]');

    expect(alert.text()).toContain(
      'The category kind cannot change while it is referenced.',
    );
    expect(alert.text()).toContain('Referenced by 2 transactions.');
  });

  it('shows a server validation detail under its field', () => {
    const wrapper = mountForm({
      error: {
        message: 'Request is not valid.',
        details: [{ field: 'name', message: 'Must be at most 60 characters.' }],
      },
    });

    expect(selectByLabel(wrapper, 'Name').attributes('aria-invalid')).toBe(
      'true',
    );
    expect(wrapper.get('[data-form="category"]').text()).toContain(
      'Must be at most 60 characters.',
    );
  });

  it('disables Save while submitting', async () => {
    const wrapper = mountForm({ submitting: true });
    const save = buttonByText(wrapper, 'Saving...');

    expect(save.attributes('disabled')).toBeDefined();
    await save.trigger('click');
    await wrapper.get('form[data-form="category"]').trigger('submit');

    expect(wrapper.emitted('submit')).toBeUndefined();
  });

  it('emits close from the cancel button', async () => {
    const wrapper = mountForm();

    await buttonByText(wrapper, 'Cancel').trigger('click');

    expect(wrapper.emitted('close')).toHaveLength(1);
  });
});

describe('CategoriesPanel', () => {
  it('lists the active categories under their kind with name, group and color', async () => {
    api.categories.list.mockResolvedValue({ items: [PETS, GROCERIES, SALARY] });
    const wrapper = await mountPanel();

    expect(rowIds(wrapper, '[data-category-kind="expense"]')).toEqual([
      PETS.id,
      GROCERIES.id,
    ]);
    expect(rowIds(wrapper, '[data-category-kind="income"]')).toEqual([
      SALARY.id,
    ]);

    const row = wrapper.get(`[data-category-row="${GROCERIES.id}"]`);
    expect(row.get('.category-name').text()).toBe('Groceries');
    expect(row.get('.category-group').text()).toBe('Groceries');
    expect(row.get('svg').attributes('aria-hidden')).toBe('true');
    expect(row.get('.category-swatch').element.style.background).toBe(
      renderedColor(GROCERIES.color),
    );
  });

  it('keeps archived categories in a collapsed group of their own', async () => {
    api.categories.list.mockResolvedValue({
      items: [GROCERIES, { ...SALARY, archived: true }],
    });
    const wrapper = await mountPanel();
    const archived = wrapper.get('details[data-category-archived]');

    expect(archived.element.open).toBe(false);
    expect(archived.get('summary').text()).toBe('Archived (1)');
    expect(rowIds(wrapper, 'details[data-category-archived]')).toEqual([
      SALARY.id,
    ]);
    expect(wrapper.find('[data-category-kind="income"]').exists()).toBe(false);
  });

  it('loads the reference data when no view loaded it yet', async () => {
    const wrapper = await mountPanel();
    const reference = useReferenceStore();

    expect(api.categories.list).toHaveBeenCalledTimes(1);
    expect(api.accounts.list).toHaveBeenCalledTimes(1);
    expect(reference.categories).toEqual([GROCERIES, SALARY]);
    expect(wrapper.find('[data-loading]').exists()).toBe(false);
  });

  it('shows the panel for the categories section query of the settings', async () => {
    const { wrapper } = await mountSettings('/settings?section=categories');

    const panel = wrapper.get('[data-settings-section="categories"]');
    expect(panel.isVisible()).toBe(true);
    expect(wrapper.get('[data-settings-section="general"]').isVisible()).toBe(
      false,
    );
    expect(wrapper.get('[data-settings-section="currency"]').isVisible()).toBe(
      false,
    );
    expect(
      wrapper
        .findAll('.settings-link')
        .map((link) => link.attributes('aria-current')),
    ).toEqual([undefined, undefined, undefined, undefined, 'page', undefined]);
    expect(panel.text()).toContain('Groceries');
    wrapper.unmount();
  });

  it('creates a category through the API and reloads the reference store', async () => {
    let items = [GROCERIES, SALARY];
    api.categories.list.mockImplementation(async () => ({ items }));
    api.categories.create.mockImplementation(async (body) => {
      const created = makeCategory({
        ...body,
        id: 'cat-hobbies',
        isDefault: false,
      });
      items = [...items, created];
      return created;
    });
    const { wrapper } = await mountSettings('/settings?section=categories');
    const reference = useReferenceStore();
    expect(reference.categories.map((category) => category.name)).toEqual([
      'Groceries',
      'Salary',
    ]);

    await wrapper.get('[data-category-action="new"]').trigger('click');
    expect(wrapper.get('[role="dialog"] h2').text()).toBe('New category');
    await selectByLabel(wrapper, 'Name').setValue('Hobbies');
    await clickSave(wrapper);

    expect(api.categories.create).toHaveBeenCalledTimes(1);
    expect(api.categories.create).toHaveBeenCalledWith({
      name: 'Hobbies',
      kind: 'expense',
      group: 'Hobbies',
      color: '#1f9d6a',
      icon: 'tag',
      essential: false,
    });
    expect(api.categories.list).toHaveBeenCalledTimes(2);
    expect(reference.categories.map((category) => category.name)).toEqual([
      'Groceries',
      'Salary',
      'Hobbies',
    ]);
    expect(wrapper.find('[data-form="category"]').exists()).toBe(false);
    expect(successToasts()).toEqual(['Category created.']);
    wrapper.unmount();
  });

  it('updates a category from the prefilled form', async () => {
    api.categories.list.mockResolvedValue({ items: [PETS, GROCERIES] });
    api.categories.update.mockResolvedValue({ ...PETS, name: 'Pet care' });
    const wrapper = await mountPanel();

    await chooseAction(wrapper, PETS.id, 'Edit');
    expect(wrapper.get('[role="dialog"] h2').text()).toBe('Edit category');
    expect(selectByLabel(wrapper, 'Name').element.value).toBe('Pets');
    await selectByLabel(wrapper, 'Name').setValue('Pet care');
    await clickSave(wrapper);

    expect(api.categories.update).toHaveBeenCalledWith(PETS.id, {
      name: 'Pet care',
      kind: 'expense',
      group: 'Pets',
      color: '#d64570',
      icon: 'font-awesome:solid:cat',
      essential: false,
    });
    expect(successToasts()).toEqual(['Category updated.']);
    expect(api.categories.list).toHaveBeenCalledTimes(2);
  });

  it('renders the detail message of an IN_USE error next to the list', async () => {
    api.categories.list.mockResolvedValue({ items: [PETS, GROCERIES] });
    api.categories.remove.mockRejectedValue(
      inUseError('Category is in use.', [
        {
          field: 'transactions',
          count: 2,
          message: 'Referenced by 2 transactions.',
        },
      ]),
    );
    const wrapper = await mountPanel();

    await chooseAction(wrapper, PETS.id, 'Delete');
    resolveConfirm(true);
    await flushPromises();

    expect(api.categories.remove).toHaveBeenCalledWith(PETS.id);
    const alert = wrapper.get('[data-category-error]');
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toContain('Category is in use.');
    expect(
      wrapper.findAll('[data-category-error] li').map((item) => item.text()),
    ).toEqual(['Referenced by 2 transactions.']);
    expect(successToasts()).toEqual([]);
  });

  it('renders the detail messages of a rejected edit in the form', async () => {
    api.categories.list.mockResolvedValue({ items: [PETS, GROCERIES] });
    api.categories.update.mockRejectedValue(
      inUseError('The category kind cannot change while it is referenced.', [
        {
          field: 'transactions',
          count: 1,
          message: 'Referenced by 1 transaction.',
        },
      ]),
    );
    const wrapper = await mountPanel();

    await chooseAction(wrapper, PETS.id, 'Edit');
    await selectByLabel(wrapper, 'Kind').setValue('income');
    await clickSave(wrapper);

    expect(api.categories.update).toHaveBeenCalledWith(PETS.id, {
      name: 'Pets',
      kind: 'income',
      group: 'Pets',
      color: '#d64570',
      icon: 'font-awesome:solid:cat',
      essential: false,
    });
    const alert = wrapper.get('[data-form="category"] [data-form-error]');
    expect(alert.text()).toContain(
      'The category kind cannot change while it is referenced.',
    );
    expect(alert.text()).toContain('Referenced by 1 transaction.');
    expect(wrapper.find('[data-category-error]').exists()).toBe(false);
  });

  it('asks for confirmation before a delete', async () => {
    api.categories.list.mockResolvedValue({ items: [PETS, GROCERIES] });
    const wrapper = await mountPanel();

    await chooseAction(wrapper, PETS.id, 'Delete');
    expect(api.categories.remove).not.toHaveBeenCalled();
    expect(toastState.confirm).toMatchObject({ danger: true });
    expect(toastState.confirm.confirmLabel).toBe('Delete');

    resolveConfirm(false);
    await flushPromises();

    expect(api.categories.remove).not.toHaveBeenCalled();
  });

  it('deletes a custom category after confirmation', async () => {
    api.categories.list.mockResolvedValue({ items: [PETS, GROCERIES] });
    api.categories.remove.mockResolvedValue(null);
    const wrapper = await mountPanel();

    await chooseAction(wrapper, PETS.id, 'Delete');
    resolveConfirm(true);
    await flushPromises();

    expect(api.categories.remove).toHaveBeenCalledWith(PETS.id);
    expect(successToasts()).toEqual(['Category deleted.']);
    expect(api.categories.list).toHaveBeenCalledTimes(2);
  });

  it('sends no delete request for a default category', async () => {
    const wrapper = await mountPanel();

    await wrapper
      .get(`[data-category-row="${GROCERIES.id}"] [aria-haspopup]`)
      .trigger('click');
    const entries = wrapper
      .findAll(`[data-category-row="${GROCERIES.id}"] [role="menuitem"]`)
      .map((item) => item.text());

    expect(entries).toEqual(['Edit', 'Archive']);
    resolveConfirm(true);
    await flushPromises();

    expect(api.categories.remove).not.toHaveBeenCalled();
    expect(toastState.confirm).toBeNull();
  });

  it('archives and restores through the archive endpoint', async () => {
    let items = [PETS, { ...SALARY, archived: true }];
    api.categories.list.mockImplementation(async () => ({ items }));
    api.categories.archive.mockImplementation(async (id, archived) => {
      items = items.map((item) =>
        item.id === id ? { ...item, archived } : item,
      );
      return items.find((item) => item.id === id);
    });
    const wrapper = await mountPanel();

    await chooseAction(wrapper, PETS.id, 'Archive');
    expect(api.categories.archive).toHaveBeenLastCalledWith(PETS.id, true);
    expect(rowIds(wrapper, 'details[data-category-archived]')).toEqual([
      PETS.id,
      SALARY.id,
    ]);
    expect(wrapper.find('[data-category-kind="expense"]').exists()).toBe(false);

    wrapper.get('details[data-category-archived]').element.open = true;
    await chooseAction(wrapper, SALARY.id, 'Restore');
    expect(api.categories.archive).toHaveBeenLastCalledWith(SALARY.id, false);

    expect(rowIds(wrapper, '[data-category-kind="income"]')).toEqual([
      SALARY.id,
    ]);
    expect(rowIds(wrapper, 'details[data-category-archived]')).toEqual([
      PETS.id,
    ]);
    expect(successToasts()).toEqual([
      'Category archived.',
      'Category restored.',
    ]);
    expect(api.categories.list).toHaveBeenCalledTimes(3);
  });

  it('renders a default-category guard of the server next to the list', async () => {
    api.categories.list.mockResolvedValue({ items: [PETS, GROCERIES] });
    api.categories.remove.mockRejectedValueOnce(
      inUseError('Default categories cannot be deleted.', [
        {
          field: 'isDefault',
          message: 'Archive the category instead of deleting it.',
        },
      ]),
    );
    const wrapper = await mountPanel();

    await chooseAction(wrapper, PETS.id, 'Delete');
    resolveConfirm(true);
    await flushPromises();

    expect(wrapper.get('[data-category-error]').text()).toContain(
      'Archive the category instead of deleting it.',
    );
  });
});

describe('category pickers', () => {
  it('offers the active categories only and keeps the one of the edited transaction', async () => {
    const props = {
      open: true,
      accountsByType: {},
      categories: [GROCERIES, OLD_HOBBY],
    };

    const fresh = mount(TransactionDrawer, { props });
    await flushPromises();
    await selectByLabel(fresh, 'Category').trigger('focus');
    expect(
      fresh.findAll('[role=option]').map((option) => option.text()),
    ).toEqual(['Groceries']);

    const editing = mount(TransactionDrawer, {
      props: {
        ...props,
        transaction: {
          kind: 'expense',
          date: '2026-12-10',
          categoryId: OLD_HOBBY.id,
        },
      },
    });
    await flushPromises();
    expect(selectByLabel(editing, 'Category').element.value).toBe('Old hobby');
    await selectByLabel(editing, 'Category').trigger('focus');
    expect(
      editing.findAll('[role=option]').map((option) => option.text()),
    ).toEqual(['Groceries', 'Old hobby']);
  });

  it('offers the active categories only and keeps the selected filter', () => {
    const props = { accounts: [], categories: [GROCERIES, OLD_HOBBY] };

    const fresh = mount(TransactionFilters, {
      props: { ...props, filters: {} },
    });
    expect(optionLabels(fresh, 'Category')).toEqual([
      'All categories',
      'Groceries (expense)',
    ]);

    const filtered = mount(TransactionFilters, {
      props: { ...props, filters: { categoryId: OLD_HOBBY.id } },
    });
    expect(optionLabels(filtered, 'Category')).toEqual([
      'All categories',
      'Groceries (expense)',
      'Old hobby (expense)',
    ]);
  });

  it('offers the active categories only and keeps the prefilled scope', async () => {
    const props = {
      open: true,
      month: '2026-12',
      items: [],
      categories: [GROCERIES, OLD_HOBBY],
    };

    const fresh = mount(BudgetEditor, { props });
    await flushPromises();
    expect(optionLabels(fresh, 'Category')).toEqual([
      'Select a category',
      'Groceries',
    ]);
    await selectByLabel(fresh, 'Budget type').setValue('group');
    expect(optionLabels(fresh, 'Group')).toEqual([
      'Select a group',
      'Groceries',
    ]);

    const prefilled = mount(BudgetEditor, {
      props: {
        ...props,
        prefill: { scopeType: 'category', scopeId: OLD_HOBBY.id },
      },
    });
    await flushPromises();
    expect(optionLabels(prefilled, 'Category')).toEqual([
      'Select a category',
      'Groceries',
      'Old hobby',
    ]);
    expect(selectByLabel(prefilled, 'Category').element.value).toBe(
      OLD_HOBBY.id,
    );
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import Badge from '../../src/components/ui/Badge.vue';
import Button from '../../src/components/ui/Button.vue';
import Card from '../../src/components/ui/Card.vue';
import DropdownMenu from '../../src/components/ui/DropdownMenu.vue';
import EmptyState from '../../src/components/ui/EmptyState.vue';
import ProgressBar from '../../src/components/ui/ProgressBar.vue';
import SegmentedControl from '../../src/components/ui/SegmentedControl.vue';
import StatCard from '../../src/components/ui/StatCard.vue';
import Tabs from '../../src/components/ui/Tabs.vue';
import Toggle from '../../src/components/ui/Toggle.vue';

const ROOT = process.cwd();
const COMPONENTS_DIR = join(ROOT, 'src/components/ui');

const TABS = [
  { id: 'upcoming', label: 'Upcoming', icon: 'calendar' },
  { id: 'subscriptions', label: 'Subscriptions' },
  { id: 'bills', label: 'Bills' },
];

const UPCOMING = { modelValue: 'upcoming', tabs: TABS };

const MENU_ITEMS = [
  { id: 'edit', label: 'Edit', icon: 'pencil' },
  { id: 'archive', label: 'Archive', disabled: true },
  { id: 'delete', label: 'Delete', icon: 'trash-2', danger: true },
];

const SEGMENTS = [
  { value: 'category', label: 'Category' },
  { value: 'group', label: 'Group' },
  { value: 'hidden', label: 'Hidden', disabled: true },
];

function mountMenu(props = {}, slots) {
  return mount(DropdownMenu, {
    attachTo: 'body',
    props: { items: MENU_ITEMS, label: 'Row actions', ...props },
    slots,
  });
}

function menuEntries(wrapper) {
  return wrapper.findAll('[role="menuitem"]');
}

function menuElement(wrapper) {
  return wrapper.find('[role="menu"]');
}

function tabButtons(wrapper) {
  return wrapper.findAll('[role="tab"]');
}

function activeElement(wrapper) {
  return wrapper.element.ownerDocument.activeElement;
}

function componentFiles() {
  return readdirSync(COMPONENTS_DIR).filter((file) => file.endsWith('.vue'));
}

/** @returns {[string, string][]} [attributes, css] of every style block */
function styleBlocks(source) {
  return [...source.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)].map(
    (block) => [block[1], block[2]],
  );
}

/** @returns {string} template block without its surrounding whitespace */
function templateOf(source) {
  return /<template>([\s\S]*)<\/template>/.exec(source)?.[1] ?? '';
}

/** @returns {string} script block without its surrounding whitespace */
function scriptOf(source) {
  return /<script[^>]*>([\s\S]*?)<\/script>/.exec(source)?.[1] ?? '';
}

/**
 * Dispatches the press that precedes a click, using the event class of the
 * document that owns the element.
 *
 * @param {Element} element pressed element
 * @returns {void}
 */
function pressPointer(element) {
  const { Event } = element.ownerDocument.defaultView;
  element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
}

describe('UI primitives', () => {
  it('style themselves with design tokens only', () => {
    const files = componentFiles();
    expect(files.length).toBeGreaterThanOrEqual(11);

    for (const file of files) {
      const source = readFileSync(join(COMPONENTS_DIR, file), 'utf8');
      const blocks = styleBlocks(source);
      expect(blocks.length, file).toBeGreaterThan(0);

      for (const [attributes, css] of blocks) {
        expect(attributes, file).toContain('scoped');
        expect(css, file).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(css, file).not.toMatch(/\brgba?\(/);
        expect(css, file).not.toMatch(/\bhsla?\(/);
      }
    }
  });

  it('keep inline styling to dynamic bindings and load no remote asset', () => {
    for (const file of componentFiles()) {
      const source = readFileSync(join(COMPONENTS_DIR, file), 'utf8');
      const template = templateOf(source);
      const blocks = styleBlocks(source);

      expect(template, file).not.toMatch(/(^|\s)style\s*=\s*"/);
      expect(template, file).not.toMatch(/https?:\/\//);
      expect(template, file).not.toContain('<style');

      for (const [attributes, css] of blocks) {
        expect(attributes, file).not.toMatch(/https?:\/\//);
        expect(css, file).not.toContain('url(');
        expect(css, file).not.toContain('@import');
      }
    }
  });

  it('document their props and emits with JSDoc', () => {
    for (const file of componentFiles()) {
      const script = scriptOf(readFileSync(join(COMPONENTS_DIR, file), 'utf8'));

      expect(script, file).toMatch(/\/\*\*[\s\S]*?\*\//);
      if (/defineProps\(|props:\s*\{/.test(script)) {
        expect(script, file).toMatch(/@property \{|^\s+\/\*\* .+ \*\/$/m);
      }
      if (script.includes('defineEmits(')) {
        expect(script, file).toMatch(/@type \{\(event: '/);
      }
    }
  });
});

describe('Button', () => {
  it('renders its slot inside a button element', () => {
    const wrapper = mount(Button, { slots: { default: 'Save changes' } });

    expect(wrapper.element.tagName).toBe('BUTTON');
    expect(wrapper.attributes('type')).toBe('button');
    expect(wrapper.text()).toBe('Save changes');
  });

  it('applies every variant and size class', () => {
    for (const variant of ['primary', 'secondary', 'ghost', 'danger']) {
      const small = mount(Button, { props: { variant, size: 'sm' } });
      const medium = mount(Button, { props: { variant, size: 'md' } });

      expect(small.classes()).toEqual(['btn', `btn-${variant}`, 'btn-sm']);
      expect(medium.classes()).toEqual(['btn', `btn-${variant}`, 'btn-md']);
    }
  });

  it('defaults to a medium secondary button', () => {
    const wrapper = mount(Button, { slots: { default: 'Cancel' } });

    expect(wrapper.classes()).toEqual(['btn', 'btn-secondary', 'btn-md']);
  });

  it('emits click with the native event', async () => {
    const wrapper = mount(Button, { slots: { default: 'Save' } });

    await wrapper.trigger('click');

    expect(wrapper.emitted('click')).toHaveLength(1);
    expect(wrapper.emitted('click')[0][0].type).toBe('click');
  });

  it('reflects disabled and stays silent while disabled', async () => {
    const wrapper = mount(Button, {
      props: { disabled: true },
      slots: { default: 'Save' },
    });
    const button = wrapper.find('button');

    expect(button.attributes('disabled')).toBeDefined();
    expect(button.element.disabled).toBe(true);

    await wrapper.trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();

    await wrapper.setProps({ disabled: false });
    expect(button.attributes('disabled')).toBeUndefined();

    await wrapper.trigger('click');
    expect(wrapper.emitted('click')).toHaveLength(1);
  });

  it('reflects the type prop and forwards native attributes', () => {
    const wrapper = mount(Button, {
      attrs: { title: 'Saves the form', 'data-action': 'save' },
      props: { type: 'submit' },
    });

    expect(wrapper.attributes('type')).toBe('submit');
    expect(wrapper.attributes('title')).toBe('Saves the form');
    expect(wrapper.attributes('data-action')).toBe('save');
  });
});

describe('Card', () => {
  it('renders its default, header and footer slots', () => {
    const wrapper = mount(Card, {
      slots: {
        header: '<h2>Accounts</h2>',
        default: '<p class="body">Three accounts</p>',
        footer: '<button type="button">Add account</button>',
      },
    });

    expect(wrapper.element.tagName).toBe('SECTION');
    expect(wrapper.find('.card-header h2').text()).toBe('Accounts');
    expect(wrapper.find('.card-body .body').text()).toBe('Three accounts');
    expect(wrapper.find('.card-footer button').text()).toBe('Add account');
    expect(wrapper.find('h3').exists()).toBe(false);
  });

  it('renders the title and subtitle props', () => {
    const wrapper = mount(Card, {
      props: { title: 'Spending', subtitle: 'December 2026' },
      slots: { default: '<p>$1,234.00</p>' },
    });

    expect(wrapper.find('.card-header h3').text()).toBe('Spending');
    expect(wrapper.find('.card-subtitle').text()).toBe('December 2026');
    expect(wrapper.find('.card-body').text()).toBe('$1,234.00');
    expect(wrapper.find('.card-footer').exists()).toBe(false);
  });

  it('omits the header and footer when they carry nothing', () => {
    const wrapper = mount(Card, { slots: { default: 'Only a body' } });

    expect(wrapper.find('.card-header').exists()).toBe(false);
    expect(wrapper.find('.card-footer').exists()).toBe(false);
    expect(wrapper.find('.card-body').text()).toBe('Only a body');
  });
});

describe('Badge', () => {
  it('applies its tone class', () => {
    const tones = ['neutral', 'success', 'warning', 'danger', 'info'];

    for (const tone of tones) {
      const wrapper = mount(Badge, {
        props: { tone },
        slots: { default: `${tone} status` },
      });

      expect(wrapper.classes(), tone).toContain('badge');
      expect(wrapper.classes(), tone).toContain(`badge-${tone}`);
      expect(wrapper.text(), tone).toBe(`${tone} status`);
    }
  });

  it('defaults to the neutral tone', () => {
    const wrapper = mount(Badge, { slots: { default: 'Pending' } });

    expect(wrapper.element.tagName).toBe('SPAN');
    expect(wrapper.classes()).toEqual(['badge', 'badge-neutral']);
  });
});

describe('ProgressBar', () => {
  function track(wrapper) {
    return wrapper.find('[role="progressbar"]');
  }

  function fillWidth(wrapper) {
    return wrapper.find('.progress-fill').element.style.width;
  }

  it('renders role progressbar with its aria values', () => {
    const wrapper = mount(ProgressBar, {
      props: { value: 42.4, label: 'Budget used' },
    });

    expect(track(wrapper).attributes('aria-valuemin')).toBe('0');
    expect(track(wrapper).attributes('aria-valuemax')).toBe('100');
    expect(track(wrapper).attributes('aria-valuenow')).toBe('42');
    expect(track(wrapper).attributes('aria-label')).toBe('Budget used');
    expect(fillWidth(wrapper)).toBe('42%');
    expect(wrapper.find('.progress-head span').text()).toBe('Budget used');
    expect(wrapper.find('.progress-head .numeric').text()).toBe('42%');
  });

  it('clamps the value and width to the 0..100 range', () => {
    const over = mount(ProgressBar, { props: { value: 140 } });
    const under = mount(ProgressBar, { props: { value: -25 } });
    const unknown = mount(ProgressBar, { props: { value: Number.NaN } });

    expect(track(over).attributes('aria-valuenow')).toBe('100');
    expect(fillWidth(over)).toBe('100%');
    expect(track(under).attributes('aria-valuenow')).toBe('0');
    expect(fillWidth(under)).toBe('0%');
    expect(track(unknown).attributes('aria-valuenow')).toBe('0');
    expect(fillWidth(unknown)).toBe('0%');
  });

  it('applies its tone class to the fill', () => {
    for (const tone of ['accent', 'income', 'warning', 'danger']) {
      const wrapper = mount(ProgressBar, { props: { tone, value: 10 } });
      const fill = wrapper.find('.progress-fill');

      expect(fill.classes(), tone).toContain('progress-fill');
      expect(fill.classes(), tone).toContain(`progress-fill-${tone}`);
    }
  });

  it('draws the marker inside the track when one is given', () => {
    const marked = mount(ProgressBar, { props: { value: 60, marker: 45.5 } });
    const plain = mount(ProgressBar, { props: { value: 60 } });
    const marker = marked.find('.progress-marker');

    expect(marker.exists()).toBe(true);
    expect(marker.attributes('aria-hidden')).toBe('true');
    expect(marker.element.style.left).toBe('45.5%');
    expect(plain.find('.progress-marker').exists()).toBe(false);
  });

  it('clamps the marker to the track and hides a non-finite one', () => {
    const over = mount(ProgressBar, { props: { value: 10, marker: 140 } });
    const under = mount(ProgressBar, { props: { value: 10, marker: -5 } });
    const unknown = mount(ProgressBar, {
      props: { value: 10, marker: Number.NaN },
    });

    expect(over.find('.progress-marker').element.style.left).toBe('100%');
    expect(under.find('.progress-marker').element.style.left).toBe('0%');
    expect(unknown.find('.progress-marker').exists()).toBe(false);
  });
});

describe('Toggle', () => {
  it('emits update:modelValue with the next state', async () => {
    const off = mount(Toggle, { props: { modelValue: false } });
    const on = mount(Toggle, { props: { modelValue: true } });

    await off.trigger('click');
    await on.trigger('click');

    expect(off.emitted('update:modelValue')).toEqual([[true]]);
    expect(on.emitted('update:modelValue')).toEqual([[false]]);
  });

  it('sets aria-checked from the model value', () => {
    const off = mount(Toggle, { props: { modelValue: false } });
    const on = mount(Toggle, { props: { modelValue: true } });

    expect(off.attributes('role')).toBe('switch');
    expect(off.attributes('aria-checked')).toBe('false');
    expect(on.attributes('aria-checked')).toBe('true');
  });

  it('is labelled and inert while disabled', async () => {
    const wrapper = mount(Toggle, {
      props: { modelValue: false, label: 'Auto post', disabled: true },
    });

    expect(wrapper.attributes('aria-label')).toBe('Auto post');
    expect(wrapper.find('.toggle-label').text()).toBe('Auto post');
    expect(wrapper.attributes('disabled')).toBeDefined();

    await wrapper.trigger('click');

    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });
});

describe('Tabs', () => {
  it('renders one button per entry with aria-selected on the active tab', () => {
    const wrapper = mount(Tabs, {
      props: { modelValue: 'subscriptions', tabs: TABS, label: 'Recurring' },
    });
    const list = wrapper.find('[role="tablist"]');
    const buttons = tabButtons(wrapper);

    expect(list.attributes('aria-label')).toBe('Recurring');
    expect(buttons).toHaveLength(TABS.length);
    expect(buttons.map((tab) => tab.element.tagName)).toEqual([
      'BUTTON',
      'BUTTON',
      'BUTTON',
    ]);
    expect(buttons.map((tab) => tab.text())).toEqual([
      'Upcoming',
      'Subscriptions',
      'Bills',
    ]);
    expect(buttons.map((tab) => tab.attributes('aria-selected'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(buttons.map((tab) => tab.attributes('tabindex'))).toEqual([
      '-1',
      '0',
      '-1',
    ]);
    expect(buttons[0].find('svg').exists()).toBe(true);
  });

  it('emits update:modelValue with the clicked tab id', async () => {
    const wrapper = mount(Tabs, { props: UPCOMING });

    await tabButtons(wrapper)[2].trigger('click');

    expect(wrapper.emitted('update:modelValue')).toEqual([['bills']]);
  });

  it('ignores disabled tabs', async () => {
    const tabs = [
      { id: 'overview', label: 'Overview' },
      { id: 'spending', label: 'Spending', disabled: true },
    ];
    const wrapper = mount(Tabs, { props: { modelValue: 'overview', tabs } });
    const disabled = tabButtons(wrapper)[1];

    expect(disabled.attributes('disabled')).toBeDefined();
    expect(disabled.attributes('aria-selected')).toBe('false');

    await disabled.trigger('click');

    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('moves the selection with the arrow, Home and End keys', async () => {
    const wrapper = mount(Tabs, { attachTo: 'body', props: UPCOMING });
    const first = tabButtons(wrapper)[0];

    await first.trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(activeElement(wrapper)).toBe(tabButtons(wrapper)[1].element);

    await first.trigger('keydown', { key: 'End' });
    await flushPromises();
    expect(activeElement(wrapper)).toBe(tabButtons(wrapper)[2].element);

    await first.trigger('keydown', { key: 'Home' });
    await flushPromises();
    await first.trigger('keydown', { key: 'ArrowLeft' });
    await flushPromises();
    expect(activeElement(wrapper)).toBe(tabButtons(wrapper)[2].element);

    const emitted = wrapper.emitted('update:modelValue');
    expect(emitted.map((call) => call[0])).toEqual([
      'subscriptions',
      'bills',
      'upcoming',
      'bills',
    ]);
  });

  it('skips disabled tabs while moving with the arrow keys', async () => {
    const tabs = [
      { id: 'overview', label: 'Overview' },
      { id: 'spending', label: 'Spending', disabled: true },
      { id: 'income', label: 'Income' },
    ];
    const wrapper = mount(Tabs, { props: { modelValue: 'overview', tabs } });

    await tabButtons(wrapper)[0].trigger('keydown', { key: 'ArrowRight' });

    expect(wrapper.emitted('update:modelValue')).toEqual([['income']]);
  });
});

describe('EmptyState', () => {
  it('renders its title, description and action slot', () => {
    const wrapper = mount(EmptyState, {
      props: {
        title: 'No transactions yet',
        description: 'Record your first transaction to see it here.',
        icon: 'receipt-text',
      },
      slots: { action: '<button type="button">New transaction</button>' },
    });
    const description = wrapper.find('.empty-description');
    const action = wrapper.find('.empty-action button');

    expect(wrapper.find('.empty-title').text()).toBe('No transactions yet');
    expect(description.text()).toBe(
      'Record your first transaction to see it here.',
    );
    expect(action.text()).toBe('New transaction');
    expect(wrapper.find('.empty-icon svg').exists()).toBe(true);
  });

  it('falls back to a default title and hides what is not given', () => {
    const wrapper = mount(EmptyState);

    expect(wrapper.find('.empty-title').text()).toBe('Nothing here yet');
    expect(wrapper.find('.empty-description').exists()).toBe(false);
    expect(wrapper.find('.empty-action').exists()).toBe(false);
    expect(wrapper.find('.empty-icon').exists()).toBe(false);
  });
});

describe('StatCard', () => {
  it('renders its label, value, hint, icon and tone', () => {
    const wrapper = mount(StatCard, {
      props: {
        label: 'Net worth',
        value: '$12,345.00',
        hint: '+2.4% in 30 days',
        tone: 'up',
        icon: 'wallet',
      },
    });

    expect(wrapper.element.tagName).toBe('ARTICLE');
    expect(wrapper.classes()).toContain('stat-card-up');
    expect(wrapper.find('.stat-label').text()).toBe('Net worth');
    expect(wrapper.find('.stat-value').text()).toBe('$12,345.00');
    expect(wrapper.find('.stat-hint').text()).toBe('+2.4% in 30 days');
    expect(wrapper.find('.stat-heading svg').exists()).toBe(true);
  });

  it('omits the hint and icon when they are not given', () => {
    const wrapper = mount(StatCard, { props: { label: 'Cash', value: 500 } });

    expect(wrapper.classes()).toContain('stat-card-neutral');
    expect(wrapper.find('.stat-value').text()).toBe('500');
    expect(wrapper.find('.stat-hint').exists()).toBe(false);
    expect(wrapper.find('svg').exists()).toBe(false);
  });
});

describe('SegmentedControl', () => {
  it('renders one pressed toggle per option', () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'group', options: SEGMENTS, label: 'Group by' },
    });
    const buttons = wrapper.findAll('[aria-pressed]');

    expect(wrapper.attributes('role')).toBe('group');
    expect(wrapper.attributes('aria-label')).toBe('Group by');
    expect(buttons).toHaveLength(SEGMENTS.length);
    expect(buttons.map((button) => button.text())).toEqual([
      'Category',
      'Group',
      'Hidden',
    ]);
    expect(buttons[2].attributes('disabled')).toBeDefined();

    const pressed = buttons.map((button) => button.attributes('aria-pressed'));
    expect(pressed).toEqual(['false', 'true', 'false']);
  });

  it('emits update:modelValue when a segment is clicked', async () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'category', options: SEGMENTS },
    });
    const segments = wrapper.findAll('button');

    await segments[1].trigger('click');
    await segments[2].trigger('click');

    expect(wrapper.emitted('update:modelValue')).toEqual([['group']]);
  });
});

describe('DropdownMenu', () => {
  it('opens on trigger click and lists its entries', async () => {
    const wrapper = mountMenu();
    const trigger = wrapper.find('.dropdown-trigger');

    expect(trigger.attributes('aria-haspopup')).toBe('menu');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(trigger.attributes('aria-label')).toBe('Row actions');
    expect(trigger.find('svg').exists()).toBe(true);
    expect(menuElement(wrapper).exists()).toBe(false);

    await trigger.trigger('click');

    const menuId = menuElement(wrapper).attributes('id');
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(trigger.attributes('aria-controls')).toBe(menuId);
    expect(menuElement(wrapper).attributes('aria-labelledby')).toBe(
      trigger.attributes('id'),
    );
    expect(menuEntries(wrapper).map((entry) => entry.text())).toEqual([
      'Edit',
      'Archive',
      'Delete',
    ]);
    expect(menuEntries(wrapper)[2].classes()).toContain('is-danger');
  });

  it('emits select with the entry id and closes', async () => {
    const wrapper = mountMenu();
    const trigger = wrapper.find('.dropdown-trigger');

    await trigger.trigger('click');
    await menuEntries(wrapper)[0].trigger('click');

    expect(wrapper.emitted('select')).toEqual([['edit']]);
    expect(menuElement(wrapper).exists()).toBe(false);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(activeElement(wrapper)).toBe(trigger.element);
  });

  it('ignores disabled entries', async () => {
    const wrapper = mountMenu();
    await wrapper.find('.dropdown-trigger').trigger('click');
    const archive = menuEntries(wrapper)[1];

    expect(archive.attributes('disabled')).toBeDefined();

    await archive.trigger('click');

    expect(wrapper.emitted('select')).toBeUndefined();
    expect(menuElement(wrapper).exists()).toBe(true);
  });

  it('closes on Esc', async () => {
    const wrapper = mountMenu();
    const trigger = wrapper.find('.dropdown-trigger');
    await trigger.trigger('click');

    await menuEntries(wrapper)[0].trigger('keydown', { key: 'Escape' });

    expect(menuElement(wrapper).exists()).toBe(false);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(wrapper.emitted('select')).toBeUndefined();
    expect(activeElement(wrapper)).toBe(trigger.element);
  });

  it('closes on a second trigger click', async () => {
    const wrapper = mountMenu();
    const trigger = wrapper.find('.dropdown-trigger');

    await trigger.trigger('click');
    expect(menuElement(wrapper).exists()).toBe(true);

    await trigger.trigger('click');
    expect(menuElement(wrapper).exists()).toBe(false);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(trigger.attributes('aria-controls')).toBeUndefined();
    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('opens with the last entry focused on ArrowUp and jumps with Home and End', async () => {
    const wrapper = mountMenu();
    await wrapper.find('.dropdown-trigger').trigger('keydown', {
      key: 'ArrowUp',
    });
    await flushPromises();

    const entries = menuEntries(wrapper);
    expect(activeElement(wrapper)).toBe(entries[2].element);

    await entries[2].trigger('keydown', { key: 'Home' });
    expect(activeElement(wrapper)).toBe(entries[0].element);

    await entries[0].trigger('keydown', { key: 'End' });
    expect(activeElement(wrapper)).toBe(entries[2].element);

    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('closes when a pointer press starts outside', async () => {
    const wrapper = mountMenu();
    const trigger = wrapper.find('.dropdown-trigger');
    await trigger.trigger('click');

    pressPointer(trigger.element);
    await nextTick();
    expect(menuElement(wrapper).exists()).toBe(true);

    pressPointer(wrapper.element.parentElement);
    await nextTick();

    expect(menuElement(wrapper).exists()).toBe(false);
    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('moves focus with the arrow keys and skips disabled entries', async () => {
    const wrapper = mountMenu();
    const trigger = wrapper.find('.dropdown-trigger');

    await trigger.trigger('keydown', { key: 'ArrowDown' });
    await flushPromises();

    const entries = menuEntries(wrapper);
    expect(entries).toHaveLength(MENU_ITEMS.length);
    expect(activeElement(wrapper)).toBe(entries[0].element);

    await entries[0].trigger('keydown', { key: 'ArrowDown' });
    await flushPromises();
    expect(activeElement(wrapper)).toBe(entries[2].element);

    await entries[2].trigger('keydown', { key: 'ArrowDown' });
    await flushPromises();
    expect(activeElement(wrapper)).toBe(entries[0].element);

    await entries[0].trigger('keydown', { key: 'ArrowUp' });
    await flushPromises();
    expect(activeElement(wrapper)).toBe(entries[2].element);

    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('renders a custom trigger without the chevron', () => {
    const wrapper = mountMenu(
      {},
      { trigger: '<span class="row-menu">Open</span>' },
    );
    const trigger = wrapper.find('.dropdown-trigger');

    expect(trigger.find('.row-menu').text()).toBe('Open');
    expect(trigger.find('svg').exists()).toBe(false);
    expect(trigger.classes()).toContain('dropdown-trigger-ghost');
    expect(trigger.attributes('aria-label')).toBe('Row actions');
  });
});

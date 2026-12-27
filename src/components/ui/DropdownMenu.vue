<script setup>
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  watch,
} from 'vue';
import Icon from './Icon.vue';

/**
 * DropdownMenu props.
 *
 * @typedef {Object} DropdownEntry
 * @property {string} id
 * @property {string} label
 * @property {string} [icon]
 * @property {boolean} [danger]
 * @property {boolean} [disabled]
 */

/** @type {{ items?: DropdownEntry[], label?: string }} */
const props = defineProps({
  items: { type: Array, default: () => [] },
  label: { type: String, default: 'Menu' },
  floating: { type: Boolean, default: false },
});

/**
 * Emits the id of the chosen entry.
 *
 * The menu opens on a trigger click and on ArrowDown or ArrowUp while the
 * trigger is focused. Arrow keys, Home and End move the focus between the
 * enabled entries, Escape closes the menu and returns the focus to the
 * trigger, and a pointer press outside the component closes it as well.
 *
 * @type {(event: 'select', payload: string) => void}
 */
const emit = defineEmits(['select']);

const uid = useId();
const triggerId = `dropdown-trigger-${uid}`;
const menuId = `dropdown-menu-${uid}`;

const dropdown = ref(null);
const trigger = ref(null);
const menu = ref(null);
const open = ref(false);
const floatingStyle = ref({ position: 'fixed', right: 'auto', margin: 0 });

function positionMenu() {
  if (!trigger.value || !menu.value) return;
  const anchor = trigger.value.getBoundingClientRect();
  const box = menu.value.getBoundingClientRect();
  const below = anchor.bottom + 4;
  floatingStyle.value = {
    position: 'fixed',
    right: 'auto',
    margin: 0,
    left: `${Math.max(4, Math.min(anchor.right - box.width, window.innerWidth - box.width - 4))}px`,
    top: `${Math.max(4, below + box.height <= window.innerHeight ? below : anchor.top - box.height - 4)}px`,
  };
}

function stopPositioning() {
  window.removeEventListener('scroll', positionMenu, true);
  window.removeEventListener('resize', positionMenu);
}

watch(open, async (value) => {
  if (!props.floating) return;
  stopPositioning();
  if (!value) return;
  await nextTick();
  if (!open.value) return;
  positionMenu();
  window.addEventListener('scroll', positionMenu, true);
  window.addEventListener('resize', positionMenu);
});

const enabledIndexes = computed(() => {
  const indexes = [];
  props.items.forEach((entry, index) => {
    if (!entry.disabled) {
      indexes.push(index);
    }
  });
  return indexes;
});

/** @returns {Element|null} entry button at an item index */
function entryElement(index) {
  return menu.value?.querySelector(`[data-index="${index}"]`) ?? null;
}

function focusEntry(index) {
  entryElement(index)?.focus();
}

/**
 * Index of the enabled entry `step` places away, wrapping at both ends.
 * A `current` below zero means the focus is on custom content inside the
 * menu; the search then starts at the first enabled entry.
 *
 * @param {number} current item index to move from
 * @param {number} step 1 to move forward or -1 to move backward
 * @returns {number} item index of the neighbouring enabled entry, -1 when
 *   no enabled entry exists
 */
function neighborIndex(current, step) {
  const enabled = enabledIndexes.value;
  if (enabled.length === 0) {
    return -1;
  }

  const position = current < 0 ? 0 : enabled.indexOf(current);
  if (position < 0) {
    return enabled[0];
  }
  return enabled[(position + step + enabled.length) % enabled.length];
}

/**
 * Opens the menu and moves the focus onto its first or last enabled entry
 * once the entries are rendered.
 *
 * @param {'first'|'last'} edge entry to focus
 * @returns {void}
 */
function openMenu(edge) {
  open.value = true;
  nextTick(() => {
    const enabled = enabledIndexes.value;
    const index = edge === 'last' ? enabled.at(-1) : enabled[0];
    if (index !== undefined) {
      focusEntry(index);
    }
  });
}

/**
 * @param {boolean} restoreFocus true to move the focus back to the trigger
 * @returns {void}
 */
function closeMenu(restoreFocus) {
  if (restoreFocus) {
    trigger.value?.focus();
  }
  open.value = false;
}

function toggle() {
  if (open.value) {
    closeMenu(false);
  } else {
    open.value = true;
  }
}

/**
 * @param {DropdownEntry} entry chosen entry
 * @returns {void}
 */
function select(entry) {
  if (entry.disabled) {
    return;
  }
  emit('select', entry.id);
  closeMenu(true);
}

/**
 * @param {PointerEvent} event pointer press anywhere in the document
 * @returns {void}
 */
function onDocumentPointerdown(event) {
  if (!open.value) {
    return;
  }
  if (event.target instanceof Node && dropdown.value?.contains(event.target)) {
    return;
  }
  open.value = false;
}

/**
 * Closes the menu once the focus leaves the component, which also covers
 * the Tab key.
 *
 * @param {FocusEvent} event focusout bubbled from inside the component
 * @returns {void}
 */
function onFocusout(event) {
  if (!open.value) {
    return;
  }
  const next = event.relatedTarget;
  if (next instanceof Node && dropdown.value?.contains(next)) {
    return;
  }
  open.value = false;
}

/**
 * @param {EventTarget|null} target element that received the keyboard event
 * @returns {number} item index of the focused entry, -1 for other content
 */
function focusedIndex(target) {
  const element =
    target instanceof Element ? target.closest('[data-index]') : null;
  const index = element ? Number(element.dataset.index) : Number.NaN;
  return Number.isInteger(index) ? index : -1;
}

/**
 * @param {KeyboardEvent} event keyboard event bubbled from the component
 * @returns {void}
 */
function onKeydown(event) {
  if (event.key === 'Escape') {
    if (open.value) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    }
    return;
  }

  if (event.target === trigger.value) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openMenu('first');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu('last');
    }
    return;
  }

  const current = focusedIndex(event.target);

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      focusEntry(neighborIndex(current, 1));
      break;
    case 'ArrowUp':
      event.preventDefault();
      focusEntry(neighborIndex(current, -1));
      break;
    case 'Home':
      event.preventDefault();
      focusEntry(enabledIndexes.value[0]);
      break;
    case 'End':
      event.preventDefault();
      focusEntry(enabledIndexes.value.at(-1));
      break;
    default:
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerdown);
});

onBeforeUnmount(() => {
  stopPositioning();
  document.removeEventListener('pointerdown', onDocumentPointerdown);
});
</script>

<template>
  <div
    ref="dropdown"
    class="dropdown"
    @keydown="onKeydown"
    @focusout="onFocusout"
  >
    <button
      :id="triggerId"
      ref="trigger"
      type="button"
      class="dropdown-trigger"
      :class="{ 'dropdown-trigger-ghost': $slots.trigger }"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      :aria-label="label"
      @click="toggle"
    >
      <slot name="trigger">
        <span>{{ label }}</span>
      </slot>
      <Icon v-if="!$slots.trigger" name="chevron-down" :size="16" />
    </button>
    <div
      v-if="open"
      :id="menuId"
      ref="menu"
      class="dropdown-menu"
      :style="floating ? floatingStyle : undefined"
      role="menu"
      :aria-labelledby="triggerId"
    >
      <button
        v-for="(entry, index) in items"
        :key="entry.id"
        :data-index="index"
        type="button"
        role="menuitem"
        class="dropdown-item"
        :class="{ 'is-danger': entry.danger }"
        :disabled="entry.disabled"
        tabindex="-1"
        @click="select(entry)"
      >
        <Icon v-if="entry.icon" :name="entry.icon" :size="16" />
        <span>{{ entry.label }}</span>
      </button>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.dropdown {
  position: relative;
  display: inline-block;
}

.dropdown-trigger {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  white-space: nowrap;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  transition:
    border-color var(--transition-fast),
    background-color var(--transition-fast);
}

.dropdown-trigger:hover {
  border-color: var(--text-muted);
}

.dropdown-trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.dropdown-trigger-ghost {
  background: transparent;
  border-color: transparent;
}

.dropdown-trigger-ghost:hover {
  background: var(--surface-2);
  border-color: transparent;
}

.dropdown-menu {
  position: absolute;
  top: 100%;
  right: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 180px;
  padding: var(--space-1);
  margin-top: var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  box-shadow: var(--shadow-md);
}

.dropdown-item {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  color: var(--text);
  text-align: left;
  border-radius: var(--radius-s);
  transition: background-color var(--transition-fast);
}

.dropdown-item:hover:not(:disabled),
.dropdown-item:focus-visible {
  color: var(--text);
  background: var(--surface-2);
}

.dropdown-item:focus-visible {
  outline: none;
  box-shadow: inset var(--focus-ring);
}

.dropdown-item.is-danger {
  color: var(--danger);
}
</style>

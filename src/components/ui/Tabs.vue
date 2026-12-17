<script setup>
import { ref } from 'vue';
import Icon from './Icon.vue';

/**
 * Tabs props.
 *
 * @typedef {Object} TabEntry
 * @property {string} id
 * @property {string} label
 * @property {string} [icon]
 * @property {boolean} [disabled]
 */

/** @type {{ modelValue?: string, tabs?: TabEntry[], label?: string }} */
const props = defineProps({
  modelValue: { type: String, default: '' },
  tabs: { type: Array, default: () => [] },
  label: { type: String, default: 'Tabs' },
});

/**
 * Emits the id of the selected tab.
 *
 * ArrowRight and ArrowLeft move to the neighbouring enabled tab with
 * wrap-around, Home and End jump to the first and last enabled tab, and the
 * selection follows the focus.
 *
 * @type {(event: 'update:modelValue', payload: string) => void}
 */
const emit = defineEmits(['update:modelValue']);

const list = ref(null);

/** @returns {number} index of the selected tab, -1 when none is selected */
function indexOfSelected() {
  return props.tabs.findIndex((tab) => tab.id === props.modelValue);
}

/**
 * Index of the next enabled tab in a direction, wrapping at both ends.
 * Without a selected tab the search starts before the first tab when moving
 * forward and at the first tab when moving backward.
 *
 * @param {number} current index to move from
 * @param {number} step 1 to move forward or -1 to move backward
 * @returns {number} index of the neighbouring enabled tab, -1 when none exists
 */
function indexOfNeighbor(current, step) {
  const tabs = props.tabs;
  const count = tabs.length;
  let base = current;

  if (base < 0) {
    base = step > 0 ? -1 : 0;
  }

  for (let hops = 1; hops <= count; hops += 1) {
    const index = (((base + step * hops) % count) + count) % count;
    if (!tabs[index].disabled) {
      return index;
    }
  }
  return -1;
}

/**
 * @param {boolean} last true for the last enabled tab, false for the first
 * @returns {number} index of the enabled tab at that edge, -1 when none exists
 */
function indexOfEdge(last) {
  const tabs = props.tabs;

  for (let offset = 0; offset < tabs.length; offset += 1) {
    const index = last ? tabs.length - 1 - offset : offset;
    if (!tabs[index].disabled) {
      return index;
    }
  }
  return -1;
}

function focusTab(index) {
  const buttons = list.value?.querySelectorAll('[role="tab"]');
  buttons?.[index]?.focus();
}

/**
 * Selects an enabled tab and moves the focus onto it.
 *
 * @param {number} index tab index
 * @returns {void}
 */
function select(index) {
  const tab = props.tabs[index];
  if (!tab || tab.disabled) {
    return;
  }
  emit('update:modelValue', tab.id);
  focusTab(index);
}

/**
 * @param {KeyboardEvent} event keyboard event bubbled from a tab
 * @returns {void}
 */
function onKeydown(event) {
  const current = indexOfSelected();
  let target = -1;

  switch (event.key) {
    case 'ArrowRight':
      target = indexOfNeighbor(current, 1);
      break;
    case 'ArrowLeft':
      target = indexOfNeighbor(current, -1);
      break;
    case 'Home':
      target = indexOfEdge(false);
      break;
    case 'End':
      target = indexOfEdge(true);
      break;
    default:
      return;
  }

  event.preventDefault();
  select(target);
}
</script>

<template>
  <div
    ref="list"
    class="tabs"
    role="tablist"
    data-hscroll
    :aria-label="label"
    @keydown="onKeydown"
  >
    <button
      v-for="(tab, index) in tabs"
      :key="tab.id"
      type="button"
      role="tab"
      class="tab"
      :aria-selected="tab.id === modelValue"
      :tabindex="tab.id === modelValue ? 0 : -1"
      :disabled="tab.disabled"
      @click="select(index)"
    >
      <Icon v-if="tab.icon" :name="tab.icon" :size="16" />
      <span>{{ tab.label }}</span>
    </button>
  </div>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: var(--space-1);
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
}

.tab {
  flex: none;
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2) var(--space-3);
  margin-bottom: -1px;
  color: var(--text-muted);
  font-weight: 600;
  white-space: nowrap;
  border-bottom: 2px solid transparent;
  border-radius: var(--radius-s) var(--radius-s) 0 0;
  transition:
    color var(--transition-fast),
    border-color var(--transition-fast);
}

.tab:hover:not(:disabled) {
  color: var(--text);
}

.tab:focus-visible {
  color: var(--text);
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.tab[aria-selected='true'] {
  color: var(--accent);
  border-bottom-color: var(--accent);
}
</style>

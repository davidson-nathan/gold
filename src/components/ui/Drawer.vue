<script setup>
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import Icon from './Icon.vue';

/**
 * Drawer props.
 *
 * @typedef {Object} DrawerProps
 * @property {boolean} [open] renders the panel only while true
 * @property {string} [title] heading, also the accessible name
 * @property {string} [label] fallback accessible name when no title is given
 * @property {'left'|'right'} [side] edge the panel slides from
 */

/** @type {DrawerProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  label: { type: String, default: 'Panel' },
  side: {
    type: String,
    default: 'right',
    validator: (value) => ['left', 'right'].includes(value),
  },
});

/**
 * Emits close when the user presses Escape or clicks the backdrop.
 *
 * @type {(event: 'close', payload: void) => void}
 */
const emit = defineEmits(['close']);

const titleId = `drawer-title-${useId()}`;
const panel = ref(null);
let previousFocus = null;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), ' +
  'select:not([disabled]), textarea:not([disabled]), ' +
  '[tabindex]:not([tabindex="-1"])';

/** @returns {HTMLElement[]} focusable elements inside the panel */
function focusableElements() {
  return panel.value ? [...panel.value.querySelectorAll(FOCUSABLE)] : [];
}

/**
 * Moves the focus onto the first focusable element, or onto the panel itself
 * when it holds none.
 *
 * @returns {void}
 */
function focusFirst() {
  const elements = focusableElements();
  if (elements.length > 0) {
    elements[0].focus();
  } else {
    panel.value?.focus();
  }
}

/**
 * Remembers the focused element and moves the focus into the panel on open;
 * restores the previous focus on close.
 *
 * @param {boolean} open current open state
 * @returns {void}
 */
function onOpenChange(open) {
  if (open) {
    const active = document.activeElement;
    previousFocus =
      active && typeof active.focus === 'function' ? active : null;
    nextTick(focusFirst);
    return;
  }

  if (previousFocus) {
    previousFocus.focus();
    previousFocus = null;
  }
}

/**
 * Closes the panel on Escape and keeps Tab and Shift+Tab cycling inside it.
 *
 * @param {KeyboardEvent} event keyboard event bubbled from the panel
 * @returns {void}
 */
function onKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    emit('close');
    return;
  }
  if (event.key !== 'Tab') {
    return;
  }

  const elements = focusableElements();
  if (elements.length === 0) {
    event.preventDefault();
    panel.value?.focus();
    return;
  }

  const first = elements[0];
  const last = elements[elements.length - 1];
  const active = document.activeElement;

  if (event.shiftKey) {
    if (
      active === first ||
      active === panel.value ||
      !panel.value?.contains(active)
    ) {
      event.preventDefault();
      last.focus();
    }
    return;
  }

  if (active === last || !panel.value?.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

watch(() => props.open, onOpenChange, { immediate: true });

onBeforeUnmount(() => {
  if (previousFocus) {
    previousFocus.focus();
    previousFocus = null;
  }
});
</script>

<template>
  <div
    v-if="open"
    class="drawer-backdrop"
    @click.self="emit('close')"
    @keydown="onKeydown"
  >
    <div
      ref="panel"
      class="drawer-panel"
      :class="`drawer-${side}`"
      role="dialog"
      aria-modal="true"
      :aria-label="title || label"
      tabindex="-1"
    >
      <header class="drawer-header">
        <h2 v-if="title" :id="titleId">{{ title }}</h2>
        <slot name="header" />
        <button
          type="button"
          class="drawer-close"
          aria-label="Close panel"
          @click="emit('close')"
        >
          <Icon name="x" :size="16" />
        </button>
      </header>
      <div class="drawer-body">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="drawer-footer">
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>

<style scoped>
.drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  background: color-mix(in srgb, var(--bg) 60%, transparent);
}

.drawer-panel {
  display: flex;
  flex-direction: column;
  width: min(420px, 100%);
  max-width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--surface);
  box-shadow: var(--shadow-md);
}

.drawer-panel:focus-visible {
  outline: none;
}

.drawer-right {
  margin-left: auto;
  border-left: 1px solid var(--border);
}

.drawer-left {
  margin-right: auto;
  border-right: 1px solid var(--border);
}

.drawer-header {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--border);
}

.drawer-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--text-muted);
  border-radius: 999px;
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.drawer-close:hover {
  color: var(--text);
  background: var(--surface-2);
}

.drawer-close:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.drawer-body {
  flex: 1;
  padding: var(--space-5);
  overflow-y: auto;
}

.drawer-footer {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
  padding: var(--space-3) var(--space-5);
  background: var(--surface-2);
  border-top: 1px solid var(--border);
}
</style>

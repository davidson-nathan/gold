<script setup>
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import Icon from './Icon.vue';

/**
 * Modal props.
 *
 * @typedef {Object} ModalProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {string} [title] heading, also the accessible name
 * @property {string} [label] fallback accessible name when no title is given
 * @property {'sm'|'md'|'lg'} [size] maximum width of the dialog
 */

/** @type {ModalProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  label: { type: String, default: 'Dialog' },
  size: {
    type: String,
    default: 'md',
    validator: (value) => ['sm', 'md', 'lg'].includes(value),
  },
});

/**
 * Emits close when the user presses Escape or clicks the backdrop.
 *
 * @type {(event: 'close', payload: void) => void}
 */
const emit = defineEmits(['close']);

const titleId = `modal-title-${useId()}`;
const panel = ref(null);
let previousFocus = null;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), ' +
  'select:not([disabled]), textarea:not([disabled]), ' +
  '[tabindex]:not([tabindex="-1"])';

/** @returns {HTMLElement[]} focusable elements inside the dialog */
function focusableElements() {
  return panel.value ? [...panel.value.querySelectorAll(FOCUSABLE)] : [];
}

/**
 * Moves the focus onto the first focusable element, or onto the dialog
 * itself when it holds none.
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
 * Remembers the focused element and moves the focus into the dialog on open;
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
 * Closes the dialog on Escape and keeps Tab and Shift+Tab cycling inside it.
 *
 * @param {KeyboardEvent} event keyboard event bubbled from the dialog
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
    class="modal"
    @click.self="emit('close')"
    @keydown="onKeydown"
  >
    <div
      ref="panel"
      class="modal-panel"
      :class="`modal-${size}`"
      role="dialog"
      aria-modal="true"
      :aria-label="title || label"
      tabindex="-1"
    >
      <header v-if="title || $slots.header" class="modal-header">
        <slot name="header">
          <h2 v-if="title" :id="titleId">{{ title }}</h2>
        </slot>
        <button
          type="button"
          class="modal-close"
          aria-label="Close dialog"
          @click="emit('close')"
        >
          <Icon name="x" :size="16" />
        </button>
      </header>
      <div class="modal-body">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="modal-footer">
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>

<style scoped>
.modal {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-6);
  overflow-y: auto;
  background: color-mix(in srgb, var(--bg) 60%, transparent);
  backdrop-filter: blur(2px);
}

.modal-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 100%;
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-l);
  box-shadow: var(--shadow-md);
}

.modal-panel:focus-visible {
  outline: none;
}

.modal-sm {
  max-width: 400px;
}

.modal-md {
  max-width: 560px;
}

.modal-lg {
  max-width: 760px;
}

.modal-header {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--border);
}

.modal-close {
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

.modal-close:hover {
  color: var(--text);
  background: var(--surface-2);
}

.modal-close:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.modal-body {
  padding: var(--space-5);
  overflow-y: auto;
}

.modal-footer {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
  padding: var(--space-3) var(--space-5);
  background: var(--surface-2);
  border-top: 1px solid var(--border);
}
</style>

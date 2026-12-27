<script setup>
import { computed } from 'vue';

/**
 * Button props.
 *
 * @typedef {Object} ButtonProps
 * @property {'primary'|'secondary'|'ghost'|'danger'} [variant]
 * @property {'sm'|'md'} [size]
 * @property {'button'|'submit'|'reset'} [type]
 * @property {boolean} [disabled]
 */

/** @type {ButtonProps} */
const props = defineProps({
  variant: {
    type: String,
    default: 'secondary',
    validator: (value) =>
      ['primary', 'secondary', 'ghost', 'danger'].includes(value),
  },
  size: {
    type: String,
    default: 'md',
    validator: (value) => ['sm', 'md'].includes(value),
  },
  type: {
    type: String,
    default: 'button',
    validator: (value) => ['button', 'submit', 'reset'].includes(value),
  },
  disabled: { type: Boolean, default: false },
  label: { type: String, default: '' },
});

/**
 * Emits the native click event while the button is enabled.
 *
 * @type {(event: 'click', payload: MouseEvent) => void}
 */
const emit = defineEmits(['click']);

const classes = computed(() => [
  'btn',
  `btn-${props.variant}`,
  `btn-${props.size}`,
]);

/**
 * @param {MouseEvent} event native click event
 * @returns {void}
 */
function onClick(event) {
  if (props.disabled) {
    return;
  }
  emit('click', event);
}
</script>

<template>
  <button :type="type" :class="classes" :disabled="disabled" @click="onClick">
    <slot><span v-if="label" v-text="label" /></slot>
  </button>
</template>

<style scoped>
.btn {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  border: 1px solid transparent;
  border-radius: var(--radius-s);
  transition:
    background-color var(--transition-fast),
    border-color var(--transition-fast),
    color var(--transition-fast);
}

.btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.btn-sm {
  padding: 6px var(--space-3);
  font-size: 12px;
}

.btn-md {
  min-height: 36px;
}

.btn-primary {
  color: var(--on-accent);
  background: var(--accent);
}

.btn-primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 88%, var(--bg));
}

.btn-primary:active:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 76%, var(--bg));
}

.btn-secondary {
  color: var(--text);
  background: var(--surface);
  border-color: var(--border);
}

.btn-secondary:hover:not(:disabled) {
  border-color: var(--text-muted);
}

.btn-secondary:active:not(:disabled) {
  background: var(--surface-2);
}

.btn-ghost {
  color: var(--text-muted);
  background: transparent;
}

.btn-ghost:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-2);
}

.btn-ghost:active:not(:disabled) {
  color: var(--text);
  background: color-mix(in srgb, var(--surface-2) 70%, var(--text-muted));
}

.btn-danger {
  color: var(--on-accent);
  background: var(--danger);
}

.btn-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 88%, var(--bg));
}

.btn-danger:active:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 76%, var(--bg));
}
</style>

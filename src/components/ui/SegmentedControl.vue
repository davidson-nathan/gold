<script setup>
import Icon from './Icon.vue';

/**
 * SegmentedControl props.
 *
 * @typedef {Object} SegmentOption
 * @property {string} value
 * @property {string} label
 * @property {string} [icon]
 * @property {boolean} [disabled]
 */

/** @type {{ modelValue?: string, options?: SegmentOption[], label?: string }} */
defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  label: { type: String, default: 'View options' },
});

/**
 * Emits the value of the pressed segment.
 *
 * @type {(event: 'update:modelValue', payload: string) => void}
 */
const emit = defineEmits(['update:modelValue']);

/**
 * @param {SegmentOption} option selected option
 * @returns {void}
 */
function select(option) {
  if (option.disabled) {
    return;
  }
  emit('update:modelValue', option.value);
}
</script>

<template>
  <div class="segmented" role="group" :aria-label="label" data-hscroll>
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      class="segment"
      :aria-pressed="option.value === modelValue"
      :disabled="option.disabled"
      @click="select(option)"
    >
      <Icon v-if="option.icon" :name="option.icon" :size="16" />
      <span>{{ option.label }}</span>
    </button>
  </div>
</template>

<style scoped>
.segmented {
  display: inline-flex;
  max-width: 100%;
  gap: 2px;
  padding: 2px;
  overflow-x: auto;
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.segment {
  flex: none;
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  padding: 6px var(--space-3);
  color: var(--text-muted);
  font-weight: 600;
  white-space: nowrap;
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.segment:hover:not(:disabled) {
  color: var(--text);
}

.segment:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.segment[aria-pressed='true'] {
  color: var(--text);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
}
</style>

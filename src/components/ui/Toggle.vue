<script setup>
/**
 * Toggle props.
 *
 * @typedef {Object} ToggleProps
 * @property {boolean} [modelValue]
 * @property {string} [label]
 * @property {boolean} [disabled]
 */

/** @type {ToggleProps} */
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  label: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
});

/**
 * Emits the next checked state.
 *
 * @type {(event: 'update:modelValue', payload: boolean) => void}
 */
const emit = defineEmits(['update:modelValue']);

/**
 * @returns {void}
 */
function toggle() {
  if (props.disabled) {
    return;
  }
  emit('update:modelValue', !props.modelValue);
}
</script>

<template>
  <button
    type="button"
    class="toggle"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="label || 'Toggle'"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="toggle-track" aria-hidden="true">
      <span class="toggle-thumb" />
    </span>
    <span v-if="label" class="toggle-label">{{ label }}</span>
  </button>
</template>

<style scoped>
.toggle {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  color: var(--text);
  font-weight: 600;
}

.toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.toggle-track {
  position: relative;
  width: 36px;
  height: 20px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 999px;
  transition:
    background-color var(--transition-fast),
    border-color var(--transition-fast);
}

.toggle[aria-checked='true'] .toggle-track {
  background: var(--accent);
  border-color: var(--accent);
}

.toggle-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  background: var(--surface);
  border-radius: 50%;
  transition: transform var(--transition-fast);
}

.toggle[aria-checked='true'] .toggle-thumb {
  transform: translateX(16px);
}
</style>

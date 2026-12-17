<script setup>
import { ref, useId } from 'vue';
import Icon from './Icon.vue';

/**
 * SearchInput props.
 *
 * @typedef {Object} SearchInputProps
 * @property {string} [modelValue] current query
 * @property {string} [label] accessible name of the field
 * @property {string} [placeholder]
 */

/**
 * @type {SearchInputProps}
 */
defineProps({
  modelValue: { type: String, default: '' },
  label: { type: String, default: 'Search' },
  placeholder: { type: String, default: 'Search' },
});

/**
 * Emits the query on every input, and an empty string when the clear button
 * is pressed.
 *
 * @type {(event: 'update:modelValue', payload: string) => void}
 */
const emit = defineEmits(['update:modelValue']);

const input = ref(null);
const inputId = `search-input-${useId()}`;

/**
 * @param {Event} event native input event
 * @returns {void}
 */
function onInput(event) {
  emit('update:modelValue', event.target.value);
}

/**
 * Clears the query and returns the focus to the field.
 *
 * @returns {void}
 */
function clear() {
  emit('update:modelValue', '');
  input.value?.focus();
}
</script>

<template>
  <div class="search">
    <span class="search-icon" aria-hidden="true">
      <Icon name="search" :size="16" />
    </span>
    <input
      :id="inputId"
      ref="input"
      class="search-input"
      type="search"
      :value="modelValue"
      :placeholder="placeholder"
      :aria-label="label"
      @input="onInput"
    />
    <button
      v-if="modelValue"
      type="button"
      class="search-clear"
      aria-label="Clear search"
      @click="clear"
    >
      <Icon name="x" :size="16" />
    </button>
  </div>
</template>

<style scoped>
.search {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
}

.search-icon {
  position: absolute;
  left: var(--space-3);
  display: flex;
  color: var(--text-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  padding-left: var(--space-7);
  padding-right: var(--space-7);
}

.search-input::-webkit-search-cancel-button {
  appearance: none;
}

.search-clear {
  position: absolute;
  right: var(--space-2);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: var(--text-muted);
  border-radius: 999px;
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.search-clear:hover {
  color: var(--text);
  background: var(--surface-2);
}

.search-clear:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>

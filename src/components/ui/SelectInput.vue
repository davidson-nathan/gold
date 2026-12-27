<script setup>
import { computed, useId } from 'vue';

/**
 * One selectable entry.
 *
 * @typedef {Object} SelectEntry
 * @property {string} id value emitted when the entry is selected
 * @property {string} label text shown to the user
 */

/**
 * SelectInput props.
 *
 * Entries use `{ id, label }`; the equivalent `{ value, name }` shape is
 * accepted as well.
 *
 * @typedef {Object} SelectInputProps
 * @property {string} [modelValue] id of the selected entry
 * @property {SelectEntry[]} [entries] one option per entry
 * @property {string} [label] visible label, also the accessible name
 * @property {string} [placeholder] text of an optional empty option
 * @property {boolean} [disabled]
 */

/** @type {SelectInputProps} */
const props = defineProps({
  modelValue: { type: String, default: '' },
  entries: { type: Array, default: () => [] },
  label: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  required: { type: Boolean, default: false },
  error: { type: String, default: '' },
});

/**
 * Emits the id of the selected entry.
 *
 * @type {(event: 'update:modelValue', payload: string) => void}
 */
const emit = defineEmits(['update:modelValue']);

const uid = useId();
const selectId = `select-input-${uid}`;

const options = computed(() =>
  props.entries.map((entry) => ({
    id: entry.id ?? entry.value ?? '',
    label: entry.label ?? entry.name ?? String(entry.id ?? entry.value ?? ''),
  })),
);

/**
 * @param {Event} event native change event
 * @returns {void}
 */
function onChange(event) {
  emit('update:modelValue', event.target.value);
}
</script>

<template>
  <div class="field">
    <label v-if="label" class="field-label" :for="selectId">{{ label }}</label>
    <select
      :id="selectId"
      class="field-select"
      :value="modelValue"
      :disabled="disabled"
      :required="required"
      :aria-label="label || 'Select'"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="error ? selectId + '-error' : undefined"
      @change="onChange"
    >
      <option v-if="placeholder" value="">{{ placeholder }}</option>
      <option v-for="entry in options" :key="entry.id" :value="entry.id">
        {{ entry.label }}
      </option>
    </select>
    <p v-if="error" :id="selectId + '-error'" class="field-error" role="alert">
      {{ error }}
    </p>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.field-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.field-select {
  width: 100%;
}
</style>

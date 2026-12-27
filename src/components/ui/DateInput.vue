<script setup>
import { useId } from 'vue';

/**
 * DateInput props.
 *
 * @typedef {Object} DateInputProps
 * @property {string} [modelValue] calendar date in the YYYY-MM-DD form
 * @property {string} [label] visible label, also the accessible name
 * @property {string} [min] earliest selectable date
 * @property {string} [max] latest selectable date
 * @property {boolean} [disabled]
 */

/**
 * @type {DateInputProps}
 */
defineProps({
  modelValue: { type: String, default: '' },
  label: { type: String, default: 'Date' },
  min: { type: String, default: '' },
  max: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  required: { type: Boolean, default: false },
  error: { type: String, default: '' },
});

/**
 * Emits the selected date as a YYYY-MM-DD string, or an empty string when the
 * field is cleared.
 *
 * @type {(event: 'update:modelValue', payload: string) => void}
 */
const emit = defineEmits(['update:modelValue']);

const inputId = `date-input-${useId()}`;

/**
 * @param {Event} event native input event
 * @returns {void}
 */
function onInput(event) {
  emit('update:modelValue', event.target.value);
}
</script>

<template>
  <div class="field">
    <label v-if="label" class="field-label" :for="inputId">{{ label }}</label>
    <input
      :id="inputId"
      class="field-date"
      type="date"
      :value="modelValue || ''"
      :min="min || undefined"
      :max="max || undefined"
      :disabled="disabled"
      :required="required"
      :aria-label="label || 'Date'"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="error ? inputId + '-error' : undefined"
      @input="onInput"
    />
    <p v-if="error" :id="inputId + '-error'" class="field-error" role="alert">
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

.field-date {
  width: 100%;
}
</style>

<script setup>
import { computed, useId } from 'vue';

/**
 * TextInput props.
 *
 * @typedef {Object} TextInputProps
 * @property {string} [modelValue] current text value
 * @property {string} [label] visible label, also the accessible name
 * @property {string} [type] native input type such as text, email or password
 * @property {string} [placeholder]
 * @property {string} [hint] helper text shown under the field
 * @property {string} [error] validation message; marks the field invalid
 * @property {boolean} [disabled]
 * @property {boolean} [required]
 */

/** @type {TextInputProps} */
const props = defineProps({
  modelValue: { type: String, default: '' },
  label: { type: String, default: '' },
  type: { type: String, default: 'text' },
  placeholder: { type: String, default: '' },
  hint: { type: String, default: '' },
  error: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  required: { type: Boolean, default: false },
});

/**
 * Emits the typed text on every input.
 *
 * @type {(event: 'update:modelValue', payload: string) => void}
 */
const emit = defineEmits(['update:modelValue']);

const uid = useId();
const inputId = `text-input-${uid}`;
const hintId = `${inputId}-hint`;
const errorId = `${inputId}-error`;

const describedBy = computed(() => {
  const ids = [];
  if (props.hint) {
    ids.push(hintId);
  }
  if (props.error) {
    ids.push(errorId);
  }
  return ids.length > 0 ? ids.join(' ') : undefined;
});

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
      class="field-input"
      :class="{ 'is-invalid': error }"
      :type="type"
      :aria-label="label || placeholder || 'Text input'"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :required="required"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy"
      @input="onInput"
    />
    <p v-if="hint" :id="hintId" class="field-hint">{{ hint }}</p>
    <p v-if="error" :id="errorId" class="field-error" role="alert">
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

.field-input {
  width: 100%;
}

.field-input.is-invalid {
  border-color: var(--danger);
}

.field-hint {
  color: var(--text-muted);
  font-size: 12px;
}

.field-error {
  color: var(--danger);
  font-size: 12px;
}
</style>

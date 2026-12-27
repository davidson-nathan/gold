<script setup>
import { computed, ref, useId, watch } from 'vue';
import { currencyExponent } from '../../lib/format.js';

/**
 * AmountInput props.
 *
 * The model is an integer minor-unit amount (cents); the field displays a
 * decimal string with the exponent of the chosen currency.
 *
 * @typedef {Object} AmountInputProps
 * @property {number|null} [modelValue] integer minor-unit amount, null when empty
 * @property {'USD'|'BRL'|'JPY'} [currency] currency of the amount, which fixes the
 *   prefix and the number of decimal places
 * @property {string} [label] visible label, also the accessible name
 * @property {string} [placeholder]
 * @property {boolean} [disabled]
 */

/** @type {AmountInputProps} */
const props = defineProps({
  modelValue: { type: Number, default: null },
  currency: {
    type: String,
    default: 'USD',
    validator: (value) => ['USD', 'BRL', 'JPY'].includes(value),
  },
  label: { type: String, default: 'Amount' },
  placeholder: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  required: { type: Boolean, default: false },
  error: { type: String, default: '' },
});

/**
 * Emits the parsed integer minor-unit amount, or null when the field is
 * empty. Text with letters or more decimals than the currency allows is
 * rejected without an event.
 *
 * @type {(event: 'update:modelValue', payload: number|null) => void}
 */
const emit = defineEmits(['update:modelValue']);

const uid = useId();
const inputId = `amount-input-${uid}`;

const exponent = computed(() => currencyExponent(props.currency));
const prefix = computed(
  () => ({ USD: '$', BRL: 'R$', JPY: '¥' })[props.currency],
);

/**
 * @param {number|null} minor integer minor-unit amount
 * @returns {string} decimal string with the currency exponent, empty for null
 */
function formatMinor(minor) {
  if (minor === null || minor === undefined) {
    return '';
  }
  return (Math.trunc(minor) / 10 ** exponent.value).toFixed(exponent.value);
}

/**
 * Parses user text into a minor-unit amount. Thousands separators (commas
 * and spaces) are ignored, a dot separates the decimals, and the fraction may
 * not exceed the currency exponent.
 *
 * @param {string} raw text from the field
 * @returns {{ value: number|null }|null} the parsed amount, or null when the
 *   text is not a valid amount
 */
function parseAmount(raw) {
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { value: null };
  }
  if (!/^[0-9.,\s]+$/.test(trimmed)) {
    return null;
  }

  const cleaned = trimmed.replace(/[\s,]/g, '');
  if (!/^\d*(\.\d*)?$/.test(cleaned) || cleaned === '' || cleaned === '.') {
    return null;
  }

  const [whole = '', fraction = ''] = cleaned.split('.');
  if (fraction.length > exponent.value) {
    return null;
  }

  const digits = `${whole || '0'}${fraction.padEnd(exponent.value, '0')}`;
  const value = Number.parseInt(digits, 10);
  return Number.isSafeInteger(value) ? { value } : null;
}

const text = ref(formatMinor(props.modelValue));

watch(
  () => props.modelValue,
  (minor) => {
    if (parseAmount(text.value)?.value !== minor) {
      text.value = formatMinor(minor);
    }
  },
);

/**
 * @param {Event} event native input event
 * @returns {void}
 */
function onInput(event) {
  const raw = event.target.value;
  text.value = raw;

  const parsed = parseAmount(raw);
  if (parsed) {
    emit('update:modelValue', parsed.value);
  }
}

/**
 * Normalizes the text on blur and restores the last accepted amount when the
 * text was rejected.
 *
 * @returns {void}
 */
function onBlur() {
  const parsed = parseAmount(text.value);
  text.value = parsed
    ? formatMinor(parsed.value)
    : formatMinor(props.modelValue);
}
</script>

<template>
  <div class="amount-field">
    <label v-if="label" class="amount-label" :for="inputId">{{ label }}</label>
    <div class="amount-control">
      <span class="amount-prefix" aria-hidden="true">{{ prefix }}</span>
      <input
        :id="inputId"
        class="amount-input numeric"
        type="text"
        inputmode="decimal"
        :value="text"
        :placeholder="placeholder"
        :disabled="disabled"
        :required="required"
        :aria-label="label || 'Amount'"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error ? inputId + '-error' : undefined"
        @input="onInput"
        @blur="onBlur"
      />
    </div>
    <p v-if="error" :id="inputId + '-error'" class="field-error" role="alert">
      {{ error }}
    </p>
  </div>
</template>

<style scoped>
.amount-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.amount-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.amount-control {
  display: flex;
  align-items: center;
  width: 100%;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  transition: border-color var(--transition-fast);
}

.amount-control:focus-within {
  border-color: var(--accent);
  box-shadow: var(--focus-ring);
}

.amount-prefix {
  padding-left: var(--space-3);
  color: var(--text-muted);
  font-weight: 600;
}

.amount-input {
  width: 100%;
  background: transparent;
  border: 0;
}

.amount-input:focus-visible {
  outline: none;
  box-shadow: none;
}
</style>

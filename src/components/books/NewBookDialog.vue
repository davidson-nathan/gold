<script setup>
import { reactive, ref, watch } from 'vue';
import Button from '../ui/Button.vue';
import Icon from '../ui/Icon.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

/**
 * NewBookDialog props.
 *
 * @typedef {Object} NewBookDialogProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {Array<object>} [samples] sample catalog entries
 * @property {string} [baseCurrency] currency preselected for a new book
 * @property {string} [initialSampleId] sample to start from when the dialog
 *   opens
 */

/** @type {NewBookDialogProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  samples: { type: Array, default: () => [] },
  baseCurrency: { type: String, default: 'USD' },
  initialSampleId: { type: String, default: '' },
});

/**
 * Emits close when dismissed and submit with the create body.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'submit', payload: object) => void}
 */
const emit = defineEmits(['close', 'submit']);

const CURRENCY_ENTRIES = Object.freeze([
  { id: 'USD', label: 'USD ($)' },
  { id: 'BRL', label: 'BRL (R$)' },
  { id: 'JPY', label: 'JPY (¥)' },
]);

const DEFAULT_COLOR = '#c99a2e';

const form = reactive({
  name: '',
  color: DEFAULT_COLOR,
  currency: 'USD',
  source: 'empty',
  sampleId: '',
});

const error = ref('');

const sampleEntries = () =>
  props.samples.map((sample) => ({ id: sample.id, label: sample.name }));

/**
 * Restores the create defaults, honoring the sample requested by the caller.
 *
 * @returns {void}
 */
function reset() {
  form.name = '';
  form.color = DEFAULT_COLOR;
  form.currency = props.baseCurrency || 'USD';
  form.source = props.initialSampleId ? 'sample' : 'empty';
  form.sampleId = props.initialSampleId || props.samples[0]?.id || '';
  error.value = '';
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      reset();
    }
  },
  { immediate: true },
);

watch(
  () => props.initialSampleId,
  (sampleId) => {
    if (props.open && sampleId) {
      form.source = 'sample';
      form.sampleId = sampleId;
    }
  },
);

/**
 * @param {'empty'|'sample'} source chosen source
 * @returns {void}
 */
function selectSource(source) {
  form.source = source;
  error.value = '';
}

/**
 * Validates the form and emits the create body.
 *
 * @returns {void}
 */
function submit() {
  if (form.source === 'sample' && !form.sampleId) {
    error.value = 'Choose a sample book.';
    return;
  }

  const body = {
    color: form.color,
    currency: form.currency,
    source:
      form.source === 'sample'
        ? { type: 'sample', sampleId: form.sampleId }
        : { type: 'empty' },
  };
  const name = form.name.trim();
  if (name) {
    body.name = name;
  }
  emit('submit', body);
}
</script>

<template>
  <Modal
    :open="open"
    title="New book (ledger)"
    size="md"
    @close="emit('close')"
  >
    <form class="new-book-form" data-form="new-book" @submit.prevent="submit">
      <TextInput
        v-model="form.name"
        label="Name"
        placeholder="Personal"
        data-field="name"
      />

      <div class="form-grid">
        <div class="field-block">
          <label class="field-label" for="new-book-color">Color</label>
          <div class="color-row">
            <input
              id="new-book-color"
              v-model="form.color"
              class="color-input"
              type="color"
              data-field="color"
            />
            <span class="color-value numeric">{{ form.color }}</span>
          </div>
        </div>

        <div class="field-block" data-field="currency">
          <SelectInput
            v-model="form.currency"
            :entries="CURRENCY_ENTRIES"
            label="Currency"
          />
        </div>
      </div>

      <fieldset class="source-block">
        <legend class="field-label">Start from</legend>
        <div class="source-options">
          <button
            type="button"
            class="source-option"
            data-source="empty"
            :aria-pressed="form.source === 'empty'"
            @click="selectSource('empty')"
          >
            <Icon name="plus" :size="16" />
            Start empty
          </button>
          <button
            type="button"
            class="source-option"
            data-source="sample"
            :aria-pressed="form.source === 'sample'"
            @click="selectSource('sample')"
          >
            <Icon name="package" :size="16" />
            Start from a sample
          </button>
        </div>
      </fieldset>

      <div
        v-if="form.source === 'sample'"
        class="field-block"
        data-field="sample"
      >
        <SelectInput
          v-model="form.sampleId"
          :entries="sampleEntries()"
          label="Sample book"
        />
      </div>

      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    </form>

    <template #footer>
      <Button variant="ghost" data-action="cancel" @click="emit('close')">
        Cancel
      </Button>
      <Button variant="primary" data-action="create" @click="submit">
        Create book
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.new-book-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: var(--space-3);
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.field-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.color-row {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.color-input {
  width: 44px;
  height: 32px;
  padding: 2px;
}

.color-value {
  color: var(--text-muted);
  font-size: 12px;
}

.source-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  border: 0;
}

.source-options {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.source-option {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2) var(--space-3);
  color: var(--text-muted);
  font-weight: 600;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    border-color var(--transition-fast),
    background-color var(--transition-fast);
}

.source-option:hover {
  color: var(--text);
  background: var(--surface-2);
}

.source-option[aria-pressed='true'] {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent);
}

.form-error {
  color: var(--danger);
  font-size: 12px;
}
</style>

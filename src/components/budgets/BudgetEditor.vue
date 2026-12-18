<script setup>
import { computed, ref, watch } from 'vue';
import api from '../../api/index.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';

/**
 * BudgetEditor props.
 *
 * @typedef {Object} BudgetEditorProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {string} [month] budget month in the YYYY-MM form
 * @property {string} [baseCurrency] base currency, the default of the amount
 * @property {Array<object>} [items] budgets already stored in the month
 * @property {Array<object>} [categories] expense categories of the store
 * @property {{ scopeType?: string, scopeId?: string }|null} [prefill] scope
 *   selected when the dialog opens
 */

/** @type {BudgetEditorProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  month: { type: String, default: '' },
  baseCurrency: { type: String, default: 'USD' },
  items: { type: Array, default: () => [] },
  categories: { type: Array, default: () => [] },
  prefill: { type: Object, default: null },
});

/**
 * Emits close when the dialog is dismissed and saved with the evaluated month
 * after the API accepted the new set.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'saved', payload: object) => void}
 */
const emit = defineEmits(['close', 'saved']);

const CURRENCY_ENTRIES = Object.freeze([
  { id: 'USD', label: 'USD ($)' },
  { id: 'BRL', label: 'BRL (R$)' },
]);

const SCOPE_TYPE_ENTRIES = Object.freeze([
  { id: 'category', label: 'Category' },
  { id: 'group', label: 'Group' },
  { id: 'total', label: 'Total' },
]);

const scopeType = ref('category');
const scopeId = ref('');
const amount = ref(null);
const currency = ref(props.baseCurrency);
const errors = ref({});
const formError = ref('');
const saving = ref(false);

const categoryScopes = computed(
  () =>
    new Set(
      props.items
        .filter((item) => item.scopeType === 'category')
        .map((item) => item.scopeId),
    ),
);

const groupScopes = computed(
  () =>
    new Set(
      props.items
        .filter((item) => item.scopeType === 'group')
        .map((item) => item.scopeId),
    ),
);

const totalBudgeted = computed(() =>
  props.items.some((item) => item.scopeType === 'total'),
);

const scopeTypeEntries = computed(() =>
  SCOPE_TYPE_ENTRIES.filter(
    (entry) => entry.id !== 'total' || !totalBudgeted.value,
  ),
);

/**
 * Categories that accept a new budget. Archived ones are left out, except
 * the one the prefill selects so the scope keeps showing its own category.
 */
const selectableCategories = computed(() => {
  const prefilledId =
    props.prefill?.scopeType === 'category' ? props.prefill.scopeId : null;
  return props.categories.filter(
    (category) => !category.archived || category.id === prefilledId,
  );
});

const groups = computed(() => {
  const names = new Set();
  for (const category of selectableCategories.value) {
    if (category.group && !groupScopes.value.has(category.group)) {
      names.add(category.group);
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
});

const scopeEntries = computed(() => {
  if (scopeType.value === 'category') {
    return selectableCategories.value
      .filter((category) => !categoryScopes.value.has(category.id))
      .map((category) => ({ id: category.id, label: category.name }));
  }
  if (scopeType.value === 'group') {
    return groups.value.map((group) => ({ id: group, label: group }));
  }
  return [];
});

const scopeLabel = computed(() =>
  scopeType.value === 'group' ? 'Group' : 'Category',
);

const scopePlaceholder = computed(() => {
  if (scopeType.value === 'total') {
    return '';
  }
  const noun = scopeType.value === 'group' ? 'groups' : 'categories';
  return scopeEntries.value.length > 0
    ? `Select a ${scopeType.value === 'group' ? 'group' : 'category'}`
    : `No ${noun} left to budget`;
});

/**
 * Switches the scope type and clears the previous scope selection.
 *
 * @param {string} value new scope type
 * @returns {void}
 */
function setScopeType(value) {
  scopeType.value = value;
  scopeId.value = '';
  errors.value.scope = '';
}

/**
 * Resets the form from the prefill and the base currency.
 *
 * @returns {void}
 */
function reset() {
  const prefill = props.prefill ?? {};
  const requested = ['category', 'group', 'total'].includes(prefill.scopeType)
    ? prefill.scopeType
    : 'category';
  const allowed =
    requested !== 'total' || !totalBudgeted.value ? requested : 'category';
  scopeType.value = allowed;
  scopeId.value = prefill.scopeId ?? '';
  amount.value = null;
  currency.value = props.baseCurrency;
  errors.value = {};
  formError.value = '';
}

watch(
  [() => props.open, () => props.prefill],
  ([open]) => {
    if (open) {
      reset();
    }
  },
  { immediate: true },
);

/**
 * Validates the form, appends the new budget to the month set and sends the
 * whole set through the replace endpoint. Validation details of the response
 * are shown under the field they name.
 *
 * @returns {Promise<void>}
 */
async function submit() {
  if (saving.value) {
    return;
  }
  errors.value = {};
  formError.value = '';

  if (amount.value === null || amount.value === undefined || amount.value < 1) {
    errors.value.amount = 'Enter an amount greater than zero.';
  }
  if (scopeType.value !== 'total' && !scopeId.value) {
    errors.value.scope = `Choose a ${
      scopeType.value === 'group' ? 'group' : 'category'
    }.`;
  }
  if (Object.keys(errors.value).length > 0) {
    return;
  }

  const items = props.items.map((item) => ({
    scopeType: item.scopeType,
    scopeId: item.scopeType === 'total' ? null : item.scopeId,
    amount: item.amount,
    currency: item.currency,
  }));
  items.push({
    scopeType: scopeType.value,
    scopeId: scopeType.value === 'total' ? null : scopeId.value,
    amount: amount.value,
    currency: currency.value,
  });

  saving.value = true;
  try {
    const response = await api.budgets.replace(props.month, { items });
    emit('saved', response);
  } catch (error) {
    const details = Array.isArray(error.details) ? error.details : [];
    for (const detail of details) {
      const field = String(detail.field ?? '');
      if (field.endsWith('amount')) {
        errors.value.amount ??= detail.message;
      } else if (field.endsWith('currency')) {
        errors.value.currency ??= detail.message;
      } else if (field.endsWith('scopeId')) {
        errors.value.scope ??= detail.message;
      } else {
        formError.value ||= detail.message;
      }
    }
    if (details.length === 0) {
      formError.value = error.message;
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Modal :open="open" title="Add budget" size="md" @close="emit('close')">
    <form class="budget-form" data-form="budget" @submit.prevent="submit">
      <SelectInput
        :model-value="scopeType"
        :entries="scopeTypeEntries"
        label="Budget type"
        @update:model-value="setScopeType"
      />

      <div v-if="scopeType !== 'total'" class="field-block">
        <SelectInput
          v-model="scopeId"
          :entries="scopeEntries"
          :label="scopeLabel"
          :placeholder="scopePlaceholder"
        />
        <p v-if="errors.scope" class="field-error" role="alert">
          {{ errors.scope }}
        </p>
      </div>

      <div class="field-block">
        <AmountInput v-model="amount" :currency="currency" label="Amount" />
        <p v-if="errors.amount" class="field-error" role="alert">
          {{ errors.amount }}
        </p>
      </div>

      <div class="field-block">
        <SelectInput
          v-model="currency"
          :entries="CURRENCY_ENTRIES"
          label="Currency"
        />
        <p v-if="errors.currency" class="field-error" role="alert">
          {{ errors.currency }}
        </p>
      </div>

      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </form>

    <template #footer>
      <Button variant="ghost" @click="emit('close')">Cancel</Button>
      <Button variant="primary" :disabled="saving" @click="submit">
        {{ saving ? 'Adding...' : 'Add budget' }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.budget-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.field-error,
.form-error {
  color: var(--danger);
  font-size: 12px;
}
</style>

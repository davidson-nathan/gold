<script setup>
import { computed, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useDate } from '../../composables/useDate.js';
import { useToast } from '../../composables/useToast.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import Modal from '../ui/Modal.vue';

/**
 * PriceModal props.
 *
 * @typedef {Object} PriceModalProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {object|null} [holding] holding whose symbol price is edited
 */

/** @type {PriceModalProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  holding: { type: Object, default: null },
});

/**
 * Emits close when the dialog is dismissed and saved after a committed price
 * update.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'saved', payload: object) => void}
 */
const emit = defineEmits(['close', 'saved']);

const { relativeDays } = useDate();
const { toast } = useToast();

const price = ref(null);
const updatedAt = ref('');
const formError = ref('');
const saving = ref(false);

const currency = computed(() => props.holding?.currency ?? 'USD');

/**
 * Relative label of the last accepted update, derived from its timestamp.
 *
 * @type {import('vue').ComputedRef<string>}
 */
const updatedLabel = computed(() => {
  if (!updatedAt.value) {
    return '';
  }
  const text = relativeDays(updatedAt.value.slice(0, 10));
  return `Updated ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
});

watch(
  [() => props.open, () => props.holding],
  ([open]) => {
    if (!open) {
      return;
    }
    price.value = props.holding?.price ?? null;
    updatedAt.value = '';
    formError.value = '';
    saving.value = false;
  },
  { immediate: true },
);

/**
 * Sends the manual price update for the holding symbol and keeps the dialog
 * open so the updated note stays visible.
 *
 * @returns {Promise<void>}
 */
async function submit() {
  if (saving.value || !props.holding) {
    return;
  }
  formError.value = '';
  if (price.value === null || price.value === undefined || price.value < 1) {
    formError.value = 'Enter a price greater than zero.';
    return;
  }

  saving.value = true;
  try {
    const entry = await api.prices.update({
      symbol: props.holding.symbol,
      price: price.value,
      currency: props.holding.currency,
    });
    updatedAt.value = entry?.updatedAt ?? '';
    toast.success(`Price of ${props.holding.symbol} updated.`);
    emit('saved', entry);
  } catch (error) {
    formError.value = error.message;
    toast.error(error.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Modal
    :open="open"
    :title="holding ? `Update price: ${holding.symbol}` : 'Update price'"
    size="sm"
    @close="emit('close')"
  >
    <form class="price-form" @submit.prevent="submit">
      <AmountInput
        v-model="price"
        :currency="currency"
        label="Price per unit"
      />
      <p class="field-hint">
        The price is quoted in {{ currency }} for this holding. Prices are
        entered manually.
      </p>
      <p v-if="updatedLabel" class="price-updated" data-price-updated>
        {{ updatedLabel }}
      </p>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </form>

    <template #footer>
      <Button variant="ghost" @click="emit('close')">Close</Button>
      <Button variant="primary" :disabled="saving" @click="submit">
        {{ saving ? 'Saving...' : 'Save price' }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.price-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.field-hint {
  color: var(--text-muted);
  font-size: 12px;
}

.price-updated {
  color: var(--income);
  font-size: 12px;
  font-weight: 600;
}

.form-error {
  color: var(--danger);
  font-size: 12px;
}
</style>

<script setup>
import { computed, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useMoney } from '../../composables/useMoney.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  month: { type: String, default: '' },
  source: { type: Object, default: null },
  items: { type: Array, default: () => [] },
});

const emit = defineEmits(['close', 'moved']);
const { money } = useMoney();
const destination = ref('');
const amount = ref(null);
const saving = ref(false);
const formError = ref('');
const errors = ref({});

const candidates = computed(() =>
  props.items.filter(
    (item) =>
      item.scopeType !== props.source?.scopeType ||
      item.scopeId !== props.source?.scopeId,
  ),
);

const entries = computed(() =>
  candidates.value.map((item) => ({
    id: JSON.stringify({ scopeType: item.scopeType, scopeId: item.scopeId }),
    label: `${item.scopeName} · ${money(item.amount, item.currency)}`,
  })),
);

const validAmount = computed(
  () => Number.isSafeInteger(amount.value) && amount.value > 0,
);

watch([() => props.open, () => props.source], ([open]) => {
  if (open) {
    destination.value = '';
    amount.value = null;
    saving.value = false;
    formError.value = '';
    errors.value = {};
  }
});

async function submit() {
  if (
    saving.value ||
    !props.source ||
    !destination.value ||
    !validAmount.value
  ) {
    return;
  }

  formError.value = '';
  errors.value = {};
  let target;
  try {
    target = JSON.parse(destination.value);
  } catch {
    return;
  }

  saving.value = true;
  try {
    const response = await api.budgets.move(props.month, {
      from: {
        scopeType: props.source.scopeType,
        scopeId: props.source.scopeId,
      },
      to: target,
      amount: amount.value,
    });
    emit('moved', response);
  } catch (error) {
    const details = Array.isArray(error.details) ? error.details : [];
    for (const detail of details) {
      if (String(detail.field ?? '').endsWith('amount')) {
        errors.value.amount ??= detail.message;
      } else if (String(detail.field ?? '').endsWith('to')) {
        errors.value.destination ??= detail.message;
      } else {
        formError.value ||= detail.message;
      }
    }
    formError.value ||= error.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Modal :open="open" title="Move money" size="sm" @close="emit('close')">
    <form class="move-form" data-form="move-budget" @submit.prevent="submit">
      <p v-if="source" class="source-summary">
        Moving from <strong>{{ source.scopeName }}</strong>
      </p>
      <div class="field-block">
        <SelectInput
          v-model="destination"
          :entries="entries"
          label="Destination"
          placeholder="Choose a budget"
          :disabled="saving"
        />
        <p v-if="errors.destination" class="field-error" role="alert">
          {{ errors.destination }}
        </p>
      </div>
      <div class="field-block">
        <AmountInput
          v-model="amount"
          :currency="source?.currency ?? 'USD'"
          label="Amount"
          :disabled="saving"
        />
        <p v-if="errors.amount" class="field-error" role="alert">
          {{ errors.amount }}
        </p>
      </div>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </form>

    <template #footer>
      <Button variant="ghost" :disabled="saving" @click="emit('close')">
        Cancel
      </Button>
      <Button
        variant="primary"
        :disabled="saving || !destination || !validAmount"
        @click="submit"
      >
        {{ saving ? 'Moving...' : 'Move money' }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.move-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.source-summary {
  margin: 0;
  color: var(--text-muted);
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

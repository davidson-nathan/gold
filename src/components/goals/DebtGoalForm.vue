<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';

const props = defineProps({
  open: Boolean,
  goal: { type: Object, default: null },
  accounts: { type: Array, default: () => [] },
  initialAccountId: { type: String, default: '' },
});
const emit = defineEmits(['close', 'saved']);
const form = reactive({
  accountId: '',
  minimumPayment: null,
  plannedPayment: null,
  apr: '',
  dueDay: '',
});
const error = ref('');
const saving = ref(false);
const account = computed(() =>
  props.accounts.find((a) => a.id === form.accountId),
);
const entries = computed(() =>
  props.accounts.map((a) => ({ id: a.id, label: `${a.name} (${a.currency})` })),
);
watch(
  () => [props.open, props.goal],
  () => {
    if (!props.open) return;
    const goal = props.goal;
    Object.assign(form, {
      accountId: goal?.accountId ?? props.initialAccountId,
      minimumPayment: goal?.verifiedMinimumPayment ?? null,
      plannedPayment: goal?.plannedPayment ?? null,
      apr: goal?.aprSource === 'verified' ? String(goal.apr) : '',
      dueDay: goal?.dueDay == null ? '' : String(goal.dueDay),
    });
    error.value = '';
  },
  { immediate: true },
);

async function save() {
  if (!account.value) {
    error.value = 'Select a credit or loan account.';
    return;
  }
  const apr = form.apr === '' ? null : Number(form.apr);
  const dueDay = form.dueDay === '' ? null : Number(form.dueDay);
  if (
    (apr !== null && (!Number.isFinite(apr) || apr < 0 || apr > 100)) ||
    (dueDay !== null &&
      (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28))
  ) {
    error.value = 'Enter an APR from 0 to 100 and a due day from 1 to 28.';
    return;
  }
  saving.value = true;
  try {
    const body = {
      accountId: form.accountId,
      minimumPayment: form.minimumPayment || null,
      plannedPayment: form.plannedPayment || null,
      apr,
      dueDay,
    };
    if (props.goal) await api.debtGoals.update(props.goal.id, body);
    else await api.debtGoals.create(body);
    emit('saved');
  } catch (cause) {
    error.value = cause.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Modal
    :open="open"
    :title="goal ? 'Edit debt goal' : 'New debt goal'"
    @close="emit('close')"
  >
    <form class="fields" @submit.prevent="save">
      <SelectInput
        v-model="form.accountId"
        :entries="entries"
        label="Debt account"
        placeholder="Select account"
        :disabled="!!goal"
      />
      <AmountInput
        v-model="form.minimumPayment"
        :currency="account?.currency ?? 'USD'"
        label="Verified minimum payment (optional)"
      />
      <AmountInput
        v-model="form.plannedPayment"
        :currency="account?.currency ?? 'USD'"
        label="Extra monthly payment (optional)"
      />
      <label
        >APR percent (optional)<input
          v-model="form.apr"
          type="number"
          min="0"
          max="100"
          step="any"
      /></label>
      <label
        >Due day (optional)<input
          v-model="form.dueDay"
          type="number"
          min="1"
          max="28"
      /></label>
      <p v-if="error" role="alert">{{ error }}</p>
      <Button
        label="Save debt goal"
        type="submit"
        variant="primary"
        :disabled="saving"
      />
    </form>
  </Modal>
</template>

<style scoped>
.fields,
label {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
</style>

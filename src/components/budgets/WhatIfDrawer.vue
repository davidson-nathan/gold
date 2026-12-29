<script setup>
import { computed, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useReferenceStore } from '../../stores/reference.js';
import { useMoney } from '../../composables/useMoney.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Drawer from '../ui/Drawer.vue';
import SelectInput from '../ui/SelectInput.vue';
import SearchableSelect from '../ui/SearchableSelect.vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  month: { type: String, default: '' },
});

const emit = defineEmits(['close']);
const reference = useReferenceStore();
const { money } = useMoney();
const amount = ref(null);
const accountId = ref('');
const categoryId = ref('');
const date = ref('');
const result = ref(null);
const error = ref('');
const submitting = ref(false);

const account = computed(() => reference.accountById(accountId.value));
const lastDay = computed(() => {
  const [year, month] = props.month.split('-').map(Number);
  return String(new Date(year, month, 0).getDate()).padStart(2, '0');
});
const accounts = computed(() =>
  reference.accounts.map((item) => ({
    id: item.id,
    label: `${item.name} · ${item.currency}`,
  })),
);
const categories = computed(() =>
  reference.expenseCategories.map((item) => ({
    id: item.id,
    label: item.name,
  })),
);
const valid = computed(
  () =>
    Number.isSafeInteger(amount.value) &&
    amount.value > 0 &&
    Boolean(account.value) &&
    Boolean(categoryId.value) &&
    Boolean(date.value),
);

watch(
  () => [props.open, props.month],
  ([open]) => {
    if (open) {
      amount.value = null;
      accountId.value = '';
      categoryId.value = '';
      date.value = `${props.month}-01`;
      result.value = null;
      error.value = '';
      submitting.value = false;
    }
  },
);

async function submit() {
  if (submitting.value || !valid.value) {
    return;
  }
  error.value = '';
  result.value = null;
  submitting.value = true;
  try {
    result.value = await api.forecast.whatIf(
      {
        amount: amount.value,
        currency: account.value.currency,
        accountId: account.value.id,
        categoryId: categoryId.value,
        date: date.value,
      },
      props.month,
    );
  } catch (cause) {
    error.value = cause.message;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Drawer :open="open" title="What if?" @close="emit('close')">
    <form class="what-if-form" @submit.prevent="submit">
      <AmountInput
        v-model="amount"
        :currency="account?.currency ?? 'USD'"
        label="Amount"
        :disabled="submitting"
      />
      <SelectInput
        v-model="accountId"
        :entries="accounts"
        label="Account"
        placeholder="Choose an account"
        :disabled="submitting"
      />
      <SearchableSelect
        v-model="categoryId"
        :entries="categories"
        label="Expense category"
        placeholder="Choose a category"
        :disabled="submitting"
      />
      <DateInput
        v-model="date"
        label="Date"
        :min="`${month}-01`"
        :max="`${month}-${lastDay}`"
        :disabled="submitting"
      />
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <section v-if="result" class="result" aria-live="polite">
        <h3>Projected liquid balance</h3>
        <p>
          <span>Before</span>
          <strong>{{
            money(result.before.liquid.projected, result.before.currency)
          }}</strong>
        </p>
        <p>
          <span>After</span>
          <strong>{{
            money(result.after.liquid.projected, result.after.currency)
          }}</strong>
        </p>
      </section>
    </form>
    <template #footer>
      <Button variant="ghost" :disabled="submitting" @click="emit('close')">
        Cancel
      </Button>
      <Button
        variant="primary"
        :disabled="submitting || !valid"
        @click="submit"
      >
        {{ submitting ? 'Calculating…' : 'Calculate' }}
      </Button>
    </template>
  </Drawer>
</template>

<style scoped>
.what-if-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.form-error {
  margin: 0;
  color: var(--danger);
}

.result {
  padding: var(--space-3);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.result h3 {
  margin: 0 0 var(--space-2);
  font-size: 14px;
}

.result p {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  margin: var(--space-1) 0 0;
}
</style>

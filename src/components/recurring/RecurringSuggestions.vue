<script setup>
import { onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useReferenceStore } from '../../stores/reference.js';
import { useMoney } from '../../composables/useMoney.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';

const emit = defineEmits(['created']);
const reference = useReferenceStore();
const { money } = useMoney();
const suggestions = ref([]);
const selected = ref(null);
const draft = ref(null);
const error = ref('');
const busy = ref(false);
const frequencies = [
  'weekly',
  'biweekly',
  'semimonthly',
  'monthly',
  'quarterly',
  'yearly',
].map((id) => ({ id, label: id }));
const types = [
  { id: 'bill', label: 'Bill' },
  { id: 'subscription', label: 'Subscription' },
];

async function load() {
  try {
    suggestions.value = (await api.recurring.suggestions()).items ?? [];
  } catch (cause) {
    error.value = cause.message;
  }
}

function review(item) {
  error.value = '';
  selected.value = item;
  draft.value = {
    type: 'bill',
    name: item.payee,
    payee: item.payee,
    accountId: item.accountId,
    categoryId: item.categoryId,
    amount: item.amount,
    variable: item.variable,
    frequency: item.frequency,
    startDate: item.startDate,
    dayOfMonth: item.dayOfMonth,
    secondDayOfMonth: item.secondDayOfMonth,
    autoPost: false,
  };
}

function dateChanged() {
  if (draft.value?.startDate)
    draft.value.dayOfMonth = Number(draft.value.startDate.slice(8));
}

async function dismiss(item) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await api.recurring.dismissSuggestion({
      suggestionKey: item.suggestionKey,
      fingerprint: item.fingerprint,
    });
    await load();
  } catch (cause) {
    error.value = cause.message;
  } finally {
    busy.value = false;
  }
}

async function confirm() {
  if (busy.value || !selected.value || !draft.value) return;
  busy.value = true;
  error.value = '';
  try {
    const rule = { ...draft.value };
    if (rule.frequency !== 'semimonthly') rule.secondDayOfMonth = null;
    await api.recurring.confirmSuggestion({
      suggestionKey: selected.value.suggestionKey,
      fingerprint: selected.value.fingerprint,
      rule,
    });
    selected.value = null;
    draft.value = null;
    emit('created');
    await load();
  } catch (cause) {
    error.value = cause.message;
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section
    v-if="suggestions.length || error"
    class="suggestions"
    aria-label="Recurring bill suggestions"
  >
    <h3>Suggested recurring bills</h3>
    <p v-if="error && !selected" role="alert">{{ error }}</p>
    <article
      v-for="item in suggestions"
      :key="item.suggestionKey"
      class="suggestion"
    >
      <div>
        <strong>{{ item.payee }}</strong>
        <p>
          {{ item.evidence }} {{ money(item.amount, item.currency)
          }}<span v-if="item.variable"> · Variable amount</span>
        </p>
      </div>
      <div class="actions">
        <Button :disabled="busy" @click="review(item)">Review</Button>
        <Button
          variant="ghost"
          :disabled="busy"
          label="Dismiss"
          @click="dismiss(item)"
        />
      </div>
    </article>
    <Modal
      :open="Boolean(selected)"
      title="Review recurring bill"
      @close="selected = null"
    >
      <form v-if="selected && draft" class="review" @submit.prevent="confirm">
        <p>{{ selected.evidence }} Recent payments</p>
        <ul>
          <li v-for="sample in selected.samples" :key="sample.id">
            {{ sample.date }} · {{ money(sample.amount, sample.currency) }}
          </li>
        </ul>
        <label
          >Name <input v-model="draft.name" required maxlength="80"
        /></label>
        <SelectInput v-model="draft.type" :entries="types" label="Rule type" />
        <SelectInput
          v-model="draft.frequency"
          :entries="frequencies"
          label="Frequency"
        />
        <label
          >First future due date
          <input
            v-model="draft.startDate"
            type="date"
            required
            @change="dateChanged"
        /></label>
        <label
          v-if="
            ['monthly', 'semimonthly', 'quarterly', 'yearly'].includes(
              draft.frequency,
            )
          "
        >
          Day of month
          <input
            v-model.number="draft.dayOfMonth"
            type="number"
            min="1"
            max="31"
            required
          />
        </label>
        <label v-if="draft.frequency === 'semimonthly'">
          Second day of month
          <input
            v-model.number="draft.secondDayOfMonth"
            type="number"
            min="1"
            max="31"
            required
          />
        </label>
        <AmountInput
          v-model="draft.amount"
          :currency="selected.currency"
          label="Expected amount"
        />
        <SelectInput
          v-model="draft.categoryId"
          :entries="
            reference.expenseCategories
              .filter((item) => !item.archived || item.id === draft.categoryId)
              .map((item) => ({ id: item.id, label: item.name }))
          "
          label="Category"
          placeholder="Choose a category"
        />
        <label
          ><input v-model="draft.variable" type="checkbox" /> Variable
          amount</label
        >
        <label
          ><input v-model="draft.autoPost" type="checkbox" /> Automatically post
          future occurrences</label
        >
        <p v-if="error" role="alert">{{ error }}</p>
        <div class="actions">
          <Button variant="ghost" @click="selected = null">Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            :disabled="busy || !draft.categoryId || !(draft.amount > 0)"
            label="Create rule"
          />
        </div>
      </form>
    </Modal>
  </section>
</template>

<style scoped>
.suggestions {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.suggestion {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}
.actions {
  display: flex;
  gap: var(--space-2);
}
.review {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>

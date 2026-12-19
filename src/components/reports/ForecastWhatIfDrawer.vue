<script setup>
import { computed, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useMoney } from '../../composables/useMoney.js';
import { addDays, today } from '../../lib/date.js';
import { useReferenceStore } from '../../stores/reference.js';
import AmountInput from '../ui/AmountInput.vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Drawer from '../ui/Drawer.vue';
import SelectInput from '../ui/SelectInput.vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  days: { type: Number, default: 90 },
});
const emit = defineEmits(['close']);

const reference = useReferenceStore();
const { money } = useMoney();
const kind = ref('expense');
const amount = ref(null);
const accountId = ref('');
const date = ref(today());
const repeat = ref('once');
const result = ref(null);
const error = ref(null);
const loading = ref(false);

const account = computed(
  () =>
    reference.accounts.find((entry) => entry.id === accountId.value) ?? null,
);
const currency = computed(() => account.value?.currency ?? 'USD');
const endDate = computed(() => addDays(today(), props.days));
const accountOptions = computed(() =>
  reference.accounts.map((entry) => ({
    id: entry.id,
    label: `${entry.name} (${entry.currency})`,
  })),
);

watch(
  () => props.open,
  (open) => {
    if (open) {
      date.value = today();
      result.value = null;
      error.value = null;
    }
  },
);

watch(endDate, (end) => {
  if (date.value > end) {
    date.value = end;
  }
});

async function submit() {
  if (
    !accountId.value ||
    !Number.isInteger(amount.value) ||
    amount.value <= 0
  ) {
    return;
  }

  loading.value = true;
  error.value = null;
  result.value = null;
  try {
    result.value = await api.forecast.balancesWhatIf(
      {
        kind: kind.value,
        amount: amount.value,
        currency: currency.value,
        accountId: accountId.value,
        date: date.value,
        repeat: repeat.value,
      },
      { days: props.days },
    );
  } catch (cause) {
    error.value = cause;
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <Drawer
    :open="open"
    title="What if"
    label="Forecast what-if"
    @close="emit('close')"
  >
    <form class="what-if-form" @submit.prevent="submit">
      <div class="choice-field">
        <span class="field-label">Flow type</span>
        <div class="choice-row" role="group" aria-label="Flow type">
          <button
            type="button"
            :aria-pressed="kind === 'expense'"
            @click="kind = 'expense'"
          >
            Expense
          </button>
          <button
            type="button"
            :aria-pressed="kind === 'income'"
            @click="kind = 'income'"
          >
            Income
          </button>
        </div>
      </div>

      <AmountInput
        v-model="amount"
        :currency="currency"
        label="Amount"
        placeholder="0.00"
      />
      <SelectInput
        v-model="accountId"
        :entries="accountOptions"
        label="Account"
        placeholder="Choose an account"
      />
      <DateInput v-model="date" label="Date" :min="today()" :max="endDate" />
      <div class="choice-field">
        <span class="field-label">Repeat</span>
        <div class="choice-row" role="group" aria-label="Repeat">
          <button
            type="button"
            :aria-pressed="repeat === 'once'"
            @click="repeat = 'once'"
          >
            Once
          </button>
          <button
            type="button"
            :aria-pressed="repeat === 'monthly'"
            @click="repeat = 'monthly'"
          >
            Monthly
          </button>
        </div>
      </div>

      <Button
        variant="primary"
        type="submit"
        :disabled="
          loading ||
          !accountId ||
          amount === null ||
          amount <= 0 ||
          date < today() ||
          date > endDate
        "
      >
        {{ loading ? 'Calculating...' : 'Calculate impact' }}
      </Button>

      <p v-if="error" class="what-if-error" role="alert">
        {{ error.message }}
      </p>
      <template v-if="result">
        <div class="comparison">
          <section>
            <h3>Before</h3>
            <p>
              <span>Lowest</span>
              <strong>{{
                money(
                  result.before.liquid.lowest.balance,
                  result.before.currency,
                )
              }}</strong>
            </p>
            <p>
              <span>End</span>
              <strong>{{
                money(result.before.liquid.end, result.before.currency)
              }}</strong>
            </p>
          </section>
          <section>
            <h3>After</h3>
            <p>
              <span>Lowest</span>
              <strong>{{
                money(result.after.liquid.lowest.balance, result.after.currency)
              }}</strong>
            </p>
            <p>
              <span>End</span>
              <strong>{{
                money(result.after.liquid.end, result.after.currency)
              }}</strong>
            </p>
          </section>
        </div>
        <p
          v-if="result.after.liquid.negative && !result.before.liquid.negative"
          class="shortfall-warning"
          role="alert"
        >
          <Badge tone="danger">Projected shortfall</Badge>
          This change could take your liquid balance below zero.
        </p>
      </template>
    </form>
  </Drawer>
</template>

<style scoped>
.what-if-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.field-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.choice-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.choice-row {
  display: flex;
  gap: var(--space-2);
}

.choice-row button {
  flex: 1;
  min-height: 36px;
  color: var(--text-muted);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.choice-row button[aria-pressed='true'] {
  color: var(--text);
  background: var(--surface);
  border-color: var(--accent);
}

.choice-row button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.comparison {
  display: grid;
  gap: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}

.comparison section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.comparison h3 {
  font-size: 14px;
}

.comparison p {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
}

.comparison span {
  color: var(--text-muted);
}

.shortfall-warning,
.what-if-error {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.shortfall-warning {
  color: var(--danger);
}

.what-if-error {
  color: var(--danger);
}
</style>

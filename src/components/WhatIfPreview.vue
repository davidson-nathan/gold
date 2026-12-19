<script setup>
import { computed, ref } from 'vue';

const props = defineProps({
  currency: { type: String, required: true },
  recurringRules: { type: Array, default: () => [] },
  remaining: { type: Number, default: 0 },
  dailyAllowance: { type: Number, default: 0 },
  cashFlow: { type: Number, default: 0 },
  debtCapacity: { type: Number, default: 0 },
  projectedUsage: { type: Number, default: 0 },
  formatMoney: { type: Function, required: true },
});
const emit = defineEmits(['preview', 'edit']);
const mode = ref('purchase');
const amount = ref('');
const ruleId = ref('');
const proposal = computed(() => {
  const value = Math.max(0, Math.round(Number(amount.value || 0) * 100));
  if (mode.value === 'cancel' || mode.value === 'move') {
    const rule = props.recurringRules.find(
      (item) => item.ruleId === ruleId.value,
    );
    return { type: mode.value, amount: rule?.amount ?? 0, rule };
  }
  return { type: mode.value, amount: value };
});
const result = computed(() => {
  const allowanceDelta =
    mode.value === 'cancel' || mode.value === 'move'
      ? proposal.value.amount
      : -proposal.value.amount;
  const flowDelta =
    mode.value === 'purchase'
      ? -proposal.value.amount
      : mode.value === 'cancel'
        ? proposal.value.amount
        : mode.value === 'reduction'
          ? proposal.value.amount
          : 0;
  const usageDelta =
    mode.value === 'purchase'
      ? proposal.value.amount
      : mode.value === 'cancel' || mode.value === 'move'
        ? -proposal.value.amount
        : mode.value === 'reduction'
          ? -proposal.value.amount
          : 0;
  return {
    remaining: props.remaining + allowanceDelta,
    dailyAllowance: props.dailyAllowance + allowanceDelta,
    cashFlow: props.cashFlow + flowDelta,
    debtCapacity: Math.max(0, props.debtCapacity + flowDelta),
    projectedUsage: props.projectedUsage + usageDelta,
    spending: mode.value === 'move' ? null : flowDelta,
  };
});
function preview() {
  emit('preview', { ...proposal.value, result: result.value });
}
</script>

<template>
  <section class="what-if" aria-labelledby="what-if-title">
    <h3 id="what-if-title">Read-only what-if preview</h3>
    <label
      >Change
      <select v-model="mode">
        <option value="purchase">Proposed purchase</option>
        <option value="reduction">Budget reduction</option>
        <option value="cancel">Cancel subscription</option>
        <option value="move">Move recurring charge to bank account</option>
      </select>
    </label>
    <label v-if="mode === 'purchase' || mode === 'reduction'"
      >Amount ({{ currency }})
      <input
        v-model="amount"
        type="number"
        min="0"
        step="0.01"
        inputmode="decimal"
      />
    </label>
    <label v-else
      >Subscription
      <select v-model="ruleId">
        <option value="">Choose a recurring rule</option>
        <option
          v-for="rule in recurringRules"
          :key="rule.ruleId"
          :value="rule.ruleId"
        >
          {{ rule.name }} ({{ rule.currency }})
        </option>
      </select>
    </label>
    <button type="button" @click="preview">Preview effect</button>
    <dl>
      <div>
        <dt>Remaining allowance</dt>
        <dd>{{ formatMoney(result.remaining, currency) }}</dd>
      </div>
      <div>
        <dt>Daily allowance</dt>
        <dd>{{ formatMoney(result.dailyAllowance, currency) }}</dd>
      </div>
      <div>
        <dt>Cash flow</dt>
        <dd>{{ formatMoney(result.cashFlow, currency) }}</dd>
      </div>
      <div>
        <dt>Projected card usage</dt>
        <dd>{{ formatMoney(result.projectedUsage, currency) }}</dd>
      </div>
      <div v-if="proposal.type === 'move'">
        <dt>Total spending change</dt>
        <dd>No decrease</dd>
      </div>
      <div v-else>
        <dt>Spending change</dt>
        <dd>{{ formatMoney(result.spending, currency) }}</dd>
      </div>
      <div>
        <dt>Debt payment capacity</dt>
        <dd>{{ formatMoney(result.debtCapacity, currency) }}</dd>
      </div>
    </dl>
    <p class="muted">No budget, subscription, or transaction is changed.</p>
    <button
      v-if="proposal.type === 'reduction' && proposal.amount"
      type="button"
      @click="emit('edit', { type: 'budget' })"
    >
      Review budget edit
    </button>
    <button
      v-if="
        (proposal.type === 'cancel' || proposal.type === 'move') &&
        proposal.rule
      "
      type="button"
      @click="emit('edit', { type: 'recurring', id: proposal.rule.ruleId })"
    >
      Review subscription edit
    </button>
  </section>
</template>

<style scoped>
.what-if {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  background: var(--surface);
}
label {
  display: grid;
  gap: var(--space-1);
}
input,
select {
  width: 100%;
  min-width: 0;
}
dl {
  display: grid;
  gap: var(--space-1);
  margin: 0;
}
dl > div {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
}
dd {
  margin: 0;
  text-align: right;
}
</style>

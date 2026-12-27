<script setup>
import { formatMoney as defaultFormatMoney } from '../lib/format.js';

defineProps({
  goals: { type: Array, default: () => [] },
  debts: { type: Array, default: () => [] },
  formatMoney: { type: Function, default: defaultFormatMoney },
});
</script>

<template>
  <section class="payoff-summary" aria-label="Debt payoff summary">
    <h3>Payoff summary</h3>
    <template v-if="goals.length">
      <ul>
        <li v-for="goal in goals" :key="goal.id">
          <RouterLink
            :to="{ path: '/goals', query: { tab: 'debt', focus: goal.id } }"
            >{{ goal.account?.name ?? goal.name }}</RouterLink
          >
          <span
            >{{ goal.currency }} ·
            {{ formatMoney(goal.balance, goal.currency) }}
            outstanding ·
            {{
              goal.estimatedPayoffMonth == null
                ? 'Payoff unknown'
                : goal.estimatedPayoffMonth + ' months estimated'
            }}</span
          >
        </li>
      </ul>
    </template>
    <p v-else-if="debts.length" class="muted">
      No debt payoff goal is linked to these accounts.
    </p>
    <p v-else class="muted">No credit or loan accounts found.</p>
    <RouterLink
      v-if="!goals.length"
      :to="{ path: '/goals', query: { tab: 'debt' } }"
      >Set up a debt payoff goal</RouterLink
    >
  </section>
</template>

<style scoped>
.payoff-summary {
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  background: var(--surface);
}
ul {
  display: grid;
  gap: var(--space-2);
  padding-left: var(--space-4);
}
li {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-2);
}
li span {
  color: var(--text-muted);
}
</style>

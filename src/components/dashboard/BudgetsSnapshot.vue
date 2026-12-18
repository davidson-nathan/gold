<script setup>
import { useMoney } from '../../composables/useMoney.js';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import ProgressBar from '../ui/ProgressBar.vue';

/**
 * Budgets closest to their limit, each with a progress bar and amounts in the
 * budget's own currency.
 *
 * @typedef {Object} BudgetItem
 * @property {string} id budget id
 * @property {string} scopeType scope kind
 * @property {string|null} scopeId scope id
 * @property {string} scopeName readable scope name
 * @property {number} amount budget limit, minor units
 * @property {number} spent amount spent, minor units
 * @property {string} currency currency of the budget
 * @property {number} progress spent over the limit, four decimals
 * @property {string} [status] pace status such as over
 *
 * @typedef {Object} BudgetsSnapshotProps
 * @property {BudgetItem[]} [budgets] budgets ordered by progress
 */

/** @type {BudgetsSnapshotProps} */
defineProps({
  budgets: { type: Array, default: () => [] },
});

const { money } = useMoney();

/**
 * @param {BudgetItem} budget budget entry
 * @returns {'danger'|'warning'|'accent'} progress tone
 */
function budgetTone(budget) {
  if (budget.status === 'over' || budget.progress > 1) {
    return 'danger';
  }
  return budget.progress >= 0.8 ? 'warning' : 'accent';
}
</script>

<template>
  <Card title="Budgets near the limit">
    <EmptyState
      v-if="budgets.length === 0"
      icon="chart-pie"
      title="No budgets to watch"
      description="Budgets closest to their limit appear here."
    >
      <template #action>
        <a class="link-button" href="#/budgets">Set up budgets</a>
      </template>
    </EmptyState>
    <ul v-else class="budget-list">
      <li
        v-for="budget in budgets"
        :key="`${budget.scopeType}-${budget.scopeId ?? budget.id}`"
        class="budget-row"
      >
        <div class="budget-head">
          <span class="budget-name">{{ budget.scopeName }}</span>
          <span class="budget-amount numeric">
            {{ money(budget.spent, budget.currency) }} /
            {{ money(budget.amount, budget.currency) }}
          </span>
        </div>
        <ProgressBar
          :value="(budget.progress ?? 0) * 100"
          :tone="budgetTone(budget)"
          :label="`${budget.scopeName} budget`"
        />
      </li>
    </ul>
  </Card>
</template>

<style scoped>
.budget-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: 0;
  margin: 0;
  list-style: none;
}

.budget-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.budget-head {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;
}

.budget-name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.budget-amount {
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
}

@media (max-width: 1160px) {
  .budget-head,
  .budget-name {
    min-width: 0;
  }

  .budget-name {
    flex: 1 1 160px;
    min-width: min(160px, 100%);
  }

  .budget-amount {
    min-width: 0;
    overflow-wrap: anywhere;
    white-space: normal;
  }
}

.link-button {
  font-weight: 600;
}
</style>

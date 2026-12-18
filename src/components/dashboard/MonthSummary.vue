<script setup>
import { computed } from 'vue';
import { useMoney } from '../../composables/useMoney.js';
import Card from '../ui/Card.vue';
import ProgressBar from '../ui/ProgressBar.vue';

/**
 * Month summary strip: income, spent, budget remaining with a progress bar
 * and the savings rate, all in the base currency.
 *
 * @typedef {Object} MonthSummaryProps
 * @property {number} [income] month income in the base currency, minor units
 * @property {number} [expenses] month expenses in the base currency, minor units
 * @property {number} [budgetTotal] budgeted total in the base currency, minor units
 * @property {number} [budgetSpent] spent against those budgets, minor units
 * @property {number|null} [savingsRate] fraction of income kept, 1 renders 100%
 * @property {string} currency base currency code
 */

/** @type {MonthSummaryProps} */
const props = defineProps({
  income: { type: Number, default: 0 },
  expenses: { type: Number, default: 0 },
  budgetTotal: { type: Number, default: 0 },
  budgetSpent: { type: Number, default: 0 },
  savingsRate: { type: Number, default: null },
  currency: { type: String, required: true },
});

const { money, percent } = useMoney();

/** Budget allowance left, negative once the budgets are overspent. */
const budgetRemaining = computed(() => props.budgetTotal - props.budgetSpent);

/** Share of the budget total already spent, clamped to the track. */
const budgetProgress = computed(() => {
  if (props.budgetTotal <= 0) {
    return 0;
  }
  return Math.min(100, (props.budgetSpent / props.budgetTotal) * 100);
});

/** Tone of the progress bar: danger once nothing is left. */
const budgetTone = computed(() =>
  budgetRemaining.value < 0 ? 'danger' : 'accent',
);

/** Savings rate text, or n/a when there was no income. */
const savingsText = computed(() =>
  props.savingsRate === null || props.savingsRate === undefined
    ? 'n/a'
    : percent(props.savingsRate),
);
</script>

<template>
  <Card title="This month" class="month-summary">
    <div class="month-grid">
      <div class="month-item">
        <span class="month-label">Income</span>
        <span class="month-value numeric amount-income" data-month="income">
          {{ money(income, currency) }}
        </span>
      </div>
      <div class="month-item">
        <span class="month-label">Spent</span>
        <span class="month-value numeric amount-expense" data-month="expenses">
          {{ money(expenses, currency) }}
        </span>
      </div>
      <div class="month-budget">
        <div class="month-budget-head">
          <span class="month-label">Budget remaining</span>
          <span class="month-value numeric" data-month="budget-remaining">
            {{ money(budgetRemaining, currency) }}
          </span>
        </div>
        <ProgressBar
          :value="budgetProgress"
          :tone="budgetTone"
          :label="`Budget used (${currency})`"
        />
      </div>
      <div class="month-item">
        <span class="month-label">Savings rate</span>
        <span class="month-value numeric" data-month="savings-rate">
          {{ savingsText }}
        </span>
      </div>
    </div>
  </Card>
</template>

<style scoped>
.month-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-4);
  align-items: end;
}

.month-grid > * {
  min-width: 0;
}

.month-item,
.month-budget {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.month-budget {
  gap: var(--space-2);
}

.month-budget-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.month-label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.month-value {
  overflow-wrap: anywhere;
  font-weight: 600;
}

.amount-income {
  color: var(--income);
}

.amount-expense {
  color: var(--expense);
}

/* Four metrics stay on one row, wrap to an even two by two, then stack. */
@media (max-width: 1160px) {
  .month-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1120px) and (max-width: 1160px) {
  .month-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (max-width: 584px) {
  .month-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

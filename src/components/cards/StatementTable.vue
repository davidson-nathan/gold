<script setup>
import { computed } from 'vue';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import { useReferenceStore } from '../../stores/reference.js';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import SelectInput from '../ui/SelectInput.vue';
import Tabs from '../ui/Tabs.vue';

/**
 * StatementTable props.
 *
 * @typedef {Object} StatementTableProps
 * @property {Array<object>} [cards] credit card summaries for the selector
 * @property {string} [selectedCardId] id of the card whose statements show
 * @property {number} [periods] number of closed periods requested
 * @property {Array<object>} [statements] closed statement periods
 * @property {string} [currency] currency of the selected card
 * @property {boolean} [loading] whether statements are being fetched
 */

/** @type {StatementTableProps} */
const props = defineProps({
  cards: { type: Array, default: () => [] },
  selectedCardId: { type: String, default: '' },
  periods: { type: Number, default: 3 },
  statements: { type: Array, default: () => [] },
  currency: { type: String, default: 'USD' },
  loading: { type: Boolean, default: false },
});

/**
 * Emits the changed card or period selection.
 *
 * @type {(event: 'update:selectedCardId'|'update:periods', payload: string|number) => void}
 */
const emit = defineEmits(['update:selectedCardId', 'update:periods']);

const reference = useReferenceStore();
const { formatDate } = useDate();
const { money, signed } = useMoney();

const cardTabs = computed(() =>
  props.cards.map((card) => ({
    id: card.id,
    label: card.name,
    icon: 'credit-card',
  })),
);

const periodEntries = computed(() =>
  Array.from({ length: 12 }, (_, index) => {
    const count = index + 1;
    return {
      id: String(count),
      label: `${count} ${count === 1 ? 'period' : 'periods'}`,
    };
  }),
);

/**
 * @param {string} value selected period id
 * @returns {void}
 */
function onPeriods(value) {
  const next = Number(value);
  emit(
    'update:periods',
    Number.isInteger(next) ? Math.min(12, Math.max(1, next)) : 3,
  );
}

/**
 * @param {string|null} categoryId category id of a statement item
 * @returns {string} resolved category name
 */
function categoryName(categoryId) {
  if (!categoryId) {
    return 'Uncategorized';
  }
  return reference.categoryById(categoryId)?.name ?? 'Uncategorized';
}

/**
 * Signed effect of one statement item on the selected card.
 *
 * @param {object} item stored transaction
 * @returns {{ value: number, currency: string }} effect in the card currency
 */
function effectOf(item) {
  if (item.accountId === props.selectedCardId) {
    const value =
      item.kind === 'income' ? (item.amount ?? 0) : -(item.amount ?? 0);
    return { value, currency: item.currency ?? props.currency };
  }
  return {
    value: item.toAmount ?? item.amount ?? 0,
    currency: item.toCurrency ?? item.currency ?? props.currency,
  };
}

/**
 * @param {Array<object>} items stored transactions of one period
 * @returns {Array<object>} rows ready for the table
 */
function rows(items) {
  return (items ?? []).map((item) => {
    const effect = effectOf(item);
    return {
      id: item.id,
      date: item.date,
      payee: item.payee || 'No payee',
      category: categoryName(item.categoryId),
      amount: signed(effect.value, effect.currency),
      tone:
        effect.value > 0 ? 'income' : effect.value < 0 ? 'expense' : 'neutral',
    };
  });
}
</script>

<template>
  <Card title="Statement history" class="statement-table">
    <div class="statement-controls">
      <Tabs
        v-if="cards.length > 1"
        :model-value="selectedCardId"
        :tabs="cardTabs"
        label="Cards"
        @update:model-value="emit('update:selectedCardId', $event)"
      />
      <div class="period-control">
        <SelectInput
          :model-value="String(periods)"
          :entries="periodEntries"
          label="Periods"
          @update:model-value="onPeriods"
        />
      </div>
    </div>

    <p v-if="loading" class="muted statement-loading">Loading statements...</p>

    <EmptyState
      v-else-if="statements.length === 0"
      icon="receipt-text"
      title="No statements yet"
      description="Closed statement periods appear here once the card has activity."
    />

    <div v-else class="statement-list">
      <section
        v-for="statement in statements"
        :key="`${statement.startDate}-${statement.endDate}`"
        class="statement"
        :data-statement="statement.endDate"
      >
        <header class="statement-head">
          <h4>
            {{ formatDate(statement.startDate) }} -
            {{ formatDate(statement.endDate) }}
          </h4>
        </header>

        <dl class="statement-summary">
          <div>
            <dt>Opening balance</dt>
            <dd class="numeric">
              {{ money(statement.openingBalance, currency) }}
            </dd>
          </div>
          <div>
            <dt>Charges</dt>
            <dd class="numeric">{{ money(statement.charges, currency) }}</dd>
          </div>
          <div>
            <dt>Payments</dt>
            <dd class="numeric">{{ money(statement.payments, currency) }}</dd>
          </div>
          <div>
            <dt>Closing balance</dt>
            <dd class="numeric">
              {{ money(statement.closingBalance, currency) }}
            </dd>
          </div>
        </dl>

        <div class="items-scroll compact-table" data-hscroll>
          <table class="statement-items">
            <thead>
              <tr>
                <th>Date</th>
                <th>Payee</th>
                <th>Category</th>
                <th class="amount-col">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows(statement.items)" :key="row.id">
                <td>{{ formatDate(row.date) }}</td>
                <td data-label="Payee">{{ row.payee }}</td>
                <td data-label="Category">{{ row.category }}</td>
                <td
                  class="amount-col numeric"
                  data-label="Amount"
                  :class="`tone-${row.tone}`"
                >
                  {{ row.amount }}
                </td>
              </tr>
              <tr v-if="rows(statement.items).length === 0">
                <td colspan="4" class="muted">
                  No transactions in this period.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </Card>
</template>

<style scoped>
.statement-controls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
  margin-bottom: var(--space-4);
}

.period-control {
  min-width: 140px;
}

.statement-loading {
  padding: var(--space-4) 0;
}

.statement-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.statement {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--surface-2);
  border-radius: var(--radius-m);
  container-type: inline-size;
}

.statement-head h4 {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.statement-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-3);
  margin: 0;
}

.statement-summary > * {
  min-width: 0;
}

.statement-summary dt {
  color: var(--text-muted);
  font-size: 12px;
}

.statement-summary dd {
  margin: 0;
  overflow-wrap: anywhere;
  font-weight: 600;
}

.items-scroll {
  overflow-x: auto;
}

.statement-items {
  width: 100%;
  background: var(--surface);
  border-radius: var(--radius-s);
}

.statement-items th,
.statement-items td {
  padding: var(--space-2) var(--space-3);
  font-size: 13px;
}

.statement-items tr:last-child td {
  border-bottom: 0;
}

.amount-col {
  text-align: right;
}

@container (max-width: 640px) {
  .statement-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container (max-width: 340px) {
  .statement-summary {
    grid-template-columns: minmax(0, 1fr);
  }
}

.tone-income {
  color: var(--income);
}

.tone-expense {
  color: var(--expense);
}
</style>

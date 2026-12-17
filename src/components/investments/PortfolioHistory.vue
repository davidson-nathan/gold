<script setup>
import { useDate } from '../../composables/useDate.js';
import LineChart from '../charts/LineChart.vue';
import Card from '../ui/Card.vue';

/**
 * PortfolioHistory props.
 *
 * @typedef {Object} PortfolioHistoryProps
 * @property {Array<object>} [items] month-end points `{ month, value, cost,
 *   gain }` of the portfolio history, in the base currency
 * @property {string} [currency] base currency of the points
 * @property {string} [locale] BCP 47 locale used by the chart
 */

/** @type {PortfolioHistoryProps} */
defineProps({
  items: { type: Array, default: () => [] },
  currency: { type: String, default: 'USD' },
  locale: { type: String, default: 'en-US' },
});

const { monthLabel } = useDate();
</script>

<template>
  <Card title="Portfolio history" :subtitle="`Month-end value in ${currency}`">
    <LineChart
      v-if="items.length > 0"
      :points="
        items.map((item) => ({ x: monthLabel(item.month), y: item.value }))
      "
      :currency="currency"
      :locale="locale"
      label="Portfolio value history"
      height="240px"
    />
    <p v-else class="muted">No history yet.</p>
  </Card>
</template>

<style scoped>
.muted {
  padding: var(--space-6) 0;
  text-align: center;
}
</style>

<script setup>
import { ref } from 'vue';
import { formatMoney } from '../../lib/format.js';

defineProps({
  label: { type: String, required: true },
  labels: { type: Array, default: () => [] },
  series: { type: Array, default: () => [] },
  currency: { type: String, default: '' },
  locale: { type: String, default: 'en-US' },
});
const expanded = ref(false);

function valueText(value, currency, locale) {
  if (!Number.isFinite(value)) return 'No value';
  return currency
    ? formatMoney(Math.round(value), currency, locale)
    : new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(value);
}
</script>

<template>
  <details
    v-if="labels.length && series.length"
    class="chart-data"
    @toggle="expanded = $event.target.open"
  >
    <summary>View {{ label }} data</summary>
    <div v-if="expanded" class="chart-data-scroll">
      <table>
        <caption>
          {{
            label
          }}
        </caption>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th v-for="(entry, index) in series" :key="index" scope="col">
              {{ entry.name || 'Value' }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(name, index) in labels" :key="index">
            <th scope="row">{{ name }}</th>
            <td v-for="(entry, column) in series" :key="column">
              {{ valueText(entry.values[index], currency, locale) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>

<style scoped>
.chart-data {
  margin-top: var(--space-2);
  color: var(--text-muted);
}
summary {
  cursor: pointer;
}
.chart-data-scroll {
  max-height: 20rem;
  overflow: auto;
}
caption {
  text-align: left;
  font-weight: 600;
}
</style>

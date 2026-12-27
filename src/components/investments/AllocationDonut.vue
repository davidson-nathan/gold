<script setup>
import { computed, ref } from 'vue';
import { useMoney } from '../../composables/useMoney.js';
import DonutChart from '../charts/DonutChart.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';

/**
 * AllocationDonut props.
 *
 * @typedef {Object} AllocationDonutProps
 * @property {Object} [allocation] allocation of the portfolio response with
 *   `byAssetClass` and `byHolding` entries, each carrying value and weight
 * @property {string} [currency] base currency of the allocation values
 */

/** @type {AllocationDonutProps} */
const props = defineProps({
  allocation: { type: Object, default: () => ({}) },
  currency: { type: String, default: 'USD' },
});

const { money, percent } = useMoney();

const MODE_OPTIONS = Object.freeze([
  { value: 'asset-class', label: 'By asset class' },
  { value: 'holding', label: 'By holding' },
]);

const ASSET_CLASS_LABELS = Object.freeze({
  stock: 'Stock',
  etf: 'ETF',
  fund: 'Fund',
  bond: 'Bond',
  crypto: 'Crypto',
  cash: 'Cash',
  other: 'Other',
});

const mode = ref('asset-class');
const donut = ref(null);

/**
 * Reads one design token, falling back when the stylesheet is unavailable.
 *
 * @param {string} name CSS custom property name
 * @param {string} fallback color used when the token is empty
 * @returns {string} color value
 */
function tokenColor(name, fallback) {
  if (
    typeof getComputedStyle !== 'function' ||
    typeof document === 'undefined'
  ) {
    return fallback;
  }
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value || fallback;
}

const PALETTE = Object.freeze([
  tokenColor('--accent', '#c9951b'),
  tokenColor('--income', '#1f9d6a'),
  tokenColor('--transfer', '#3b82c4'),
  tokenColor('--expense', '#d9534f'),
  tokenColor('--warning', '#d98b06'),
]);

const entries = computed(() => {
  if (mode.value === 'holding') {
    return (props.allocation?.byHolding ?? []).map((item, index) => ({
      key: item.holdingId,
      label: item.symbol,
      value: item.value ?? 0,
      weight: item.weight ?? 0,
      color: PALETTE[index % PALETTE.length],
    }));
  }
  return (props.allocation?.byAssetClass ?? []).map((item, index) => ({
    key: item.assetClass,
    label: ASSET_CLASS_LABELS[item.assetClass] ?? item.assetClass,
    value: item.value ?? 0,
    weight: item.weight ?? 0,
    color: PALETTE[index % PALETTE.length],
  }));
});

const segments = computed(() =>
  entries.value.map((entry) => ({
    value: entry.value,
    color: entry.color,
    label: entry.label,
  })),
);
</script>

<template>
  <section
    class="allocation"
    data-allocation
    :data-allocation-mode="mode"
    aria-label="Portfolio allocation"
  >
    <header class="allocation-header">
      <h3>Allocation</h3>
      <SegmentedControl
        v-model="mode"
        :options="MODE_OPTIONS"
        label="Allocation grouping"
      />
    </header>

    <div class="allocation-body">
      <DonutChart
        v-if="segments.length > 0"
        ref="donut"
        :segments="segments"
        :currency="currency"
        :show-legend="false"
        :label="`Allocation by ${mode === 'holding' ? 'holding' : 'asset class'}`"
        height="220px"
      />
      <p v-else class="muted allocation-empty">No allocation yet.</p>

      <ul class="legend">
        <li
          v-for="(entry, index) in entries"
          :key="entry.key"
          :data-legend="entry.key"
        >
          <button
            type="button"
            class="legend-item"
            :aria-pressed="!donut?.hiddenSegments?.has(index)"
            @click="donut?.toggleSegment?.(index)"
          >
            <span
              class="legend-swatch"
              :style="{ background: entry.color }"
              aria-hidden="true"
            />
            <span class="legend-label">{{ entry.label }}</span>
            <span class="legend-value numeric">
              {{ money(entry.value, currency) }}
            </span>
            <span class="legend-weight muted numeric">
              {{ percent(entry.weight) }}
            </span>
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.allocation {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-5);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  box-shadow: var(--shadow-sm);
}

.allocation-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.allocation-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.allocation-empty {
  padding: var(--space-6) 0;
  text-align: center;
}

.legend {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.legend-item {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  width: 100%;
  text-align: left;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-s);
}

.legend-item[aria-pressed='false'] {
  opacity: 0.65;
  text-decoration: line-through;
}

.legend-item:hover {
  background: var(--surface-2);
}

.legend-swatch {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.legend-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.legend-value {
  font-size: 12px;
}

.legend-weight {
  min-width: 48px;
  font-size: 12px;
  text-align: right;
}
</style>

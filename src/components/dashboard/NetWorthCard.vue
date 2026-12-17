<script setup>
import { computed } from 'vue';
import { useMoney } from '../../composables/useMoney.js';
import Sparkline from '../charts/Sparkline.vue';
import Icon from '../ui/Icon.vue';

/**
 * Net worth stat card with the 30-day change, a 12-point sparkline and the
 * native net worth of every currency present.
 *
 * @typedef {Object} NetWorthCardProps
 * @property {number} netWorth net worth in the base currency, minor units
 * @property {number} [change] 30-day change in the base currency, minor units
 * @property {string} currency base currency code
 * @property {Array<{ month: string, netWorth: number }>} [history] monthly net worth points
 * @property {Record<string, { netWorth: number }>} [byCurrency] native net worth per currency
 */

/** @type {NetWorthCardProps} */
const props = defineProps({
  netWorth: { type: Number, required: true },
  change: { type: Number, default: 0 },
  currency: { type: String, required: true },
  history: { type: Array, default: () => [] },
  byCurrency: { type: Object, default: () => ({}) },
});

const { money, signed } = useMoney();

/** Sparkline points, one per history month. */
const points = computed(() =>
  props.history.map((item) => ({ x: item.month, y: item.netWorth })),
);

/** Currencies reported by the dashboard; the per-currency line needs two. */
const currencyEntries = computed(() => Object.entries(props.byCurrency ?? {}));

/** Tone of the 30-day change: up, down or flat. */
const changeTone = computed(() => {
  if (props.change > 0) {
    return 'up';
  }
  return props.change < 0 ? 'down' : 'flat';
});

/** Arrow icon matching the direction of the change. */
const changeIcon = computed(() =>
  props.change < 0 ? 'arrow-down' : 'arrow-up',
);
</script>

<template>
  <article class="net-worth-card">
    <div class="net-worth-heading">
      <Icon name="trending-up" :size="16" />
      <span class="net-worth-label">Net worth</span>
    </div>
    <p class="net-worth-value numeric" data-stat="net-worth">
      {{ money(netWorth, currency) }}
      <span class="net-worth-currency">{{ currency }}</span>
    </p>
    <p class="net-worth-change numeric" :class="`change-${changeTone}`">
      <Icon :name="changeIcon" :size="16" />
      <span>{{ signed(change, currency) }} in 30 days</span>
    </p>
    <Sparkline
      v-if="points.length > 0"
      :points="points"
      height="48px"
      label="Net worth over the last 12 months"
    />
    <p v-if="currencyEntries.length > 1" class="net-worth-by-currency muted">
      <span
        v-for="[code, bucket] in currencyEntries"
        :key="code"
        class="net-worth-currency-item"
        data-by-currency
      >
        <span class="net-worth-code">{{ code }}</span>
        <span class="numeric">{{ money(bucket.netWorth, code) }}</span>
      </span>
    </p>
  </article>
</template>

<style scoped>
.net-worth-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  border-radius: var(--radius-m);
}

.net-worth-heading {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  color: var(--text-muted);
}

.net-worth-label {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.net-worth-value {
  font-size: var(--font-size-stat);
  font-weight: 600;
  line-height: 1.2;
}

.net-worth-currency {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.net-worth-change {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  font-size: 12px;
}

.change-up {
  color: var(--income);
}

.change-down {
  color: var(--expense);
}

.change-flat {
  color: var(--text-muted);
}

.net-worth-by-currency {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  font-size: 12px;
}

.net-worth-currency-item {
  display: inline-flex;
  gap: var(--space-1);
  align-items: baseline;
}

.net-worth-code {
  color: var(--text);
  font-weight: 600;
}
</style>

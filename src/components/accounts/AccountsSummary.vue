<script setup>
import { computed, onMounted } from 'vue';
import api from '../../api/index.js';
import { useAppStore } from '../../stores/app.js';
import { useAsync } from '../../composables/useAsync.js';
import { useMoney } from '../../composables/useMoney.js';

/**
 * Assets, liabilities and net worth strip for the accounts view.
 *
 * The figures come from `GET /api/dashboard` in the base currency. While the
 * endpoint is unavailable the strip keeps its three labels (and the base
 * currency label of the net worth figure) without numbers and without
 * surfacing the failed request as an error.
 */
const app = useAppStore();
const { money } = useMoney();
const { data, error, reload } = useAsync(() => api.dashboard.get());

const dashboard = computed(() => (error.value ? null : data.value));

/**
 * Currencies reported by the dashboard, shown only when more than one
 * currency is present.
 *
 * @type {import('vue').ComputedRef<Array<[string, object]>>}
 */
const byCurrency = computed(() => {
  const entries = Object.entries(dashboard.value?.byCurrency ?? {});
  return entries.length > 1 ? entries : [];
});

/**
 * @param {number|undefined} minor native minor units
 * @param {string} currency currency code of the amount
 * @returns {string} formatted amount, empty when the figure is missing
 */
function amount(minor, currency) {
  return Number.isInteger(minor) ? money(minor, currency) : '';
}

onMounted(reload);
</script>

<template>
  <section class="accounts-summary" aria-label="Accounts summary">
    <div class="summary-grid">
      <article class="summary-stat">
        <span class="summary-label">Assets</span>
        <span class="summary-value numeric" data-summary="assets">
          {{ amount(dashboard?.assets, app.baseCurrency) }}
        </span>
      </article>
      <article class="summary-stat">
        <span class="summary-label">Liabilities</span>
        <span class="summary-value numeric" data-summary="liabilities">
          {{ amount(dashboard?.liabilities, app.baseCurrency) }}
        </span>
      </article>
      <article class="summary-stat summary-net-worth">
        <span class="summary-label">Net worth</span>
        <span class="summary-value numeric" data-summary="net-worth">
          <span v-if="dashboard" class="summary-figure">
            {{ amount(dashboard.netWorth, app.baseCurrency) }}
          </span>
          <span class="summary-currency">{{ app.baseCurrency }}</span>
        </span>
      </article>
    </div>

    <p v-if="byCurrency.length > 0" class="summary-by-currency muted">
      <span
        v-for="[code, bucket] in byCurrency"
        :key="code"
        class="summary-currency-item"
      >
        <span class="summary-currency-code">{{ code }}</span>
        <span class="numeric">{{ amount(bucket.netWorth, code) }}</span>
      </span>
    </p>
  </section>
</template>

<style scoped>
.accounts-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
}

.summary-grid > * {
  min-width: 0;
}

.summary-stat {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.summary-label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.summary-value {
  min-height: 1.2em;
  overflow-wrap: anywhere;
  font-size: var(--font-size-stat);
  font-weight: 600;
  line-height: 1.2;
}

.summary-net-worth {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
}

.summary-currency {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.summary-by-currency {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  font-size: 12px;
}

.summary-currency-item {
  display: inline-flex;
  gap: var(--space-1);
  align-items: baseline;
}

.summary-currency-code {
  font-weight: 600;
}

@media (max-width: 720px) {
  .summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

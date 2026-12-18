<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import { useAppStore } from '../../stores/app.js';
import BarChart from '../charts/BarChart.vue';
import LineChart from '../charts/LineChart.vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import Icon from '../ui/Icon.vue';

const INCOME_MONTHS = 6;
const CASH_FLOW_MONTHS = 12;

const app = useAppStore();
const { money, percent } = useMoney();
const { monthLabel } = useDate();
const { toast } = useToast();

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

const ready = ref(false);

const {
  data,
  error,
  loading: incomeLoading,
  reload,
} = useAsync(() => api.reports.income(INCOME_MONTHS));

const {
  data: cashFlowData,
  error: cashFlowError,
  loading: cashFlowLoading,
  reload: reloadCashFlow,
} = useAsync(() => api.reports.cashFlow(CASH_FLOW_MONTHS));

const loading = computed(
  () => !ready.value || incomeLoading.value || cashFlowLoading.value,
);
const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const locale = computed(() => app.locale);

const months = computed(() => data.value?.items ?? []);
const categories = computed(() =>
  months.value.map((item) => monthLabel(item.month)),
);

/**
 * Source names across the loaded months, biggest total first, so every month
 * contributes one value to each stacked series.
 */
const sourceNames = computed(() => {
  const totals = new Map();
  for (const month of months.value) {
    for (const source of month.bySource) {
      totals.set(source.name, (totals.get(source.name) ?? 0) + source.amount);
    }
  }
  return [...totals.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([name]) => name);
});

const stackedSeries = computed(() =>
  sourceNames.value.map((name, index) => ({
    name,
    values: months.value.map(
      (month) =>
        month.bySource.find((source) => source.name === name)?.amount ?? 0,
    ),
    color: PALETTE[index % PALETTE.length],
  })),
);

const latestMonth = computed(() => months.value.at(-1) ?? null);
const latestSources = computed(() => latestMonth.value?.bySource ?? []);
const latestTotal = computed(() => latestMonth.value?.total ?? 0);

const savingsPoints = computed(() =>
  (cashFlowData.value?.items ?? [])
    .filter((item) => item.savingsRate !== null)
    .map((item) => ({
      x: monthLabel(item.month),
      y: Math.round(item.savingsRate * 10000) / 100,
    })),
);

const hasIncome = computed(() => months.value.some((item) => item.total !== 0));
const isEmpty = computed(
  () => !hasIncome.value && savingsPoints.value.length === 0,
);

watch([error, cashFlowError], (errors) => {
  for (const cause of errors) {
    if (cause) {
      toast.error(cause.message);
    }
  }
});

/**
 * @param {{ amount: number }} source income source of the latest month
 * @returns {number} fraction of the latest month total
 */
function sourceShare(source) {
  return latestTotal.value > 0 ? source.amount / latestTotal.value : 0;
}

/**
 * Reloads both reports.
 *
 * @returns {Promise<void>}
 */
async function retry() {
  await Promise.allSettled([reload(), reloadCashFlow()]);
}

onMounted(async () => {
  await Promise.allSettled([reload(), reloadCashFlow()]);
  ready.value = true;
});
</script>

<template>
  <section
    class="report-tab"
    data-report-tab="income"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="tab-header">
      <div>
        <h3>Income</h3>
        <p class="muted">Sources and savings rate.</p>
      </div>
      <Badge tone="neutral">Amounts in {{ currency }}</Badge>
    </header>

    <div
      v-if="error || cashFlowError"
      class="report-error"
      role="alert"
      data-report-error
    >
      <Icon name="circle-alert" :size="16" />
      <span>{{ (error ?? cashFlowError).message }}</span>
      <Button variant="ghost" size="sm" @click="retry">Retry</Button>
    </div>

    <p v-else-if="loading" class="report-loading muted">Loading income...</p>

    <EmptyState
      v-else-if="isEmpty"
      data-report-empty
      icon="briefcase"
      title="No income yet"
      description="Posted income appears here, grouped by its category."
    />

    <template v-else>
      <div class="chart-grid">
        <Card
          title="Income sources"
          :subtitle="
            latestMonth
              ? `Latest month: ${monthLabel(latestMonth.month)}`
              : 'No month loaded'
          "
        >
          <div
            v-if="latestSources.length > 0"
            class="table-scroll"
            data-hscroll
          >
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col" class="numeric">Amount</th>
                  <th scope="col" class="numeric">Share</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="source in latestSources"
                  :key="source.categoryId"
                  :data-income-source="source.categoryId"
                >
                  <td class="row-name">{{ source.name }}</td>
                  <td class="numeric">{{ money(source.amount, currency) }}</td>
                  <td class="numeric">{{ percent(sourceShare(source)) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="muted table-empty">No income this month.</p>
        </Card>

        <Card
          title="Income by source"
          :subtitle="`Stacked monthly totals, last ${INCOME_MONTHS} months`"
        >
          <div
            class="chart-frame chart-scroll"
            data-hscroll
            data-report-chart="income-stacked"
            role="group"
            aria-label="Stacked monthly income by source bar chart"
          >
            <BarChart
              :categories="categories"
              :series="stackedSeries"
              stacked
              :currency="currency"
              :locale="locale"
              label="Income by source per month"
              height="100%"
            />
          </div>
        </Card>
      </div>

      <Card
        title="Savings rate"
        :subtitle="`Net income over income, last ${CASH_FLOW_MONTHS} months (%)`"
      >
        <div
          v-if="savingsPoints.length > 0"
          class="chart-frame chart-frame-line chart-scroll"
          data-hscroll
          data-report-chart="savings-rate"
          role="group"
          aria-label="Savings rate line chart"
        >
          <LineChart
            :points="savingsPoints"
            :locale="locale"
            label="Savings rate per month"
            height="100%"
          />
        </div>
        <p v-else class="muted table-empty">No savings rate yet.</p>
      </Card>
    </template>
  </section>
</template>

<style scoped>
.report-tab {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.tab-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.tab-header h3 {
  margin-bottom: var(--space-1);
}

.report-error {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.report-loading {
  padding: var(--space-6) 0;
  text-align: center;
}

.chart-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
  gap: var(--space-4);
  align-items: start;
}

.chart-grid > * {
  min-width: 0;
}

.chart-frame {
  height: 260px;
}

.chart-frame-line {
  height: 240px;
}

.chart-scroll {
  width: 100%;
  min-width: 0;
  overflow-x: auto;
}

.data-table th,
.data-table td {
  vertical-align: middle;
}

.table-scroll {
  width: 100%;
  min-width: 0;
  overflow-x: auto;
}

.data-table {
  min-width: 480px;
}

.row-name {
  font-weight: 600;
}

.table-empty {
  padding: var(--space-4) 0;
  text-align: center;
}
</style>

<script setup>
import ResourceNotice from '../ui/ResourceNotice.vue';
import FxRateDetails from './FxRateDetails.vue';
import { computed, onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import { useAppStore } from '../../stores/app.js';
import BarChart from '../charts/BarChart.vue';
import DonutChart from '../charts/DonutChart.vue';
import LineChart from '../charts/LineChart.vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import Icon from '../ui/Icon.vue';
import StatCard from '../ui/StatCard.vue';

const app = useAppStore();
const { money, percent } = useMoney();
const { monthLabel, monthOf, monthRange, today } = useDate();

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

const COLORS = Object.freeze({
  income: tokenColor('--income', '#1f9d6a'),
  expense: tokenColor('--expense', '#d9534f'),
  border: tokenColor('--border', '#e3e6eb'),
});

const ready = ref(false);
const currentMonth = computed(() => monthOf(today()));
const monthWindow = computed(() => monthRange(currentMonth.value));

const {
  data: cashFlowData,
  error: cashFlowError,
  loading: cashFlowLoading,
  reload: reloadCashFlow,
} = useAsync(() => api.reports.cashFlow(12));

const {
  data: spendingData,
  error: spendingError,
  loading: spendingLoading,
  reload: reloadSpending,
} = useAsync(() =>
  api.reports.spending({
    from: monthWindow.value.start,
    to: today(),
    groupBy: 'category',
  }),
);

const loading = computed(
  () => !ready.value || cashFlowLoading.value || spendingLoading.value,
);
const error = computed(() => cashFlowError.value ?? spendingError.value);
const currency = computed(
  () => cashFlowData.value?.currency ?? app.baseCurrency,
);
const locale = computed(() => app.locale);

const cashFlowItems = computed(() => cashFlowData.value?.items ?? []);
const latestMonth = computed(
  () => cashFlowItems.value.at(-1) ?? { income: 0, expenses: 0, net: 0 },
);
const monthLabels = computed(() =>
  cashFlowItems.value.map((item) => monthLabel(item.month)),
);
const cashFlowSeries = computed(() => [
  {
    name: 'Income',
    values: cashFlowItems.value.map((item) => item.income),
    color: COLORS.income,
  },
  {
    name: 'Expenses',
    values: cashFlowItems.value.map((item) => item.expenses),
    color: COLORS.expense,
  },
]);
const netPoints = computed(() =>
  cashFlowItems.value.map((item) => ({
    x: monthLabel(item.month),
    y: item.net,
  })),
);

const spendingItems = computed(() => spendingData.value?.items ?? []);
const donutSegments = computed(() => {
  const segments = spendingItems.value.slice(0, 8).map((item) => ({
    value: item.amount,
    label: item.name,
  }));
  return segments.length > 0
    ? segments
    : [{ value: 1, label: 'No spending', color: COLORS.border }];
});

const hasActivity = computed(() =>
  cashFlowItems.value.some((item) => item.income !== 0 || item.expenses !== 0),
);
const isEmpty = computed(
  () => !hasActivity.value && spendingItems.value.length === 0,
);

/**
 * @param {number|null} share fraction of the period total
 * @returns {string} bar width between 0 and 100 percent
 */
function shareWidth(share) {
  const clamped = Math.min(1, Math.max(0, Number(share) || 0));
  return `${Math.round(clamped * 100)}%`;
}

/**
 * @param {number|null} change fraction change against the previous period
 * @returns {'neutral'|'success'|'danger'} badge tone
 */
function changeTone(change) {
  if (!change) {
    return 'neutral';
  }
  return change > 0 ? 'danger' : 'success';
}

/**
 * @param {number|null} change fraction change against the previous period
 * @returns {string} signed percentage, or New when there was no previous amount
 */
function changeText(change) {
  if (change === null || change === undefined) {
    return 'New';
  }
  const text = percent(change);
  return change > 0 ? `+${text}` : text;
}

/**
 * Reloads both reports after an error.
 *
 * @returns {Promise<void>}
 */
async function retry() {
  await Promise.allSettled([reloadCashFlow(), reloadSpending()]);
}

onMounted(async () => {
  await Promise.allSettled([reloadCashFlow(), reloadSpending()]);
  ready.value = true;
});
</script>

<template>
  <section
    class="report-tab"
    data-report-tab="overview"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="tab-header">
      <div>
        <h3>Overview</h3>
        <p class="muted">Cash flow, spending and top categories.</p>
      </div>
      <Badge tone="neutral">Amounts in {{ currency }}</Badge>
    </header>

    <FxRateDetails :values="[cashFlowData, spendingData]" />

    <ResourceNotice
      subject="overview"
      :loading="loading"
      :error="error"
      :has-data="!!(cashFlowData && spendingData)"
      :data-report-error="error ? '' : undefined"
      @retry="retry"
    />
    <template v-if="cashFlowData && spendingData">
      <EmptyState
        v-if="isEmpty"
        data-report-empty
        icon="chart-column"
        title="No activity yet"
        description="Record income and expenses to see the cash flow and spending reports."
      />

      <template v-else>
        <div class="summary-grid">
          <StatCard
            label="Income this month"
            :value="money(latestMonth.income, currency)"
            icon="arrow-down"
            data-summary="income"
          />
          <StatCard
            label="Expenses this month"
            :value="money(latestMonth.expenses, currency)"
            icon="arrow-up"
            data-summary="expenses"
          />
          <StatCard
            label="Net this month"
            :value="money(latestMonth.net, currency)"
            :tone="latestMonth.net < 0 ? 'down' : 'up'"
            icon="chart-line"
            data-summary="net"
          />
        </div>

        <div class="chart-grid aligned-panels">
          <Card
            title="Cash flow"
            subtitle="Income and expenses, last 12 months"
          >
            <div
              class="chart-frame chart-scroll"
              data-hscroll
              data-report-chart="cash-flow"
              role="group"
              aria-label="Monthly income and expenses bar chart"
            >
              <BarChart
                :categories="monthLabels"
                :series="cashFlowSeries"
                :currency="currency"
                :locale="locale"
                label="Income and expenses per month"
                height="var(--chart-height, 260px)"
              />
            </div>
          </Card>

          <Card
            title="Spending by category"
            :subtitle="`${monthLabel(currentMonth)} to date`"
          >
            <div
              class="chart-frame chart-frame-donut chart-scroll"
              data-hscroll
              data-report-chart="spending-donut"
              role="group"
              aria-label="Spending by category doughnut chart"
            >
              <DonutChart
                :segments="donutSegments"
                :currency="currency"
                :locale="locale"
                label="Spending by category this month"
                height="var(--chart-height, 260px)"
              />
            </div>
          </Card>
        </div>

        <div class="chart-grid aligned-panels">
          <Card title="Net cash flow" subtitle="Income minus expenses">
            <div
              class="chart-frame chart-scroll"
              data-hscroll
              data-report-chart="net"
              role="group"
              aria-label="Monthly net cash flow line chart"
            >
              <LineChart
                :points="netPoints"
                :currency="currency"
                :locale="locale"
                label="Net cash flow per month"
                height="var(--chart-height, 260px)"
              />
            </div>
          </Card>

          <Card
            title="Top categories"
            :subtitle="`${monthLabel(currentMonth)} to date, change versus the previous period`"
          >
            <div
              v-if="spendingItems.length > 0"
              class="table-scroll compact-table"
              data-hscroll
            >
              <table class="data-table">
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Share</th>
                    <th scope="col" class="numeric">Amount</th>
                    <th scope="col" class="numeric">Change</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="item in spendingItems"
                    :key="item.id"
                    :data-spending-id="item.id"
                  >
                    <td data-label="Category">
                      <span class="row-name">{{ item.name }}</span>
                      <span v-if="item.group" class="row-group muted">
                        {{ item.group }}
                      </span>
                    </td>
                    <td class="share-cell" data-label="Share">
                      <div
                        class="share-bar"
                        role="img"
                        :aria-label="`${item.name}: ${percent(item.pct)} of spending`"
                      >
                        <span
                          class="share-fill"
                          :style="{ width: shareWidth(item.pct) }"
                        />
                      </div>
                    </td>
                    <td class="numeric" data-label="Amount">
                      {{ money(item.amount, currency) }}
                    </td>
                    <td class="numeric" data-label="Change">
                      <Badge :tone="changeTone(item.changePct)">
                        {{ changeText(item.changePct) }}
                      </Badge>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="muted table-empty">No spending this month.</p>
          </Card>
        </div>
      </template>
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

.summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: var(--space-3);
}

.summary-grid > *,
.chart-grid > * {
  min-width: 0;
}

.table-scroll {
  width: 100%;
  min-width: 0;
  overflow-x: auto;
}

.chart-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
  gap: var(--space-4);
}

.chart-frame {
  --chart-height: 260px;
}

.chart-frame-donut {
  --chart-height: 240px;
}

.chart-scroll {
  width: 100%;
  min-width: 0;
}

.data-table th,
.data-table td {
  vertical-align: middle;
}

.row-name {
  display: block;
  font-weight: 600;
}

.row-group {
  display: block;
  font-size: 12px;
}

.share-cell {
  width: 25%;
}

.share-bar {
  width: 100%;
  height: 8px;
  overflow: hidden;
  background: var(--surface-2);
  border-radius: 999px;
}

.share-fill {
  display: block;
  height: 100%;
  background: var(--accent);
  border-radius: 999px;
}

.table-empty {
  padding: var(--space-4) 0;
  text-align: center;
}
</style>

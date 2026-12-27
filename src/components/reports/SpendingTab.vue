<script setup>
import ResourceNotice from '../ui/ResourceNotice.vue';
import FxRateDetails from './FxRateDetails.vue';
import { computed, onMounted, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import { useAppStore } from '../../stores/app.js';
import { useReferenceStore } from '../../stores/reference.js';
import LineChart from '../charts/LineChart.vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import DateInput from '../ui/DateInput.vue';
import EmptyState from '../ui/EmptyState.vue';
import Icon from '../ui/Icon.vue';
import SelectInput from '../ui/SelectInput.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';
import StatCard from '../ui/StatCard.vue';
import {
  addMonths,
  monthOf,
  monthRange,
  quarterRange,
  today,
} from '../../lib/date.js';

const PRESET_OPTIONS = Object.freeze([
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: 'this-quarter', label: 'This quarter' },
  { value: 'last-quarter', label: 'Last quarter' },
  { value: 'this-year', label: 'This year' },
  { value: 'last-12-months', label: 'Last 12 months' },
  { value: 'custom', label: 'Custom' },
]);

const GROUP_OPTIONS = Object.freeze([
  { value: 'category', label: 'By category' },
  { value: 'group', label: 'By group' },
]);

const TREND_MONTHS = 6;
const TREND_TOP = 6;

const app = useAppStore();
const reference = useReferenceStore();
const { money, percent } = useMoney();
const { formatDate, monthLabel } = useDate();

const ready = ref(false);
const preset = ref('this-month');
const groupBy = ref('category');
const accountId = ref('');
const customFrom = ref(monthRange(monthOf(today())).start);
const customTo = ref(today());

const customValid = computed(
  () =>
    Boolean(customFrom.value) &&
    Boolean(customTo.value) &&
    customFrom.value <= customTo.value,
);

/**
 * Inclusive period of the selected preset. Custom keeps the last entered
 * dates; the reload is skipped while they are incomplete or inverted.
 */
const range = computed(() => {
  const current = today();
  const currentMonth = monthOf(current);

  switch (preset.value) {
    case 'last-month': {
      const previous = monthOf(addMonths(`${currentMonth}-01`, -1));
      return monthRange(previous);
    }
    case 'this-quarter':
      return { start: quarterRange(currentMonth).start, end: current };
    case 'last-quarter': {
      const previousQuarterMonth = monthOf(
        addMonths(quarterRange(currentMonth).start, -1),
      );
      return quarterRange(previousQuarterMonth);
    }
    case 'this-year':
      return { start: `${current.slice(0, 4)}-01-01`, end: current };
    case 'last-12-months':
      return {
        start: monthRange(monthOf(addMonths(current, -(12 - 1)))).start,
        end: current,
      };
    case 'custom':
      return { start: customFrom.value, end: customTo.value };
    case 'this-month':
    default:
      return monthRange(currentMonth);
  }
});

const rangeLabel = computed(() => {
  if (preset.value === 'custom' && !customValid.value) {
    return 'Choose a valid date range';
  }
  return `${formatDate(range.value.start)} to ${formatDate(range.value.end)}`;
});

const accountOptions = computed(() => [
  { id: '', label: 'All accounts' },
  ...reference.accounts.map((account) => ({
    id: account.id,
    label: account.name,
  })),
]);

const {
  data,
  error,
  loading: spendingLoading,
  reload,
} = useAsync(() =>
  api.reports.spending({
    from: range.value.start,
    to: range.value.end,
    groupBy: groupBy.value,
    ...(accountId.value ? { accountId: accountId.value } : {}),
  }),
);

const {
  data: trendData,
  error: trendError,
  loading: trendLoading,
  reload: reloadTrend,
} = useAsync(() =>
  api.reports.spendingTrend({ months: TREND_MONTHS, top: TREND_TOP }),
);

const loading = computed(
  () => !ready.value || spendingLoading.value || trendLoading.value,
);
const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const locale = computed(() => app.locale);
const items = computed(() => data.value?.items ?? []);
const total = computed(() => data.value?.total ?? 0);
const previousTotal = computed(() => data.value?.previousTotal ?? 0);
const totalChange = computed(() => {
  if (previousTotal.value === 0) {
    return null;
  }
  return (total.value - previousTotal.value) / previousTotal.value;
});
const trendSeries = computed(() => trendData.value?.series ?? []);
const trendChartSeries = computed(() =>
  trendSeries.value.map((series) => ({
    name: series.name,
    points: seriesPoints(series),
  })),
);
const isEmpty = computed(
  () => items.value.length === 0 && trendSeries.value.length === 0,
);

watch([preset, groupBy, customFrom, customTo, accountId], () => {
  if (preset.value === 'custom' && !customValid.value) {
    return;
  }
  void reload();
});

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
 * @param {{ points: { month: string, amount: number }[] }} series trend series
 * @returns {{ x: string, y: number }[]} chart points
 */
function seriesPoints(series) {
  return series.points.map((point) => ({
    x: monthLabel(point.month),
    y: point.amount,
  }));
}

/**
 * Reloads both spending reports.
 *
 * @returns {Promise<void>}
 */
async function retry() {
  await Promise.allSettled([reload(), reloadTrend()]);
}

onMounted(async () => {
  await Promise.allSettled([reload(), reloadTrend()]);
  ready.value = true;
});
</script>

<template>
  <section
    class="report-tab"
    data-report-tab="spending"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="tab-header">
      <div>
        <h3>Spending</h3>
        <p class="muted">{{ rangeLabel }}</p>
      </div>
      <Badge tone="neutral">Amounts in {{ currency }}</Badge>
    </header>

    <FxRateDetails :values="[data, trendData]" />

    <div class="controls">
      <SegmentedControl
        v-model="preset"
        :options="PRESET_OPTIONS"
        label="Spending period"
      />
      <SegmentedControl
        v-model="groupBy"
        :options="GROUP_OPTIONS"
        label="Spending grouping"
      />
      <SelectInput
        v-model="accountId"
        :entries="accountOptions"
        label="Spending account"
      />
    </div>

    <div v-if="preset === 'custom'" class="custom-range">
      <DateInput v-model="customFrom" label="From" :max="customTo" />
      <DateInput v-model="customTo" label="To" :min="customFrom" />
      <p v-if="!customValid" class="range-hint" role="alert">
        From must not be after To.
      </p>
    </div>

    <ResourceNotice
      subject="spending report"
      :loading="loading"
      :error="error ?? trendError"
      :has-data="!!(data && trendData)"
      :data-report-error="error || trendError ? '' : undefined"
      @retry="retry"
    />
    <template v-if="data && trendData">
      <EmptyState
        v-if="isEmpty"
        data-report-empty
        icon="chart-pie"
        title="No spending in this period"
        description="Try another period or record an expense to see its breakdown."
      />

      <template v-else>
        <div class="summary-grid">
          <StatCard
            label="Spending"
            :value="money(total, currency)"
            icon="arrow-up"
            data-summary="total"
          />
          <StatCard
            label="Previous period"
            :value="money(previousTotal, currency)"
            icon="clock"
            data-summary="previous"
          />
          <StatCard
            label="Change"
            :value="totalChange === null ? 'New' : percent(totalChange)"
            :tone="
              totalChange === null ? 'neutral' : totalChange > 0 ? 'down' : 'up'
            "
            icon="trending-up"
            data-summary="change"
          />
        </div>

        <Card
          :title="
            groupBy === 'group' ? 'Spending by group' : 'Spending by category'
          "
          subtitle="Share of the period total, amount and change versus the previous period"
        >
          <div
            v-if="items.length > 0"
            class="table-scroll compact-table"
            data-hscroll
          >
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Share</th>
                  <th scope="col" class="numeric">Amount</th>
                  <th scope="col" class="numeric">Change</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="item in items"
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
                    <span class="share-value">{{ percent(item.pct) }}</span>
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
          <p v-else class="muted table-empty">No spending in this period.</p>
        </Card>

        <Card
          title="Spending trend"
          :subtitle="`Top ${trendSeries.length || TREND_TOP} categories, last ${TREND_MONTHS} months`"
        >
          <div
            v-if="trendSeries.length > 0"
            class="chart-frame chart-scroll"
            data-hscroll
            data-report-chart="spending-trend"
            role="group"
            aria-label="Spending trend for the top categories line chart"
          >
            <LineChart
              :series="trendChartSeries"
              :currency="currency"
              :locale="locale"
              label="Spending per month for the top categories"
              height="var(--chart-height, 260px)"
            />
          </div>
          <p v-else class="muted table-empty">No trend data yet.</p>
        </Card>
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

.controls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}

.custom-range {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  padding: var(--space-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.custom-range :deep(.field) {
  min-width: 170px;
}

.range-hint {
  color: var(--danger);
  font-size: 12px;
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

.summary-grid > * {
  min-width: 0;
}

.table-scroll {
  width: 100%;
  min-width: 0;
  overflow-x: auto;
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

.share-value {
  display: block;
  margin-top: var(--space-1);
  font-size: 12px;
  color: var(--text-muted);
  text-align: right;
}

.table-empty {
  padding: var(--space-4) 0;
  text-align: center;
}

.chart-frame {
  --chart-height: 280px;
}

.chart-scroll {
  width: 100%;
  min-width: 0;
}
</style>

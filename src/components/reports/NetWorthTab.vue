<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import { useAppStore } from '../../stores/app.js';
import LineChart from '../charts/LineChart.vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import Icon from '../ui/Icon.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';
import StatCard from '../ui/StatCard.vue';

const PERIOD_OPTIONS = Object.freeze([
  { value: '6', label: '6 months' },
  { value: '12', label: '12 months' },
  { value: '24', label: '24 months' },
]);

const app = useAppStore();
const { money, percent } = useMoney();
const { monthLabel } = useDate();
const { toast } = useToast();

const ready = ref(false);
const monthsToShow = ref('12');

const {
  data,
  error,
  loading: historyLoading,
  reload,
} = useAsync(() => api.reports.netWorth(Number(monthsToShow.value)));

const loading = computed(() => !ready.value || historyLoading.value);
const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const locale = computed(() => app.locale);
const items = computed(() => data.value?.items ?? []);
const latest = computed(
  () => items.value.at(-1) ?? { assets: 0, liabilities: 0, netWorth: 0 },
);
const sinceLabel = computed(() =>
  data.value?.since ? monthLabel(data.value.since) : 'start of period',
);
const change = computed(() => data.value?.change ?? 0);
const previousChange = computed(() => data.value?.previousChange ?? 0);
const previousChangePct = computed(() => data.value?.previousChangePct ?? null);

watch(monthsToShow, () => {
  void reload();
});

/** Assets, liabilities and net worth over the same months, one line each. */
const chartSeries = computed(() => [
  {
    name: 'Assets',
    points: items.value.map((item) => ({
      x: monthLabel(item.month),
      y: item.assets,
    })),
  },
  {
    name: 'Liabilities',
    points: items.value.map((item) => ({
      x: monthLabel(item.month),
      y: item.liabilities,
    })),
  },
  {
    name: 'Net worth',
    points: items.value.map((item) => ({
      x: monthLabel(item.month),
      y: item.netWorth,
    })),
  },
]);

const isEmpty = computed(() =>
  items.value.every(
    (item) =>
      item.assets === 0 && item.liabilities === 0 && item.netWorth === 0,
  ),
);

watch(error, (cause) => {
  if (cause) {
    toast.error(cause.message);
  }
});

onMounted(async () => {
  await reload();
  ready.value = true;
});
</script>

<template>
  <section
    class="report-tab"
    data-report-tab="net-worth"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="tab-header">
      <div>
        <h3>Net worth</h3>
        <p class="muted">
          Assets, liabilities and net worth, last {{ monthsToShow }} months.
        </p>
      </div>
      <Badge tone="neutral">Amounts in {{ currency }}</Badge>
    </header>

    <SegmentedControl
      v-model="monthsToShow"
      :options="PERIOD_OPTIONS"
      label="Net worth reporting period"
    />

    <div v-if="error" class="report-error" role="alert" data-report-error>
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="reload">Retry</Button>
    </div>

    <p v-else-if="loading" class="report-loading muted">Loading net worth...</p>

    <EmptyState
      v-else-if="isEmpty"
      data-report-empty
      icon="chart-line"
      title="No balances yet"
      description="Add accounts with balances to see the net worth history."
    />

    <template v-else>
      <div class="summary-grid">
        <StatCard
          label="Assets"
          :value="money(latest.assets, currency)"
          icon="landmark"
          tone="up"
          data-summary="assets"
        />
        <StatCard
          label="Liabilities"
          :value="money(latest.liabilities, currency)"
          icon="credit-card"
          tone="warning"
          data-summary="liabilities"
        />
        <StatCard
          label="Net worth"
          :value="money(latest.netWorth, currency)"
          :tone="latest.netWorth < 0 ? 'down' : 'up'"
          icon="chart-line"
          data-summary="net-worth"
        />
        <StatCard
          :label="`Change since ${sinceLabel}`"
          :value="money(change, currency)"
          :tone="change < 0 ? 'down' : 'up'"
          icon="trending-up"
          data-summary="change-since"
        />
        <StatCard
          label="Change vs last month"
          :value="money(previousChange, currency)"
          :tone="previousChange < 0 ? 'down' : 'up'"
          icon="clock"
          data-summary="change-previous"
        >
          <template v-if="previousChangePct !== null" #footer>
            <Badge
              :tone="
                previousChangePct > 0
                  ? 'success'
                  : previousChangePct < 0
                    ? 'danger'
                    : 'neutral'
              "
            >
              {{ previousChangePct > 0 ? '+' : ''
              }}{{ percent(previousChangePct) }}
            </Badge>
          </template>
        </StatCard>
      </div>

      <Card
        title="Net worth history"
        :subtitle="`Month end, last ${monthsToShow} months`"
      >
        <div
          class="chart-frame"
          data-report-chart="net-worth"
          role="group"
          aria-label="Assets, liabilities and net worth line chart"
        >
          <LineChart
            :series="chartSeries"
            :currency="currency"
            :locale="locale"
            label="Assets, liabilities and net worth per month"
            height="100%"
          />
        </div>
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

.summary-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
}

.summary-grid > * {
  min-width: 0;
}

.chart-frame {
  height: 280px;
}

@media (max-width: 720px) {
  .summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

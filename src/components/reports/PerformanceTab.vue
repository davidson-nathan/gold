<script setup>
import ResourceNotice from '../ui/ResourceNotice.vue';
import FxRateDetails from './FxRateDetails.vue';
import { computed, onMounted, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import { useAppStore } from '../../stores/app.js';
import BarChart from '../charts/BarChart.vue';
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
const monthsToShow = ref('12');
const { data, error, loading, reload } = useAsync(() =>
  api.reports.performance(Number(monthsToShow.value)),
);

const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const locale = computed(() => app.locale);
const portfolio = computed(() => data.value?.portfolio ?? {});
const portfolioItems = computed(() => portfolio.value.items ?? []);
const budgetItems = computed(() => data.value?.budgets?.items ?? []);
const savingsRate = computed(() => data.value?.savingsRate ?? {});
const savingsItems = computed(() => savingsRate.value.items ?? []);
const goals = computed(() => data.value?.goals?.items ?? []);
const annualizedLabel = computed(() =>
  portfolio.value.annualized === null ||
  portfolio.value.annualized === undefined
    ? 'Needs a year of history'
    : percent(portfolio.value.annualized),
);
const isEmpty = computed(() => {
  const hasPortfolioActivity = portfolioItems.value.some(
    (item) => item.value !== 0 || item.flows !== 0 || item.gain !== 0,
  );
  const hasBudgetActivity = budgetItems.value.some(
    (item) => item.budgets.length > 0,
  );
  const hasCashFlowActivity = savingsItems.value.some(
    (item) => item.income !== 0 || item.expenses !== 0,
  );
  return (
    !hasPortfolioActivity &&
    !hasBudgetActivity &&
    !hasCashFlowActivity &&
    goals.value.length === 0
  );
});

const returnCategories = computed(() =>
  portfolioItems.value.map((item) => monthLabel(item.month)),
);
const returnSeries = computed(() => [
  {
    name: 'Monthly return',
    values: portfolioItems.value.map((item) => item.return * 100),
  },
]);
const savingsPoints = computed(() =>
  savingsItems.value
    .filter((item) => item.savingsRate !== null)
    .map((item) => ({
      x: monthLabel(item.month),
      y: item.savingsRate * 100,
    })),
);
const budgetSummary = computed(
  () =>
    `${data.value?.budgets?.monthsOnBudget ?? 0} of ${data.value?.budgets?.monthsWithBudgets ?? 0} months on budget`,
);

watch(monthsToShow, () => {
  void reload();
});

function goalTone(status) {
  if (status === 'achieved' || status === 'on-track') {
    return 'success';
  }
  if (status === 'behind') {
    return 'warning';
  }
  return 'neutral';
}

function goalDate(value) {
  return value ?? 'Not predicted';
}

onMounted(reload);
</script>

<template>
  <section
    class="report-tab"
    data-report-tab="performance"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="tab-header">
      <div>
        <h3>Performance</h3>
        <p class="muted">
          Portfolio returns, budget adherence and goal progress.
        </p>
      </div>
      <Badge tone="neutral">Amounts in {{ currency }}</Badge>
    </header>

    <SegmentedControl
      v-model="monthsToShow"
      :options="PERIOD_OPTIONS"
      label="Performance reporting period"
    />

    <FxRateDetails :values="[data?.portfolio]" />

    <ResourceNotice
      subject="performance report"
      :loading="loading"
      :error="error"
      :has-data="!!data"
      :data-report-error="error ? '' : undefined"
      @retry="reload"
    />
    <template v-if="data">
      <EmptyState
        v-if="isEmpty"
        data-report-empty
        icon="trending-up"
        title="No performance data yet"
        description="Portfolio activity, budgets, income or goals will appear here."
      />

      <div v-else-if="data" class="performance-grid">
        <Card
          title="Portfolio performance"
          :subtitle="`Monthly returns, last ${monthsToShow} months`"
        >
          <div class="summary-grid">
            <StatCard
              label="Return"
              :value="percent(portfolio.return ?? 0)"
              :tone="(portfolio.return ?? 0) < 0 ? 'down' : 'up'"
              icon="trending-up"
              data-performance="return"
            />
            <StatCard
              label="Annualized"
              :value="annualizedLabel"
              :tone="
                portfolio.annualized === null ||
                portfolio.annualized === undefined
                  ? 'warning'
                  : portfolio.annualized < 0
                    ? 'down'
                    : 'up'
              "
              icon="chart-line"
              data-performance="annualized"
            />
            <StatCard
              label="Gain"
              :value="money(portfolio.gain ?? 0, currency)"
              :tone="(portfolio.gain ?? 0) < 0 ? 'down' : 'up'"
              icon="arrow-up"
              data-performance="gain"
            />
            <StatCard
              label="Net flows"
              :value="money(portfolio.netFlows ?? 0, currency)"
              icon="arrow-left-right"
              data-performance="netFlows"
            />
          </div>
          <div
            class="chart-frame"
            data-report-chart="portfolio-returns"
            role="group"
            aria-label="Monthly portfolio returns bar chart"
          >
            <BarChart
              :categories="returnCategories"
              :series="returnSeries"
              :locale="locale"
              label="Monthly portfolio return, percent"
              height="var(--chart-height, 260px)"
            />
          </div>
          <p class="muted price-note">
            Latest price history: {{ portfolio.lastPriceDate ?? 'none' }}.
            {{ portfolio.unpricedHoldings ?? 0 }} holdings use average cost
            because they have no price history.
          </p>
        </Card>

        <Card
          title="Budgets"
          subtitle="Monthly plan compared with actual spending"
        >
          <p class="budget-summary" data-performance="budgets">
            {{ budgetSummary }}
          </p>
          <div
            v-if="budgetItems.length > 0"
            class="table-scroll compact-table"
            data-hscroll
          >
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col">Budget</th>
                  <th scope="col" class="numeric">Limit</th>
                  <th scope="col" class="numeric">Spent</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="item in budgetItems" :key="item.month">
                  <tr v-if="item.budgets.length === 0">
                    <td>{{ monthLabel(item.month) }}</td>
                    <td colspan="3" class="muted" data-label="Budget">
                      No budgets set
                    </td>
                    <td data-label="Status">
                      <Badge tone="neutral">No budgets</Badge>
                    </td>
                  </tr>
                  <tr
                    v-for="budget in item.budgets"
                    :key="`${item.month}-${budget.scopeName}`"
                  >
                    <td>
                      {{ monthLabel(item.month) }}
                    </td>
                    <td data-label="Budget">{{ budget.scopeName }}</td>
                    <td class="numeric" data-label="Limit">
                      {{ money(budget.amountBase, currency) }}
                    </td>
                    <td class="numeric" data-label="Spent">
                      {{ money(budget.spentBase, currency) }}
                    </td>
                    <td data-label="Status">
                      <Badge :tone="budget.over ? 'warning' : 'success'">
                        {{ budget.over ? 'Over budget' : 'On budget' }}
                      </Badge>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <p v-else class="muted table-empty">No budgets in this period.</p>
        </Card>

        <Card
          title="Savings rate"
          :subtitle="`Net income over income, last ${monthsToShow} months (%)`"
        >
          <div class="summary-grid savings-summary">
            <StatCard
              label="Average savings rate"
              :value="
                savingsRate.average === null ||
                savingsRate.average === undefined
                  ? 'Not available'
                  : percent(savingsRate.average)
              "
            />
            <StatCard
              label="Latest savings rate"
              :value="
                savingsRate.latest === null || savingsRate.latest === undefined
                  ? 'Not available'
                  : percent(savingsRate.latest)
              "
            />
          </div>
          <div
            class="chart-frame chart-frame-line"
            data-report-chart="savings-rate"
            role="group"
            aria-label="Monthly savings rate line chart"
          >
            <LineChart
              :points="savingsPoints"
              :locale="locale"
              label="Monthly savings rate, percent"
              height="var(--chart-height, 260px)"
            />
          </div>
        </Card>

        <Card title="Goals" subtitle="Progress compared with expected progress">
          <div
            v-if="goals.length > 0"
            class="table-scroll compact-table"
            data-hscroll
          >
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Goal</th>
                  <th scope="col" class="numeric">Progress</th>
                  <th scope="col" class="numeric">Expected</th>
                  <th scope="col">Status</th>
                  <th scope="col">Predicted</th>
                  <th scope="col">Target</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="goal in goals" :key="goal.id">
                  <td class="row-name">{{ goal.name }}</td>
                  <td class="numeric" data-label="Progress">
                    {{ percent(goal.progress ?? 0) }}
                  </td>
                  <td class="numeric" data-label="Expected">
                    {{
                      goal.expectedProgress === null
                        ? '-'
                        : percent(goal.expectedProgress)
                    }}
                  </td>
                  <td data-label="Status">
                    <Badge :tone="goalTone(goal.status)">
                      {{ goal.status }}
                    </Badge>
                  </td>
                  <td data-label="Predicted">
                    {{ goalDate(goal.predictedDate) }}
                  </td>
                  <td data-label="Target">{{ goalDate(goal.targetDate) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="muted table-empty">No active goals.</p>
        </Card>
      </div>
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
  flex-wrap: wrap;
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

.performance-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
  gap: var(--space-4);
  align-items: start;
}

.performance-grid > * {
  min-width: 0;
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: var(--space-3);
}

.chart-frame {
  --chart-height: 260px;
  margin-top: var(--space-4);
}

.chart-frame-line {
  --chart-height: 220px;
}

.price-note,
.budget-summary {
  margin-top: var(--space-3);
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
  font-weight: 600;
}

.table-empty {
  padding: var(--space-4) 0;
  text-align: center;
}
</style>

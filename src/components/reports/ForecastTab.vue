<script setup>
import FxRateDetails from './FxRateDetails.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useMoney } from '../../composables/useMoney.js';
import { useAppStore } from '../../stores/app.js';
import { useReferenceStore } from '../../stores/reference.js';
import { addDays, today } from '../../lib/date.js';
import ForecastCard from '../dashboard/ForecastCard.vue';
import LineChart from '../charts/LineChart.vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import Icon from '../ui/Icon.vue';
import SelectInput from '../ui/SelectInput.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';
import StatCard from '../ui/StatCard.vue';
import ForecastWhatIfDrawer from './ForecastWhatIfDrawer.vue';

const HORIZONS = Object.freeze([
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
  { value: '365', label: '365 days' },
]);

const route = useRoute();
const app = useAppStore();
const reference = useReferenceStore();
const { money } = useMoney();

function queryValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

const routeDays = Number(queryValue(route.query.days));
const days = ref(
  HORIZONS.some((option) => Number(option.value) === routeDays)
    ? String(routeDays)
    : '90',
);
const accountId = ref(
  typeof queryValue(route.query.accountId) === 'string'
    ? queryValue(route.query.accountId)
    : '',
);
const drawerOpen = ref(false);
const requestQuery = computed(() => ({
  days: Number(days.value),
  ...(accountId.value ? { accountId: accountId.value } : {}),
}));

const { data, error, loading, reload } = useAsync(() =>
  api.forecast.balances(requestQuery.value),
);

const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const selectedAccount = computed(() =>
  data.value?.accounts?.find((account) => account.id === accountId.value),
);
const liquid = computed(() => data.value?.liquid ?? {});
const accounts = computed(() => data.value?.accounts ?? []);
const flaggedAccounts = computed(() =>
  accounts.value.filter((account) => account.flag),
);
const selectedCurrency = computed(
  () => selectedAccount.value?.currency ?? currency.value,
);
const liquidPoints = computed(() =>
  (liquid.value.series ?? []).map((point) => ({
    x: point.date,
    y: point.balance,
  })),
);
const accountPoints = computed(() =>
  (selectedAccount.value?.series ?? []).map((point) => ({
    x: point.date,
    y: point.balance,
  })),
);
const flows = computed(() => data.value?.flows ?? []);
const monthEnds = computed(() => liquid.value.monthEnds ?? []);
const fromDate = computed(() => data.value?.from ?? today());
const horizonEnd = computed(
  () => data.value?.to ?? addDays(fromDate.value, Number(days.value)),
);

watch([days, accountId], () => {
  if (data.value) {
    void reload();
  }
});

onMounted(() => {
  void reload();
});
</script>

<template>
  <section
    class="report-tab forecast-tab"
    data-report-tab="forecast"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="tab-header">
      <div>
        <h3>Forecast</h3>
        <p class="muted">See how scheduled activity may shape your cash.</p>
      </div>
      <Badge tone="neutral">Amounts in {{ currency }}</Badge>
    </header>

    <ForecastCard />

    <div class="forecast-controls">
      <SegmentedControl
        v-model="days"
        :options="HORIZONS"
        label="Forecast horizon"
      />
      <SelectInput
        v-model="accountId"
        :entries="reference.accounts"
        label="Account"
        placeholder="All accounts"
      />
      <Button variant="primary" @click="drawerOpen = true">What if</Button>
    </div>

    <FxRateDetails :values="[data]" />

    <div v-if="error" class="report-error" role="alert" data-report-error>
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="reload">Retry</Button>
    </div>
    <p v-else-if="loading && !data" class="report-loading muted" role="status">
      Loading balance forecast...
    </p>
    <template v-else>
      <div class="summary-grid">
        <StatCard
          label="Now"
          :value="money(liquid.current ?? 0, currency)"
          icon="wallet"
          :tone="liquid.current < 0 ? 'down' : 'neutral'"
          data-balance="now"
        />
        <StatCard
          label="End"
          :value="money(liquid.end ?? 0, currency)"
          :hint="horizonEnd"
          icon="calendar"
          :tone="liquid.end < 0 ? 'down' : 'neutral'"
          data-balance="end"
        />
        <StatCard
          label="Lowest"
          :value="money(liquid.lowest?.balance ?? 0, currency)"
          :hint="liquid.lowest?.date ?? ''"
          icon="trending-down"
          :tone="liquid.lowest?.balance < 0 ? 'down' : 'neutral'"
          data-balance="lowest"
        />
        <StatCard
          label="Flagged accounts"
          :value="flaggedAccounts.length"
          :hint="
            flaggedAccounts.map((account) => account.name).join(', ') ||
            'No projected account warnings'
          "
          icon="triangle-alert"
          :tone="flaggedAccounts.length ? 'warning' : 'neutral'"
          data-balance="flagged"
        />
      </div>

      <Card title="Liquid balance" subtitle="Projected daily balance">
        <div
          class="chart-frame"
          data-report-chart="forecast-liquid"
          role="group"
          aria-label="Projected liquid balance"
        >
          <LineChart
            :points="liquidPoints"
            :currency="currency"
            :locale="app.locale"
            label="Projected liquid balance"
            height="100%"
          />
        </div>
      </Card>

      <Card
        v-if="selectedAccount"
        :title="`${selectedAccount.name} balance`"
        subtitle="Projected daily balance in the account currency"
      >
        <div
          class="chart-frame"
          data-report-chart="forecast-account"
          role="group"
          :aria-label="`${selectedAccount.name} projected balance`"
        >
          <LineChart
            :points="accountPoints"
            :currency="selectedCurrency"
            :locale="app.locale"
            :label="`${selectedAccount.name} projected balance`"
            height="100%"
          />
        </div>
      </Card>

      <Card title="Upcoming flows" subtitle="Projected items in this horizon">
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Flow</th>
                <th scope="col">Account</th>
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(flow, index) in flows"
                :key="`${flow.date}-${flow.name}-${index}`"
              >
                <td>{{ flow.date }}</td>
                <td>{{ flow.name }}</td>
                <td>{{ flow.accountName }}</td>
                <td class="numeric">
                  {{ money(flow.amount ?? 0, flow.currency) }}
                </td>
                <td>
                  <div class="flow-badges">
                    <Badge v-if="flow.overdue" tone="danger">Overdue</Badge>
                    <Badge v-if="flow.estimated" tone="warning">Estimate</Badge>
                    <Badge v-if="flow.source === 'pending'" tone="info">
                      Pending
                    </Badge>
                    <Badge
                      v-else-if="flow.source === 'recurring'"
                      tone="neutral"
                    >
                      Scheduled
                    </Badge>
                  </div>
                </td>
              </tr>
              <tr v-if="flows.length === 0">
                <td colspan="5" class="empty-row">No upcoming flows.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="Month ends"
        subtitle="Projected liquid balance at each month end"
      >
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Month</th>
                <th scope="col">Date</th>
                <th scope="col">Liquid balance</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="entry in monthEnds" :key="entry.month">
                <td>{{ entry.month }}</td>
                <td>{{ entry.date }}</td>
                <td class="numeric">
                  {{ money(entry.balance ?? 0, currency) }}
                </td>
              </tr>
              <tr v-if="monthEnds.length === 0">
                <td colspan="3" class="empty-row">
                  No month ends in this horizon.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <p class="assumption-note muted">
        Based on {{ data?.assumptions?.historyDays ?? 0 }} history days and
        {{ data?.assumptions?.dailyRates?.length ?? 0 }} daily rates.
        {{ data?.assumptions?.overdue ?? 0 }} overdue and
        {{ data?.assumptions?.estimated ?? 0 }} estimated flows.
      </p>
    </template>

    <ForecastWhatIfDrawer
      :open="drawerOpen"
      :days="Number(days)"
      @close="drawerOpen = false"
    />
  </section>
</template>

<style scoped>
.forecast-tab {
  min-width: 0;
}

.tab-header,
.forecast-controls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.tab-header h3 {
  margin-bottom: var(--space-1);
}

.forecast-controls > :deep(.field) {
  min-width: min(220px, 100%);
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

.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-3);
}

.chart-frame {
  height: 280px;
}

.table-scroll {
  width: 100%;
  overflow-x: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}

th,
td {
  padding: var(--space-3);
  border-bottom: 1px solid var(--border);
}

th {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

td.numeric {
  text-align: right;
  white-space: nowrap;
}

.flow-badges {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.empty-row {
  color: var(--text-muted);
  text-align: center;
}

.assumption-note {
  font-size: 12px;
}

@media (max-width: 760px) {
  .summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 460px) {
  .summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

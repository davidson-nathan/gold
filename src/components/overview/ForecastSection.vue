<script setup>
import { computed, onMounted } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useMoney } from '../../composables/useMoney.js';
import { useAppStore } from '../../stores/app.js';
import LineChart from '../charts/LineChart.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import Icon from '../ui/Icon.vue';
import StatCard from '../ui/StatCard.vue';

const app = useAppStore();
const { money } = useMoney();
const { data, error, loading, reload } = useAsync(() =>
  api.forecast.balances({ days: 90 }),
);

const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const liquid = computed(() => data.value?.liquid ?? {});
const accounts = computed(() => data.value?.accounts ?? []);
const points = computed(() =>
  (liquid.value.series ?? []).map((point) => ({
    x: point.date,
    y: point.balance,
  })),
);
const flaggedCount = computed(
  () => accounts.value.filter((account) => account.flag).length,
);
const isEmpty = computed(
  () =>
    points.value.length === 0 &&
    (liquid.value.current ?? 0) === 0 &&
    (liquid.value.end ?? 0) === 0,
);

onMounted(() => void reload());
</script>

<template>
  <section class="overview-section">
    <Card title="Forecast" subtitle="A 90-day look at your liquid balance">
      <div v-if="error" class="section-error" role="alert">
        <Icon name="circle-alert" :size="16" />
        <span>{{ error.message || 'Forecast could not be loaded.' }}</span>
        <Button variant="ghost" size="sm" @click="reload">Retry</Button>
      </div>
      <p v-else-if="loading && !data" class="section-state muted" role="status">
        Loading forecast...
      </p>
      <template v-else-if="data">
        <div class="metrics">
          <StatCard
            label="At 90 days"
            :value="money(liquid.end ?? 0, currency)"
            icon="calendar"
            :tone="(liquid.end ?? 0) < 0 ? 'down' : 'neutral'"
            data-overview="forecast"
          />
          <StatCard
            label="Lowest point"
            :value="money(liquid.lowest?.balance ?? 0, currency)"
            :hint="liquid.lowest?.date ?? 'No date available'"
            icon="trending-down"
            :tone="(liquid.lowest?.balance ?? 0) < 0 ? 'down' : 'neutral'"
            data-overview="lowest"
          />
          <StatCard
            label="Flagged accounts"
            :value="flaggedCount"
            :hint="
              flaggedCount
                ? `${flaggedCount} account${flaggedCount === 1 ? '' : 's'} need attention`
                : 'No projected account warnings'
            "
            icon="triangle-alert"
            :tone="flaggedCount ? 'warning' : 'neutral'"
          />
        </div>
        <p v-if="isEmpty" class="section-state muted">
          Add balances and scheduled activity to build a projection.
        </p>
        <div
          v-else
          class="chart-frame"
          role="group"
          aria-label="Projected liquid balance over 90 days"
        >
          <LineChart
            :points="points"
            :currency="currency"
            :locale="app.locale"
            label="Projected liquid balance over 90 days"
            height="var(--chart-height, 260px)"
          />
        </div>
        <a class="section-link" href="#/reports?tab=forecast">
          Explore forecast report
          <Icon name="arrow-right" :size="16" />
        </a>
      </template>
    </Card>
  </section>
</template>

<style scoped>
.metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3);
}

.chart-frame {
  --chart-height: 150px;
  margin-top: var(--space-4);
}

.section-error {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-3);
  color: var(--danger);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.section-error span {
  flex: 1;
}

.section-state {
  padding: var(--space-3) 0;
}

.section-link {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  margin-top: var(--space-4);
  font-size: 13px;
  font-weight: 600;
}

@media (max-width: 480px) {
  .metrics {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

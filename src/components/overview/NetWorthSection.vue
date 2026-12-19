<script setup>
import { computed, onMounted, watch } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useMoney } from '../../composables/useMoney.js';
import { useDate } from '../../composables/useDate.js';
import { useAppStore } from '../../stores/app.js';
import Sparkline from '../charts/Sparkline.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import Icon from '../ui/Icon.vue';
import StatCard from '../ui/StatCard.vue';

const props = defineProps({
  months: { type: Number, required: true },
});

const app = useAppStore();
const { money, percent } = useMoney();
const { monthLabel } = useDate();
const { data, error, loading, reload } = useAsync(() =>
  api.reports.netWorth(props.months),
);

const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const items = computed(() => data.value?.items ?? []);
const latest = computed(
  () => items.value.at(-1) ?? { assets: 0, liabilities: 0, netWorth: 0 },
);
const change = computed(() => data.value?.change ?? 0);
const changePercent = computed(() => data.value?.changePct ?? 0);
const points = computed(() =>
  items.value.map((item) => ({
    x: monthLabel(item.month),
    y: item.netWorth,
  })),
);
const isEmpty = computed(
  () =>
    items.value.length === 0 ||
    items.value.every(
      (item) =>
        item.assets === 0 && item.liabilities === 0 && item.netWorth === 0,
    ),
);

watch(
  () => props.months,
  () => void reload(),
);
onMounted(() => void reload());
</script>

<template>
  <section class="overview-section">
    <Card title="Net worth" subtitle="A clear view of what you own and owe">
      <div v-if="error" class="section-error" role="alert">
        <Icon name="circle-alert" :size="16" />
        <span>{{ error.message || 'Net worth could not be loaded.' }}</span>
        <Button variant="ghost" size="sm" @click="reload">Retry</Button>
      </div>
      <p v-else-if="loading && !data" class="section-state muted" role="status">
        Loading net worth...
      </p>
      <template v-else-if="data">
        <div class="metrics">
          <StatCard
            label="Net worth"
            :value="money(latest.netWorth, currency)"
            icon="chart-line"
            data-overview="net-worth"
          />
          <StatCard
            label="Assets"
            :value="money(latest.assets, currency)"
            icon="landmark"
          />
          <StatCard
            label="Liabilities"
            :value="money(latest.liabilities, currency)"
            icon="credit-card"
          />
          <StatCard
            label="Since start"
            :value="money(change, currency)"
            :hint="percent(changePercent)"
            :tone="change < 0 ? 'down' : 'up'"
            icon="trending-up"
            data-overview="change"
          />
        </div>
        <p v-if="isEmpty" class="section-state muted">
          Add account balances to see your net worth history.
        </p>
        <div
          v-else
          class="chart-frame"
          role="group"
          aria-label="Net worth over the selected period"
        >
          <Sparkline
            :points="points"
            label="Net worth over the selected period"
            height="64px"
          />
        </div>
        <a class="section-link" href="#/reports?tab=net-worth">
          Explore net worth report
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

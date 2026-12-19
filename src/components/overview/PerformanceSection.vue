<script setup>
import { computed, onMounted, watch } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useMoney } from '../../composables/useMoney.js';
import { useAppStore } from '../../stores/app.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import Icon from '../ui/Icon.vue';
import StatCard from '../ui/StatCard.vue';

const props = defineProps({
  months: { type: Number, required: true },
});

const app = useAppStore();
const { money, percent } = useMoney();
const { data, error, loading, reload } = useAsync(() =>
  api.reports.performance(props.months),
);

const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const portfolio = computed(() => data.value?.portfolio ?? {});
const budgets = computed(() => data.value?.budgets ?? {});
const savingsRate = computed(() => data.value?.savingsRate ?? {});
const isEmpty = computed(() => {
  const hasPortfolio = (portfolio.value.items ?? []).some(
    (item) => item.value !== 0 || item.gain !== 0 || item.flows !== 0,
  );
  const hasBudgets = (budgets.value.items ?? []).some(
    (item) => item.budgets?.length > 0,
  );
  const hasCashFlow = (savingsRate.value.items ?? []).some(
    (item) => item.income !== 0 || item.expenses !== 0,
  );
  return !hasPortfolio && !hasBudgets && !hasCashFlow;
});
const budgetCount = computed(
  () =>
    `${budgets.value.monthsOnBudget ?? 0} of ${budgets.value.monthsWithBudgets ?? 0} months on budget`,
);

watch(
  () => props.months,
  () => void reload(),
);
onMounted(() => void reload());
</script>

<template>
  <section class="overview-section">
    <Card
      title="Performance"
      subtitle="How your investments and plan are doing"
    >
      <div v-if="error" class="section-error" role="alert">
        <Icon name="circle-alert" :size="16" />
        <span>{{ error.message || 'Performance could not be loaded.' }}</span>
        <Button variant="ghost" size="sm" @click="reload">Retry</Button>
      </div>
      <p v-else-if="loading && !data" class="section-state muted" role="status">
        Loading performance...
      </p>
      <template v-else-if="data">
        <div class="metrics">
          <StatCard
            label="Return"
            :value="percent(portfolio.return ?? 0)"
            :tone="(portfolio.return ?? 0) < 0 ? 'down' : 'up'"
            icon="trending-up"
            data-overview="return"
          />
          <StatCard
            label="Gain"
            :value="money(portfolio.gain ?? 0, currency)"
            :hint="`Net flows ${money(portfolio.netFlows ?? 0, currency)}`"
            :tone="(portfolio.gain ?? 0) < 0 ? 'down' : 'up'"
            icon="arrow-up"
            data-overview="gain"
          />
          <StatCard
            label="Savings rate"
            :value="percent(savingsRate.average ?? 0)"
            hint="Average for this period"
            icon="piggy-bank"
            data-overview="savings-rate"
          />
          <StatCard
            label="Budgets"
            :value="budgetCount"
            icon="chart-column"
            data-overview="budgets"
          />
        </div>
        <p v-if="isEmpty" class="section-state muted">
          Portfolio activity, budgets and income will appear here.
        </p>
        <a class="section-link" href="#/reports?tab=performance">
          Explore performance report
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

<script setup>
import { computed, onMounted, watch } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import { useAppStore } from '../../stores/app.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import Icon from '../ui/Icon.vue';
import Badge from '../ui/Badge.vue';

const app = useAppStore();
const { money, percent } = useMoney();
const { toast } = useToast();
const { data, error, loading, reload } = useAsync(() => api.reports.health());
const factors = computed(() => data.value?.factors ?? []);

watch(error, (cause) => {
  if (cause) {
    toast.error(cause.message);
  }
});

function factorValue(factor) {
  if (factor.id === 'bills' && factor.value) {
    return `Balance ${money(factor.value.balance, app.baseCurrency)}, upcoming ${money(factor.value.expected, app.baseCurrency)}`;
  }
  return percent((factor.value ?? 0) / 100, 1);
}

onMounted(reload);
</script>

<template>
  <section
    class="report-tab health-tab"
    data-report-tab="health"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="tab-header">
      <div>
        <h3>Financial health</h3>
        <p class="muted">
          A snapshot of the factors shaping your financial health.
        </p>
      </div>
      <Badge
        v-if="factors.some((factor) => factor.id === 'bills')"
        tone="neutral"
      >
        Amounts in {{ app.baseCurrency }}
      </Badge>
    </header>

    <div v-if="error" class="report-error" role="alert" data-report-error>
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="reload">Retry</Button>
    </div>
    <p v-else-if="loading" class="report-loading muted" role="status">
      Loading financial health...
    </p>
    <div
      v-else-if="data?.score === null"
      class="health-empty"
      data-report-empty
    >
      <p class="health-score-label">Financial health score</p>
      <p class="health-explanation">
        Add at least one account and build 30 days of history to calculate your
        score.
      </p>
    </div>
    <template v-else-if="data">
      <Card title="Financial health score" subtitle="Out of 100">
        <p class="health-score numeric" aria-label="Financial health score">
          {{ data.score }}<span>/100</span>
        </p>
      </Card>
      <Card
        title="Score factors"
        subtitle="Each score is shown with the figure it is based on"
      >
        <ul class="factor-list">
          <li v-for="factor in factors" :key="factor.id" class="factor-row">
            <span class="factor-name">{{ factor.label }}</span>
            <span class="factor-value muted">{{ factorValue(factor) }}</span>
            <strong class="factor-score numeric">{{ factor.score }}</strong>
          </li>
        </ul>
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

.health-empty {
  padding: var(--space-5);
  text-align: center;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.health-score-label {
  color: var(--text-muted);
}

.health-explanation {
  margin-top: var(--space-2);
}

.health-score {
  font-size: clamp(2.5rem, 8vw, 4rem);
  font-weight: 700;
  line-height: 1;
}

.health-score span {
  margin-left: var(--space-1);
  color: var(--text-muted);
  font-size: 1rem;
  font-weight: 500;
}

.factor-list {
  display: flex;
  flex-direction: column;
  padding: 0;
  margin: 0;
  list-style: none;
}

.factor-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto;
  gap: var(--space-3);
  align-items: baseline;
  padding: var(--space-3) 0;
  border-bottom: 1px solid var(--border);
}

.factor-row:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.factor-name {
  font-weight: 600;
}

.factor-value {
  font-size: 0.875rem;
}

.factor-score {
  min-width: 3ch;
  text-align: right;
}

@media (max-width: 600px) {
  .factor-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .factor-value {
    grid-column: 1;
  }

  .factor-score {
    grid-column: 2;
    grid-row: 1 / span 2;
  }
}
</style>

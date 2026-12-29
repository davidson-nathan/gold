<script setup>
import { computed, onMounted, ref } from 'vue';
import api from '../api/index.js';
import { useAsync } from '../composables/useAsync.js';
import ForecastSection from '../components/overview/ForecastSection.vue';
import NetWorthSection from '../components/overview/NetWorthSection.vue';
import PerformanceSection from '../components/overview/PerformanceSection.vue';
import InsightsList from '../components/dashboard/InsightsList.vue';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import Icon from '../components/ui/Icon.vue';
import SegmentedControl from '../components/ui/SegmentedControl.vue';

const PERIOD_OPTIONS = Object.freeze([
  { value: '3', label: '3 months' },
  { value: '6', label: '6 months' },
  { value: '12', label: '12 months' },
]);

const windowMonths = ref('12');
const months = computed(() => Number(windowMonths.value));
const {
  data: insightData,
  error: insightError,
  loading: insightLoading,
  reload: reloadInsights,
} = useAsync(() => api.reports.insights());
const insights = computed(() =>
  (Array.isArray(insightData.value) ? insightData.value : []).slice(0, 8),
);

onMounted(() => void reloadInsights());
</script>

<template>
  <section class="overview-view" data-view="overview">
    <header class="view-header">
      <div>
        <p class="eyebrow">Your financial picture</p>
        <h2>Overview</h2>
        <p class="muted">The signals that matter, gathered in one place.</p>
      </div>
      <SegmentedControl
        v-model="windowMonths"
        :options="PERIOD_OPTIONS"
        label="Overview reporting window"
      />
    </header>

    <div class="overview-grid aligned-panels">
      <NetWorthSection class="panel-section" :months="months" />
      <PerformanceSection class="panel-section" :months="months" />
      <ForecastSection class="panel-section" />
      <section class="attention-section panel-section" aria-label="Attention">
        <div v-if="insightError" class="attention-error" role="alert">
          <Icon name="circle-alert" :size="16" />
          <span>{{
            insightError.message || 'Insights could not be loaded.'
          }}</span>
          <Button variant="ghost" size="sm" @click="reloadInsights">
            Retry
          </Button>
        </div>
        <Card v-else-if="insightLoading && !insightData" title="Attention">
          <p class="muted" role="status">Loading insights...</p>
        </Card>
        <InsightsList v-else :insights="insights" />
      </section>
    </div>
  </section>
</template>

<style scoped>
.overview-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  width: 100%;
  max-width: var(--layout-content-max);
  padding: var(--layout-gutter);
  margin: 0 auto;
}

.view-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
  align-items: flex-end;
  justify-content: space-between;
}

.view-header h2 {
  margin-bottom: var(--space-1);
}

.eyebrow {
  margin-bottom: var(--space-1);
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
  gap: var(--space-4);
}

.overview-grid > * {
  min-width: 0;
}

.attention-error {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  grid-row: span 2;
}

.attention-error span {
  flex: 1;
}
</style>

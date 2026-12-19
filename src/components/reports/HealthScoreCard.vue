<script setup>
import { onMounted } from 'vue';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import Card from '../ui/Card.vue';
import Button from '../ui/Button.vue';

const { data, error, loading, reload } = useAsync(() => api.reports.health());

onMounted(reload);
</script>

<template>
  <Card title="Financial health" class="health-score-card">
    <p v-if="loading" class="muted" role="status">Loading health score...</p>
    <div v-else-if="error" class="health-error" role="alert">
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="reload">Retry</Button>
    </div>
    <div v-else-if="data?.score === null" class="health-unavailable">
      <p class="muted">
        Build 30 days of account history to calculate your score.
      </p>
    </div>
    <div v-else-if="data" class="health-card-content">
      <p class="health-score numeric" data-health-score>
        {{ data.score }}<span>/100</span>
      </p>
      <a class="health-link" href="#/reports?tab=health">
        View health report
      </a>
    </div>
  </Card>
</template>

<style scoped>
.health-card-content {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.health-score {
  font-size: var(--font-size-stat);
  font-weight: 700;
  line-height: 1.1;
}

.health-score span {
  margin-left: var(--space-1);
  color: var(--text-muted);
  font-size: 0.875rem;
  font-weight: 500;
}

.health-link {
  align-self: flex-start;
  font-weight: 600;
}

.health-error {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
  color: var(--danger);
}
</style>

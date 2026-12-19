<script setup>
import { onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useMoney } from '../../composables/useMoney.js';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import Button from '../ui/Button.vue';

const { money } = useMoney();
const forecast = ref(null);
const error = ref(null);
const loading = ref(true);

async function load() {
  loading.value = true;
  error.value = null;
  try {
    forecast.value = await api.forecast.get();
  } catch (cause) {
    error.value = cause;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <Card title="Forecast" class="forecast-card">
    <p v-if="loading" class="muted" role="status">Loading forecast…</p>
    <div v-else-if="error" class="forecast-error" role="alert">
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="load">Retry</Button>
    </div>
    <EmptyState
      v-else-if="!forecast"
      icon="chart-column"
      title="Forecast unavailable"
      description="The month-end forecast could not be loaded."
    />
    <div v-else class="forecast-values">
      <div class="forecast-row" data-forecast="expenses">
        <span>Projected expenses</span>
        <strong class="numeric">{{
          money(forecast.expenses.projected, forecast.currency)
        }}</strong>
      </div>
      <div class="forecast-row" data-forecast="liquid">
        <span>Projected liquid balance</span>
        <strong class="numeric">{{
          money(forecast.liquid.projected, forecast.currency)
        }}</strong>
      </div>
    </div>
  </Card>
</template>

<style scoped>
.forecast-values {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.forecast-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;
}

.forecast-row span {
  color: var(--text-muted);
}

.forecast-row strong {
  white-space: nowrap;
}

.forecast-error {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
  color: var(--danger);
}
</style>

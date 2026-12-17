<script setup>
import { computed } from 'vue';

/**
 * UtilizationGauge props.
 *
 * @typedef {Object} UtilizationGaugeProps
 * @property {number} [value] utilization ratio where 1 renders as 100 percent
 * @property {string} [label] accessible name of the meter
 */

/** @type {UtilizationGaugeProps} */
const props = defineProps({
  value: { type: Number, default: 0 },
  label: { type: String, default: 'Credit utilization' },
});

const ratio = computed(() =>
  Number.isFinite(props.value) ? Math.min(1, Math.max(0, props.value)) : 0,
);

const percentText = computed(() => `${Math.round(ratio.value * 100)}%`);

const band = computed(() => {
  if (ratio.value > 0.7) {
    return 'expense';
  }
  if (ratio.value > 0.3) {
    return 'warning';
  }
  return 'income';
});

const fillStyle = computed(() => ({ width: percentText.value }));
</script>

<template>
  <div class="gauge">
    <div class="gauge-head">
      <span class="gauge-label">{{ label }}</span>
      <span class="gauge-value numeric">{{ percentText }}</span>
    </div>
    <div
      class="gauge-track"
      role="meter"
      :aria-label="label"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="Math.round(ratio * 100)"
      :aria-valuetext="percentText"
    >
      <div
        class="gauge-fill"
        :class="`gauge-fill-${band}`"
        :style="fillStyle"
      />
    </div>
  </div>
</template>

<style scoped>
.gauge {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  width: 100%;
}

.gauge-head {
  display: flex;
  justify-content: space-between;
  color: var(--text-muted);
  font-size: 12px;
}

.gauge-value {
  color: var(--text);
  font-weight: 600;
}

.gauge-track {
  height: 8px;
  overflow: hidden;
  background: var(--surface-2);
  border-radius: 999px;
}

.gauge-fill {
  height: 100%;
  border-radius: 999px;
  transition: width var(--transition-fast);
}

.gauge-fill-income {
  background: var(--income);
}

.gauge-fill-warning {
  background: var(--warning);
}

.gauge-fill-expense {
  background: var(--expense);
}
</style>

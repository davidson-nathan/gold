<script setup>
import { computed } from 'vue';

/**
 * ProgressBar props.
 *
 * @typedef {Object} ProgressBarProps
 * @property {number} [value] progress from 0 to 100
 * @property {number|null} [marker] reference position from 0 to 100, such as
 *   a pace target; null hides the marker
 * @property {string} [label] accessible name, also printed above the track
 * @property {'accent'|'income'|'warning'|'danger'} [tone]
 */

/** @type {ProgressBarProps} */
const props = defineProps({
  value: { type: Number, default: 0 },
  marker: { type: Number, default: null },
  label: { type: String, default: '' },
  tone: {
    type: String,
    default: 'accent',
    validator: (value) =>
      ['accent', 'income', 'warning', 'danger'].includes(value),
  },
});

/**
 * @param {number} value share of the track
 * @returns {number} the same share clamped to 0..100
 */
function clamp(value) {
  return Math.min(100, Math.max(0, value));
}

const percent = computed(() => {
  const value = Number.isFinite(props.value) ? props.value : 0;
  return Math.round(clamp(value));
});

const markerPercent = computed(() => {
  if (props.marker === null || !Number.isFinite(props.marker)) {
    return null;
  }
  return clamp(props.marker);
});

const fillStyle = computed(() => ({ width: `${percent.value}%` }));
const markerStyle = computed(() => ({ left: `${markerPercent.value}%` }));
const fillClasses = computed(() => [
  'progress-fill',
  `progress-fill-${props.tone}`,
]);
</script>

<template>
  <div class="progress">
    <div v-if="label" class="progress-head">
      <span>{{ label }}</span>
      <span class="numeric">{{ percent }}%</span>
    </div>
    <div
      class="progress-track"
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="percent"
      :aria-label="label || 'Progress'"
    >
      <div :class="fillClasses" :style="fillStyle" />
      <div
        v-if="markerPercent !== null"
        class="progress-marker"
        :style="markerStyle"
        aria-hidden="true"
      />
    </div>
  </div>
</template>

<style scoped>
.progress {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  width: 100%;
}

.progress-head {
  display: flex;
  justify-content: space-between;
  color: var(--text-muted);
  font-size: 12px;
}

.progress-track {
  position: relative;
  height: 8px;
  overflow: hidden;
  background: var(--surface-2);
  border-radius: 999px;
}

.progress-fill {
  height: 100%;
  background: var(--accent);
  border-radius: 999px;
  transition: width var(--transition-fast);
}

.progress-fill-income {
  background: var(--income);
}

.progress-fill-warning {
  background: var(--warning);
}

.progress-fill-danger {
  background: var(--danger);
}

.progress-marker {
  position: absolute;
  top: 0;
  width: 2px;
  height: 100%;
  background: var(--text);
  transform: translateX(-50%);
}
</style>

<script setup>
import ChartDataTable from './ChartDataTable.vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Chart,
  doughnutConfig,
  readThemeTokens,
  observeReducedMotion,
  registerCharts,
} from '../../lib/chart.js';

/**
 * Doughnut chart props.
 *
 * @typedef {Object} DonutChartProps
 * @property {{ value: number, color?: string, label?: string }[]} [segments] ring segments
 * @property {string} [currency] ISO 4217 code used by the tooltip
 * @property {string} [locale] BCP 47 locale
 * @property {string} [height] container height
 * @property {Object} [theme] explicit theme tokens, read from CSS variables when omitted
 * @property {string} [label] accessible canvas label
 */

/** @type {DonutChartProps} */
const props = defineProps({
  segments: { type: Array, default: () => [] },
  currency: { type: String, default: '' },
  locale: { type: String, default: 'en-US' },
  height: { type: String, default: '260px' },
  theme: { type: Object, default: null },
  label: { type: String, default: 'Doughnut chart' },
});

const tableLabels = computed(() =>
  props.segments.map((entry, index) => entry.label || `Item ${index + 1}`),
);
const tableSeries = computed(() => [
  { name: 'Value', values: props.segments.map((entry) => entry.value) },
]);
const container = ref(null);
const canvas = ref(null);
let chart = null;
let observer = null;
let stopMotion = null;

/**
 * Builds the current configuration from props and theme tokens.
 *
 * @returns {Object} Chart.js configuration
 */
function buildConfig() {
  return doughnutConfig({
    segments: props.segments,
    theme: props.theme ?? readThemeTokens(container.value),
    currency: props.currency || undefined,
    locale: props.locale,
  });
}

/** Rebuilds the configuration and updates the live chart. */
function rebuild() {
  if (!chart) {
    return;
  }

  const config = buildConfig();
  chart.data = config.data;
  chart.options = config.options;
  chart.update();
}

onMounted(() => {
  stopMotion = observeReducedMotion(rebuild);
  registerCharts();
  chart = new Chart(canvas.value, buildConfig());

  observer = new MutationObserver(rebuild);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-accent', 'data-theme'],
  });
});

onBeforeUnmount(() => {
  stopMotion?.();
  observer?.disconnect();
  observer = null;
  chart?.destroy();
  chart = null;
});

watch(() => props.segments, rebuild, { deep: true });
watch(() => [props.currency, props.locale, props.theme], rebuild, {
  deep: true,
});
</script>

<template>
  <div class="chart-block">
    <div ref="container" class="chart" :style="{ height }">
      <canvas ref="canvas" role="img" :aria-label="label"></canvas>
    </div>
    <ChartDataTable
      :label="label"
      :labels="tableLabels"
      :series="tableSeries"
      :currency="currency"
      :locale="locale"
    />
  </div>
</template>

<style scoped>
.chart {
  position: relative;
  width: 100%;
}

canvas {
  display: block;
}
</style>

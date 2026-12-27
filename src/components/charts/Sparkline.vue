<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Chart,
  readThemeTokens,
  observeReducedMotion,
  registerCharts,
  sparklineConfig,
} from '../../lib/chart.js';

/**
 * Sparkline props.
 *
 * @typedef {Object} SparklineProps
 * @property {{ x: string | number, y: number }[]} [points] ordered points
 * @property {string} [height] container height
 * @property {Object} [theme] explicit theme tokens, read from CSS variables when omitted
 * @property {string} [label] accessible canvas label
 */

/** @type {SparklineProps} */
const props = defineProps({
  points: { type: Array, default: () => [] },
  height: { type: String, default: '48px' },
  theme: { type: Object, default: null },
  label: { type: String, default: 'Sparkline' },
});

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
  return sparklineConfig({
    values: props.points.map((point) => point.y),
    theme: props.theme ?? readThemeTokens(container.value),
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

watch(() => props.points, rebuild, { deep: true });
watch(() => props.theme, rebuild, { deep: true });
</script>

<template>
  <div ref="container" class="chart" :style="{ height }">
    <canvas ref="canvas" role="img" :aria-label="label"></canvas>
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

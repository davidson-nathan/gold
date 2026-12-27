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
  showLegend: { type: Boolean, default: true },
});

const tableLabels = computed(() =>
  props.segments.map((entry, index) => entry.label || `Item ${index + 1}`),
);
const tableSeries = computed(() => [
  { name: 'Value', values: props.segments.map((entry) => entry.value) },
]);
const container = ref(null);
const canvas = ref(null);
const legendColors = ref([]);
const hiddenSegments = ref(new Set());
let chart = null;
let observer = null;
let stopMotion = null;

/**
 * Builds the current configuration from props and theme tokens.
 *
 * @returns {Object} Chart.js configuration
 */
function buildConfig() {
  const config = doughnutConfig({
    segments: props.segments,
    theme: props.theme ?? readThemeTokens(container.value),
    currency: props.currency || undefined,
    locale: props.locale,
  });
  legendColors.value = config.data.datasets[0].backgroundColor;
  config.options.plugins.legend.display = false;
  return config;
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

function toggleSegment(index) {
  if (!chart) return;
  chart.toggleDataVisibility(index);
  hiddenSegments.value = new Set(
    Array.from({ length: props.segments.length }, (_, i) => i).filter(
      (i) => !chart.getDataVisibility(i),
    ),
  );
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

watch(
  () => props.segments,
  () => {
    if (chart) {
      for (const index of hiddenSegments.value) {
        chart.toggleDataVisibility(index);
      }
    }
    hiddenSegments.value = new Set();
    rebuild();
  },
  { deep: true },
);
watch(() => [props.currency, props.locale, props.theme], rebuild, {
  deep: true,
});

defineExpose({ toggleSegment, hiddenSegments });
</script>

<template>
  <div class="chart-block donut-block">
    <div class="donut-layout" :class="{ 'without-legend': !showLegend }">
      <div ref="container" class="chart" :style="{ height }">
        <canvas ref="canvas" role="img" :aria-label="label"></canvas>
      </div>
      <ul
        v-if="showLegend && segments.length"
        class="donut-legend"
        aria-label="Chart legend"
      >
        <li v-for="(segment, index) in segments" :key="index">
          <button
            type="button"
            :aria-pressed="!hiddenSegments.has(index)"
            @click="toggleSegment(index)"
          >
            <span
              class="legend-swatch"
              :style="{ backgroundColor: legendColors[index] }"
              aria-hidden="true"
            ></span>
            <span>{{ segment.label || `Item ${index + 1}` }}</span>
          </button>
        </li>
      </ul>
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
.donut-block {
  min-width: 0;
  container-type: inline-size;
}

.donut-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(100px, 0.65fr);
  gap: var(--space-3);
  align-items: center;
}

.donut-layout.without-legend {
  grid-template-columns: minmax(0, 1fr);
}

.donut-legend {
  display: grid;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  list-style: none;
}

.donut-legend button {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
  text-align: left;
  overflow-wrap: anywhere;
}

.donut-legend button[aria-pressed='false'] {
  opacity: 0.65;
  text-decoration: line-through;
}

.legend-swatch {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

@container (max-width: 420px) {
  .donut-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .donut-legend {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 110px), 1fr));
  }
}

.chart {
  position: relative;
  width: 100%;
}

canvas {
  display: block;
}
</style>

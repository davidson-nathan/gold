<script setup>
import ChartDataTable from './ChartDataTable.vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Chart,
  lineChartConfig,
  readThemeTokens,
  observeReducedMotion,
  registerCharts,
} from '../../lib/chart.js';

/**
 * One line of a multi-series chart.
 *
 * @typedef {Object} LineChartSeries
 * @property {string} name legend label of the line
 * @property {{ x: string | number, y: number }[]} points ordered points
 * @property {string} [color] color overriding the default palette entry
 */

/**
 * Line chart props.
 *
 * @typedef {Object} LineChartProps
 * @property {{ x: string | number, y: number }[]} [points] ordered points of the single series
 * @property {LineChartSeries[]} [series] multiple series; when non-empty it replaces points
 * @property {string} [currency] ISO 4217 code used by the tooltip
 * @property {string} [locale] BCP 47 locale
 * @property {string} [height] container height
 * @property {Object} [theme] explicit theme tokens, read from CSS variables when omitted
 * @property {string} [label] accessible canvas label and single-series name
 */

/** @type {LineChartProps} */
const props = defineProps({
  points: { type: Array, default: () => [] },
  series: { type: Array, default: () => [] },
  currency: { type: String, default: '' },
  locale: { type: String, default: 'en-US' },
  height: { type: String, default: '260px' },
  theme: { type: Object, default: null },
  label: { type: String, default: 'Line chart' },
});

const tableLabels = computed(() =>
  (props.series.length ? (props.series[0]?.points ?? []) : props.points).map(
    (point) => String(point.x),
  ),
);
const tableSeries = computed(() =>
  props.series.length
    ? props.series.map((entry) => ({
        name: entry.name,
        values: (entry.points ?? []).map((point) => point.y),
      }))
    : [{ name: props.label, values: props.points.map((point) => point.y) }],
);
const container = ref(null);
const canvas = ref(null);
let chart = null;
let observer = null;
let stopMotion = null;

/**
 * Builds the current configuration from props and theme tokens. With a
 * non-empty series prop the labels come from the first entry and every entry
 * is plotted by index against them.
 *
 * @returns {Object} Chart.js configuration
 */
function buildConfig() {
  const multi = props.series.length > 0;
  const source = multi ? (props.series[0]?.points ?? []) : props.points;
  const labels = source.map((point) => String(point.x));
  const series = multi
    ? props.series.map((entry) => ({
        name: entry.name,
        values: (entry.points ?? []).map((point) => point.y),
        color: entry.color,
      }))
    : [
        {
          name: props.label,
          values: props.points.map((point) => point.y),
        },
      ];

  return lineChartConfig({
    labels,
    series,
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

watch(() => props.points, rebuild, { deep: true });
watch(() => props.series, rebuild, { deep: true });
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

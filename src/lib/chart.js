/**
 * Chart.js registration and pure configuration builders.
 *
 * Every builder is a pure function of chart data and a plain theme token
 * object, so it can be unit tested without a DOM. The Vue wrappers in
 * `src/components/charts` read the CSS custom properties from their container
 * and pass the resulting theme object in.
 */
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';
import { formatCompact, formatMoney } from './format.js';

/**
 * Theme tokens consumed by the builders and read from CSS variables by the
 * chart components.
 *
 * @typedef {Object} ChartTheme
 * @property {string} accent Accent color, used by the first series.
 * @property {string} income Income color.
 * @property {string} expense Expense color.
 * @property {string} transfer Transfer color.
 * @property {string} textColor Tick, legend and tooltip text color.
 * @property {string} border Grid line and axis border color.
 * @property {number} devicePixelRatio Canvas pixel ratio.
 */

/** Light theme fallbacks matching the default design tokens. */
export const DEFAULT_THEME = Object.freeze({
  accent: '#c9951b',
  income: '#1f9d6a',
  expense: '#d9534f',
  transfer: '#3b82c4',
  textColor: '#151a23',
  border: '#e3e6eb',
  devicePixelRatio: 1,
});

const FONT_FAMILY = 'ui-sans-serif, system-ui, sans-serif';
const SERIES_FILL_ALPHA = 0.16;
const PALETTE_KEYS = Object.freeze(['accent', 'income', 'expense', 'transfer']);

let registered = false;

/**
 * Registers the controllers, elements, scales and plugins used by the
 * builders. Idempotent: calls after the first register nothing.
 *
 * @returns {void}
 */
export function registerCharts() {
  if (registered) {
    return;
  }

  Chart.register(
    LineController,
    BarController,
    DoughnutController,
    LineElement,
    PointElement,
    BarElement,
    ArcElement,
    LinearScale,
    CategoryScale,
    Tooltip,
    Legend,
    Filler,
  );
  registered = true;
}

/**
 * Merges a partial theme with the default tokens.
 *
 * @param {Partial<ChartTheme>} [theme] theme tokens, possibly incomplete
 * @returns {ChartTheme} complete theme tokens
 */
function normalizeTheme(theme) {
  const tokens = { ...DEFAULT_THEME };

  if (!theme || typeof theme !== 'object') {
    return tokens;
  }

  for (const key of Object.keys(tokens)) {
    const value = theme[key];
    if (value !== undefined && value !== null && value !== '') {
      tokens[key] = value;
    }
  }

  return tokens;
}

/**
 * Returns the palette color for a series index.
 *
 * @param {ChartTheme} tokens theme tokens
 * @param {number} index zero-based series index
 * @returns {string} color
 */
function seriesColor(tokens, index) {
  return tokens[PALETTE_KEYS[index % PALETTE_KEYS.length]];
}

/**
 * Adds an alpha channel to a hex color.
 *
 * @param {string} color hex color such as #c9951b
 * @param {number} alpha opacity between 0 and 1
 * @returns {string} rgba color, or the input when it is not hex
 */
function withAlpha(color, alpha) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color));

  if (!match) {
    return color;
  }

  let hex = match[1];
  if (hex.length === 3) {
    hex = [...hex].map((digit) => digit + digit).join('');
  }

  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/**
 * Formats an axis tick value with compact notation.
 *
 * @param {number | string} value tick value
 * @param {string} locale BCP 47 locale
 * @returns {string} compact label
 */
function formatAxisValue(value, locale) {
  const numeric = Number(value);
  return Number.isFinite(numeric)
    ? formatCompact(numeric, locale)
    : String(value);
}

/**
 * Formats a tooltip value, as currency when a currency is given.
 *
 * @param {number | string} value value in minor units
 * @param {string | undefined} currency ISO 4217 code
 * @param {string} locale BCP 47 locale
 * @returns {string} formatted label
 */
function formatTooltipValue(value, currency, locale) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric)) {
    return String(value);
  }

  return currency
    ? formatMoney(Math.round(numeric), currency, locale)
    : formatCompact(numeric, locale);
}

/**
 * Extracts the numeric value from a Chart.js tooltip context.
 *
 * @param {Object} context Chart.js tooltip item
 * @returns {number | string | undefined} raw value
 */
function tooltipValue(context) {
  const parsed = context?.parsed;

  if (parsed && typeof parsed === 'object') {
    return parsed.y ?? parsed.x ?? context.raw;
  }

  if (parsed !== undefined) {
    return parsed;
  }

  return context?.raw;
}

/**
 * Base chart options shared by every builder.
 *
 * @param {ChartTheme} tokens theme tokens
 * @returns {Object} Chart.js options
 */
function baseOptions(tokens) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    devicePixelRatio: tokens.devicePixelRatio,
    ...(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? { animation: false }
      : {}),
  };
}

export function observeReducedMotion(callback) {
  const media = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  media?.addEventListener?.('change', callback);
  return () => media?.removeEventListener?.('change', callback);
}

/**
 * Legend options.
 *
 * @param {ChartTheme} tokens theme tokens
 * @param {Object} [input]
 * @param {boolean} [input.display] whether the legend is shown
 * @param {string} [input.position] legend position
 * @returns {Object} Chart.js legend options
 */
function legendOptions(tokens, { display = true, position = 'bottom' } = {}) {
  return {
    display,
    position,
    labels: {
      color: tokens.textColor,
      boxWidth: 10,
      boxHeight: 10,
      usePointStyle: true,
      padding: 16,
      font: { family: FONT_FAMILY, size: 12 },
    },
  };
}

/**
 * Tooltip options drawing on the canvas.
 *
 * @param {Object} input
 * @param {string | undefined} input.currency ISO 4217 code
 * @param {string} input.locale BCP 47 locale
 * @param {boolean} [input.enabled] whether the tooltip is shown
 * @returns {Object} Chart.js tooltip options
 */
function tooltipOptions({ currency, locale, enabled = true }) {
  return {
    enabled,
    displayColors: false,
    callbacks: {
      label: (context) =>
        formatTooltipValue(tooltipValue(context), currency, locale),
    },
  };
}

/**
 * Category axis options.
 *
 * @param {ChartTheme} tokens theme tokens
 * @param {Object} [input]
 * @param {boolean} [input.stacked] whether values stack
 * @param {boolean} [input.display] whether the axis is shown
 * @param {boolean} [input.grid] whether grid lines are drawn
 * @returns {Object} Chart.js scale options
 */
function categoryScale(
  tokens,
  { stacked = false, display = true, grid = false } = {},
) {
  return {
    display,
    stacked,
    grid: { display: grid, color: tokens.border },
    border: { color: tokens.border },
    ticks: {
      color: tokens.textColor,
      font: { family: FONT_FAMILY, size: 11 },
    },
  };
}

/**
 * Linear value axis options with compact tick labels.
 *
 * @param {ChartTheme} tokens theme tokens
 * @param {Object} input
 * @param {string} input.locale BCP 47 locale
 * @param {boolean} [input.stacked] whether values stack
 * @param {boolean} [input.display] whether the axis is shown
 * @returns {Object} Chart.js scale options
 */
function valueScale(tokens, { locale, stacked = false, display = true }) {
  return {
    display,
    stacked,
    beginAtZero: true,
    grid: { color: tokens.border },
    border: { color: tokens.border },
    ticks: {
      color: tokens.textColor,
      font: { family: FONT_FAMILY, size: 11 },
      callback: (value) => formatAxisValue(value, locale),
    },
  };
}

/**
 * Builds the configuration of a line chart with an area fill.
 *
 * @param {Object} [input]
 * @param {string[]} [input.labels] category labels
 * @param {{ name?: string, values?: number[], color?: string, fill?: boolean }[]} [input.series]
 *   one entry per line; `fill` toggles the area
 * @param {Partial<ChartTheme>} [input.theme] theme tokens
 * @param {string} [input.currency] ISO 4217 code used by the tooltip
 * @param {string} [input.locale] BCP 47 locale
 * @returns {Object} Chart.js configuration
 */
export function lineChartConfig({
  labels = [],
  series = [],
  theme = DEFAULT_THEME,
  currency,
  locale = 'en-US',
} = {}) {
  const tokens = normalizeTheme(theme);
  const datasets = series.map((entry, index) => {
    const color = entry.color ?? seriesColor(tokens, index);

    return {
      label: entry.name ?? '',
      data: entry.values ?? [],
      borderColor: color,
      backgroundColor: withAlpha(color, SERIES_FILL_ALPHA),
      borderWidth: 2,
      pointRadius: 0,
      pointHoverRadius: 4,
      tension: 0.35,
      fill: entry.fill ?? true,
    };
  });

  return {
    type: 'line',
    data: { labels, datasets },
    options: {
      ...baseOptions(tokens),
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendOptions(tokens),
        tooltip: tooltipOptions({ currency, locale }),
      },
      scales: {
        x: categoryScale(tokens),
        y: valueScale(tokens, { locale }),
      },
    },
  };
}

/**
 * Builds the configuration of a grouped or stacked bar chart.
 *
 * @param {Object} [input]
 * @param {string[]} [input.labels] category labels
 * @param {{ name?: string, values?: number[], color?: string }[]} [input.series]
 *   one entry per bar group
 * @param {boolean} [input.stacked] whether the bars stack
 * @param {Partial<ChartTheme>} [input.theme] theme tokens
 * @param {string} [input.currency] ISO 4217 code used by the tooltip
 * @param {string} [input.locale] BCP 47 locale
 * @returns {Object} Chart.js configuration
 */
export function barChartConfig({
  labels = [],
  series = [],
  stacked = false,
  theme = DEFAULT_THEME,
  currency,
  locale = 'en-US',
} = {}) {
  const tokens = normalizeTheme(theme);
  const datasets = series.map((entry, index) => {
    const color = entry.color ?? seriesColor(tokens, index);

    return {
      label: entry.name ?? '',
      data: entry.values ?? [],
      backgroundColor: color,
      borderColor: color,
      borderWidth: 1,
      borderRadius: 6,
      maxBarThickness: 36,
    };
  });

  return {
    type: 'bar',
    data: { labels, datasets },
    options: {
      ...baseOptions(tokens),
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendOptions(tokens, { display: series.length > 1 }),
        tooltip: tooltipOptions({ currency, locale }),
      },
      scales: {
        x: categoryScale(tokens, { stacked }),
        y: valueScale(tokens, { stacked, locale }),
      },
    },
  };
}

/**
 * Builds the configuration of a doughnut chart with a right-side legend.
 *
 * @param {Object} [input]
 * @param {{ value?: number, color?: string, label?: string }[]} [input.segments]
 *   one entry per ring segment
 * @param {Partial<ChartTheme>} [input.theme] theme tokens
 * @param {string} [input.currency] ISO 4217 code used by the tooltip
 * @param {string} [input.locale] BCP 47 locale
 * @returns {Object} Chart.js configuration
 */
export function doughnutConfig({
  segments = [],
  theme = DEFAULT_THEME,
  currency,
  locale = 'en-US',
} = {}) {
  const tokens = normalizeTheme(theme);
  const colors = segments.map(
    (segment, index) => segment.color ?? seriesColor(tokens, index),
  );

  return {
    type: 'doughnut',
    data: {
      labels: segments.map((segment) => segment.label ?? ''),
      datasets: [
        {
          data: segments.map((segment) => segment.value ?? 0),
          backgroundColor: colors,
          borderColor: tokens.border,
          borderWidth: 1,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      ...baseOptions(tokens),
      cutout: '68%',
      plugins: {
        legend: legendOptions(tokens, { position: 'right' }),
        tooltip: tooltipOptions({ currency, locale }),
      },
    },
  };
}

/**
 * Builds the configuration of an axis-less sparkline.
 *
 * @param {Object} [input]
 * @param {number[]} [input.values] ordered values
 * @param {Partial<ChartTheme>} [input.theme] theme tokens
 * @returns {Object} Chart.js configuration
 */
export function sparklineConfig({ values = [], theme = DEFAULT_THEME } = {}) {
  const tokens = normalizeTheme(theme);

  return {
    type: 'line',
    data: {
      labels: values.map((value, index) => index),
      datasets: [
        {
          data: values,
          borderColor: tokens.accent,
          backgroundColor: withAlpha(tokens.accent, SERIES_FILL_ALPHA),
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.35,
          fill: true,
        },
      ],
    },
    options: {
      ...baseOptions(tokens),
      animation: false,
      plugins: {
        legend: legendOptions(tokens, { display: false }),
        tooltip: tooltipOptions({ enabled: false }),
      },
      scales: {
        x: categoryScale(tokens, { display: false }),
        y: valueScale(tokens, { display: false }),
      },
    },
  };
}

/**
 * Reads the theme tokens from an element's computed CSS variables. Missing
 * variables, as in jsdom, fall back to DEFAULT_THEME.
 *
 * @param {Element | null | undefined} element element carrying the tokens
 * @returns {ChartTheme} theme tokens
 */
export function readThemeTokens(element) {
  const tokens = { ...DEFAULT_THEME };

  if (element && typeof getComputedStyle === 'function') {
    const styles = getComputedStyle(element);
    const read = (name, fallback) => {
      const value = styles.getPropertyValue(name).trim();
      return value || fallback;
    };

    tokens.accent = read('--accent', tokens.accent);
    tokens.income = read('--income', tokens.income);
    tokens.expense = read('--expense', tokens.expense);
    tokens.transfer = read('--transfer', tokens.transfer);
    tokens.textColor = read('--text', tokens.textColor);
    tokens.border = read('--border', tokens.border);
  }

  if (
    typeof window !== 'undefined' &&
    Number.isFinite(window.devicePixelRatio)
  ) {
    tokens.devicePixelRatio = window.devicePixelRatio;
  }

  return tokens;
}

/** Chart constructor, re-exported so the wrappers share one import source. */
export { Chart };

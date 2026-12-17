import { describe, expect, it, vi } from 'vitest';
import { Chart } from 'chart.js';
import {
  barChartConfig,
  doughnutConfig,
  lineChartConfig,
  registerCharts,
  sparklineConfig,
} from '../../src/lib/chart.js';
import { formatMoney } from '../../src/lib/format.js';

const THEME = {
  accent: '#c9951b',
  income: '#1f9d6a',
  expense: '#d9534f',
  transfer: '#3b82c4',
  textColor: '#101828',
  border: '#d0d5dd',
  devicePixelRatio: 2,
};

const LOCALE = 'en-US';

const LINE_INPUT = {
  labels: ['Jan', 'Feb'],
  series: [
    { name: 'Net', values: [120000, 98000] },
    { name: 'Spending', values: [45000, 52000], color: '#d9534f', fill: false },
  ],
  theme: THEME,
  currency: 'USD',
  locale: LOCALE,
};

const BAR_INPUT = {
  labels: ['Jan', 'Feb'],
  series: [
    { name: 'Spending', values: [45000, 52000] },
    { name: 'Income', values: [120000, 98000] },
  ],
  theme: THEME,
  currency: 'USD',
  locale: LOCALE,
};

const DOUGHNUT_INPUT = {
  segments: [
    { value: 3000, label: 'Food', color: '#111111' },
    { value: 2000, label: 'Rent' },
    { value: 1000, label: 'Transit' },
  ],
  theme: THEME,
  currency: 'USD',
  locale: LOCALE,
};

const SPARKLINE_INPUT = { values: [4, 8, 6, 10], theme: THEME };

/**
 * Replaces a global with a spied accessor so any read is recorded.
 *
 * @param {string} name global property name
 * @returns {{ spy: Function, restore: Function }} accessor spy and restore
 */
function stubAccessor(name) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  const spy = vi.fn(() => {
    if (!original) {
      return undefined;
    }
    return 'get' in original ? original.get.call(globalThis) : original.value;
  });

  Object.defineProperty(globalThis, name, {
    configurable: true,
    enumerable: original?.enumerable ?? true,
    get: spy,
  });

  return {
    spy,
    restore() {
      if (original) {
        Object.defineProperty(globalThis, name, original);
      } else {
        delete globalThis[name];
      }
    },
  };
}

/**
 * Keeps the JSON-serializable parts of a configuration.
 *
 * @param {Object} config Chart.js configuration
 * @returns {Object} type, data, scales and plugin options
 */
function serializable(config) {
  return JSON.parse(
    JSON.stringify({
      type: config.type,
      data: config.data,
      scales: config.options.scales,
      plugins: config.options.plugins,
    }),
  );
}

describe('lineChartConfig', () => {
  it('returns a line chart with the given labels and one dataset per series', () => {
    const config = lineChartConfig(LINE_INPUT);

    expect(config.type).toBe('line');
    expect(config.data.labels).toEqual(['Jan', 'Feb']);
    expect(config.data.datasets).toHaveLength(2);
    expect(config.data.datasets[0].data).toEqual([120000, 98000]);
  });

  it('fills each dataset from the theme tokens and the series flags', () => {
    const [net, spending] = lineChartConfig(LINE_INPUT).data.datasets;

    expect(net.borderColor).toBe(THEME.accent);
    expect(net.backgroundColor).toBe('rgba(201, 149, 27, 0.16)');
    expect(net.borderWidth).toBe(2);
    expect(net.pointRadius).toBe(0);
    expect(net.fill).toBe(true);

    expect(spending.borderColor).toBe('#d9534f');
    expect(spending.fill).toBe(false);
  });

  it('is responsive without a fixed aspect ratio', () => {
    const { options } = lineChartConfig(LINE_INPUT);

    expect(options.responsive).toBe(true);
    expect(options.maintainAspectRatio).toBe(false);
  });
});

describe('chart options', () => {
  it('formats y-axis ticks with compact notation', () => {
    const { callback } = lineChartConfig(LINE_INPUT).options.scales.y.ticks;

    expect(callback(12345)).toBe('12.3k');
    expect(callback(1234567)).toBe('1.2M');
  });

  it('formats tooltip values with formatMoney for the given currency and locale', () => {
    const label =
      lineChartConfig(LINE_INPUT).options.plugins.tooltip.callbacks.label;

    expect(label({ parsed: { x: 'Jan', y: 123456 }, raw: 123456 })).toBe(
      formatMoney(123456, 'USD', 'en-US'),
    );

    const brl = lineChartConfig({
      ...LINE_INPUT,
      currency: 'BRL',
      locale: 'pt-BR',
    }).options.plugins.tooltip.callbacks.label;

    expect(brl({ parsed: { y: 123456 }, raw: 123456 })).toBe(
      formatMoney(123456, 'BRL', 'pt-BR'),
    );
  });

  it('colors ticks and legends from theme.textColor in every config', () => {
    const configs = [
      lineChartConfig(LINE_INPUT),
      barChartConfig(BAR_INPUT),
      doughnutConfig(DOUGHNUT_INPUT),
      sparklineConfig(SPARKLINE_INPUT),
    ];

    for (const config of configs) {
      expect(config.options.plugins.legend.labels.color).toBe(THEME.textColor);

      for (const scale of Object.values(config.options.scales ?? {})) {
        expect(scale.ticks.color).toBe(THEME.textColor);
      }
    }
  });

  it('stays deterministic across calls', () => {
    const cases = [
      [lineChartConfig, LINE_INPUT],
      [barChartConfig, BAR_INPUT],
      [doughnutConfig, DOUGHNUT_INPUT],
      [sparklineConfig, SPARKLINE_INPUT],
    ];

    for (const [build, input] of cases) {
      expect(serializable(build(input))).toEqual(serializable(build(input)));
    }
  });

  it('never reads document or window', () => {
    const documentAccessor = stubAccessor('document');
    const windowAccessor = stubAccessor('window');

    try {
      lineChartConfig(LINE_INPUT);
      barChartConfig(BAR_INPUT);
      doughnutConfig(DOUGHNUT_INPUT);
      sparklineConfig(SPARKLINE_INPUT);
    } finally {
      documentAccessor.restore();
      windowAccessor.restore();
    }

    expect(documentAccessor.spy).not.toHaveBeenCalled();
    expect(windowAccessor.spy).not.toHaveBeenCalled();
  });
});

describe('barChartConfig', () => {
  it('stacks both scales and gives each series its own color when stacked', () => {
    const config = barChartConfig({ ...BAR_INPUT, stacked: true });
    const colors = config.data.datasets.map(
      (dataset) => dataset.backgroundColor,
    );

    expect(config.options.scales.x.stacked).toBe(true);
    expect(config.options.scales.y.stacked).toBe(true);
    expect(colors).toEqual([THEME.accent, THEME.income]);
    expect(new Set(colors).size).toBe(config.data.datasets.length);
  });

  it('leaves both scales grouped when not stacked', () => {
    const config = barChartConfig({ ...BAR_INPUT, stacked: false });

    expect(config.options.scales.x.stacked).toBe(false);
    expect(config.options.scales.y.stacked).toBe(false);
    expect(barChartConfig(BAR_INPUT).options.scales.x.stacked).toBe(false);
  });
});

describe('doughnutConfig', () => {
  it('returns a cutout doughnut with one color per segment and a right legend', () => {
    const config = doughnutConfig(DOUGHNUT_INPUT);
    const dataset = config.data.datasets[0];

    expect(config.type).toBe('doughnut');
    expect(config.options.cutout).toBe('68%');
    expect(config.options.plugins.legend.position).toBe('right');
    expect(dataset.data).toEqual([3000, 2000, 1000]);
    expect(dataset.backgroundColor).toEqual([
      '#111111',
      THEME.income,
      THEME.expense,
    ]);
    expect(dataset.backgroundColor).toHaveLength(
      DOUGHNUT_INPUT.segments.length,
    );
  });
});

describe('sparklineConfig', () => {
  it('hides scales, legend and tooltip and disables animation', () => {
    const { options } = sparklineConfig(SPARKLINE_INPUT);

    expect(options.scales.x.display).toBe(false);
    expect(options.scales.y.display).toBe(false);
    expect(options.plugins.legend.display).toBe(false);
    expect(options.plugins.tooltip.enabled).toBe(false);
    expect(options.animation).toBe(false);
  });
});

describe('registerCharts', () => {
  it('calls Chart.register exactly once even when invoked twice', () => {
    const register = vi.spyOn(Chart, 'register').mockImplementation(() => {});

    registerCharts();
    registerCharts();

    expect(register).toHaveBeenCalledTimes(1);
  });
});

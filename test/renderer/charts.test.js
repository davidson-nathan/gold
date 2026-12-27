import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';

const chartMock = vi.hoisted(() => {
  const instances = [];

  class Chart {
    constructor(canvas, config) {
      this.canvas = canvas;
      this.config = config;
      this.update = vi.fn();
      this.destroy = vi.fn();
      this.hidden = new Set();
      this.getDataVisibility = (index) => !this.hidden.has(index);
      this.toggleDataVisibility = (index) => {
        if (this.hidden.has(index)) this.hidden.delete(index);
        else this.hidden.add(index);
      };
      instances.push(this);
    }
  }

  Chart.register = vi.fn();

  return { Chart, instances };
});

vi.mock('chart.js', () => ({
  Chart: chartMock.Chart,
  LineController: {},
  BarController: {},
  DoughnutController: {},
  LineElement: {},
  PointElement: {},
  BarElement: {},
  ArcElement: {},
  LinearScale: {},
  CategoryScale: {},
  Tooltip: {},
  Legend: {},
  Filler: {},
}));

import BarChart from '../../src/components/charts/BarChart.vue';
import DonutChart from '../../src/components/charts/DonutChart.vue';
import LineChart from '../../src/components/charts/LineChart.vue';
import Sparkline from '../../src/components/charts/Sparkline.vue';

const POINTS = [
  { x: 'Jan', y: 1200 },
  { x: 'Feb', y: 1800 },
];

beforeEach(() => {
  chartMock.instances.length = 0;
});

describe('LineChart', () => {
  it('constructs one chart on its canvas with a line config', () => {
    const wrapper = mount(LineChart, { props: { points: POINTS } });
    const chart = chartMock.instances[0];

    expect(chartMock.instances).toHaveLength(1);
    expect(chart.canvas.tagName).toBe('CANVAS');
    expect(chart.config.type).toBe('line');
    expect(chart.config.data.labels).toEqual(['Jan', 'Feb']);
    expect(chart.config.data.datasets[0].data).toEqual([1200, 1800]);

    wrapper.unmount();
  });

  it('updates the chart when the points change', async () => {
    const wrapper = mount(LineChart, { props: { points: POINTS } });
    const chart = chartMock.instances[0];

    await wrapper.setProps({ points: [{ x: 'Mar', y: 2200 }] });

    expect(chart.update).toHaveBeenCalled();
    expect(chart.data.labels).toEqual(['Mar']);

    wrapper.unmount();
  });

  it('destroys the chart on unmount', () => {
    const wrapper = mount(LineChart, { props: { points: POINTS } });
    const chart = chartMock.instances[0];

    wrapper.unmount();

    expect(chart.destroy).toHaveBeenCalledTimes(1);
  });

  it('builds one dataset per series entry with its name and color', () => {
    const wrapper = mount(LineChart, {
      props: {
        series: [
          { name: 'Assets', points: [{ x: 'Jan', y: 10 }], color: '#111111' },
          {
            name: 'Liabilities',
            points: [{ x: 'Jan', y: 4 }],
            color: '#222222',
          },
          { name: 'Net worth', points: [{ x: 'Jan', y: 6 }], color: '#333333' },
        ],
      },
    });
    const chart = chartMock.instances[0];

    expect(chartMock.instances).toHaveLength(1);
    expect(chart.config.data.labels).toEqual(['Jan']);
    expect(chart.config.data.datasets).toHaveLength(3);
    expect(chart.config.data.datasets.map((dataset) => dataset.label)).toEqual([
      'Assets',
      'Liabilities',
      'Net worth',
    ]);
    expect(
      chart.config.data.datasets.map((dataset) => dataset.borderColor),
    ).toEqual(['#111111', '#222222', '#333333']);

    wrapper.unmount();
  });

  it('updates the chart when the series change', async () => {
    const wrapper = mount(LineChart, {
      props: {
        series: [{ name: 'Assets', points: [{ x: 'Jan', y: 10 }] }],
      },
    });
    const chart = chartMock.instances[0];

    await wrapper.setProps({
      series: [{ name: 'Assets', points: [{ x: 'Feb', y: 20 }] }],
    });

    expect(chart.update).toHaveBeenCalled();
    expect(chart.data.labels).toEqual(['Feb']);
    expect(chart.data.datasets[0].data).toEqual([20]);

    wrapper.unmount();
  });
});

describe('BarChart', () => {
  it('constructs a bar chart from categories and series', () => {
    const wrapper = mount(BarChart, {
      props: {
        categories: ['Jan'],
        series: [{ name: 'Spending', values: [45000] }],
        stacked: true,
      },
    });
    const chart = chartMock.instances[0];

    expect(chart.config.type).toBe('bar');
    expect(chart.config.data.labels).toEqual(['Jan']);
    expect(chart.config.options.scales.y.stacked).toBe(true);

    wrapper.unmount();
  });
});

describe('DonutChart', () => {
  it('constructs a doughnut chart from segments', () => {
    const wrapper = mount(DonutChart, {
      props: { segments: [{ value: 10, color: '#111111', label: 'Food' }] },
    });
    const chart = chartMock.instances[0];

    expect(chart.config.type).toBe('doughnut');
    expect(chart.config.data.datasets[0].backgroundColor).toEqual(['#111111']);

    wrapper.unmount();
  });

  it('toggles segments from the responsive legend and resets on new data', async () => {
    const wrapper = mount(DonutChart, {
      props: { segments: [{ value: 10, label: 'Food' }] },
    });
    const chart = chartMock.instances[0];
    const legend = wrapper.get('.donut-legend button');

    expect(chart.config.options.plugins.legend.display).toBe(false);
    expect(legend.attributes('aria-pressed')).toBe('true');
    await legend.trigger('click');
    expect(legend.attributes('aria-pressed')).toBe('false');
    expect(chart.getDataVisibility(0)).toBe(false);

    await wrapper.setProps({ segments: [{ value: 20, label: 'Rent' }] });
    expect(legend.attributes('aria-pressed')).toBe('true');
    expect(chart.getDataVisibility(0)).toBe(true);
    wrapper.unmount();
  });
});

describe('Sparkline', () => {
  it('passes a config with hidden scales', () => {
    const wrapper = mount(Sparkline, { props: { points: POINTS } });
    const { options } = chartMock.instances[0].config;

    expect(options.scales.x.display).toBe(false);
    expect(options.scales.y.display).toBe(false);
    expect(options.plugins.tooltip.enabled).toBe(false);

    wrapper.unmount();
  });
});

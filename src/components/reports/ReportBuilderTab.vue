<script setup>
import { computed, onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import { useReferenceStore } from '../../stores/reference.js';
import { customReportCsv } from '../../lib/custom-report-csv.js';
import BarChart from '../charts/BarChart.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import DateInput from '../ui/DateInput.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

const options = (pairs) => pairs.map(([id, label]) => ({ id, label }));
const dimensions = options([
  ['month', 'Month'],
  ['category', 'Category'],
  ['payee', 'Payee'],
  ['account', 'Account'],
  ['currency', 'Source currency'],
]);
const kinds = options([
  ['expense', 'Expenses'],
  ['income', 'Income'],
  ['cash-flow', 'Cash flow'],
  ['transfer', 'Transfers'],
  ['card-payment', 'Card payments'],
]);
const ranges = options([
  ['this-month', 'This month to date'],
  ['last-month', 'Last month'],
  ['year-to-date', 'Year to date'],
  ['last-12-months', 'Last 12 months to date'],
  ['fixed', 'Fixed dates'],
]);
const measures = options([
  ['sum', 'Sum'],
  ['count', 'Distinct transactions'],
  ['average', 'Average'],
  ['net', 'Net cash flow'],
  ['percentage', 'Percentage of total'],
  ['variance', 'Budget variance'],
]);
const sortFields = options([
  ['label', 'Label'],
  ['sum', 'Sum'],
  ['count', 'Count'],
  ['average', 'Average'],
]);
const reference = useReferenceStore();
const { money, percent } = useMoney();
const { toast } = useToast();

function initial() {
  return {
    version: 1,
    dataset: 'transactions',
    kind: 'expense',
    currencyPolicy: { type: 'native' },
    range: { type: 'this-month' },
    filters: {
      accounts: [],
      categories: [],
      tags: [],
      statuses: ['cleared'],
      currencies: [],
    },
    rows: ['month', 'category'],
    columns: [],
    measures: ['sum', 'count'],
    sort: { by: 'label', direction: 'asc' },
    display: { type: 'table' },
  };
}
const clone = (value) => JSON.parse(JSON.stringify(value));
const definition = ref(initial());
const tagText = ref('');
const selected = ref('');
const name = ref('');
const saved = ref([]);
const presets = ref([]);
const report = ref(null);
const loading = ref(false);
const busy = ref(false);
const error = ref('');
const deleteConfirm = ref(false);
const drill = ref(null);
const drillKey = ref(null);
const drillLoading = ref(false);
const chartCurrency = ref('');
let requestId = 0;
let drillId = 0;

const currencyPolicy = computed({
  get: () =>
    definition.value.currencyPolicy.type === 'native'
      ? 'native'
      : definition.value.currencyPolicy.currency,
  set: (value) => {
    definition.value.currencyPolicy =
      value === 'native'
        ? { type: 'native' }
        : { type: 'historical', currency: value };
  },
});
const rowSecond = computed({
  get: () => definition.value.rows[1] ?? '',
  set: (value) => {
    definition.value.rows = value
      ? [definition.value.rows[0], value]
      : [definition.value.rows[0]];
  },
});
const column = computed({
  get: () => definition.value.columns[0] ?? '',
  set: (value) => {
    definition.value.columns = value ? [value] : [];
  },
});
const dimensionChoices = (current) =>
  dimensions.filter(
    (d) =>
      d.id === current ||
      ![...definition.value.rows, ...definition.value.columns].includes(d.id),
  );
const accountOptions = computed(() =>
  reference.accounts.map((a) => ({
    id: a.id,
    label: a.name + (a.archived ? ' (archived)' : ''),
  })),
);
const categoryOptions = computed(() =>
  reference.categories.map((c) => ({
    id: c.id,
    label: c.name + (c.archived ? ' (archived)' : ''),
  })),
);
function queryDefinition() {
  const d = clone(definition.value);
  d.filters.tags = [
    ...new Set(
      tagText.value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
  if (d.range.type !== 'fixed') d.range = { type: d.range.type };
  return d;
}
const stale = computed(
  () =>
    report.value &&
    JSON.stringify(queryDefinition()) !==
      JSON.stringify(report.value.definition),
);
const filterSummary = computed(() => {
  if (!report.value) return '';
  const f = report.value.filters;
  const accounts = f.accounts.map(
    (id) => reference.accountById(id)?.name ?? id,
  );
  const categories = f.categories.map(
    (id) => reference.categoryById(id)?.name ?? id,
  );
  return [
    'Accounts: ' + (accounts.join(', ') || 'All'),
    'Categories: ' + (categories.join(', ') || 'All'),
    'Tags: ' + (f.tags.join(', ') || 'All'),
    'Statuses: ' + f.statuses.join(', '),
    'Currencies: ' + (f.currencies.join(', ') || 'All'),
  ].join(' · ');
});
const currencies = computed(
  () => report.value?.totals.map((v) => v.currency) ?? [],
);
const chartCells = computed(
  () =>
    report.value?.cells.filter((v) => v.currency === chartCurrency.value) ?? [],
);
const chartMeasure = computed(
  () => report.value?.definition.measures[0] ?? 'sum',
);
const chartLabels = computed(() => chartCells.value.map(label));
const chartSeries = computed(() => [
  {
    name: chartMeasure.value,
    values: chartCells.value.map((c) => c.values[chartMeasure.value] ?? null),
  },
]);
const tables = computed(() => {
  if (!report.value) return [];
  const groupKey = (values) =>
    JSON.stringify(values.map((v) => [v.dimension, v.id]));
  return currencies.value.map((currency) => {
    const rows = report.value.rowTotals.filter((v) => v.currency === currency);
    const columns = report.value.columnTotals.filter(
      (v) => v.currency === currency,
    );
    const cells = new Map(
      report.value.cells
        .filter((v) => v.currency === currency)
        .map((v) => [JSON.stringify([groupKey(v.row), groupKey(v.column)]), v]),
    );
    return {
      currency,
      rows,
      columns,
      subtotals: report.value.subtotals.filter((v) => v.currency === currency),
      total: report.value.totals.find((v) => v.currency === currency),
      cell: (row, column) =>
        cells.get(JSON.stringify([groupKey(row.row), groupKey(column.column)])),
    };
  });
});

function label(entry) {
  return (
    [...entry.row, ...entry.column].map((v) => v.label).join(' / ') ||
    'All transactions'
  );
}
function format(value, measure, currency) {
  if (value === null || value === undefined) return 'Unavailable';
  if (measure === 'count') return String(value);
  if (measure === 'percentage') return percent(value / 100, 2);
  return money(value, currency);
}
async function refreshList() {
  const result = await api.reports.builder.list();
  saved.value = result.reports;
  presets.value = result.presets;
}
async function preview() {
  const id = ++requestId;
  ++drillId;
  drill.value = null;
  drillKey.value = null;
  loading.value = true;
  error.value = '';
  try {
    const result = await api.reports.builder.preview(queryDefinition());
    if (id !== requestId) return;
    report.value = result;
    chartCurrency.value = result.totals[0]?.currency ?? '';
  } catch (cause) {
    if (id === requestId) {
      error.value = cause.message || 'Unable to run report.';
      report.value = null;
    }
  } finally {
    if (id === requestId) loading.value = false;
  }
}
function loadDefinition(d) {
  definition.value = clone(d);
  tagText.value = d.filters.tags.join(', ');
  void preview();
}
function selectSaved() {
  deleteConfirm.value = false;
  const item = saved.value.find((r) => r.id === selected.value);
  name.value = item?.name ?? '';
  if (item) loadDefinition(item.definition);
  else loadDefinition(initial());
}
function presetChanged(event) {
  const item = presets.value.find((p) => p.name === event.target.value);
  if (!item) return;
  selected.value = '';
  name.value = item.name;
  loadDefinition(item.definition);
  event.target.value = '';
}
async function mutate(action) {
  if (busy.value) return;
  busy.value = true;
  try {
    const result = await action();
    await refreshList();
    selected.value = result.id ?? '';
    if (result.name) name.value = result.name;
    deleteConfirm.value = false;
    toast.success('Saved reports updated.');
  } catch (cause) {
    toast.error(cause.message || 'Unable to update saved reports.');
  } finally {
    busy.value = false;
  }
}
function save() {
  if (!name.value.trim()) {
    toast.error('Enter a report name.');
    return;
  }
  const body = { name: name.value.trim(), definition: queryDefinition() };
  void mutate(() =>
    selected.value
      ? api.reports.builder.update(selected.value, body)
      : api.reports.builder.create(body),
  );
}
function duplicate() {
  if (!selected.value) return;
  void mutate(() => api.reports.builder.duplicate(selected.value));
  // The duplicate uses the saved definition.
  const source = saved.value.find((r) => r.id === selected.value);
  if (source) loadDefinition(source.definition);
}
function remove() {
  if (!deleteConfirm.value) {
    deleteConfirm.value = true;
    return;
  }
  const id = selected.value;
  void mutate(async () => {
    await api.reports.builder.remove(id);
    name.value = '';
    return {};
  });
}
async function openDrill(entry, page = 1) {
  if (!report.value) return;
  const id = ++drillId;
  drillKey.value = entry.key;
  drillLoading.value = true;
  try {
    const result = await api.reports.builder.drill(
      report.value.definition,
      entry.key,
      page,
    );
    if (id === drillId) drill.value = result;
  } catch (cause) {
    if (id === drillId) {
      drill.value = null;
      toast.error(cause.message || 'Unable to load source records.');
    }
  } finally {
    if (id === drillId) drillLoading.value = false;
  }
}
async function exportCsv() {
  try {
    const result = await window.gold.saveFile({
      defaultName: 'custom-report.csv',
      content: customReportCsv(report.value),
    });
    if (!result.canceled) toast.success('Report exported as CSV.');
  } catch (cause) {
    toast.error(cause.message || 'Unable to export CSV.');
  }
}
onMounted(async () => {
  try {
    await Promise.all([
      refreshList(),
      reference.loaded ? Promise.resolve() : reference.refresh(),
    ]);
  } catch (cause) {
    error.value = cause.message || 'Unable to load report options.';
  }
  await preview();
});
</script>

<template>
  <div class="builder">
    <Card title="Report builder" class="builder-controls">
      <div class="fields">
        <SelectInput
          v-model="selected"
          label="Saved report"
          :entries="saved.map((r) => ({ id: r.id, label: r.name }))"
          placeholder="New report"
          @update:model-value="selectSaved"
        />
        <label class="field"
          >Start from preset
          <select @change="presetChanged">
            <option value="">Choose a preset</option>
            <option v-for="p in presets" :key="p.name" :value="p.name">
              {{ p.name }}
            </option>
          </select>
        </label>
        <TextInput v-model="name" label="Report name" />
      </div>
      <div class="actions">
        <Button variant="primary" :disabled="busy" @click="save">
          Save report
        </Button>
        <Button :disabled="busy || !selected" @click="duplicate">
          Duplicate
        </Button>
        <Button variant="danger" :disabled="busy || !selected" @click="remove">
          {{ deleteConfirm ? 'Confirm delete' : 'Delete' }}
        </Button>
        <Button v-if="deleteConfirm" @click="deleteConfirm = false">
          Cancel
        </Button>
        <Button
          v-if="selected"
          @click="
            selected = '';
            selectSaved();
          "
        >
          New report
        </Button>
      </div>
      <p
        v-if="saved.find((r) => r.id === selected)?.missingReferences.length"
        role="alert"
      >
        This report has missing account or category references. Update its
        filters before running it.
      </p>
      <h4>Query</h4>
      <div class="fields">
        <SelectInput
          v-model="definition.dataset"
          label="Dataset"
          :entries="options([['transactions', 'Transactions']])"
        />
        <SelectInput
          v-model="definition.kind"
          label="Transaction type"
          :entries="kinds"
        />
        <SelectInput
          v-model="currencyPolicy"
          label="Currency policy"
          :entries="
            options([
              ['native', 'Separate native currencies'],
              ['USD', 'Convert to USD'],
              ['BRL', 'Convert to BRL'],
              ['JPY', 'Convert to JPY'],
            ])
          "
        />
        <SelectInput
          v-model="definition.range.type"
          label="Date range"
          :entries="ranges"
        />
        <template v-if="definition.range.type === 'fixed'">
          <DateInput v-model="definition.range.from" label="From" />
          <DateInput v-model="definition.range.to" label="To" />
        </template>
        <SelectInput
          v-model="definition.rows[0]"
          label="First row group"
          :entries="dimensionChoices(definition.rows[0])"
        />
        <SelectInput
          v-model="rowSecond"
          label="Second row group"
          :entries="dimensionChoices(rowSecond)"
          placeholder="None"
        />
        <SelectInput
          v-model="column"
          label="Column group"
          :entries="dimensionChoices(column)"
          placeholder="None"
        />
        <SelectInput
          v-model="definition.sort.by"
          label="Sort by"
          :entries="sortFields"
        />
        <SelectInput
          v-model="definition.sort.direction"
          label="Sort direction"
          :entries="
            options([
              ['asc', 'Ascending'],
              ['desc', 'Descending'],
            ])
          "
        />
        <SelectInput
          v-model="definition.display.type"
          label="Display"
          :entries="
            options([
              ['table', 'Table'],
              ['chart', 'Chart'],
            ])
          "
        />
      </div>
      <fieldset>
        <legend>Measures</legend>
        <label v-for="m in measures" :key="m.id" class="check">
          <input v-model="definition.measures" type="checkbox" :value="m.id" />
          {{ m.label }}
        </label>
      </fieldset>
      <div class="fields">
        <label class="field"
          >Accounts
          <select v-model="definition.filters.accounts" multiple>
            <option v-for="a in accountOptions" :key="a.id" :value="a.id">
              {{ a.label }}
            </option>
          </select>
        </label>
        <label class="field"
          >Categories
          <select v-model="definition.filters.categories" multiple>
            <option v-for="c in categoryOptions" :key="c.id" :value="c.id">
              {{ c.label }}
            </option>
          </select>
        </label>
        <label class="field"
          >Currencies
          <select v-model="definition.filters.currencies" multiple>
            <option v-for="c in ['USD', 'BRL', 'JPY']" :key="c" :value="c">
              {{ c }}
            </option>
          </select>
        </label>
        <TextInput
          v-model="tagText"
          label="Tags"
          hint="Comma-separated. Any selected tag matches."
        />
      </div>
      <fieldset>
        <legend>Statuses</legend>
        <label v-for="s in ['cleared', 'pending']" :key="s" class="check">
          <input
            v-model="definition.filters.statuses"
            type="checkbox"
            :value="s"
          />
          {{ s }}
        </label>
      </fieldset>
      <p class="muted">
        Empty filters include all values. Use Ctrl or Command to select multiple
        list entries. Transfers are reported separately from income and
        expenses. Pending entries are included only when selected.
      </p>
      <Button variant="primary" :disabled="loading" @click="preview">
        Run report
      </Button>
    </Card>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="loading" role="status">Running report…</p>
    <Card v-if="report" title="Report results">
      <p>
        {{ report.range.from }} to {{ report.range.to }} ·
        {{ report.currencyPolicy.description }}
      </p>
      <p v-if="report.currencyPolicy.missingRates?.length" role="alert">
        {{ report.currencyPolicy.missingRates.length }} transactions were
        excluded because rates were unavailable.
      </p>
      <p v-if="report.currencyPolicy.fallback" class="muted">
        Some conversions used current settings rates as a fallback.
      </p>
      <p class="muted">{{ filterSummary }}</p>
      <p class="muted">
        {{ report.policy.percentage }} {{ report.policy.rounding }}
        {{ report.policy.variance }} Average uses {{ report.policy.average }}.
        Counts are distinct and may overlap across categories.
      </p>
      <p v-if="stale" class="builder-controls" role="status">
        Query changed. Run the report to update these results.
      </p>
      <div class="actions builder-controls">
        <Button @click="exportCsv">Export CSV</Button>
      </div>
      <p v-if="!report.cells.length">No matching transactions.</p>
      <template v-else>
        <template v-if="report.definition.display.type === 'chart'">
          <div class="builder-controls">
            <SelectInput
              v-model="chartCurrency"
              label="Chart currency"
              :entries="options(currencies.map((c) => [c, c]))"
            />
          </div>
          <p>Chart measure {{ chartMeasure }}</p>
          <BarChart
            :categories="chartLabels"
            :series="chartSeries"
            :currency="
              ['count', 'percentage'].includes(chartMeasure)
                ? ''
                : chartCurrency
            "
            label="Custom report chart"
          />
        </template>
        <div v-for="table in tables" :key="table.currency" class="table-wrap">
          <h4>{{ table.currency }}</h4>
          <table>
            <thead>
              <tr>
                <th scope="col">Row group</th>
                <th
                  v-for="(col, index) in table.columns"
                  :key="index"
                  scope="col"
                >
                  {{ col.column.map((v) => v.label).join(' / ') || 'Values' }}
                </th>
                <th v-if="report.definition.columns.length" scope="col">
                  Row total
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in table.rows" :key="index">
                <th scope="row">
                  <button class="drill-link" @click="openDrill(row)">
                    {{ row.row.map((v) => v.label).join(' / ') }}
                  </button>
                </th>
                <td v-for="(col, ci) in table.columns" :key="ci">
                  <template v-if="table.cell(row, col)">
                    <div v-for="m in report.definition.measures" :key="m">
                      {{ measures.find((v) => v.id === m)?.label }} ·
                      <button
                        class="drill-link"
                        @click="openDrill(table.cell(row, col))"
                      >
                        {{
                          format(
                            table.cell(row, col).values[m],
                            m,
                            table.currency,
                          )
                        }}
                      </button>
                    </div>
                    <small
                      >Denominator {{ table.cell(row, col).denominator }}</small
                    >
                  </template>
                  <span v-else>—</span>
                </td>
                <td v-if="report.definition.columns.length">
                  <div v-for="m in report.definition.measures" :key="m">
                    {{ measures.find((v) => v.id === m)?.label }} ·
                    <button class="drill-link" @click="openDrill(row)">
                      {{ format(row.values[m], m, table.currency) }}
                    </button>
                  </div>
                  <small>Denominator {{ row.denominator }}</small>
                </td>
              </tr>
              <tr
                v-for="(subtotal, index) in table.subtotals"
                :key="'subtotal-' + index"
              >
                <th scope="row">
                  Subtotal · {{ subtotal.row.map((v) => v.label).join(' / ') }}
                </th>
                <td
                  :colspan="
                    table.columns.length +
                    (report.definition.columns.length ? 1 : 0)
                  "
                >
                  <div v-for="m in report.definition.measures" :key="m">
                    {{ measures.find((v) => v.id === m)?.label }} ·
                    <button class="drill-link" @click="openDrill(subtotal)">
                      {{ format(subtotal.values[m], m, table.currency) }}
                    </button>
                  </div>
                  <small>Denominator {{ subtotal.denominator }}</small>
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">
                  <button class="drill-link" @click="openDrill(table.total)">
                    Grand total
                  </button>
                </th>
                <td v-for="(col, index) in table.columns" :key="index">
                  <div v-for="m in report.definition.measures" :key="m">
                    {{ measures.find((v) => v.id === m)?.label }} ·
                    <button class="drill-link" @click="openDrill(col)">
                      {{ format(col.values[m], m, table.currency) }}
                    </button>
                  </div>
                  <small>Denominator {{ col.denominator }}</small>
                </td>
                <td v-if="report.definition.columns.length">
                  <div v-for="m in report.definition.measures" :key="m">
                    {{ measures.find((v) => v.id === m)?.label }} ·
                    <button class="drill-link" @click="openDrill(table.total)">
                      {{ format(table.total.values[m], m, table.currency) }}
                    </button>
                  </div>
                  <small>Denominator {{ table.total.denominator }}</small>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </template>
    </Card>
    <Card v-if="drillKey" title="Contributing records" class="builder-controls">
      <Button
        @click="
          drillKey = null;
          drill = null;
          ++drillId;
          drillLoading = false;
        "
      >
        Close details
      </Button>
      <p v-if="drillLoading" role="status">Loading records…</p>
      <template v-if="drill">
        <p>
          {{ drill.transactionCount }} transactions,
          {{ drill.total }} allocations
        </p>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Transaction</th>
                <th>Payee</th>
                <th>Account</th>
                <th>Category</th>
                <th>Allocated amount</th>
                <th>Parent amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(item, index) in drill.items" :key="index">
                <td>{{ item.date }}</td>
                <td>{{ item.transactionId }}</td>
                <td>{{ item.payee }}</td>
                <td>
                  {{
                    reference.accountById(item.accountId)?.name ??
                    item.accountId
                  }}
                </td>
                <td>
                  <template v-if="item.categoryId">
                    {{
                      reference.categoryById(item.categoryId)?.name ??
                      item.categoryId
                    }}
                  </template>
                  <template v-else>
                    <div v-for="(allocation, ai) in item.allocations" :key="ai">
                      {{
                        reference.categoryById(allocation.categoryId)?.name ??
                        'Uncategorized'
                      }}
                      · {{ money(allocation.amount, item.nativeCurrency) }}
                    </div>
                  </template>
                </td>
                <td>{{ money(item.amount, item.currency) }}</td>
                <td>{{ money(item.parentAmount, item.nativeCurrency) }}</td>
                <td>{{ item.status }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="actions">
          <Button
            :disabled="drill.page <= 1 || drillLoading"
            @click="openDrill({ key: drillKey }, drill.page - 1)"
          >
            Previous
          </Button>
          <span>Page {{ drill.page }}</span>
          <Button
            :disabled="!drill.truncated || drillLoading"
            @click="openDrill({ key: drillKey }, drill.page + 1)"
          >
            Next
          </Button>
        </div>
      </template>
    </Card>
  </div>
</template>

<style scoped>
.builder,
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: var(--space-3);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-3) 0;
}
fieldset {
  margin: var(--space-3) 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}
.check {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  margin: var(--space-2);
}
.field {
  gap: var(--space-1);
  font-size: 13px;
  font-weight: 600;
}
select {
  padding: var(--space-2);
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}
.table-wrap {
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
th,
td {
  padding: var(--space-2);
  border-bottom: 1px solid var(--border);
}
.drill-link {
  color: inherit;
  background: none;
  border: 0;
  text-decoration: underline;
  cursor: pointer;
  font: inherit;
}
@media print {
  .builder-controls {
    display: none !important;
  }
  .drill-link {
    display: inline !important;
    text-decoration: none;
  }
  .table-wrap {
    overflow: visible;
  }
}
</style>

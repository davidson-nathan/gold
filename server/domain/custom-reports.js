import { addMonths, monthOf, monthRange, today, diffDays } from './dates.js';
import {
  categoryParts,
  convertedCategoryParts,
} from './transaction-categories.js';
import { historicalConverter } from './money.js';
import { validationError } from '../errors.js';
import { isValidDate, isValidUuid } from '../validation.js';
import { toCsv } from './csv.js';

export const REPORT_VERSION = 1;
export const DIMENSIONS = ['month', 'category', 'payee', 'account', 'currency'];
export const MEASURES = [
  'sum',
  'count',
  'average',
  'net',
  'percentage',
  'variance',
];
export const MAX_GROUPS = 500;
const MAX_CELLS = 2500;
const RANGES = [
  'fixed',
  'this-month',
  'last-month',
  'year-to-date',
  'last-12-months',
];
const KINDS = ['expense', 'income', 'cash-flow', 'transfer', 'card-payment'];
const STATUSES = ['cleared', 'pending'];
const CURRENCIES = ['USD', 'BRL', 'JPY'];

function invalid(field, message) {
  throw validationError('Report definition is not valid.', [
    { field, message },
  ]);
}
function object(value, field, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid(field, 'Expected an object.');
  for (const key of Object.keys(value))
    if (!keys.includes(key)) invalid(field, 'Unknown field: ' + key);
}
function choice(value, options, field) {
  if (!options.includes(value)) invalid(field, 'Choose a supported value.');
}
function list(value, field, check, max) {
  if (!Array.isArray(value) || value.length > max)
    invalid(field, 'Expected a bounded list.');
  const seen = new Set();
  for (const item of value) {
    if (!check(item) || seen.has(item))
      invalid(field, 'Invalid or duplicate value.');
    seen.add(item);
  }
}

// Definitions contain only allowlisted data. Reference checks are separate so
// archived or subsequently deleted references can be explained on reopening.
export function validateReportDefinition(d) {
  object(d, 'definition', [
    'version',
    'dataset',
    'kind',
    'range',
    'filters',
    'rows',
    'columns',
    'measures',
    'sort',
    'display',
    'currencyPolicy',
  ]);
  if (d.version !== REPORT_VERSION)
    invalid('version', 'Unsupported report version.');
  choice(d.dataset, ['transactions'], 'dataset');
  choice(d.kind, KINDS, 'kind');
  object(d.currencyPolicy, 'currencyPolicy', ['type', 'currency']);
  choice(
    d.currencyPolicy.type,
    ['native', 'historical'],
    'currencyPolicy.type',
  );
  if (d.currencyPolicy.type === 'historical')
    choice(d.currencyPolicy.currency, CURRENCIES, 'currencyPolicy.currency');
  else if (d.currencyPolicy.currency !== undefined)
    invalid(
      'currencyPolicy.currency',
      'Native totals do not use a target currency.',
    );
  object(d.range, 'range', ['type', 'from', 'to']);
  choice(d.range.type, RANGES, 'range.type');
  if (d.range.type === 'fixed') {
    if (
      !isValidDate(d.range.from) ||
      !isValidDate(d.range.to) ||
      d.range.from > d.range.to
    )
      invalid('range', 'Choose an inclusive, valid date range.');
    if (diffDays(d.range.to, d.range.from) > 3660)
      invalid('range', 'Choose at most 10 years.');
  } else if (d.range.from !== undefined || d.range.to !== undefined) {
    invalid('range', 'Relative ranges cannot contain fixed dates.');
  }
  object(d.filters, 'filters', [
    'accounts',
    'categories',
    'tags',
    'statuses',
    'currencies',
  ]);
  for (const field of ['accounts', 'categories'])
    list(d.filters[field], 'filters.' + field, isValidUuid, 100);
  list(
    d.filters.tags,
    'filters.tags',
    (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 30,
    50,
  );
  list(d.filters.statuses, 'filters.statuses', (v) => STATUSES.includes(v), 2);
  if (!d.filters.statuses.length)
    invalid('filters.statuses', 'Select at least one status.');
  list(
    d.filters.currencies,
    'filters.currencies',
    (v) => CURRENCIES.includes(v),
    3,
  );
  list(d.rows, 'rows', (v) => DIMENSIONS.includes(v), 2);
  list(d.columns, 'columns', (v) => DIMENSIONS.includes(v), 1);
  if (
    !d.rows.length ||
    new Set([...d.rows, ...d.columns]).size !== d.rows.length + d.columns.length
  )
    invalid('rows', 'Choose at least one row dimension without repetition.');
  list(d.measures, 'measures', (v) => MEASURES.includes(v), MEASURES.length);
  if (!d.measures.length) invalid('measures', 'Choose at least one measure.');
  if (
    ['transfer', 'card-payment'].includes(d.kind) &&
    (d.measures.includes('net') || d.measures.includes('variance'))
  )
    invalid('measures', 'Net cash flow and budget variance exclude transfers.');
  object(d.sort, 'sort', ['by', 'direction']);
  choice(d.sort.by, ['label', 'sum', 'count', 'average'], 'sort.by');
  choice(d.sort.direction, ['asc', 'desc'], 'sort.direction');
  object(d.display, 'display', ['type']);
  choice(d.display.type, ['table', 'chart'], 'display.type');
  return d;
}

export function defaultReportDefinition() {
  return {
    version: REPORT_VERSION,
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

export function reportPresets() {
  const make = (name, changes) => ({
    name,
    definition: { ...defaultReportDefinition(), ...changes },
  });
  return [
    make('Monthly spending', { range: { type: 'last-12-months' } }),
    make('Year-to-date income', {
      kind: 'income',
      range: { type: 'year-to-date' },
      rows: ['month', 'category'],
    }),
    make('Category comparisons', {
      range: { type: 'last-12-months' },
      rows: ['category'],
      columns: ['month'],
    }),
    make('Card payments', { kind: 'card-payment', rows: ['month', 'account'] }),
  ];
}

function resolveRange(range, current) {
  const month = monthOf(current);
  switch (range.type) {
    case 'fixed':
      return { from: range.from, to: range.to };
    case 'last-month': {
      const previous = monthRange(monthOf(addMonths(month + '-01', -1)));
      return { from: previous.start, to: previous.end };
    }
    case 'year-to-date':
      return { from: current.slice(0, 4) + '-01-01', to: current };
    case 'last-12-months':
      return { from: addMonths(month + '-01', -11), to: current };
    default:
      return { from: month + '-01', to: current };
  }
}

export function missingReportReferences(data, d) {
  const missing = [];
  for (const [field, collection] of [
    ['accounts', 'accounts'],
    ['categories', 'categories'],
  ]) {
    const ids = new Set((data[collection] ?? []).map((item) => item.id));
    for (const id of d.filters[field])
      if (!ids.has(id)) missing.push({ field, id });
  }
  return missing;
}

function matchesKind(t, kind, accounts) {
  if (kind === 'cash-flow') return ['income', 'expense'].includes(t.kind);
  if (kind === 'card-payment')
    return (
      t.kind === 'transfer' && accounts.get(t.toAccountId)?.type === 'credit'
    );
  return t.kind === kind;
}

function safeAdd(a, b) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum))
    invalid('amount', 'Report total exceeds the supported money range.');
  return sum;
}
function roundAverage(sum, count) {
  if (!count) return null;
  const n = BigInt(sum);
  const divisor = BigInt(count);
  const sign = n < 0n ? -1n : 1n;
  return Number(sign * ((n * sign * 2n + divisor) / (2n * divisor)));
}
function key(values) {
  return JSON.stringify(values.map((v) => [v.dimension, v.id]));
}
function makeBucket(row, column, currency) {
  return {
    row,
    column,
    currency,
    sum: 0,
    net: 0,
    parents: new Set(),
    allocations: 0,
    sources: [],
  };
}
function addPart(bucket, part) {
  bucket.sum = safeAdd(bucket.sum, part.amount);
  bucket.net = safeAdd(bucket.net, part.net);
  bucket.parents.add(part.transaction.id);
  bucket.allocations += 1;
  bucket.sources.push(part);
}
function metric(bucket, d, total, variance) {
  const count = bucket.parents.size;
  const denominator = [...d.rows, ...d.columns].includes('category')
    ? bucket.allocations
    : count;
  const values = {
    sum: bucket.sum,
    count,
    average: roundAverage(bucket.sum, denominator),
    net: bucket.net,
    percentage:
      total === 0 ? null : Number(((bucket.sum / total) * 100).toFixed(2)),
    variance,
  };
  return {
    key: { row: bucket.row, column: bucket.column, currency: bucket.currency },
    row: bucket.row,
    column: bucket.column,
    currency: bucket.currency,
    values: Object.fromEntries(d.measures.map((m) => [m, values[m]])),
    count,
    denominator,
    allocationCount: bucket.allocations,
  };
}

// The same allocation stream drives preview and drill-down. Currency filters
// always refer to the source account currency.
function* reportParts(data, d, range, fx, missing) {
  const accounts = new Map((data.accounts ?? []).map((a) => [a.id, a]));
  const categories = new Map((data.categories ?? []).map((c) => [c.id, c]));
  const f = d.filters;
  const categoryGrouping = [...d.rows, ...d.columns].includes('category');
  for (const t of data.transactions ?? []) {
    const nativeCurrency = accounts.get(t.accountId)?.currency ?? t.currency;
    if (
      t.date < range.from ||
      t.date > range.to ||
      !f.statuses.includes(t.status) ||
      !matchesKind(t, d.kind, accounts) ||
      (f.accounts.length && !f.accounts.includes(t.accountId)) ||
      (f.currencies.length && !f.currencies.includes(nativeCurrency)) ||
      (f.tags.length && !f.tags.some((tag) => (t.tags ?? []).includes(tag)))
    )
      continue;
    if (
      f.categories.length &&
      !categoryParts(t).some((part) => f.categories.includes(part.categoryId))
    )
      continue;
    const currency =
      d.currencyPolicy.type === 'historical'
        ? d.currencyPolicy.currency
        : nativeCurrency;
    const convert = (part) =>
      fx.convert(part.amount, nativeCurrency, t.date, t.fxOverride, currency);
    let parts;
    try {
      if (categoryGrouping || f.categories.length) {
        const nativeParts = categoryParts(t);
        const converted =
          currency === nativeCurrency
            ? nativeParts
            : convertedCategoryParts(t, convert);
        parts = converted.map((p, index) => ({
          categoryId: p.categoryId,
          amount: p.amount,
          nativeAmount: nativeParts[index].amount,
        }));
      } else {
        parts = [
          {
            categoryId: null,
            amount: currency === nativeCurrency ? t.amount : convert(t),
            nativeAmount: t.amount,
          },
        ];
      }
    } catch (error) {
      if (
        error.details?.some(
          (detail) =>
            detail.field === 'fxRates' && /unavailable/.test(detail.message),
        )
      ) {
        missing.set(t.id, {
          transactionId: t.id,
          date: t.date,
          from: nativeCurrency,
          to: currency,
        });
        continue;
      }
      throw error;
    }
    for (const part of parts) {
      if (f.categories.length && !f.categories.includes(part.categoryId))
        continue;
      const category = categories.get(part.categoryId);
      const dimensions = {
        month: { id: monthOf(t.date), label: monthOf(t.date) },
        category: {
          id: part.categoryId ?? '',
          label: category?.name ?? 'Uncategorized',
        },
        payee: { id: t.payee ?? '', label: t.payee || 'No payee' },
        account: {
          id: t.accountId,
          label: accounts.get(t.accountId)?.name ?? t.accountId,
        },
        currency: { id: nativeCurrency, label: nativeCurrency },
      };
      const project = (dims) =>
        dims.map((dimension) => ({ dimension, ...dimensions[dimension] }));
      yield {
        ...part,
        transaction: t,
        currency,
        nativeCurrency,
        net: t.kind === 'expense' ? -part.amount : part.amount,
        row: project(d.rows),
        column: project(d.columns),
      };
    }
  }
}

export function buildCustomReport(data, definition, now = new Date()) {
  const d = validateReportDefinition(definition);
  if (missingReportReferences(data, d).length)
    invalid('filters', 'A referenced account or category no longer exists.');
  const range = resolveRange(
    d.range,
    today(typeof now === 'function' ? now() : now),
  );
  const fx = historicalConverter(data);
  const missing = new Map();
  const cells = new Map();
  const rowTotals = new Map();
  const columnTotals = new Map();
  const totals = new Map();
  const subtotals = new Map();
  const rowKeys = new Set();
  function insert(map, id, row, column, currency, part) {
    let bucket = map.get(id);
    if (!bucket) {
      bucket = makeBucket(row, column, currency);
      map.set(id, bucket);
    }
    addPart(bucket, part);
  }
  for (const part of reportParts(data, d, range, fx, missing)) {
    const { row, column, currency } = part;
    const rk = key(row),
      ck = key(column);
    rowKeys.add(rk);
    const id = JSON.stringify([rk, ck, currency]);
    if (
      rowKeys.size > MAX_GROUPS ||
      (!cells.has(id) && cells.size >= MAX_CELLS)
    )
      invalid('groups', 'Too many groups. Narrow the date range or filters.');
    insert(cells, id, row, column, currency, part);
    insert(rowTotals, JSON.stringify([rk, currency]), row, [], currency, part);
    insert(
      columnTotals,
      JSON.stringify([ck, currency]),
      [],
      column,
      currency,
      part,
    );
    insert(totals, currency, [], [], currency, part);
    if (row.length > 1)
      insert(
        subtotals,
        JSON.stringify([key(row.slice(0, 1)), currency]),
        row.slice(0, 1),
        [],
        currency,
        part,
      );
  }
  // Budget variance requires a complete native-currency expense scope.
  function varianceFor(bucket) {
    const f = d.filters;
    if (
      d.kind !== 'expense' ||
      d.currencyPolicy.type !== 'native' ||
      f.accounts.length ||
      f.categories.length ||
      f.tags.length ||
      f.statuses.length !== 1 ||
      f.statuses[0] !== 'cleared'
    )
      return null;
    const dims = [...bucket.row, ...bucket.column];
    const month = dims.find((v) => v.dimension === 'month')?.id;
    const category = dims.find((v) => v.dimension === 'category')?.id;
    if (
      !month ||
      dims.some((v) => !['month', 'category', 'currency'].includes(v.dimension))
    )
      return null;
    const mr = monthRange(month);
    if (range.from > mr.start || range.to < mr.end) return null;
    const scopeType = category === undefined ? 'total' : 'category';
    const budget = (data.budgets ?? []).find(
      (b) =>
        b.month === month &&
        b.scopeType === scopeType &&
        (scopeType === 'total' || b.scopeId === category) &&
        b.currency === bucket.currency,
    );
    return budget ? safeAdd(bucket.sum, -budget.amount) : null;
  }
  const compare = (a, b) => {
    const field = d.sort.by;
    const value = (v) =>
      field === 'label'
        ? [...v.row, ...v.column].map((p) => p.label).join('\u0000')
        : field === 'count'
          ? v.parents.size
          : field === 'average'
            ? v.allocations
              ? v.sum /
                ([...d.rows, ...d.columns].includes('category')
                  ? v.allocations
                  : v.parents.size)
              : 0
            : v.sum;
    const av = value(a),
      bv = value(b);
    const order = typeof av === 'string' ? av.localeCompare(bv) : av - bv;
    return (
      (d.sort.direction === 'desc' ? -order : order) ||
      JSON.stringify([a.row, a.column, a.currency]).localeCompare(
        JSON.stringify([b.row, b.column, b.currency]),
      )
    );
  };
  const display = (map) =>
    [...map.values()]
      .sort(compare)
      .map((b) =>
        metric(b, d, totals.get(b.currency)?.sum ?? 0, varianceFor(b)),
      );
  return {
    definition: structuredClone(d),
    range,
    filters: structuredClone(d.filters),
    currencyPolicy:
      d.currencyPolicy.type === 'native'
        ? {
            type: 'native',
            description:
              'Each currency is totaled separately. No conversion is applied.',
          }
        : {
            type: 'historical',
            currency: d.currencyPolicy.currency,
            description:
              'Converted on each transaction date using historical rates, transaction overrides or settings fallback. Transactions with missing rates are excluded.',
            ...fx.summary(),
            missingRates: [...missing.values()],
          },
    policy: {
      pending: d.filters.statuses.includes('pending'),
      transfers: ['transfer', 'card-payment'].includes(d.kind),
      average: [...d.rows, ...d.columns].includes('category')
        ? 'allocations'
        : 'transactions',
      percentage:
        'Share of the displayed currency total. A zero total is unavailable.',
      rounding:
        'Averages round half away from zero to the nearest minor unit. Percentages use two decimals.',
      variance:
        'Actual minus budget for matching full-month native-currency scopes.',
    },
    cells: display(cells),
    rowTotals: display(rowTotals),
    columnTotals: display(columnTotals),
    subtotals: display(subtotals),
    totals: display(totals),
  };
}

export function reportDrillDown(
  data,
  definition,
  keyValue,
  { page = 1, limit = 50 } = {},
  now = new Date(),
) {
  const report = buildCustomReport(data, definition, now);
  object(keyValue, 'key', ['row', 'column', 'currency']);
  const candidates = [
    ...report.cells,
    ...report.rowTotals,
    ...report.columnTotals,
    ...report.subtotals,
    ...report.totals,
  ];
  const found = candidates.find(
    (c) => JSON.stringify(c.key) === JSON.stringify(keyValue),
  );
  if (!found)
    invalid('key', 'This group no longer exists. Refresh the report.');
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 200
  )
    invalid('page', 'Choose a positive page and a limit of 1 to 200.');
  const source = [];
  for (const part of reportParts(
    data,
    definition,
    report.range,
    historicalConverter(data),
    new Map(),
  )) {
    if (
      part.currency !== found.currency ||
      !found.row.every(
        (v, i) =>
          part.row[i]?.id === v.id && part.row[i]?.dimension === v.dimension,
      ) ||
      !found.column.every(
        (v, i) =>
          part.column[i]?.id === v.id &&
          part.column[i]?.dimension === v.dimension,
      )
    )
      continue;
    const t = part.transaction;
    source.push({
      transactionId: t.id,
      date: t.date,
      kind: t.kind,
      payee: t.payee,
      accountId: t.accountId,
      categoryId: part.categoryId,
      amount: part.amount,
      nativeAmount: part.nativeAmount,
      parentAmount: t.amount,
      currency: part.currency,
      nativeCurrency: part.nativeCurrency,
      status: t.status,
      allocations: categoryParts(t),
    });
  }
  source.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.transactionId.localeCompare(b.transactionId) ||
      String(a.categoryId).localeCompare(String(b.categoryId)),
  );
  return {
    items: source.slice((page - 1) * limit, page * limit),
    total: source.length,
    transactionCount: new Set(source.map((s) => s.transactionId)).size,
    page,
    limit,
    truncated: page * limit < source.length,
  };
}

export function customReportCsv(report) {
  const measures = report.definition.measures;
  const rows = [
    ...report.cells,
    ...report.subtotals,
    ...report.rowTotals,
    ...report.columnTotals,
    ...report.totals,
  ];
  const label = (values) => values.map((v) => v.label).join(' / ');
  return toCsv(
    [
      'Section',
      'From',
      'To',
      'Filters',
      'Currency policy',
      'Rows',
      'Columns',
      'Currency',
      ...measures,
      'Denominator',
    ],
    rows.map((r) => [
      report.cells.includes(r)
        ? 'Cell'
        : report.subtotals.includes(r)
          ? 'Subtotal'
          : report.rowTotals.includes(r)
            ? 'Row total'
            : report.columnTotals.includes(r)
              ? 'Column total'
              : 'Grand total',
      report.range.from,
      report.range.to,
      JSON.stringify(report.filters),
      report.currencyPolicy.description,
      label(r.row),
      label(r.column),
      r.currency,
      ...measures.map((m) => r.values[m]),
      r.denominator,
    ]),
  );
}

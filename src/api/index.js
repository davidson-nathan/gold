/**
 * Request helpers for every endpoint of the loopback API.
 *
 * Each function returns the promise of `request()` from the client, so
 * callers await parsed JSON and catch `ApiError` exactly as with the client.
 * Path parameters are URL-encoded, list helpers merge pagination defaults
 * with the caller query and `undefined` query values are omitted.
 */
import { request } from './client.js';

/**
 * @param {string} value raw path parameter
 * @returns {string} the value safe for one path segment
 */
function segment(value) {
  return encodeURIComponent(String(value));
}

/**
 * Drops `undefined` and `null` query values so they never reach the URL.
 *
 * @param {Record<string, unknown>} [query] caller query
 * @returns {Record<string, unknown>} the defined entries
 */
function clean(query = {}) {
  const params = {};
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) {
      params[key] = value;
    }
  }
  return params;
}

/**
 * @param {Record<string, unknown>} [query] caller query
 * @returns {Record<string, unknown>} query with page 1 and limit 50 defaults
 */
function paginated(query = {}) {
  const params = clean(query);
  if (params.page === undefined) {
    params.page = 1;
  }
  if (params.limit === undefined) {
    params.limit = 50;
  }
  return params;
}

/**
 * GET without pagination; the options object is omitted when there is no
 * query so a bare endpoint stays `/api/<resource>`.
 */
function read(path, query) {
  const params = clean(query);
  return Object.keys(params).length > 0
    ? request(path, { query: params })
    : request(path);
}

/** GET with pagination defaults. */
function readPage(path, query) {
  return request(path, { query: paginated(query) });
}

function create(path, body) {
  return request(path, { method: 'POST', body });
}

function post(path, body) {
  return body === undefined
    ? request(path, { method: 'POST' })
    : request(path, { method: 'POST', body });
}

function update(path, body) {
  return request(path, { method: 'PUT', body });
}

function remove(path) {
  return request(path, { method: 'DELETE' });
}

export const api = {
  health: () => request('/api/health'),

  business: {
    get: () => read('/api/business'),
    templates: () => read('/api/business/templates'),
    records: (collection, query) =>
      read('/api/business/records/' + segment(collection), query),
    journal: (id) => read('/api/business/journal/' + segment(id)),
    report: (query) => read('/api/business/report', query),
    reconciliation: (query) =>
      read('/api/business/reconciliation-preview', query),
    action: (body) => create('/api/business/actions', body),
    preview: (body) => create('/api/business/preview', body),
  },

  settings: {
    get: () => request('/api/settings'),
    update: (body) => update('/api/settings', body),
  },

  books: {
    list: () => request('/api/books'),
    create: (body) => create('/api/books', body),
    update: (id, body) =>
      request(`/api/books/${segment(id)}`, { method: 'PATCH', body }),
    open: (id) => post(`/api/books/${segment(id)}/open`),
    close: () => post('/api/books/close'),
    remove: (id) => remove(`/api/books/${segment(id)}`),
    recovery: () => read('/api/books/recovery'),
    restore: (token) => post(`/api/books/recovery/${segment(token)}/restore`),
    forget: (token) =>
      post(`/api/books/recovery/${segment(token)}/forget`, { confirm: true }),
  },

  recovery: {
    list: () => read('/api/data/recovery'),
    restore: (token) => post(`/api/data/recovery/${segment(token)}/restore`),
    forget: (token) =>
      post(`/api/data/recovery/${segment(token)}/forget`, { confirm: true }),
  },

  device: {
    get: () => request('/api/device'),
  },

  categories: {
    list: (query) => readPage('/api/categories', query),
    create: (body) => create('/api/categories', body),
    get: (id) => read(`/api/categories/${segment(id)}`),
    update: (id, body) => update(`/api/categories/${segment(id)}`, body),
    remove: (id) => remove(`/api/categories/${segment(id)}`),
    archive: (id, archived) =>
      post(`/api/categories/${segment(id)}/archive`, { archived }),
  },

  accounts: {
    list: (query) => readPage('/api/accounts', query),
    create: (body) => create('/api/accounts', body),
    get: (id) => read(`/api/accounts/${segment(id)}`),
    update: (id, body) => update(`/api/accounts/${segment(id)}`, body),
    remove: (id) =>
      request(`/api/accounts/${segment(id)}`, {
        method: 'DELETE',
        query: { undo: 1 },
      }),
    archive: (id, archived) =>
      post(`/api/accounts/${segment(id)}/archive`, { archived }),
  },

  transactions: {
    entrySuggestions: (q, kind) =>
      read('/api/transactions/entry-suggestions', { q, kind }),
    previewBatch: (body) => post('/api/transactions/batch/preview', body),
    createBatch: (body) => post('/api/transactions/batch', body),
    previewBulk: (body) => post('/api/transactions/bulk/preview', body),
    applyBulk: (body) => post('/api/transactions/bulk', body),
    undoBatch: (id) =>
      post(`/api/transactions/batch/receipts/${segment(id)}/undo`),
    templates: () => read('/api/transaction-templates'),
    saveTemplate: (body, id) =>
      id
        ? update(`/api/transaction-templates/${segment(id)}`, body)
        : create('/api/transaction-templates', body),
    deleteTemplate: (id) => remove(`/api/transaction-templates/${segment(id)}`),
    list: (query, options = {}) =>
      request('/api/transactions', { query: paginated(query), ...options }),
    create: (body) => create('/api/transactions', body),
    get: (id) => read(`/api/transactions/${segment(id)}`),
    update: (id, body) => update(`/api/transactions/${segment(id)}`, body),
    remove: (id) =>
      request(`/api/transactions/${segment(id)}`, {
        method: 'DELETE',
        query: { undo: 1 },
      }),
    payees: (q) => read('/api/payees', { q }),
  },

  categorization: {
    suggest: (payee, kind) =>
      read('/api/categorization/suggest', { payee, kind }),
    saveRule: (body) => update('/api/categorization/rules', body),
    removeRule: (id) => remove(`/api/categorization/rules/${segment(id)}`),
  },

  recurring: {
    suggestions: () => read('/api/recurring/suggestions'),
    dismissSuggestion: (body) =>
      post('/api/recurring/suggestions/dismiss', body),
    confirmSuggestion: (body) =>
      post('/api/recurring/suggestions/confirm', body),
    list: (query) => readPage('/api/recurring', query),
    create: (body) => create('/api/recurring', body),
    get: (id) => read(`/api/recurring/${segment(id)}`),
    update: (id, body) => update(`/api/recurring/${segment(id)}`, body),
    remove: (id) => remove(`/api/recurring/${segment(id)}`),
    post: (id, body) => post(`/api/recurring/${segment(id)}/post`, body),
    skip: (id) => post(`/api/recurring/${segment(id)}/skip`),
    postDue: () => post('/api/recurring/post-due'),
    upcoming: (days) => read('/api/recurring/upcoming', { days }),
    calendar: (month) => read('/api/recurring/calendar', { month }),
    reminders: () => read('/api/recurring/reminders'),
    applyAllocations: (id, body) =>
      post(`/api/recurring/${segment(id)}/apply-allocations`, body),
  },

  budgets: {
    list: (month) => read('/api/budgets', { month }),
    replace: (month, body) => update(`/api/budgets/${segment(month)}`, body),
    copyPrevious: (month) =>
      post(`/api/budgets/${segment(month)}/copy-previous`),
    move: (month, body) => post(`/api/budgets/${segment(month)}/move`, body),
  },

  scenarios: {
    list: () => read('/api/scenarios'),
    get: (id) => read('/api/scenarios/' + segment(id)),
    preview: (definition) => post('/api/scenarios/preview', definition),
    create: (definition) => create('/api/scenarios', definition),
    update: (id, definition) =>
      update('/api/scenarios/' + segment(id), definition),
    duplicate: (id) => post('/api/scenarios/' + segment(id) + '/duplicate'),
    remove: (id) => remove('/api/scenarios/' + segment(id)),
    review: (definition, changeId) =>
      post('/api/scenarios/review', { definition, changeId }),
    apply: (body) => post('/api/scenarios/apply', body),
  },

  forecast: {
    get: (month) => read('/api/forecast', { month }),
    whatIf: (body, month) =>
      request('/api/forecast/what-if', {
        method: 'POST',
        body,
        ...(month === undefined ? {} : { query: { month } }),
      }),
    balances: (query) => read('/api/forecast/balances', query),
    balancesWhatIf: (body, query) =>
      request('/api/forecast/balances/what-if', {
        method: 'POST',
        body,
        ...(query === undefined ? {} : { query: clean(query) }),
      }),
  },

  goals: {
    reserve: (id) => read(`/api/goals/${segment(id)}/reserve`),
    reserveAction: (id, action, body) =>
      post(`/api/goals/${segment(id)}/reserve/${segment(action)}`, body),
    list: (query) => readPage('/api/goals', query),
    create: (body) => create('/api/goals', body),
    update: (id, body) => update(`/api/goals/${segment(id)}`, body),
    remove: (id) => remove(`/api/goals/${segment(id)}`),
    contributions: (id) => read(`/api/goals/${segment(id)}/contributions`),
    addContribution: (id, body) =>
      create(`/api/goals/${segment(id)}/contributions`, body),
    addWithdrawal: (id, body) =>
      create(`/api/goals/${segment(id)}/withdrawals`, body),
    removeContribution: (id) => remove(`/api/contributions/${segment(id)}`),
    roundUp: (id) => read(`/api/goals/${segment(id)}/round-up`),
    applyRoundUp: (id, body) =>
      create(`/api/goals/${segment(id)}/round-up`, body),
  },

  debtGoals: {
    list: (query) => readPage('/api/debt-goals', query),
    review: () => read('/api/debt-goals/review'),
    get: (id) => read(`/api/debt-goals/${segment(id)}`),
    create: (body) => create('/api/debt-goals', body),
    update: (id, body) => update(`/api/debt-goals/${segment(id)}`, body),
    remove: (id) => remove(`/api/debt-goals/${segment(id)}`),
    payoff: (id, params) =>
      read(`/api/debt-goals/${segment(id)}/payoff`, params),
    pay: (id, body) => create(`/api/debt-goals/${segment(id)}/payments`, body),
  },

  plan: {
    settings: () => read('/api/plan/settings'),
    updateSettings: (body) => update('/api/plan/settings', body),
    preview: (params) => read('/api/plan/preview', params),
    previewWith: (body) => post('/api/plan/preview', body),
    whatIf: (body) => create('/api/plan/what-if', body),
  },

  income: {
    plan: (month) => read('/api/income/plan', { month }),
  },

  installments: {
    list: (query) => read('/api/credit-installments', query),
    get: (id) => read(`/api/credit-installments/${segment(id)}`),
    preview: (body) => post('/api/credit-installments/preview', body),
    create: (body) => create('/api/credit-installments', body),
    revise: (id, body) =>
      post(`/api/credit-installments/${segment(id)}/revise`, body),
    link: (id, item, body) =>
      post(
        `/api/credit-installments/${segment(id)}/items/${segment(item)}/link`,
        body,
      ),
    unlink: (id, item, body) =>
      post(
        `/api/credit-installments/${segment(id)}/items/${segment(item)}/unlink`,
        body,
      ),
    refund: (id, body) =>
      post(`/api/credit-installments/${segment(id)}/refunds`, body),
    unlinkRefund: (id, body) =>
      post(`/api/credit-installments/${segment(id)}/refunds/unlink`, body),
    recordRefund: (id, body) =>
      post(`/api/credit-installments/${segment(id)}/refunds/record`, body),
    record: (id, item, body) =>
      post(
        `/api/credit-installments/${segment(id)}/items/${segment(item)}/record`,
        body,
      ),
  },

  credit: {
    cards: () => read('/api/credit-cards'),
    statements: (id, periods) =>
      read(`/api/credit-cards/${segment(id)}/statements`, { periods }),
    reduction: (month) => read('/api/credit-cards/reduction', { month }),
    reductionPlan: (id) =>
      read(`/api/credit-cards/${segment(id)}/reduction-plan`),
    saveReductionPlan: (id, body) =>
      create(`/api/credit-cards/${segment(id)}/reduction-plan`, body),
  },

  debits: {
    list: (query) => read('/api/debits', query),
  },

  investments: {
    portfolio: () => read('/api/portfolio'),
    history: (months) => read('/api/portfolio/history', { months }),
    createHolding: (body) => create('/api/holdings', body),
    updateHolding: (id, body) => update(`/api/holdings/${segment(id)}`, body),
    getHolding: (id, query) => read(`/api/holdings/${segment(id)}`, query),
    updateTerms: (id, body) =>
      update(`/api/holdings/${segment(id)}/terms`, body),
    valuations: (id) => read(`/api/holdings/${segment(id)}/valuations`),
    createValuation: (id, body) =>
      create(`/api/holdings/${segment(id)}/valuations`, body),
    updateValuation: (id, valuationId, body) =>
      update(
        `/api/holdings/${segment(id)}/valuations/${segment(valuationId)}`,
        body,
      ),
    removeValuation: (id, valuationId) =>
      remove(`/api/holdings/${segment(id)}/valuations/${segment(valuationId)}`),
    createEvent: (id, body) =>
      create(`/api/holdings/${segment(id)}/events`, body),
    updateEvent: (id, eventId, body) =>
      update(`/api/holdings/${segment(id)}/events/${segment(eventId)}`, body),
    removeEvent: (id, eventId) =>
      remove(`/api/holdings/${segment(id)}/events/${segment(eventId)}`),
    dividend: (id, body) =>
      create(`/api/holdings/${segment(id)}/dividends`, body),
    redeem: (id, body) => create(`/api/holdings/${segment(id)}/redeem`, body),
    removeHolding: (id) => remove(`/api/holdings/${segment(id)}`),
    addActivity: (id, body) =>
      create(`/api/holdings/${segment(id)}/activity`, body),
    activities: (query) => readPage('/api/activities', query),
  },

  prices: {
    update: (body) => update('/api/prices', body),
  },

  reference: {
    indexObservations: (query) =>
      read('/api/reference/index-observations', query),
    createIndexObservation: (body) =>
      create('/api/reference/index-observations', body),
    updateIndexObservation: (id, body) =>
      update(`/api/reference/index-observations/${segment(id)}`, body),
    removeIndexObservation: (id) =>
      remove(`/api/reference/index-observations/${segment(id)}`),
    fxObservations: (query) => read('/api/reference/fx-observations', query),
    createFxObservation: (body) =>
      create('/api/reference/fx-observations', body),
    updateFxObservation: (id, body) =>
      update(`/api/reference/fx-observations/${segment(id)}`, body),
    removeFxObservation: (id) =>
      remove(`/api/reference/fx-observations/${segment(id)}`),
    previewTransactionFx: (query) =>
      read('/api/reference/transaction-fx-preview', query),
    resolveFxRate: (query) => read('/api/reference/fx-rate', query),
    previewFxConversion: (query) =>
      read('/api/reference/fx-conversion-preview', query),
  },

  samples: {
    list: () => request('/api/samples'),
    load: (id, mode = 'replace') =>
      request(`/api/samples/${segment(id)}`, {
        method: 'POST',
        body: { mode },
      }),
    addAll: (mode = 'append') =>
      request('/api/samples/add-all', { method: 'POST', body: { mode } }),
    removeBatch: (id) =>
      request(`/api/samples/batches/${segment(id)}`, { method: 'DELETE' }),
    removeAll: () => request('/api/samples', { method: 'DELETE' }),
  },

  reports: {
    builder: {
      list: () => read('/api/reports/builder'),
      preview: (definition) =>
        post('/api/reports/builder/preview', { definition }),
      drill: (definition, key, page = 1) =>
        post('/api/reports/builder/drill', {
          definition,
          key,
          pagination: { page },
        }),
      csv: (definition) => post('/api/reports/builder/csv', { definition }),
      create: (body) => create('/api/reports/builder', body),
      update: (id, body) => update('/api/reports/builder/' + segment(id), body),
      duplicate: (id) =>
        post('/api/reports/builder/' + segment(id) + '/duplicate'),
      remove: (id) => remove('/api/reports/builder/' + segment(id)),
    },
    monthlyReview: (month) => read('/api/reports/monthly-review', { month }),
    saveReviewNote: (month, note) =>
      update(`/api/reports/monthly-review/${segment(month)}/note`, { note }),
    reviewMonth: (month, body) =>
      post(`/api/reports/monthly-review/${segment(month)}/review`, body),
    reopenMonth: (month) =>
      post(`/api/reports/monthly-review/${segment(month)}/reopen`),
    setCarryover: (month, id, body) =>
      update(
        `/api/reports/monthly-review/${segment(month)}/carryover/${segment(id)}`,
        body,
      ),
    removeCarryover: (month, id) =>
      remove(
        `/api/reports/monthly-review/${segment(month)}/carryover/${segment(id)}`,
      ),
    cashFlow: (months) => read('/api/reports/cash-flow', { months }),
    spending: (query) => read('/api/reports/spending', query),
    spendingTrend: (query) => read('/api/reports/spending/trend', query),
    income: (months) => read('/api/reports/income', { months }),
    netWorth: (months) => read('/api/reports/net-worth', { months }),
    performance: (months) => read('/api/reports/performance', { months }),
    insights: () => read('/api/insights'),
    health: () => read('/api/reports/health'),
  },

  export: {
    investmentsCsv: () => read('/api/export/investments.csv'),
    transactionsCsv: (query) => read('/api/export/transactions.csv', query),
    budgetsCsv: () => read('/api/export/budgets.csv'),
    goalsCsv: () => read('/api/export/goals.csv'),
    contributionsCsv: () => read('/api/export/contributions.csv'),
  },

  dashboard: {
    get: () => request('/api/dashboard'),
  },

  search: {
    query: (q) => read('/api/search', { q }),
  },

  data: {
    export: () => request('/api/export'),
    import: (body) => request('/api/import', { method: 'POST', body }),
    info: () => request('/api/data/info'),
    backups: () => request('/api/data/backups'),
    verifyBackup: (id) =>
      request(`/api/data/backups/${segment(id)}/verify`, { method: 'POST' }),
    restoreBackup: (id) =>
      request(`/api/data/backups/${segment(id)}/restore`, {
        method: 'POST',
        body: { confirm: true },
      }),
    reset: () => request('/api/data/reset', { method: 'POST' }),
    demo: (profile) =>
      profile === undefined
        ? request('/api/data/demo', { method: 'POST' })
        : request('/api/data/demo', { method: 'POST', body: { profile } }),
    demoProfiles: () => request('/api/data/demo-profiles'),
  },
};

export default api;

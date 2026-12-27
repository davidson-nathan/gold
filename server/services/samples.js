import { randomUUID } from 'node:crypto';
import { today } from '../domain/dates.js';
import { AppError, notFound } from '../errors.js';
import {
  SAMPLE_IDS,
  generateSampleDataset,
  sampleCatalog,
} from '../store/samples.js';
import { validateStore } from '../store/schema.js';
import { STORE_VERSION } from '../store/migrations.js';
import { validate } from '../validation.js';

// Collections a batch owns. `prices` is keyed by symbol and handled apart.
const RECORD_COLLECTIONS = Object.freeze([
  'accounts',
  'categories',
  'transactions',
  'recurring',
  'budgets',
  'goals',
  'debtGoals',
  'contributions',
  'holdings',
  'activities',
  'investmentLots',
  'investmentEvents',
  'investmentValuations',
  'indexObservations',
  'fxObservations',
]);

const COUNTED_COLLECTIONS = Object.freeze([...RECORD_COLLECTIONS, 'prices']);

const LOAD_MODES = Object.freeze(['replace', 'append']);

const LOAD_SCHEMA = Object.freeze({
  mode: {
    type: 'string',
    enum: LOAD_MODES,
    required: false,
    default: 'replace',
  },
});

const ADD_ALL_SCHEMA = Object.freeze({
  mode: {
    type: 'string',
    enum: LOAD_MODES,
    required: false,
    default: 'append',
  },
});

function emptyRecords() {
  const records = {};
  for (const name of RECORD_COLLECTIONS) {
    records[name] = [];
  }
  records.prices = [];
  return records;
}

function zeroCounts() {
  const counts = {};
  for (const name of COUNTED_COLLECTIONS) {
    counts[name] = 0;
  }
  return counts;
}

/** Per-collection counts of one generated dataset. */
function datasetCounts(dataset) {
  const counts = {};
  for (const name of RECORD_COLLECTIONS) {
    counts[name] = dataset[name].length;
  }
  counts.prices = Object.keys(dataset.prices).length;
  return counts;
}

/** Per-collection counts of the records listed in a batch. */
function recordCounts(records) {
  const counts = {};
  for (const name of COUNTED_COLLECTIONS) {
    counts[name] = (records[name] ?? []).length;
  }
  return counts;
}

/** Ownership list describing every record held by a complete dataset. */
function recordsOfDataset(dataset) {
  const records = emptyRecords();
  for (const name of RECORD_COLLECTIONS) {
    records[name] = dataset[name].map((record) => record.id);
  }
  records.prices = Object.keys(dataset.prices);
  return records;
}

function createBatch(sampleId, mode, loadedAt, records) {
  return { id: randomUUID(), sampleId, loadedAt, mode, records };
}

function inUseError(sampleId) {
  return new AppError('IN_USE', 409, 'Sample dataset is already loaded.', [
    {
      field: 'sampleId',
      message: `The ${sampleId} dataset is already loaded; remove its batch first.`,
    },
  ]);
}

/**
 * Merges a generated dataset into a draft store, filling `records` with the
 * ids it actually created. Categories are reused by name and kind, budgets by
 * month and scope, and price entries by symbol, so appending several datasets
 * never duplicates a shared record.
 */
function mergeDataset(draft, dataset, records) {
  const categoryIds = new Map();
  for (const category of dataset.categories) {
    const existing = draft.categories.find(
      (item) => item.name === category.name && item.kind === category.kind,
    );
    if (existing) {
      categoryIds.set(category.id, existing.id);
      continue;
    }
    draft.categories.push(structuredClone(category));
    records.categories.push(category.id);
    categoryIds.set(category.id, category.id);
  }
  const remapCategory = (id) =>
    id === null || id === undefined ? id : (categoryIds.get(id) ?? id);

  for (const account of dataset.accounts) {
    draft.accounts.push(structuredClone(account));
    records.accounts.push(account.id);
  }

  for (const goal of dataset.goals) {
    draft.goals.push(structuredClone(goal));
    records.goals.push(goal.id);
  }
  for (const goal of dataset.debtGoals ?? []) {
    draft.debtGoals.push(structuredClone(goal));
    records.debtGoals.push(goal.id);
  }

  for (const rule of dataset.recurring) {
    const copy = structuredClone(rule);
    copy.categoryId = remapCategory(copy.categoryId);
    draft.recurring.push(copy);
    records.recurring.push(copy.id);
  }

  for (const budget of dataset.budgets) {
    const copy = structuredClone(budget);
    if (copy.scopeType === 'category') {
      copy.scopeId = remapCategory(copy.scopeId);
    }
    const exists = draft.budgets.some(
      (item) =>
        item.month === copy.month &&
        item.scopeType === copy.scopeType &&
        (item.scopeId ?? null) === (copy.scopeId ?? null),
    );
    if (exists) {
      continue;
    }
    draft.budgets.push(copy);
    records.budgets.push(copy.id);
  }

  for (const transaction of dataset.transactions) {
    const copy = structuredClone(transaction);
    copy.categoryId = remapCategory(copy.categoryId);
    draft.transactions.push(copy);
    records.transactions.push(copy.id);
  }

  for (const contribution of dataset.contributions) {
    draft.contributions.push(structuredClone(contribution));
    records.contributions.push(contribution.id);
  }

  for (const holding of dataset.holdings) {
    draft.holdings.push(structuredClone(holding));
    records.holdings.push(holding.id);
  }

  for (const activity of dataset.activities) {
    draft.activities.push(structuredClone(activity));
    records.activities.push(activity.id);
  }

  for (const observation of dataset.fxObservations ?? []) {
    if (
      draft.fxObservations.some(
        (item) =>
          item.currency === observation.currency &&
          (item.baseCurrency ?? 'USD') ===
            (observation.baseCurrency ?? 'USD') &&
          item.date === observation.date,
      )
    )
      continue;
    draft.fxObservations.push(structuredClone(observation));
    records.fxObservations.push(observation.id);
  }

  for (const [symbol, entry] of Object.entries(dataset.prices)) {
    if (Object.hasOwn(draft.prices, symbol)) {
      continue;
    }
    draft.prices[symbol] = structuredClone(entry);
    records.prices.push(symbol);
  }
}

/**
 * Lists the sample datasets with their record counts, account
 * currencies and current load state, plus the store batches and whether the
 * store already holds data.
 */
export function listSamples({ store, now = () => new Date() }) {
  const day = today(now());
  const data = store.data;
  const batches = structuredClone(data.sampleBatches ?? []);

  const datasets = sampleCatalog().map((entry) => {
    const dataset = generateSampleDataset(entry.id, { today: day });
    const batch = (data.sampleBatches ?? []).find(
      (item) => item.sampleId === entry.id,
    );
    return {
      id: entry.id,
      name: entry.name,
      description: entry.description,
      currency: entry.currency,
      counts: datasetCounts(dataset),
      currencies: [...entry.currencies],
      loaded: batch !== undefined,
      batchId: batch?.id ?? null,
      batches,
    };
  });

  return {
    currency: data.settings.currency,
    hasData:
      (data.accounts ?? []).length > 0 || (data.transactions ?? []).length > 0,
    datasets,
    batches,
  };
}

/**
 * Loads one sample dataset. Replace swaps the whole store (settings included)
 * for the dataset in one `store.replace()` with the batch recorded in the
 * same state; append merges it next to the existing data inside one
 * `store.update()`. Both validate the resulting store before committing.
 */
export async function loadSample({ store, now = () => new Date() }, id, body) {
  const { mode } = validate(body ?? {}, LOAD_SCHEMA);
  const stamp = now();
  const dataset = generateSampleDataset(id, { today: today(stamp) });
  const loadedAt = stamp.toISOString();

  if (mode === 'replace') {
    const state = structuredClone(dataset);
    state.settings = { ...state.settings, onboarded: true };
    const batch = createBatch(id, mode, loadedAt, recordsOfDataset(state));
    state.sampleBatches = [batch];
    validateStore(state);
    await store.replace(state, {
      operation: 'import',
      validate: validateStore,
      version: STORE_VERSION,
    });
    return { batch, counts: datasetCounts(state) };
  }

  let batch;
  await store.update((draft) => {
    if ((draft.sampleBatches ?? []).some((item) => item.sampleId === id)) {
      throw inUseError(id);
    }
    const records = emptyRecords();
    mergeDataset(draft, dataset, records);
    batch = createBatch(id, mode, loadedAt, records);
    draft.sampleBatches.push(batch);
    validateStore(draft);
  });
  return { batch, counts: recordCounts(batch.records) };
}

/**
 * Loads every sample dataset in one transaction. Append skips the datasets
 * whose batch already exists and reports them; replace rebuilds the store from
 * the datasets, starting from the first one in catalog order.
 */
export async function addAllSamples({ store, now = () => new Date() }, body) {
  const { mode } = validate(body ?? {}, ADD_ALL_SCHEMA);
  const stamp = now();
  const day = today(stamp);
  const loadedAt = stamp.toISOString();
  const entries = SAMPLE_IDS.map((id) => ({
    id,
    dataset: generateSampleDataset(id, { today: day }),
  }));
  const batches = [];
  const skipped = [];

  if (mode === 'replace') {
    const [first, ...rest] = entries;
    const state = structuredClone(first.dataset);
    state.settings = { ...state.settings, onboarded: true };
    const firstBatch = createBatch(
      first.id,
      mode,
      loadedAt,
      recordsOfDataset(first.dataset),
    );
    state.sampleBatches = [firstBatch];
    batches.push(firstBatch);
    for (const entry of rest) {
      const records = emptyRecords();
      mergeDataset(state, entry.dataset, records);
      const batch = createBatch(entry.id, mode, loadedAt, records);
      state.sampleBatches.push(batch);
      batches.push(batch);
    }
    validateStore(state);
    await store.replace(state, {
      operation: 'import',
      validate: validateStore,
      version: STORE_VERSION,
    });
    return { batches: batches.map((batch) => batch.id), skipped };
  }

  await store.update((draft) => {
    for (const entry of entries) {
      if (
        (draft.sampleBatches ?? []).some((item) => item.sampleId === entry.id)
      ) {
        skipped.push(entry.id);
        continue;
      }
      const records = emptyRecords();
      mergeDataset(draft, entry.dataset, records);
      const batch = createBatch(entry.id, mode, loadedAt, records);
      draft.sampleBatches.push(batch);
      batches.push(batch);
    }
    validateStore(draft);
  });
  return { batches: batches.map((batch) => batch.id), skipped };
}

function ownedIds(batches) {
  const owned = {};
  for (const name of RECORD_COLLECTIONS) {
    owned[name] = new Set();
  }
  owned.prices = new Set();
  for (const batch of batches) {
    const records = batch.records ?? {};
    for (const name of RECORD_COLLECTIONS) {
      for (const id of records[name] ?? []) {
        owned[name].add(id);
      }
    }
    for (const symbol of records.prices ?? []) {
      owned.prices.add(symbol);
    }
  }
  return owned;
}

/**
 * Removes the records owned by one or more batches from the draft, applying
 * the documented preservation rules:
 * - a contribution follows its removed goal or transaction, and a goal
 *   cascade removes the transfer a contribution recorded;
 * - a transaction outside the batches keeps existing with `recurringId` null
 *   when its rule is removed;
 * - an income rule allocation to a removed goal is set to null;
 * - a batch account or category still referenced by a surviving record is
 *   kept instead of removed;
 * - a holding stays while a surviving activity uses it, and a price entry is
 *   removed only when no remaining holding uses its symbol.
 */
function removeBatches(draft, batches) {
  const owned = ownedIds(batches);
  const accounts = draft.accounts ?? [];
  const categories = draft.categories ?? [];
  const transactions = draft.transactions ?? [];
  const recurring = draft.recurring ?? [];
  const budgets = draft.budgets ?? [];
  const goals = draft.goals ?? [];
  const debtGoals = draft.debtGoals ?? [];
  const contributions = draft.contributions ?? [];
  const holdings = draft.holdings ?? [];
  const activities = draft.activities ?? [];

  const removedTransactionIds = new Set(
    transactions
      .filter((item) => owned.transactions.has(item.id))
      .map((item) => item.id),
  );
  const removedGoalIds = new Set(
    goals.filter((item) => owned.goals.has(item.id)).map((item) => item.id),
  );
  const removedDebtGoalIds = new Set(
    debtGoals
      .filter((item) => owned.debtGoals.has(item.id))
      .map((item) => item.id),
  );
  const removedRecurringIds = new Set(
    recurring
      .filter((item) => owned.recurring.has(item.id))
      .map((item) => item.id),
  );
  const removedBudgetIds = new Set(
    budgets.filter((item) => owned.budgets.has(item.id)).map((item) => item.id),
  );
  const removedContributionIds = new Set(
    contributions
      .filter((item) => owned.contributions.has(item.id))
      .map((item) => item.id),
  );
  const removedInvestmentLotIds = new Set(
    (draft.investmentLots ?? [])
      .filter((item) => owned.investmentLots.has(item.id))
      .map((item) => item.id),
  );
  const removedInvestmentEventIds = new Set(
    (draft.investmentEvents ?? [])
      .filter((item) => owned.investmentEvents.has(item.id))
      .map((item) => item.id),
  );
  const removedInvestmentValuationIds = new Set(
    (draft.investmentValuations ?? [])
      .filter((item) => owned.investmentValuations.has(item.id))
      .map((item) => item.id),
  );
  const removedIndexObservationIds = new Set(
    (draft.indexObservations ?? [])
      .filter((item) => owned.indexObservations.has(item.id))
      .map((item) => item.id),
  );
  const removedFxObservationIds = new Set(
    (draft.fxObservations ?? [])
      .filter((item) => owned.fxObservations.has(item.id))
      .map((item) => item.id),
  );

  let changed = true;
  while (changed) {
    changed = false;
    for (const contribution of contributions) {
      if (removedContributionIds.has(contribution.id)) {
        continue;
      }
      if (contribution.goalId && removedGoalIds.has(contribution.goalId)) {
        removedContributionIds.add(contribution.id);
        if (
          contribution.transactionId &&
          transactions.some((item) => item.id === contribution.transactionId)
        ) {
          removedTransactionIds.add(contribution.transactionId);
        }
        changed = true;
      } else if (
        contribution.transactionId &&
        removedTransactionIds.has(contribution.transactionId)
      ) {
        removedContributionIds.add(contribution.id);
        changed = true;
      }
    }
  }

  const removedHoldingIds = new Set(
    holdings
      .filter((item) => owned.holdings.has(item.id))
      .map((item) => item.id),
  );
  const removedActivityIds = new Set(
    activities
      .filter((item) => owned.activities.has(item.id))
      .map((item) => item.id),
  );
  // Preserve a sample holding when the user has added investment records to it.
  for (const holdingId of [...removedHoldingIds]) {
    const hasUserRecords =
      (draft.investmentEvents ?? []).some(
        (event) =>
          event.holdingId === holdingId &&
          !removedInvestmentEventIds.has(event.id),
      ) ||
      (draft.investmentLots ?? []).some(
        (lot) =>
          lot.holdingId === holdingId && !removedInvestmentLotIds.has(lot.id),
      );
    if (hasUserRecords) {
      removedHoldingIds.delete(holdingId);
      for (const activity of activities.filter(
        (item) => item.holdingId === holdingId,
      ))
        removedActivityIds.delete(activity.id);
      for (const lot of (draft.investmentLots ?? []).filter(
        (item) => item.holdingId === holdingId,
      ))
        removedInvestmentLotIds.delete(lot.id);
      for (const event of (draft.investmentEvents ?? []).filter(
        (item) => item.holdingId === holdingId,
      ))
        removedInvestmentEventIds.delete(event.id);
    }
  }
  for (const activity of activities) {
    if (!removedActivityIds.has(activity.id)) {
      removedHoldingIds.delete(activity.holdingId);
    }
  }
  for (const activity of activities) {
    if (removedHoldingIds.has(activity.holdingId)) {
      removedActivityIds.add(activity.id);
    }
  }

  const removedAccountIds = new Set();
  let keptAccounts = 0;
  for (const account of accounts) {
    if (!owned.accounts.has(account.id)) {
      continue;
    }
    const referenced =
      transactions.some(
        (item) =>
          !removedTransactionIds.has(item.id) &&
          (item.accountId === account.id || item.toAccountId === account.id),
      ) ||
      recurring.some(
        (item) =>
          !removedRecurringIds.has(item.id) &&
          (item.accountId === account.id || item.toAccountId === account.id),
      ) ||
      holdings.some(
        (item) =>
          !removedHoldingIds.has(item.id) && item.accountId === account.id,
      ) ||
      activities.some(
        (item) =>
          !removedActivityIds.has(item.id) && item.accountId === account.id,
      ) ||
      goals.some(
        (item) =>
          !removedGoalIds.has(item.id) &&
          (item.linkedAccountId === account.id ||
            item.roundUpAccountId === account.id),
      );
    const hasDebtGoal = debtGoals.some(
      (item) =>
        !removedDebtGoalIds.has(item.id) && item.accountId === account.id,
    );
    if (referenced || hasDebtGoal) {
      keptAccounts += 1;
    } else {
      removedAccountIds.add(account.id);
    }
  }

  const removedCategoryIds = new Set();
  let keptCategories = 0;
  for (const category of categories) {
    if (!owned.categories.has(category.id)) {
      continue;
    }
    const referenced =
      transactions.some(
        (item) =>
          !removedTransactionIds.has(item.id) &&
          item.categoryId === category.id,
      ) ||
      recurring.some(
        (item) =>
          !removedRecurringIds.has(item.id) && item.categoryId === category.id,
      ) ||
      budgets.some(
        (item) =>
          !removedBudgetIds.has(item.id) &&
          item.scopeType === 'category' &&
          item.scopeId === category.id,
      ) ||
      (draft.categoryRules ?? []).some(
        (item) => item.categoryId === category.id,
      ) ||
      (draft.budgetCarryovers ?? []).some(
        (policy) => policy.categoryId === category.id,
      );
    if (referenced) {
      keptCategories += 1;
    } else {
      removedCategoryIds.add(category.id);
    }
  }

  // A group budget survives only while its group has a category, so the last
  // batch category of a group referenced by a kept budget must stay.
  for (const budget of budgets) {
    if (removedBudgetIds.has(budget.id) || budget.scopeType !== 'group') {
      continue;
    }
    const groupKept = categories.some(
      (category) =>
        category.group === budget.scopeId &&
        !removedCategoryIds.has(category.id),
    );
    if (groupKept) {
      continue;
    }
    const fallback = categories.find(
      (category) =>
        category.group === budget.scopeId &&
        removedCategoryIds.has(category.id),
    );
    if (fallback) {
      removedCategoryIds.delete(fallback.id);
      keptCategories += 1;
    }
  }

  const removedPriceSymbols = new Set();
  for (const symbol of owned.prices) {
    if (!Object.hasOwn(draft.prices ?? {}, symbol)) {
      continue;
    }
    const used = holdings.some(
      (item) => !removedHoldingIds.has(item.id) && item.symbol === symbol,
    );
    if (!used) {
      removedPriceSymbols.add(symbol);
    }
  }

  for (const transaction of transactions) {
    if (
      !removedTransactionIds.has(transaction.id) &&
      transaction.recurringId &&
      removedRecurringIds.has(transaction.recurringId)
    ) {
      transaction.recurringId = null;
    }
  }
  for (const rule of recurring) {
    if (removedRecurringIds.has(rule.id)) {
      continue;
    }
    for (const allocation of rule.allocations ?? []) {
      if (allocation.goalId && removedGoalIds.has(allocation.goalId)) {
        allocation.goalId = null;
      }
    }
  }

  draft.accounts = accounts.filter((item) => !removedAccountIds.has(item.id));
  draft.categories = categories.filter(
    (item) => !removedCategoryIds.has(item.id),
  );
  draft.transactions = transactions.filter(
    (item) => !removedTransactionIds.has(item.id),
  );
  draft.recurring = recurring.filter(
    (item) => !removedRecurringIds.has(item.id),
  );
  draft.budgets = budgets.filter((item) => !removedBudgetIds.has(item.id));
  draft.goals = goals.filter((item) => !removedGoalIds.has(item.id));
  draft.debtGoals = debtGoals.filter(
    (item) => !removedDebtGoalIds.has(item.id),
  );
  if (draft.planSettings) {
    draft.planSettings.fundingAccountIds =
      draft.planSettings.fundingAccountIds.filter(
        (id) => !removedAccountIds.has(id),
      );
    draft.planSettings.goalPriority = draft.planSettings.goalPriority.filter(
      (id) => !removedGoalIds.has(id),
    );
    if (draft.planSettings.goalAllocations) {
      draft.planSettings.goalAllocations =
        draft.planSettings.goalAllocations.filter(
          (a) => !removedGoalIds.has(a.goalId),
        );
    }
  }
  draft.contributions = contributions.filter(
    (item) => !removedContributionIds.has(item.id),
  );
  draft.holdings = holdings.filter((item) => !removedHoldingIds.has(item.id));
  draft.activities = activities.filter(
    (item) => !removedActivityIds.has(item.id),
  );
  draft.investmentLots = (draft.investmentLots ?? []).filter(
    (item) => !removedInvestmentLotIds.has(item.id),
  );
  draft.investmentEvents = (draft.investmentEvents ?? []).filter(
    (item) => !removedInvestmentEventIds.has(item.id),
  );
  draft.investmentValuations = (draft.investmentValuations ?? []).filter(
    (item) => !removedInvestmentValuationIds.has(item.id),
  );
  draft.indexObservations = (draft.indexObservations ?? []).filter(
    (item) => !removedIndexObservationIds.has(item.id),
  );
  draft.fxObservations = (draft.fxObservations ?? []).filter(
    (item) => !removedFxObservationIds.has(item.id),
  );
  draft.prices = Object.fromEntries(
    Object.entries(draft.prices ?? {}).filter(
      ([symbol]) => !removedPriceSymbols.has(symbol),
    ),
  );

  const removed = zeroCounts();
  Object.assign(removed, {
    accounts: removedAccountIds.size,
    categories: removedCategoryIds.size,
    transactions: removedTransactionIds.size,
    recurring: removedRecurringIds.size,
    budgets: removedBudgetIds.size,
    goals: removedGoalIds.size,
    debtGoals: removedDebtGoalIds.size,
    contributions: removedContributionIds.size,
    holdings: removedHoldingIds.size,
    activities: removedActivityIds.size,
    investmentLots: removedInvestmentLotIds.size,
    investmentEvents: removedInvestmentEventIds.size,
    investmentValuations: removedInvestmentValuationIds.size,
    indexObservations: removedIndexObservationIds.size,
    fxObservations: removedFxObservationIds.size,
    prices: removedPriceSymbols.size,
  });
  return {
    removed,
    kept: { accounts: keptAccounts, categories: keptCategories },
  };
}

/** Removes one sample batch and returns what was removed and kept. */
export async function removeSampleBatch({ store }, batchId) {
  let removed;
  let kept;

  await store.update((draft) => {
    const batch = (draft.sampleBatches ?? []).find(
      (item) => item.id === batchId,
    );
    if (!batch) {
      throw notFound('Sample batch not found.');
    }
    const result = removeBatches(draft, [batch]);
    removed = result.removed;
    kept = result.kept;
    draft.sampleBatches = draft.sampleBatches.filter(
      (item) => item.id !== batchId,
    );
    validateStore(draft);
  });

  return { removed, kept };
}

/**
 * Removes every sample batch at once and returns the summed counts. Records
 * created outside the batches are preserved by the same rules as a single
 * removal.
 */
export async function removeAllSamples({ store }) {
  let removed;

  await store.update((draft) => {
    const batches = draft.sampleBatches ?? [];
    removed = { batches: batches.length, ...zeroCounts() };
    if (batches.length > 0) {
      const result = removeBatches(draft, batches);
      for (const name of COUNTED_COLLECTIONS) {
        removed[name] = result.removed[name];
      }
      draft.sampleBatches = [];
    }
    validateStore(draft);
  });

  return { removed };
}

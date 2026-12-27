import { AppError } from '../errors.js';
import { initializeLotAccounting } from '../domain/investment-opening.js';
import { createEmptyStore } from './empty-store.js';
import { validateStore } from './schema.js';

// Unversioned SQLite books and original JSON exports use the legacy layout.
export const LEGACY_STORE_VERSION = 1;
export const STORE_VERSION = 11;

const LEGACY_COLLECTIONS = Object.freeze([
  'categoryRules',
  'cardReductionPlans',
  'debtGoals',
  'investmentLots',
  'investmentEvents',
  'investmentValuations',
  'indexObservations',
  'fxObservations',
]);

function upgradeLegacy(data) {
  for (const name of LEGACY_COLLECTIONS) {
    if (!Object.hasOwn(data, name)) data[name] = [];
  }
  data.planSettings ??= {
    ...createEmptyStore().planSettings,
    cashBuffer: { amount: 0, currency: data.settings?.currency ?? 'USD' },
  };
  return data;
}

// Register each step by its source version. Steps must be deterministic and
// operate only on the supplied draft. Never change a released step.
function upgradeHistoricalFx(data) {
  // Existing USD-based observations remain valid. No historical rate is
  // inferred for an older book, and existing transactions retain no override.
  data.fxObservations ??= [];
  return data;
}

function upgradeInvestmentLots(data) {
  for (const holding of data.holdings ?? [])
    initializeLotAccounting(data, holding);
  return data;
}

export const STORE_MIGRATIONS = new Map([
  [
    11 - 1,
    (data) => {
      data.settings.bookType ??= 'personal';
      data.business ??= null;
      return data;
    },
  ],
  [
    9,
    (data) => {
      data.financialScenarios ??= [];
      return data;
    },
  ],
  [
    8,
    (data) => {
      data.customReports ??= [];
      return data;
    },
  ],
  [
    7,
    (data) => {
      data.budgetCarryovers ??= [];
      data.monthlyReviews ??= [];
      return data;
    },
  ],
  [
    6,
    (data) => {
      data.creditInstallments ??= [];
      return data;
    },
  ],
  [
    5,
    (data) => {
      data.transactionTemplates ??= [];
      data.batchReceipts ??= [];
      return data;
    },
  ],
  [1, upgradeLegacy],
  [2, upgradeHistoricalFx],
  [3, upgradeInvestmentLots],
  [
    4,
    (data) => {
      data.recurringDismissals ??= [];
      return data;
    },
  ],
]);

export function migrateStore(
  data,
  from,
  {
    current = STORE_VERSION,
    migrations = STORE_MIGRATIONS,
    oldest = LEGACY_STORE_VERSION,
  } = {},
) {
  if (!Number.isSafeInteger(from) || from < oldest || from > current) {
    throw new AppError(
      'BOOK_VERSION_UNSUPPORTED',
      409,
      from > current
        ? `This book uses version ${from}. Update Gold to open it. Your book was left unchanged.`
        : 'This book has an unsupported storage version. Your book was left unchanged.',
    );
  }
  let draft = structuredClone(data);
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    throw new TypeError('Expected a book data object.');
  }
  for (let version = from; version < current; version += 1) {
    const migrate = migrations.get(version);
    if (!migrate) throw new Error(`Missing migration from version ${version}.`);
    draft = migrate(draft);
  }
  return validateStore(draft);
}

import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { today } from '../domain/dates.js';
import { AppError } from '../errors.js';
import { createEmptyStore } from '../store/empty-store.js';
import {
  DEMO_FX_RATES,
  DEMO_PROFILES,
  DEMO_PROFILE_IDS,
} from '../store/demo-profiles.js';
import { validateStore } from '../store/schema.js';
import { createDemoData } from '../store/seed.js';
import { validate } from '../validation.js';

const SCHEMA_VERSION = 1;
const COUNTED_COLLECTIONS = Object.freeze([
  'categories',
  'accounts',
  'cardReductionPlans',
  'debtGoals',
  'transactions',
  'recurring',
  'budgets',
  'categoryRules',
  'goals',
  'contributions',
  'holdings',
  'activities',
  'investmentLots',
  'investmentEvents',
  'investmentValuations',
  'indexObservations',
  'fxObservations',
  'sampleBatches',
]);

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unprocessable(message, details) {
  return new AppError('UNPROCESSABLE', 422, message, details);
}

function backupDirectory(store) {
  return store.backupDir ?? join(store.dataDir, 'backups');
}

/** Counts the records held by one store state. */
export function collectionCounts(data) {
  const counts = {};
  for (const name of COUNTED_COLLECTIONS) {
    counts[name] = Array.isArray(data[name]) ? data[name].length : 0;
  }
  counts.prices = isPlainObject(data.prices)
    ? Object.keys(data.prices).length
    : 0;
  return counts;
}

/** Returns the complete export payload for the current store state. */
export function exportData({ store, now = () => new Date() }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now().toISOString(),
    data: structuredClone(store.data),
  };
}

/**
 * Replaces the store with an exported payload. The schema version and the
 * complete store (entities and referential integrity) are validated before
 * anything is written, so a rejected import leaves the store and the backup
 * directory untouched. The store writes the pre-import backup.
 */
export async function importData({ store }, payload) {
  if (!isPlainObject(payload)) {
    throw unprocessable('Import payload is not valid.', [
      { field: 'body', message: 'Expected an export object.' },
    ]);
  }
  if (payload.schemaVersion !== SCHEMA_VERSION) {
    throw unprocessable('Unsupported schema version.', [
      {
        field: 'schemaVersion',
        message: `Expected schema version ${SCHEMA_VERSION}.`,
      },
    ]);
  }
  if (!isPlainObject(payload.data)) {
    throw unprocessable('Import payload is not valid.', [
      { field: 'data', message: 'Expected a store object.' },
    ]);
  }

  const data = structuredClone(payload.data);
  data.debtGoals ??= [];
  data.planSettings ??= {
    ...createEmptyStore().planSettings,
    cashBuffer: {
      amount: 0,
      currency: data.settings?.currency ?? 'USD',
    },
  };
  if (Array.isArray(data.contributions)) {
    data.contributions = data.contributions.map((contribution) => ({
      ...contribution,
      kind: contribution.kind ?? 'contribution',
    }));
  }
  for (const name of [
    'categoryRules',
    'debtGoals',
    'cardReductionPlans',
    'investmentLots',
    'investmentEvents',
    'investmentValuations',
    'indexObservations',
    'fxObservations',
  ]) {
    if (!Object.hasOwn(payload.data, name)) data[name] = [];
  }
  validateStore(data);
  await store.replace(data);
  return { counts: collectionCounts(store.data) };
}

/** Lists the data directory and every database file under backups. */
export async function dataInfo({ store }) {
  const directory = backupDirectory(store);
  let names = [];
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }

  const entries = [];
  for (const name of names) {
    if (!name.endsWith('.db')) {
      continue;
    }
    let info;
    try {
      info = await stat(join(directory, name));
    } catch (error) {
      if (error.code === 'ENOENT') {
        continue;
      }
      throw error;
    }
    if (!info.isFile()) {
      continue;
    }
    entries.push({
      file: name,
      date: new Date(info.mtimeMs).toISOString(),
      size: info.size,
      modified: info.mtimeMs,
    });
  }

  entries.sort(
    (left, right) =>
      right.modified - left.modified ||
      (left.file < right.file ? 1 : left.file > right.file ? -1 : 0),
  );

  return {
    dataDir: store.dataDir,
    backups: entries.map(({ file, date, size }) => ({ file, date, size })),
  };
}

/**
 * Clears every collection (sample batches included), restores the default
 * categories and keeps the settings with onboarding turned off. The kept
 * settings are read inside the update, so a settings change that commits
 * ahead of the reset is preserved.
 */
export async function resetData({ store }) {
  let settings;

  await store.update((draft) => {
    const state = createEmptyStore();
    state.settings = {
      ...draft.settings,
      onboarded: false,
      demoProfile: null,
    };
    validateStore(state);

    for (const key of Object.keys(draft)) {
      delete draft[key];
    }
    Object.assign(draft, state);
    settings = structuredClone(state.settings);
  });
  return {
    settings,
    counts: collectionCounts(store.data),
  };
}

/**
 * Replaces the store with the deterministic demo dataset generated around
 * the current date. User preferences are kept while the profile's base
 * currency and exchange rates keep the generated amounts consistent.
 */
export async function loadDemoData(
  { store, now = () => new Date() },
  body = {},
) {
  const { profile = 'usd' } = validate(body ?? {}, {
    profile: { type: 'string', enum: DEMO_PROFILE_IDS },
  });
  const demo = createDemoData({ today: today(now()), profile });

  demo.settings = {
    ...structuredClone(store.data.settings),
    currency: DEMO_PROFILES[profile].baseCurrency,
    fxRates: { ...DEMO_FX_RATES },
    demoProfile: profile,
    onboarded: true,
  };
  validateStore(demo);

  await store.replace(demo);
  return {
    profile,
    settings: structuredClone(store.data.settings),
    counts: collectionCounts(store.data),
  };
}

/** Lists the supported demo profiles and the currently loaded profile. */
export function listDemoProfiles({ store }) {
  return {
    current: store.data.settings.demoProfile ?? null,
    profiles: DEMO_PROFILE_IDS.map((id) => ({
      id,
      name: DEMO_PROFILES[id].name,
      description: DEMO_PROFILES[id].description,
      baseCurrency: DEMO_PROFILES[id].baseCurrency,
    })),
  };
}

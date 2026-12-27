import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { today } from '../domain/dates.js';
import { AppError, bookClosed, notFound, validationError } from '../errors.js';
import { postDue } from '../services/recurring.js';
import { exportData } from '../services/data.js';
import { createEmptyStore, DEFAULT_SETTINGS } from './empty-store.js';
import {
  BOOKS_DIRECTORY,
  PERSONAL_BOOK_ID,
  listRecoveredBooks,
  repairRegistry,
  readRegistry,
  writeRegistry,
} from './book-registry.js';
import { assertBookMeta, readBookMeta, writeBookMeta } from './book-meta.js';
import {
  createDevicePreferences,
  pickPreferences,
} from './device-preferences.js';
import { generateSampleDataset, sampleCatalog } from './samples.js';
import { SAMPLE_IDS, validateStore } from './schema.js';
import {
  LEGACY_STORE_VERSION,
  migrateStore,
  STORE_VERSION,
} from './migrations.js';
import { openStore as openSqliteStore } from './sqlite-store.js';

const EXPORT_DIRECTORY = 'exports';
const SAMPLE_NAMES = Object.freeze({
  'young-professional': 'Young professional',
  family: 'Family',
  freelancer: 'Freelancer',
  'debt-payoff-investor': 'Debt payoff investor',
  'real-with-dollars': 'Real with dollars',
});

function stamp(now) {
  const value = now instanceof Date ? now : new Date(now);
  return value
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .replace(/\.\d{3}Z$/, '');
}

function bookDirectory(dataDir, id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) {
    throw notFound(`Book not found: ${id}.`);
  }
  return id === PERSONAL_BOOK_ID ? dataDir : join(dataDir, BOOKS_DIRECTORY, id);
}

function currenciesFor(data) {
  return [
    ...new Set([
      data.settings.currency,
      ...data.accounts.map((item) => item.currency),
    ]),
  ].sort();
}

function entryFrom(data, meta) {
  return { ...meta, currencies: currenciesFor(data) };
}

function enqueue(state, operation) {
  const result = state.queue.then(operation);
  state.queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function initializeStore(store) {
  if (Object.keys(store.data).length === 0 && store.schemaVersion === null) {
    await store.commitSchema(createEmptyStore(), STORE_VERSION, {
      backup: false,
    });
    return;
  }
  const version = store.schemaVersion ?? LEGACY_STORE_VERSION;
  try {
    if (!store.data.settings && version <= STORE_VERSION) {
      throw new Error('The store has no settings.');
    }
    if (store.schemaVersion === STORE_VERSION) return;
    const candidate = migrateStore(store.data, version);
    await store.commitSchema(candidate, STORE_VERSION);
  } catch (error) {
    if (error.code === 'BOOK_VERSION_UNSUPPORTED') throw error;
    throw new AppError(
      'BOOK_UPGRADE_FAILED',
      409,
      !store.data.settings
        ? 'This book cannot be opened without settings. Its data was left unchanged. Keep a copy of the book before attempting recovery.'
        : 'This book could not be opened safely. Its data was left unchanged. Check available disk space and backup permissions, then retry. Keep a copy of the book before attempting recovery.',
    );
  }
}

export function isOpeningError(error) {
  return [
    'BOOK_VERSION_UNSUPPORTED',
    'BOOK_UPGRADE_FAILED',
    'BOOK_OPEN_FAILED',
  ].includes(error?.code);
}

export function createBookManager({
  dataDir,
  now = () => new Date(),
  openStore = openSqliteStore,
  writeRegistry: writeRegistryFile = writeRegistry,
}) {
  if (typeof dataDir !== 'string' || dataDir.length === 0) {
    throw new TypeError('createBookManager requires a dataDir path.');
  }
  const devicePreferences = createDevicePreferences({ dataDir, now });
  const state = {
    queue: Promise.resolve(),
    active: null,
    activeId: null,
    entries: null,
    registry: null,
    shutdownPromise: null,
    openingError: null,
  };

  function requireActive() {
    if (!state.active) throw bookClosed();
    return state.active;
  }

  async function refreshActiveCurrencies(store, id) {
    if (!id || store !== state.active) return;
    const directory = bookDirectory(dataDir, id);
    const meta = await readBookMeta(directory);
    const currencies = currenciesFor(store.data);
    if (JSON.stringify(meta.currencies) !== JSON.stringify(currencies)) {
      await writeBookMeta(directory, { ...meta, currencies });
      state.entries = null;
    }
  }

  async function persistRegistry() {
    await writeRegistryFile(dataDir, state.registry);
  }

  async function refreshEntries() {
    const entries = await listRecoveredBooks({ dataDir, now });
    if (state.registry) state.registry = await readRegistry(dataDir);
    const currentData = state.active?.data;
    state.entries = entries.map((entry) =>
      entry.id === state.activeId && currentData
        ? entryFrom(currentData, entry)
        : entry,
    );
    return state.entries;
  }

  async function closeActive() {
    const previous = state.active;
    state.active = null;
    state.activeId = null;
    if (previous) await previous.close();
  }

  async function openInternal(id) {
    const entries = await refreshEntries();
    const meta = entries.find((item) => item.id === id);
    if (!meta) throw notFound(`Book not found: ${id}.`);

    // Keep the previous book usable if opening a different book fails.
    if (state.activeId === id) await closeActive();
    state.openingError = null;
    const directory = bookDirectory(dataDir, id);
    let store;
    try {
      try {
        store = await openStore({ dataDir: directory, now, bookId: id });
      } catch {
        throw new AppError(
          'BOOK_OPEN_FAILED',
          409,
          'This book could not be opened. Check the data directory permissions and available disk space, then retry. Keep a copy of the book before attempting recovery.',
        );
      }
      await initializeStore(store);
      const device = await devicePreferences.initialize(store.data.settings);
      if (store.data.settings) {
        await store.update((draft) => {
          Object.assign(draft.settings, device);
        });
      }
      await postDue({ store, now });
      const currentMeta = await readBookMeta(directory);
      const updatedMeta = {
        ...currentMeta,
        currencies: currenciesFor(store.data),
      };
      await writeBookMeta(directory, updatedMeta);
      await closeActive();
      state.active = store;
      state.activeId = id;
      state.registry.lastOpenedId = id;
      await persistRegistry();
      state.entries = null;
      return entryFrom(store.data, updatedMeta);
    } catch (error) {
      if (state.active === store) {
        state.active = null;
        state.activeId = null;
      }
      await store?.close();
      if (isOpeningError(error)) {
        state.openingError = { id, code: error.code, message: error.message };
      }
      throw error;
    }
  }

  const manager = {
    get data() {
      return requireActive().data;
    },
    get dbPath() {
      return requireActive().dbPath;
    },
    get backupDir() {
      return requireActive().backupDir;
    },
    get dataDir() {
      return requireActive().dataDir;
    },
    get active() {
      return state.active ? { id: state.activeId } : null;
    },
    get device() {
      return {
        get value() {
          return devicePreferences.value;
        },
        get: (fallback) => devicePreferences.get(fallback),
        update: (patch) =>
          enqueue(state, () =>
            devicePreferences.update({
              ...(devicePreferences.value ?? pickPreferences(DEFAULT_SETTINGS)),
              ...patch,
            }),
          ),
      };
    },
    update(mutator) {
      return enqueue(state, async () => {
        const store = requireActive();
        const id = state.activeId;
        const result = await store.update(mutator);
        await refreshActiveCurrencies(store, id);
        return result;
      });
    },
    replace(value) {
      return enqueue(state, async () => {
        const store = requireActive();
        const id = state.activeId;
        const result = await store.replace(value);
        await refreshActiveCurrencies(store, id);
        return result;
      });
    },
    withActive(operation) {
      return enqueue(state, () => operation(requireActive(), state.activeId));
    },
    restoreBackup(prepare, version) {
      return enqueue(state, async () => {
        const store = requireActive();
        const id = state.activeId;
        const result = await store.restoreBackup(
          () => prepare(store, id),
          version,
        );
        try {
          await refreshActiveCurrencies(store, id);
          return { result, metadataWarning: false };
        } catch {
          // The database has committed. Opening the book refreshes its metadata.
          state.entries = null;
          return { result, metadataWarning: true };
        }
      });
    },
    list() {
      return refreshEntries().then((books) => ({
        activeId: state.activeId,
        openingError: state.openingError,
        books: structuredClone(books),
        samples: sampleCatalog().map((sample) => ({
          ...sample,
          bookId: books.find((book) => book.sampleId === sample.id)?.id ?? null,
        })),
      }));
    },
    sampleCatalog() {
      return sampleCatalog();
    },
    open(id) {
      return enqueue(state, async () => {
        if (!state.registry) state.registry = await readRegistry(dataDir);
        return openInternal(id);
      });
    },
    closeBook() {
      return enqueue(state, async () => {
        const closed = Boolean(state.active);
        await closeActive();
        if (state.registry) {
          state.registry.lastOpenedId = null;
          await persistRegistry();
        }
        return { closed };
      });
    },
    create(options = {}) {
      return enqueue(state, async () => {
        if (!state.registry) state.registry = await readRegistry(dataDir);
        const source = options.source ?? { type: 'empty' };
        if (
          !source ||
          !['empty', 'sample'].includes(source.type) ||
          (source.type === 'sample' && !SAMPLE_IDS.includes(source.sampleId))
        ) {
          throw validationError('Book source is not valid.', [
            { field: 'source.sampleId', message: 'Unknown sample book.' },
          ]);
        }
        const id = randomUUID();
        const directory = join(dataDir, BOOKS_DIRECTORY, id);
        const settings = state.active?.data.settings;
        const device =
          devicePreferences.value ??
          (settings
            ? pickPreferences(settings)
            : await devicePreferences.get(pickPreferences(DEFAULT_SETTINGS)));
        const currency = options.currency ?? 'USD';
        let stateData;
        let sampleId = null;
        if (source.type === 'sample') {
          stateData = generateSampleDataset(source.sampleId, {
            today: today(now()),
          });
          sampleId = source.sampleId;
        } else {
          stateData = createEmptyStore();
          stateData.settings.currency = currency;
          stateData.settings.onboarded = true;
        }
        if (device) Object.assign(stateData.settings, device);
        stateData.settings.currency =
          source.type === 'empty' ? currency : stateData.settings.currency;
        validateStore(stateData);
        await mkdir(directory, { recursive: true });
        const store = await openStore({ dataDir: directory, now, bookId: id });
        let registryPersisted = false;
        try {
          await store.commitSchema(stateData, STORE_VERSION, { backup: false });
          const time = now();
          const meta = {
            id,
            name:
              options.name ?? (sampleId ? SAMPLE_NAMES[sampleId] : 'New book'),
            color: options.color ?? '#c99a2e',
            sampleId,
            createdAt: (time instanceof Date
              ? time
              : new Date(time)
            ).toISOString(),
            currencies: currenciesFor(stateData),
          };
          assertBookMeta(meta);
          await writeBookMeta(directory, meta);
          state.registry.order.push(id);
          await persistRegistry();
          registryPersisted = true;
          const entry = (await refreshEntries()).find((item) => item.id === id);
          await store.close();
          return entry;
        } catch (error) {
          state.registry.order = state.registry.order.filter(
            (bookId) => bookId !== id,
          );
          state.entries = null;
          const cleanupErrors = [];
          if (registryPersisted) {
            try {
              await persistRegistry();
            } catch (cleanupError) {
              cleanupErrors.push(cleanupError);
            }
          }
          try {
            await store.close();
          } catch (cleanupError) {
            cleanupErrors.push(cleanupError);
          }
          try {
            await rm(directory, { recursive: true, force: true });
          } catch (cleanupError) {
            cleanupErrors.push(cleanupError);
          }
          if (cleanupErrors.length > 0) {
            throw new AggregateError(
              [error, ...cleanupErrors],
              'Book creation failed and could not be fully cleaned up.',
            );
          }
          throw error;
        }
      });
    },
    updateEntry(id, patch = {}) {
      return enqueue(state, async () => {
        const directory = bookDirectory(dataDir, id);
        let meta;
        try {
          meta = await readBookMeta(directory);
        } catch {
          throw notFound(`Book not found: ${id}.`);
        }
        const next = { ...meta, ...patch };
        if (patch.sampleId === null) next.sampleId = null;
        assertBookMeta(next);
        await writeBookMeta(directory, next);
        state.entries = null;
        return id === state.activeId
          ? entryFrom(requireActive().data, next)
          : next;
      });
    },
    remove(id) {
      return enqueue(state, async () => {
        if (id === PERSONAL_BOOK_ID || id === state.activeId) {
          throw new AppError('IN_USE', 409, 'This book cannot be deleted.');
        }
        const directory = bookDirectory(dataDir, id);
        let meta;
        try {
          meta = await readBookMeta(directory);
        } catch {
          throw notFound(`Book not found: ${id}.`);
        }
        const temporaryStore = await openStore({
          dataDir: directory,
          now,
          bookId: id,
        });
        try {
          await initializeStore(temporaryStore);
          const exportsDir = resolve(dataDir, EXPORT_DIRECTORY);
          const exportFile = resolve(
            exportsDir,
            `book-${meta.id}-${stamp(now())}.json`,
          );
          if (dirname(exportFile) !== exportsDir) {
            throw new Error(
              'Book export path is outside the export directory.',
            );
          }
          await mkdir(exportsDir, { recursive: true });
          await writeFile(
            exportFile,
            `${JSON.stringify(exportData({ store: temporaryStore, now }), null, 2)}\n`,
            { flag: 'wx' },
          );
        } finally {
          await temporaryStore.close();
        }
        const stagedDirectory = join(
          dataDir,
          `.${BOOKS_DIRECTORY}-${id}-${randomUUID()}`,
        );
        await rename(directory, stagedDirectory);
        const previousOrder = state.registry.order;
        const previousLastOpenedId = state.registry.lastOpenedId;
        state.registry.order = state.registry.order.filter(
          (bookId) => bookId !== id,
        );
        if (state.registry.lastOpenedId === id) {
          state.registry.lastOpenedId = null;
        }
        try {
          await persistRegistry();
        } catch (error) {
          state.registry.order = previousOrder;
          state.registry.lastOpenedId = previousLastOpenedId;
          try {
            await rename(stagedDirectory, directory);
          } catch (restoreError) {
            throw new AggregateError(
              [error, restoreError],
              'Book deletion could not be committed or restored.',
            );
          }
          throw error;
        }
        await rm(stagedDirectory, { recursive: true, force: true });
        state.entries = null;
        return { removed: id };
      });
    },
    shutdown() {
      if (!state.shutdownPromise) {
        state.shutdownPromise = enqueue(state, closeActive);
      }
      return state.shutdownPromise;
    },
    async initialize() {
      await repairRegistry({ dataDir, now });
      state.registry = await readRegistry(dataDir);
      state.entries = await refreshEntries();
      if (
        state.registry.lastOpenedId &&
        state.registry.order.includes(state.registry.lastOpenedId)
      ) {
        try {
          return await manager.open(state.registry.lastOpenedId);
        } catch (error) {
          if (!isOpeningError(error)) throw error;
        }
      }
      return null;
    },
  };

  return manager;
}

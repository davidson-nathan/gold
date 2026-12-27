import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { seedBusinessExample } from '../services/business/commands.js';
import { readStoredRows } from './business-sqlite.js';
import { createBusiness } from '../domain/business/templates.js';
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
  return {
    ...meta,
    bookType: data.settings.bookType ?? 'personal',
    currencies: currenciesFor(data),
  };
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

  async function deletedDirectory(item) {
    if (item.id === PERSONAL_BOOK_ID || state.registry.order.includes(item.id))
      throw new AppError(
        'UNDO_CONFLICT',
        409,
        'This book cannot be removed or restored.',
      );
    const directory = bookDirectory(dataDir, item.id);
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new AppError(
        'UNDO_CONFLICT',
        409,
        'The deleted book directory is unavailable.',
      );
    const marker = JSON.parse(
      await readFile(join(directory, 'book-deleted.json'), 'utf8'),
    );
    if (marker.id !== item.id || marker.token !== item.token)
      throw new AppError(
        'UNDO_CONFLICT',
        409,
        'The deleted book identity has changed.',
      );
    return directory;
  }

  // Capture the book at submission time. A queued switch must never redirect
  // a mutation intended for the previously displayed book.
  function forActive(operation) {
    const id = state.activeId;
    return enqueue(state, () => {
      if (!id || id !== state.activeId)
        throw bookClosed(
          'The active book changed. Retry in the intended book.',
        );
      return operation(requireActive(), id);
    });
  }

  async function refreshActiveCurrencies(store, id) {
    if (!id || store !== state.active) return;
    const directory = bookDirectory(dataDir, id);
    const meta = await readBookMeta(directory);
    const currencies = currenciesFor(store.data);
    if (
      JSON.stringify(meta.currencies) !== JSON.stringify(currencies) ||
      meta.bookType !== (store.data.settings.bookType ?? 'personal')
    ) {
      await writeBookMeta(directory, {
        ...meta,
        currencies,
        bookType: store.data.settings.bookType ?? 'personal',
      });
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
        bookType: store.data.settings.bookType ?? 'personal',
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
      return forActive(async (store, id) => {
        const result = await store.update(mutator);
        try {
          await refreshActiveCurrencies(store, id);
        } catch {
          state.entries = null;
        }
        return result;
      });
    },
    replace(value, options) {
      return forActive(async (store, id) => {
        const result = await store.replace(value, options);
        try {
          await refreshActiveCurrencies(store, id);
        } catch {
          state.entries = null;
        }
        return result;
      });
    },
    updateRecoverable(type, id, mutate) {
      return forActive((store) => store.updateRecoverable(type, id, mutate));
    },
    listRecovery() {
      return forActive((store) => store.listRecovery());
    },
    restoreDeletion(token, restore) {
      return forActive(async (store, id) => {
        const result = await store.restoreDeletion(token, restore);
        try {
          await refreshActiveCurrencies(store, id);
        } catch {
          state.entries = null;
        }
        return result;
      });
    },
    forgetRecovery(token) {
      return forActive((store) => store.forgetRecovery(token));
    },
    withActive(operation) {
      return forActive(operation);
    },
    restoreBackup(prepare, version) {
      return forActive(async (store, id) => {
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
      return enqueue(state, async () => {
        const books = await refreshEntries();
        return {
          activeId: state.activeId,
          openingError: state.openingError,
          books: structuredClone(books),
          samples: sampleCatalog().map((sample) => ({
            ...sample,
            bookId:
              books.find((book) => book.sampleId === sample.id)?.id ?? null,
          })),
        };
      });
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
        if (options.bookType === 'business' && source.type !== 'empty') {
          throw validationError('Business books must start empty.');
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
          if (options.bookType === 'business') {
            stateData.settings.bookType = 'business';
            stateData.business = createBusiness({
              name: options.name ?? 'Business',
              templateId: options.templateId,
              financialYearStart: options.financialYearStart,
              openingDate: options.openingDate ?? today(now()),
            });
          }
        }
        if (device) Object.assign(stateData.settings, device);
        stateData.settings.currency =
          source.type === 'empty' ? currency : stateData.settings.currency;
        if (options.bookType === 'business' && options.example)
          await seedBusinessExample(stateData, now);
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
            bookType: stateData.settings.bookType ?? 'personal',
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
        if (!state.registry) state.registry = await readRegistry(dataDir);
        if (id === PERSONAL_BOOK_ID || id === state.activeId) {
          throw new AppError('IN_USE', 409, 'This book cannot be deleted.');
        }
        if (!state.registry.order.includes(id))
          throw notFound(`Book not found: ${id}.`);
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
          await mkdir(exportsDir, { recursive: true });
          const stem = `book-${meta.id}-${stamp(now())}`;
          const content = `${JSON.stringify(exportData({ store: temporaryStore, now }), null, 2)}\n`;
          for (let suffix = 0; ; suffix += 1) {
            const exportFile = resolve(
              exportsDir,
              `${stem}${suffix ? `-${suffix}` : ''}.json`,
            );
            if (dirname(exportFile) !== exportsDir)
              throw new Error(
                'Book export path is outside the export directory.',
              );
            try {
              await writeFile(exportFile, content, { flag: 'wx' });
              break;
            } catch (error) {
              if (error.code !== 'EEXIST') throw error;
            }
          }
        } finally {
          await temporaryStore.close();
        }
        const deletedAt = new Date(now()).toISOString();
        const recovery = {
          token: randomUUID(),
          id,
          name: meta.name,
          deletedAt,
          expiresAt: new Date(
            Date.parse(deletedAt) + 30 * 86400000,
          ).toISOString(),
        };
        const marker = join(directory, 'book-deleted.json');
        await writeFile(marker, JSON.stringify(recovery), { flag: 'wx' });
        const previous = structuredClone(state.registry);
        state.registry.order = state.registry.order.filter(
          (bookId) => bookId !== id,
        );
        if (state.registry.lastOpenedId === id)
          state.registry.lastOpenedId = null;
        state.registry.deleted = [...(state.registry.deleted ?? []), recovery];
        try {
          await persistRegistry();
        } catch (error) {
          state.registry = previous;
          await unlink(marker);
          throw error;
        }
        state.entries = null;
        return {
          removed: id,
          token: recovery.token,
          expiresAt: recovery.expiresAt,
        };
      });
    },
    listDeletedBooks() {
      return enqueue(state, async () => {
        if (!state.registry) state.registry = await readRegistry(dataDir);
        return (state.registry.deleted ?? []).map((item) => ({
          ...item,
          expired: Date.parse(item.expiresAt) <= new Date(now()).getTime(),
        }));
      });
    },
    restoreBook(token) {
      return enqueue(state, async () => {
        if (!state.registry) state.registry = await readRegistry(dataDir);
        const item = (state.registry.deleted ?? []).find(
          (entry) => entry.token === token,
        );
        if (!item) throw notFound('Deleted book recovery was not found.');
        if (Date.parse(item.expiresAt) <= new Date(now()).getTime())
          throw new AppError(
            'UNDO_EXPIRED',
            409,
            'The book recovery period has expired.',
          );
        if (state.registry.order.includes(item.id))
          throw new AppError(
            'UNDO_CONFLICT',
            409,
            'A book with this identifier already exists.',
          );
        const directory = await deletedDirectory(item);
        const meta = await readBookMeta(directory);
        if (meta.id !== item.id)
          throw new AppError(
            'UNDO_CONFLICT',
            409,
            'Book identity does not match.',
          );
        const database = new DatabaseSync(join(directory, 'gold.db'), {
          readOnly: true,
        });
        try {
          if (
            database
              .prepare('PRAGMA integrity_check')
              .all()
              .some((row) => row.integrity_check !== 'ok')
          )
            throw new Error('Book integrity check failed.');
          const version =
            database
              .prepare('SELECT version FROM store_metadata WHERE id = 1')
              .get()?.version ?? LEGACY_STORE_VERSION;
          const data = readStoredRows(database);
          migrateStore(data, version);
        } finally {
          database.close();
        }
        const previous = structuredClone(state.registry);
        state.registry.order.push(item.id);
        state.registry.deleted = state.registry.deleted.filter(
          (entry) => entry.token !== token,
        );
        try {
          await persistRegistry();
        } catch (error) {
          state.registry = previous;
          throw error;
        }
        // The registry is authoritative if the process stops before marker cleanup.
        try {
          await unlink(join(directory, 'book-deleted.json'));
        } catch {
          /* repaired on startup */
        }
        state.entries = null;
        return { restored: item.id };
      });
    },
    forgetBook(token, confirm) {
      return enqueue(state, async () => {
        if (confirm !== true)
          throw new AppError(
            'VALIDATION_ERROR',
            400,
            'Confirm permanent deletion.',
          );
        if (!state.registry) state.registry = await readRegistry(dataDir);
        const item = (state.registry.deleted ?? []).find(
          (entry) => entry.token === token,
        );
        if (!item) throw notFound('Deleted book recovery was not found.');
        const directory = await deletedDirectory(item);
        const staged = join(dataDir, `.purge-book-${item.token}`);
        await rename(directory, staged);
        const previous = structuredClone(state.registry);
        state.registry.deleted = state.registry.deleted.filter(
          (entry) => entry.token !== token,
        );
        try {
          await persistRegistry();
        } catch (error) {
          state.registry = previous;
          await rename(staged, directory);
          throw error;
        }
        await rm(staged, { recursive: true, force: true });
        return { removed: item.id };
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

import {
  access,
  copyFile,
  mkdir,
  readdir,
  rename,
  stat,
  unlink,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../errors.js';
import {
  BUSINESS_TABLE_SQL,
  clearBusinessRows,
  readStoredRows,
  writeBusinessRows,
} from './business-sqlite.js';

const STORE_FILE = 'gold.db';
const BACKUP_DIRECTORY = 'backups';
const DAILY_BACKUP_LIMIT = 14;
const MINIMUM_DATABASE_BYTES = 512;

const CREATE_TABLE_SQL = [
  'CREATE TABLE IF NOT EXISTS store_entries(',
  'key TEXT PRIMARY KEY, value TEXT NOT NULL)',
].join('');
const CREATE_METADATA_SQL =
  'CREATE TABLE IF NOT EXISTS store_metadata (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL)';
const CREATE_RECOVERY_SQL =
  'CREATE TABLE IF NOT EXISTS deletion_recovery (token TEXT PRIMARY KEY, expires_at TEXT NOT NULL, record TEXT NOT NULL)';
const RECOVERY_MS = 30 * 24 * 60 * 60 * 1000;

const UPSERT_SQL = [
  'INSERT INTO store_entries(key, value) VALUES (?, ?)',
  'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
].join(' ');

const DAILY_BACKUP_PATTERN = /^gold-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.db$/;

function defaultOpenDatabase(file) {
  return new DatabaseSync(file);
}

function closeQuietly(database) {
  if (!database) {
    return;
  }
  try {
    database.close();
  } catch {
    // The recovery path reports the original failure; a close error adds nothing.
  }
}

function corruptionError(message) {
  const error = new Error(message);
  error.code = 'SQLITE_CORRUPT';
  return error;
}

function isCorruptionError(error) {
  if (!error) {
    return false;
  }
  if (error.code === 'SQLITE_CORRUPT') {
    return true;
  }
  if (error.errcode === 11 || error.errcode === 26) {
    return true;
  }
  const message = `${error.message ?? ''}`.toLowerCase();
  return message.includes('not a database') || message.includes('malformed');
}

async function statOrNull(file) {
  try {
    return await stat(file);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function pathExists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

function pad(value, size = 2) {
  return String(value).padStart(size, '0');
}

function toDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError('now() must return a valid date.');
  }
  return date;
}

function localDay(date) {
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  return `${date.getFullYear()}-${month}-${day}`;
}

function localStamp(date) {
  const day = localDay(date).replaceAll('-', '');
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(
    date.getSeconds(),
  )}`;
  return `${day}-${time}`;
}

function quoteSqlPath(file) {
  return `'${file.replaceAll("'", "''")}'`;
}

async function uniquePath(directory, fileName) {
  const extensionIndex = fileName.lastIndexOf('.');
  const stem =
    extensionIndex === -1 ? fileName : fileName.slice(0, extensionIndex);
  const extension = extensionIndex === -1 ? '' : fileName.slice(extensionIndex);
  let candidate = join(directory, fileName);
  let counter = 0;
  while (await pathExists(candidate)) {
    counter += 1;
    candidate = join(directory, `${stem}-${counter}${extension}`);
  }
  return candidate;
}

async function removeSidecars(dbPath) {
  for (const suffix of ['-wal', '-shm']) {
    try {
      await unlink(`${dbPath}${suffix}`);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }
}

async function listDailyBackups(backupDir) {
  let names;
  try {
    names = await readdir(backupDir);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  const backups = [];
  for (const name of names) {
    const match = DAILY_BACKUP_PATTERN.exec(name);
    if (!match) {
      continue;
    }
    backups.push({
      name,
      file: join(backupDir, name),
      day: match[1],
      suffix: Number(match[2] ?? 0),
    });
  }

  backups.sort((left, right) => {
    if (left.day !== right.day) {
      return left.day < right.day ? 1 : -1;
    }
    return right.suffix - left.suffix;
  });
  return backups;
}

async function pruneDailyBackups(backupDir) {
  const backups = await listDailyBackups(backupDir);
  for (const backup of backups.slice(DAILY_BACKUP_LIMIT)) {
    try {
      await unlink(backup.file);
    } catch {
      // Retention is best effort: a file that cannot be removed must not
      // block a write that is otherwise valid.
    }
  }
}

function readRows(database) {
  try {
    return readStoredRows(database);
  } catch {
    throw corruptionError('The database contains invalid stored records.');
  }
}

function assertHealthy(database) {
  const rows = database.prepare('PRAGMA quick_check').all();
  const ok = rows.length > 0 && rows.every((row) => row.quick_check === 'ok');
  if (!ok) {
    throw corruptionError('The database failed the integrity check.');
  }
}

function initializeDatabase(database) {
  database.exec('PRAGMA journal_mode=WAL');
  database.exec('PRAGMA synchronous=FULL');
  database.exec(CREATE_TABLE_SQL);
  database.exec(CREATE_METADATA_SQL);
  database.exec(CREATE_RECOVERY_SQL);
  database.exec(BUSINESS_TABLE_SQL);
  assertHealthy(database);
  return readRows(database);
}

async function recoverDatabase({ dbPath, backupDir, now }) {
  await mkdir(backupDir, { recursive: true });
  const backups = await listDailyBackups(backupDir);
  const source = backups.length > 0 ? backups[0] : null;
  const stamp = localStamp(toDate(now()));
  const target = await uniquePath(backupDir, `corrupt-${stamp}.db`);

  await removeSidecars(dbPath);
  try {
    await rename(dbPath, target);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }

  if (source) {
    await copyFile(source.file, dbPath);
    return 'backup';
  }
  return 'reset';
}

function collectWrites(previous, next) {
  const changed = [];
  const removed = [];

  for (const key of Object.keys(next)) {
    const serialized = JSON.stringify(next[key]);
    if (
      serialized === undefined ||
      !isDeepStrictEqual(JSON.parse(serialized), next[key])
    )
      throw new TypeError(
        `The stored value for "${key}" must be JSON serializable.`,
      );
    if (
      !Object.prototype.hasOwnProperty.call(previous, key) ||
      JSON.stringify(previous[key]) !== serialized
    ) {
      changed.push([key, serialized]);
    }
  }

  for (const key of Object.keys(previous)) {
    if (!Object.prototype.hasOwnProperty.call(next, key)) {
      removed.push(key);
    }
  }

  return { changed, removed };
}

export async function openStore(options = {}) {
  const {
    dataDir,
    openDatabase = defaultOpenDatabase,
    now = () => new Date(),
    bookId = null,
  } = options;

  if (typeof dataDir !== 'string' || dataDir.length === 0) {
    throw new TypeError('openStore requires a dataDir path.');
  }
  if (
    options.createEmpty !== undefined &&
    typeof options.createEmpty !== 'boolean'
  ) {
    throw new TypeError('createEmpty must be a boolean.');
  }
  if (typeof openDatabase !== 'function') {
    throw new TypeError('openDatabase must be a function.');
  }
  if (typeof now !== 'function') {
    throw new TypeError('now must be a function.');
  }

  // A missing or zero-byte database always initializes an empty schema, so
  // createEmpty records the caller's expectation without clearing stored rows.
  await mkdir(dataDir, { recursive: true });
  const dbPath = join(dataDir, STORE_FILE);
  const backupDir = join(dataDir, BACKUP_DIRECTORY);
  const known = await statOrNull(dbPath);

  let recovered = null;
  let database = null;
  let data;

  try {
    if (known && known.size > 0 && known.size < MINIMUM_DATABASE_BYTES) {
      throw corruptionError('The database file is truncated.');
    }
    database = openDatabase(dbPath);
    data = initializeDatabase(database);
  } catch (error) {
    closeQuietly(database);
    const recoverable =
      known !== null && known.size > 0 && isCorruptionError(error);
    if (!recoverable) {
      throw error;
    }
    recovered = await recoverDatabase({ dbPath, backupDir, now });
    database = openDatabase(dbPath);
    try {
      data = initializeDatabase(database);
    } catch (recoveryError) {
      closeQuietly(database);
      throw recoveryError;
    }
  }

  let queue = Promise.resolve();
  let closed = false;
  let closePromise = null;
  let statements = null;
  const versionRow = database
    .prepare('SELECT version FROM store_metadata WHERE id = 1')
    .get();
  let schemaVersion = versionRow?.version ?? null;

  function statementsFor() {
    if (!statements) {
      statements = {
        upsert: database.prepare(UPSERT_SQL),
        remove: database.prepare('DELETE FROM store_entries WHERE key = ?'),
        clear: database.prepare('DELETE FROM store_entries'),
        first: database.prepare(
          'SELECT 1 AS present FROM store_entries LIMIT 1',
        ),
      };
    }
    return statements;
  }

  function hasRows() {
    return Boolean(statementsFor().first.get());
  }

  function transaction(work) {
    database.exec('BEGIN IMMEDIATE');
    try {
      work();
      database.exec('COMMIT');
    } catch (error) {
      try {
        database.exec('ROLLBACK');
      } catch {
        // The original failure is reported; the handle still owns the state.
      }
      throw error;
    }
  }

  function enqueue(work) {
    if (closed) {
      return Promise.reject(new Error('The store is closed.'));
    }
    const result = queue.then(work);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function writeDailyBackup() {
    try {
      await ensureDailyBackup();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        'BACKUP_WRITE_FAILED',
        409,
        'The daily backup could not be written. Check disk space and backup permissions. The active book was left unchanged.',
      );
    }
  }

  async function ensureDailyBackup() {
    if (!hasRows()) {
      return;
    }
    const day = localDay(toDate(now()));
    const existing = await listDailyBackups(backupDir);
    if (!existing.some((backup) => backup.day === day)) {
      await mkdir(backupDir, { recursive: true });
      const target = await uniquePath(backupDir, `gold-${day}.db`);
      writeSnapshotFile(target);
    }
    await pruneDailyBackups(backupDir);
  }

  async function writeSnapshot(operation) {
    try {
      await mkdir(backupDir, { recursive: true });
      const stamp = localStamp(toDate(now()));
      const target = await uniquePath(
        backupDir,
        `pre-${operation}-${stamp}.db`,
      );
      writeSnapshotFile(target);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        'BACKUP_WRITE_FAILED',
        409,
        `The ${operation} recovery backup could not be written. Check disk space and backup permissions. The active book was left unchanged.`,
      );
    }
  }

  function writeSnapshotFile(target) {
    database.exec(`VACUUM INTO ${quoteSqlPath(target)}`);
    if (!bookId) return;
    const snapshot = new DatabaseSync(target);
    try {
      snapshot.exec(
        'CREATE TABLE IF NOT EXISTS backup_identity (id INTEGER PRIMARY KEY CHECK (id = 1), book_id TEXT NOT NULL)',
      );
      snapshot
        .prepare(
          'INSERT OR REPLACE INTO backup_identity(id, book_id) VALUES (1, ?)',
        )
        .run(bookId);
    } finally {
      snapshot.close();
    }
  }

  function replaceRows(next, entries, version = null, clearRecovery = false) {
    const current = statementsFor();
    transaction(() => {
      current.clear.run();
      clearBusinessRows(database);
      for (const [key, value] of entries) {
        if (key === 'business') writeBusinessRows(database, next.business);
        else current.upsert.run(key, value);
      }
      if (clearRecovery) database.exec('DELETE FROM deletion_recovery');
      if (version !== null) {
        database
          .prepare(
            'INSERT INTO store_metadata(id, version) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET version = excluded.version',
          )
          .run(version);
      }
    });
    store.data = next;
    if (version !== null) schemaVersion = version;
    return store.data;
  }

  function serializeState(state) {
    if (state === null || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('replace requires a state object.');
    }
    const next = structuredClone(state);
    const entries = Object.entries(next).map(([key, value]) => {
      const serialized = JSON.stringify(value);
      if (
        serialized === undefined ||
        !isDeepStrictEqual(JSON.parse(serialized), value)
      ) {
        throw new TypeError(
          `The top-level value for "${key}" is not serializable.`,
        );
      }
      return [key, serialized];
    });
    return { next, entries };
  }

  function commitUpdate(draft, writes, { recovery, consume } = {}) {
    const current = statementsFor();
    transaction(() => {
      for (const [key, value] of writes.changed) {
        if (key === 'business')
          writeBusinessRows(database, draft.business, store.data.business);
        else current.upsert.run(key, value);
      }
      for (const key of writes.removed) {
        current.remove.run(key);
        if (key === 'business') clearBusinessRows(database);
      }
      if (recovery) {
        database
          .prepare('DELETE FROM deletion_recovery WHERE expires_at <= ?')
          .run(recovery.createdAt);
        database
          .prepare(
            'INSERT INTO deletion_recovery(token, expires_at, record) VALUES (?, ?, ?)',
          )
          .run(recovery.token, recovery.expiresAt, JSON.stringify(recovery));
      }
      if (consume)
        database
          .prepare('DELETE FROM deletion_recovery WHERE token = ?')
          .run(consume);
    });
    store.data = draft;
    return draft;
  }

  function recoveryRecord(token) {
    const row = database
      .prepare(
        'SELECT record, expires_at FROM deletion_recovery WHERE token = ?',
      )
      .get(token);
    if (!row)
      throw new AppError(
        'UNDO_NOT_FOUND',
        404,
        'This recovery item is no longer available.',
      );
    if (row.expires_at <= toDate(now()).toISOString()) {
      throw new AppError(
        'UNDO_EXPIRED',
        409,
        'The recovery period has expired.',
      );
    }
    return JSON.parse(row.record);
  }

  const store = {
    data,
    recovered,
    dataDir,
    dbPath,
    backupDir,
    get schemaVersion() {
      return schemaVersion;
    },
    // The candidate and its version are committed in the same transaction.
    // VACUUM INTO includes committed WAL data in the recovery snapshot.
    commitSchema(state, version, { backup = true } = {}) {
      return enqueue(async () => {
        if (!Number.isSafeInteger(version) || version < 1) {
          throw new TypeError('Expected a positive schema version.');
        }
        const { next, entries } = serializeState(state);
        if (backup) await writeSnapshot('upgrade');
        return replaceRows(next, entries, version);
      });
    },
    update(mutator) {
      return enqueue(async () => {
        if (typeof mutator !== 'function') {
          throw new TypeError('update requires a mutator function.');
        }
        const previous = store.data;
        const draft = structuredClone(previous);
        await mutator(draft);
        const writes = collectWrites(previous, draft);
        if (writes.changed.length === 0 && writes.removed.length === 0) {
          return store.data;
        }

        await writeDailyBackup();

        const current = statementsFor();
        transaction(() => {
          for (const [key, value] of writes.changed) {
            if (key === 'business')
              writeBusinessRows(database, draft.business, previous.business);
            else current.upsert.run(key, value);
          }
          for (const key of writes.removed) {
            current.remove.run(key);
            if (key === 'business') clearBusinessRows(database);
          }
        });
        store.data = draft;
        return store.data;
      });
    },
    replace(state, { operation = 'import', validate, version = null } = {}) {
      return enqueue(async () => {
        const candidate =
          typeof state === 'function'
            ? await state(structuredClone(store.data))
            : state;
        const { next, entries } = serializeState(candidate);
        if (validate) validate(next);
        if (version !== null && (!Number.isSafeInteger(version) || version < 1))
          throw new TypeError('Expected a positive schema version.');
        if (hasRows()) {
          await writeSnapshot(operation);
        }
        try {
          return replaceRows(next, entries, version, true);
        } catch {
          throw new AppError(
            'REPLACEMENT_FAILED',
            409,
            `The ${operation} could not be committed. The active book was left unchanged. Check disk space and retry using the recovery backup if needed.`,
          );
        }
      });
    },
    updateRecoverable(type, entityId, mutate) {
      return enqueue(async () => {
        const draft = structuredClone(store.data);
        const payload = await mutate(draft);
        const createdAt = toDate(now());
        const recovery = {
          token: randomUUID(),
          type,
          entityId,
          payload,
          createdAt: createdAt.toISOString(),
          expiresAt: new Date(createdAt.getTime() + RECOVERY_MS).toISOString(),
        };
        const writes = collectWrites(store.data, draft);
        await writeDailyBackup();
        commitUpdate(draft, writes, { recovery });
        return { token: recovery.token, expiresAt: recovery.expiresAt };
      });
    },
    listRecovery() {
      return enqueue(() =>
        database
          .prepare(
            'SELECT record FROM deletion_recovery WHERE expires_at > ? ORDER BY expires_at DESC',
          )
          .all(toDate(now()).toISOString())
          .map(({ record }) => {
            const { token, type, entityId, createdAt, expiresAt, payload } =
              JSON.parse(record);
            const label = payload[type]?.name ?? payload[type]?.payee ?? type;
            return { token, type, entityId, createdAt, expiresAt, label };
          }),
      );
    },
    restoreDeletion(token, restore) {
      return enqueue(async () => {
        const record = recoveryRecord(token);
        const draft = structuredClone(store.data);
        await restore(draft, record);
        const writes = collectWrites(store.data, draft);
        await writeDailyBackup();
        return commitUpdate(draft, writes, { consume: token });
      });
    },
    forgetRecovery(token) {
      return enqueue(() => {
        const result = database
          .prepare('DELETE FROM deletion_recovery WHERE token = ?')
          .run(token);
        if (!result.changes)
          throw new AppError(
            'UNDO_NOT_FOUND',
            404,
            'This recovery item is no longer available.',
          );
      });
    },
    restoreBackup(prepare, version) {
      return enqueue(async () => {
        if (!Number.isSafeInteger(version) || version < 1)
          throw new TypeError('Expected a positive schema version.');
        // Verification and serialization finish before the recovery copy is made.
        const { next, entries } = serializeState(await prepare());
        try {
          await writeSnapshot('restore');
        } catch {
          throw new AppError(
            'BACKUP_WRITE_FAILED',
            409,
            'The recovery backup could not be written. Check disk space and backup permissions. The active book was left unchanged.',
          );
        }
        return replaceRows(next, entries, version, true);
      });
    },
    close() {
      if (closePromise) {
        return closePromise;
      }
      closed = true;
      closePromise = (async () => {
        await queue;
        let checkpointed = false;
        try {
          const result = database
            .prepare('PRAGMA wal_checkpoint(TRUNCATE)')
            .get();
          checkpointed = result !== undefined && result.busy === 0;
        } catch {
          checkpointed = false;
        }
        let handleClosed = false;
        try {
          database.close();
          handleClosed = true;
        } catch {
          // The handle is released even when SQLite reports a close error.
        }
        if (checkpointed && handleClosed) {
          // The checkpoint already moved the WAL into gold.db; a sidecar that
          // cannot be removed must not fail shutdown.
          try {
            await removeSidecars(dbPath);
          } catch {
            // The committed database file is complete without the sidecars.
          }
        }
      })();
      return closePromise;
    },
  };

  return store;
}

import { createHmac, randomBytes } from 'node:crypto';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError, notFound } from '../errors.js';
import {
  LEGACY_STORE_VERSION,
  migrateStore,
  STORE_VERSION,
} from '../store/migrations.js';
import { collectionCounts } from './data.js';

// IDs are valid for this server process and bind the file to its book and
// current filesystem identity. The API never accepts a path.
const secret = randomBytes(32);
const DAILY = /^gold-\d{4}-\d{2}-\d{2}(?:-\d+)?\.db$/;
const RECOVERY =
  /^(?:pre-(?:import|upgrade|restore|reset|demo)-\d{8}-\d{6}|corrupt-\d{8}-\d{6})(?:-\d+)?\.db$/;

function backupError(message) {
  return new AppError('BACKUP_INVALID', 422, message);
}

function identity(bookId, name, info) {
  return createHmac('sha256', secret)
    .update(
      JSON.stringify([
        bookId,
        name,
        info.dev,
        info.ino,
        info.size,
        info.mtimeMs,
        info.ctimeMs,
      ]),
    )
    .digest('base64url');
}

async function inventory(store, bookId) {
  const directory = store.backupDir;
  let names;
  try {
    const root = await realpath(store.dataDir);
    const resolved = await realpath(directory);
    const directoryInfo = await lstat(directory);
    if (
      !directoryInfo.isDirectory() ||
      dirname(resolved) !== root ||
      basename(resolved) !== 'backups'
    ) {
      throw backupError('The backup directory is not a safe book directory.');
    }
    names = await readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const entries = [];
  for (const name of names) {
    if (!DAILY.test(name) && !RECOVERY.test(name)) continue;
    const file = join(directory, name);
    let info;
    try {
      info = await lstat(file);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink()) continue;
    entries.push({
      file,
      id: identity(bookId, name, info),
      name,
      date: info.mtime.toISOString(),
      type: DAILY.test(name)
        ? 'daily'
        : name.startsWith('pre-import-')
          ? 'pre-import'
          : 'recovery',
      size: info.size,
    });
  }
  return entries.sort(
    (a, b) => b.date.localeCompare(a.date) || b.name.localeCompare(a.name),
  );
}

async function resolveBackup(store, bookId, id) {
  const entry = (await inventory(store, bookId)).find((item) => item.id === id);
  if (!entry)
    throw notFound(
      'This backup is no longer available for the active book. Refresh the list.',
    );
  return entry;
}

function readBackup(file, bookId) {
  let database;
  try {
    database = new DatabaseSync(file, { readOnly: true });
    database.exec('PRAGMA trusted_schema = OFF');
    const integrity = database.prepare('PRAGMA integrity_check').all();
    if (
      !integrity.length ||
      integrity.some((row) => row.integrity_check !== 'ok')
    ) {
      throw backupError('The backup failed the SQLite integrity check.');
    }
    const hasIdentity = database
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'backup_identity'",
      )
      .get();
    if (!hasIdentity) {
      throw backupError(
        'This older backup has no book identity and cannot be safely restored here.',
      );
    }
    const owner = database
      .prepare('SELECT book_id FROM backup_identity WHERE id = 1')
      .get();
    if (owner?.book_id !== bookId)
      throw backupError('This backup belongs to a different book.');
    const hasVersion = database
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'store_metadata'",
      )
      .get();
    const version = hasVersion
      ? (database
          .prepare('SELECT version FROM store_metadata WHERE id = 1')
          .get()?.version ?? LEGACY_STORE_VERSION)
      : LEGACY_STORE_VERSION;
    const rows = database.prepare('SELECT key, value FROM store_entries').all();
    const data = Object.fromEntries(
      rows.map(({ key, value }) => {
        if (typeof key !== 'string' || typeof value !== 'string')
          throw backupError('The backup contains an invalid entry.');
        return [key, JSON.parse(value)];
      }),
    );
    return migrateStore(data, version);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw backupError('The backup is corrupt or its stored data is invalid.');
  } finally {
    database?.close();
  }
}

async function verifiedData(store, bookId, id) {
  const entry = await resolveBackup(store, bookId, id);
  const data = readBackup(entry.file, bookId);
  // Detect changes during verification before accepting the candidate.
  await resolveBackup(store, bookId, id);
  return data;
}

/** Lists only recognized regular backup files belonging to the active directory. */
export function listBackups({ store }) {
  return store.withActive(async (active, bookId) => ({
    backups: (await inventory(active, bookId)).map(
      ({ id, name, date, type, size }) => ({
        id,
        name,
        date,
        type,
        size,
        status: 'unverified',
      }),
    ),
  }));
}

/** Checks a backup without changing the live database. */
export function verifyBackup({ store }, id) {
  return store.withActive(async (active, bookId) => ({
    status: 'verified',
    counts: collectionCounts(await verifiedData(active, bookId, id)),
  }));
}

/** Revalidates inside the store queue and preserves a recovery snapshot first. */
export async function restoreBackup({ store }, id, body) {
  if (body?.confirm !== true)
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      'Confirm that restoration replaces the active book.',
    );
  try {
    const { result, metadataWarning } = await store.restoreBackup(
      (active, bookId) => verifiedData(active, bookId, id),
      STORE_VERSION,
    );
    return { counts: collectionCounts(result), metadataWarning };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      'RESTORE_FAILED',
      409,
      'Restoration could not complete. The active book was left unchanged. Check disk space and retry.',
    );
  }
}

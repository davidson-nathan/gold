import {
  access,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import {
  BOOK_META_CORRUPT_PATTERN,
  BOOK_META_FILE,
  createRecoveredBookMeta,
  readBookMeta,
  writeBookMeta,
} from './book-meta.js';

export const BOOK_REGISTRY_FILE = 'books.json';
export const BOOK_REGISTRY_TEMP_FILE = `${BOOK_REGISTRY_FILE}.tmp`;
export const PERSONAL_BOOK_ID = 'personal';
export const BOOKS_DIRECTORY = 'books';

const DB_FILE = 'gold.db';
const REGISTRY_CORRUPT_PATTERN = /^books\.corrupt-\d{8}-\d{6}\.json$/;
const PURGE_PATTERN =
  /^\.purge-book-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

function stamp(now) {
  const date = now instanceof Date ? now : new Date(now);
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .replace(/\.\d{3}Z$/, '');
}

function validRegistry(value) {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    value.version !== 1 ||
    !Array.isArray(value.order) ||
    value.order.some((id) => typeof id !== 'string') ||
    new Set(value.order).size !== value.order.length
  ) {
    return false;
  }
  if (
    value.deleted !== undefined &&
    (!Array.isArray(value.deleted) ||
      value.deleted.some(
        (item) =>
          !item ||
          typeof item.token !== 'string' ||
          !PURGE_PATTERN.test(`.purge-book-${item.token}`) ||
          typeof item.id !== 'string' ||
          item.id === PERSONAL_BOOK_ID ||
          !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) ||
          value.order.includes(item.id) ||
          !Number.isFinite(Date.parse(item.expiresAt)),
      ) ||
      new Set(value.deleted.map((item) => item.id)).size !==
        value.deleted.length)
  )
    return false;
  return (
    value.lastOpenedId === null ||
    (typeof value.lastOpenedId === 'string' &&
      value.order.includes(value.lastOpenedId))
  );
}

export async function readRegistry(dataDir) {
  const value = JSON.parse(
    await readFile(join(dataDir, BOOK_REGISTRY_FILE), 'utf8'),
  );
  if (!validRegistry(value)) throw new TypeError('Book registry is not valid.');
  return value;
}

export async function writeRegistry(dataDir, registry) {
  if (!validRegistry(registry))
    throw new TypeError('Book registry is not valid.');
  await mkdir(dataDir, { recursive: true });
  const temporaryFile = join(dataDir, BOOK_REGISTRY_TEMP_FILE);
  try {
    await writeFile(
      temporaryFile,
      `${JSON.stringify(registry, null, 2)}\n`,
      'utf8',
    );
    await rename(temporaryFile, join(dataDir, BOOK_REGISTRY_FILE));
  } catch (error) {
    await rm(temporaryFile, { force: true });
    throw error;
  }
  return registry;
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function moveCorruptFile(file, prefix, now) {
  const target = join(dirname(file), `${prefix}.corrupt-${stamp(now)}.json`);
  let destination = target;
  let suffix = 1;
  while (await exists(destination)) {
    destination = target.replace(/\.json$/, `-${suffix}.json`);
    suffix += 1;
  }
  await rename(file, destination);
  return destination;
}

// Read only the identity setting when reconstructing a missing metadata cache.
function recoveredType(directory) {
  let db;
  try {
    db = new DatabaseSync(join(directory, DB_FILE), { readOnly: true });
    const row = db
      .prepare("SELECT value FROM store_entries WHERE key = 'settings'")
      .get();
    const settings = JSON.parse(row?.value ?? '{}');
    return settings.bookType === 'business' ? 'business' : 'personal';
  } catch {
    return 'personal';
  } finally {
    db?.close();
  }
}

async function inspectBook({ directory, id, name, now, root }) {
  const database = join(directory, DB_FILE);
  if (!(await exists(database))) return null;

  let meta;
  try {
    meta = await readBookMeta(directory);
    if (meta.id !== id) throw new TypeError('Book metadata id does not match.');
  } catch {
    const metaFile = join(directory, BOOK_META_FILE);
    if (await exists(metaFile)) {
      await moveCorruptFile(metaFile, 'book-meta', now());
    }
    meta = {
      ...createRecoveredBookMeta(id, now),
      bookType: recoveredType(directory),
    };
    if (root) meta.name = name;
    await writeBookMeta(directory, meta);
  }
  return meta;
}

async function scanBooks(dataDir, now) {
  const books = [];
  const rootMeta = await inspectBook({
    directory: dataDir,
    id: PERSONAL_BOOK_ID,
    name: 'Personal',
    now,
    root: true,
  });
  if (rootMeta) books.push(rootMeta);

  const booksDir = join(dataDir, BOOKS_DIRECTORY);
  let entries = [];
  try {
    entries = await readdir(booksDir, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const discovered = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const directory = join(booksDir, entry.name);
    if (await exists(join(directory, 'book-deleted.json'))) continue;
    const meta = await inspectBook({
      directory,
      id: entry.name,
      name: `Recovered book ${entry.name.slice(0, 4)}`,
      now,
      root: false,
    });
    if (meta) discovered.push(meta);
  }
  discovered.sort((left, right) => {
    const order = left.createdAt.localeCompare(right.createdAt);
    return order || left.id.localeCompare(right.id);
  });
  books.push(...discovered);
  return books;
}

export async function repairRegistry({ dataDir, now = () => new Date() }) {
  await mkdir(dataDir, { recursive: true });
  const registryPath = join(dataDir, BOOK_REGISTRY_FILE);
  let registry;
  try {
    registry = await readRegistry(dataDir);
  } catch (error) {
    if (
      error.code !== 'ENOENT' &&
      !(error instanceof SyntaxError) &&
      !(error instanceof TypeError)
    )
      throw error;
    if (error.code !== 'ENOENT' && (await exists(registryPath)))
      await moveCorruptFile(registryPath, 'books', now());
  }
  if (registry) {
    // An interrupted permanent deletion may have moved a book before the
    // registry commit. Put it back when the registry still retains it.
    const rootEntries = await readdir(dataDir, { withFileTypes: true });
    for (const entry of rootEntries) {
      const match = PURGE_PATTERN.exec(entry.name);
      if (!entry.isDirectory() || !match) continue;
      const item = (registry.deleted ?? []).find(
        (record) => record.token === match[1],
      );
      const staged = join(dataDir, entry.name);
      const marker = JSON.parse(
        await readFile(join(staged, 'book-deleted.json'), 'utf8'),
      );
      if (!item) {
        // The registry commit completed. Finish the confirmed purge only
        // when the staged book still has the matching identity.
        if (
          marker.token === match[1] &&
          typeof marker.id === 'string' &&
          marker.id !== PERSONAL_BOOK_ID &&
          /^[a-zA-Z0-9_-]{1,80}$/.test(marker.id) &&
          !registry.order.includes(marker.id) &&
          !(registry.deleted ?? []).some((record) => record.id === marker.id) &&
          (await readBookMeta(staged)).id === marker.id
        )
          await rm(staged, { recursive: true, force: true });
        continue;
      }
      const destination = join(dataDir, BOOKS_DIRECTORY, item.id);
      if (
        marker.id === item.id &&
        marker.token === item.token &&
        !(await exists(destination))
      )
        await rename(staged, destination);
    }
    // A crash before deletion commits, or after a restore commits, can leave
    // a marker on an active book. The committed registry is authoritative.
    for (const id of registry.order) {
      if (id === PERSONAL_BOOK_ID) continue;
      const markerFile = join(
        dataDir,
        BOOKS_DIRECTORY,
        id,
        'book-deleted.json',
      );
      try {
        const marker = JSON.parse(await readFile(markerFile, 'utf8'));
        if (
          marker.id === id &&
          PURGE_PATTERN.test(`.purge-book-${marker.token}`)
        )
          await unlink(markerFile);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return registry;
  }

  // Recover staged books before rebuilding a missing or damaged registry.
  for (const entry of await readdir(dataDir, { withFileTypes: true })) {
    const match = PURGE_PATTERN.exec(entry.name);
    if (!entry.isDirectory() || !match) continue;
    const staged = join(dataDir, entry.name);
    const marker = JSON.parse(
      await readFile(join(staged, 'book-deleted.json'), 'utf8'),
    );
    if (
      marker.token !== match[1] ||
      marker.id === PERSONAL_BOOK_ID ||
      typeof marker.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(marker.id)
    )
      continue;
    await mkdir(join(dataDir, BOOKS_DIRECTORY), { recursive: true });
    const destination = join(dataDir, BOOKS_DIRECTORY, marker.id);
    if (!(await exists(destination))) await rename(staged, destination);
  }

  const books = await scanBooks(dataDir, now);
  const deleted = [];
  const booksDir = join(dataDir, BOOKS_DIRECTORY);
  let directories = [];
  try {
    directories = await readdir(booksDir, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  for (const entry of directories) {
    if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]{1,80}$/.test(entry.name))
      continue;
    try {
      const marker = JSON.parse(
        await readFile(join(booksDir, entry.name, 'book-deleted.json'), 'utf8'),
      );
      if (
        marker.id === entry.name &&
        typeof marker.token === 'string' &&
        PURGE_PATTERN.test(`.purge-book-${marker.token}`) &&
        marker.id !== PERSONAL_BOOK_ID &&
        Number.isFinite(Date.parse(marker.expiresAt))
      )
        deleted.push(marker);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const rebuilt = {
    version: 1,
    order: books.map(({ id }) => id),
    lastOpenedId: null,
    ...(deleted.length ? { deleted } : {}),
  };
  await writeRegistry(dataDir, rebuilt);
  return { ...rebuilt, books };
}

export async function listRecoveredBooks({ dataDir, now = () => new Date() }) {
  await repairRegistry({ dataDir, now });
  const registry = await readRegistry(dataDir);
  const presentIds = [];
  const books = [];
  for (const id of registry.order) {
    const directory =
      id === PERSONAL_BOOK_ID ? dataDir : join(dataDir, BOOKS_DIRECTORY, id);
    if (!(await exists(directory))) continue;
    presentIds.push(id);
    try {
      books.push(await readBookMeta(directory));
    } catch {
      const meta = {
        ...createRecoveredBookMeta(id, now),
        bookType: recoveredType(directory),
      };
      await writeBookMeta(directory, meta);
      books.push(meta);
    }
  }
  if (presentIds.length !== registry.order.length) {
    registry.order = presentIds;
    if (!presentIds.includes(registry.lastOpenedId)) {
      registry.lastOpenedId = null;
    }
    await writeRegistry(dataDir, registry);
  }
  return books;
}

export { BOOK_META_CORRUPT_PATTERN, REGISTRY_CORRUPT_PATTERN };

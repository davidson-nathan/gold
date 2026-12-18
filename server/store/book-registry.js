import {
  access,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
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
    meta = createRecoveredBookMeta(id, now);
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
  try {
    return await readRegistry(dataDir);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      if (await exists(registryPath)) {
        await moveCorruptFile(registryPath, 'books', now());
      }
    }
  }

  const books = await scanBooks(dataDir, now);
  const registry = {
    version: 1,
    order: books.map(({ id }) => id),
    lastOpenedId: null,
  };
  await writeRegistry(dataDir, registry);
  return { ...registry, books };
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
      const meta = createRecoveredBookMeta(id, now);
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

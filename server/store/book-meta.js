import { access, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SAMPLE_IDS } from './schema.js';

export const BOOK_META_FILE = 'book-meta.json';
export const BOOK_META_TEMP_FILE = `${BOOK_META_FILE}.tmp`;
export const BOOK_META_CORRUPT_PATTERN =
  /^book-meta\.corrupt-\d{8}-\d{6}\.json$/;

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;
const CURRENCIES = new Set(['USD', 'BRL', 'JPY']);

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateBookMeta(value) {
  if (!isObject(value)) return false;
  if (
    value.bookType !== undefined &&
    !['personal', 'business'].includes(value.bookType)
  )
    return false;
  if (typeof value.id !== 'string' || !ID_PATTERN.test(value.id)) return false;
  if (
    typeof value.name !== 'string' ||
    value.name.trim().length < 1 ||
    value.name.length > 60
  ) {
    return false;
  }
  if (typeof value.color !== 'string' || !COLOR_PATTERN.test(value.color)) {
    return false;
  }
  if (value.sampleId !== null && !SAMPLE_IDS.includes(value.sampleId)) {
    return false;
  }
  if (
    typeof value.createdAt !== 'string' ||
    Number.isNaN(Date.parse(value.createdAt))
  ) {
    return false;
  }
  if (
    !Array.isArray(value.currencies) ||
    value.currencies.some((currency) => !CURRENCIES.has(currency)) ||
    new Set(value.currencies).size !== value.currencies.length
  ) {
    return false;
  }
  return true;
}

export function assertBookMeta(value) {
  if (!validateBookMeta(value)) {
    throw new TypeError('Book metadata is not valid.');
  }
  return value;
}

export async function readBookMeta(directory) {
  const text = await readFile(join(directory, BOOK_META_FILE), 'utf8');
  const meta = JSON.parse(text);
  return assertBookMeta(meta);
}

export async function writeBookMeta(directory, meta) {
  assertBookMeta(meta);
  const file = join(directory, BOOK_META_FILE);
  const temporaryFile = join(directory, BOOK_META_TEMP_FILE);
  try {
    await writeFile(
      temporaryFile,
      `${JSON.stringify(meta, null, 2)}\n`,
      'utf8',
    );
    await rename(temporaryFile, file);
  } catch (error) {
    await rm(temporaryFile, { force: true });
    throw error;
  }
  return meta;
}

export async function bookMetaExists(directory) {
  try {
    await access(join(directory, BOOK_META_FILE));
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function createRecoveredBookMeta(id, now = () => new Date()) {
  const time = now();
  return {
    id,
    name: id === 'personal' ? 'Personal' : `Recovered book ${id.slice(0, 4)}`,
    color: '#c99a2e',
    sampleId: null,
    bookType: 'personal',
    createdAt: (time instanceof Date ? time : new Date(time)).toISOString(),
    currencies: [],
  };
}

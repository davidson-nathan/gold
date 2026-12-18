import {
  access,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_SETTINGS } from './empty-store.js';
import { SETTINGS_SCHEMA } from './schema.js';
import { validate } from '../validation.js';

export const DEVICE_FILE = 'device.json';

const DEVICE_FIELDS = Object.freeze([
  'theme',
  'accent',
  'locale',
  'firstDayOfWeek',
]);

function stamp(now) {
  const value = now instanceof Date ? now : new Date(now);
  return value
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .replace(/\.\d{3}Z$/, '');
}

function pickPreferences(settings) {
  return Object.fromEntries(
    DEVICE_FIELDS.map((field) => [field, settings[field]]),
  );
}

function validatePreferences(value) {
  return validate(
    value,
    Object.fromEntries(
      DEVICE_FIELDS.map((field) => [field, SETTINGS_SCHEMA[field]]),
    ),
  );
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function createDevicePreferences({ dataDir, now = () => new Date() }) {
  const file = join(dataDir, DEVICE_FILE);
  let preferences = null;

  async function save(value) {
    const checked = validatePreferences(value);
    await mkdir(dataDir, { recursive: true });
    const temporary = `${file}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(checked, null, 2)}\n`);
      await rename(temporary, file);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
    preferences = checked;
    return structuredClone(preferences);
  }

  async function recover(fallback) {
    const safeFallback = validatePreferences(fallback);
    if (await exists(file)) {
      const target = join(dataDir, `device.corrupt-${stamp(now())}.json`);
      let destination = target;
      let suffix = 1;
      while (await exists(destination)) {
        destination = target.replace(/\.json$/, `-${suffix}.json`);
        suffix += 1;
      }
      await rename(file, destination);
    }
    return save(safeFallback);
  }

  return {
    get value() {
      return preferences && structuredClone(preferences);
    },
    async load(fallback = pickPreferences(DEFAULT_SETTINGS)) {
      if (preferences) return structuredClone(preferences);
      try {
        preferences = validatePreferences(
          JSON.parse(await readFile(file, 'utf8')),
        );
        return structuredClone(preferences);
      } catch (error) {
        if (error.code === 'ENOENT') return recover(fallback);
        return recover(fallback);
      }
    },
    async initialize(settings = DEFAULT_SETTINGS) {
      if (await exists(file)) {
        return this.load(pickPreferences(settings));
      }
      return save(pickPreferences(settings));
    },
    async update(patch) {
      if (!preferences) {
        await this.load(pickPreferences(DEFAULT_SETTINGS));
      }
      return save({ ...preferences, ...patch });
    },
    async get(fallback = pickPreferences(DEFAULT_SETTINGS)) {
      if (!preferences) return this.load(fallback);
      return structuredClone(preferences);
    },
  };
}

export { DEVICE_FIELDS, pickPreferences, validatePreferences };

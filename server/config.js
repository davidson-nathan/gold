import { readFileSync } from 'node:fs';

export const APP_NAME = 'Gold';
export const FALLBACK_VERSION = '0.0.0';

export const API_PREFIX = '/api';
export const HEALTH_PATH = `${API_PREFIX}/health`;
export const JSON_CONTENT_TYPE = 'application/json';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 0;

export const BODY_LIMIT_BYTES = 20 * 1024 * 1024;
export const BODY_LIMIT = '20mb';
export const TOKEN_BYTES = 32;

export const MAX_PRICE_SYMBOLS = 500;

export const CURRENCIES = Object.freeze(['USD', 'BRL', 'JPY']);
export const DEFAULT_FX_RATES = Object.freeze({ USD: 1, BRL: 5.4, JPY: 150 });

function readPackageVersion() {
  try {
    const source = readFileSync(
      new URL('../package.json', import.meta.url),
      'utf8',
    );
    const manifest = JSON.parse(source);
    if (typeof manifest.version === 'string' && manifest.version.length > 0) {
      return manifest.version;
    }
  } catch {
    return FALLBACK_VERSION;
  }
  return FALLBACK_VERSION;
}

export const APP_VERSION = readPackageVersion();

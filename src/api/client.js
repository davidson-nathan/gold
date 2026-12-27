/**
 * API client for the loopback server hosted by the main process.
 *
 * The base URL and the bearer token come from the preload bridge
 * (`window.gold.serverInfo()`). Every request targets
 * `http://127.0.0.1:<port>` and nothing else: a base URL or path that points
 * anywhere else is refused before a request is issued. A `fetch`
 * implementation can be injected so the client runs under Vitest; this module
 * is the only place in the renderer that talks to the network.
 */

import { requestBook } from './book-scope.js';

const LOOPBACK_HOST = '127.0.0.1';
const LOOPBACK_PROTOCOL = 'http:';
const HEALTH_PATH = '/api/health';

/**
 * Error raised for every failed API call.
 *
 * `code` is the server error code (`NOT_FOUND`, `VALIDATION_ERROR`, ...) or a
 * client side code: `NETWORK_ERROR`, `HTTP_ERROR` (a non-JSON error
 * response), `INVALID_RESPONSE`, `INVALID_TARGET`, `BRIDGE_UNAVAILABLE` and
 * `ABORTED`.
 */
export class ApiError extends Error {
  /**
   * @param {{ status?: number, code?: string, message?: string, details?: Array<object>, cause?: unknown }} [options]
   */
  constructor({
    status = 0,
    code = 'UNKNOWN',
    message = 'The request failed.',
    details = [],
    cause,
  } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = Array.isArray(details) ? details : [];
  }
}

/**
 * Target resolved once per page load through the bridge.
 *
 * @type {{ baseUrl: string, token: string, info: object } | null}
 */
let target = null;

/**
 * Last successful connection (result of `connect()`), or null.
 */
let connection = null;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function loadBridge() {
  const bridge = globalThis.window?.gold;
  return bridge && typeof bridge.serverInfo === 'function' ? bridge : null;
}

/**
 * Reads the server port and token from the preload bridge.
 *
 * @returns {Promise<{ port: number, token: string, version: string, isPackaged: boolean }>}
 */
export async function loadServerInfo() {
  const bridge = loadBridge();
  if (!bridge) {
    throw new ApiError({
      code: 'BRIDGE_UNAVAILABLE',
      message: 'The desktop bridge is not available.',
    });
  }

  let info;
  try {
    info = await bridge.serverInfo();
  } catch (error) {
    throw new ApiError({
      code: 'BRIDGE_UNAVAILABLE',
      message: 'Server information could not be read from the desktop bridge.',
      cause: error,
    });
  }

  if (
    !isPlainObject(info) ||
    !Number.isInteger(info.port) ||
    info.port < 1 ||
    info.port > 65535 ||
    typeof info.token !== 'string' ||
    info.token.length === 0
  ) {
    throw new ApiError({
      code: 'BRIDGE_UNAVAILABLE',
      message: 'The desktop bridge returned unusable server information.',
    });
  }

  return {
    port: info.port,
    token: info.token,
    version: typeof info.version === 'string' ? info.version : '',
    isPackaged: Boolean(info.isPackaged),
  };
}

/**
 * @param {number} port server port
 * @returns {string} loopback base URL
 */
export function buildBaseUrl(port) {
  return `${LOOPBACK_PROTOCOL}//${LOOPBACK_HOST}:${port}`;
}

function parseUrl(value) {
  try {
    return new URL(String(value));
  } catch {
    return null;
  }
}

/**
 * Accepts only the loopback API origin, so a caller can never direct the
 * client at another host.
 *
 * @param {string} value candidate base URL
 * @returns {string} the validated base URL
 */
export function assertLoopbackBaseUrl(value) {
  const parsed = parseUrl(value);

  const isLoopback =
    parsed !== null &&
    parsed.protocol === LOOPBACK_PROTOCOL &&
    parsed.hostname === LOOPBACK_HOST &&
    parsed.username === '' &&
    parsed.password === '' &&
    parsed.pathname === '/' &&
    parsed.search === '' &&
    parsed.hash === '';

  if (!isLoopback) {
    throw new ApiError({
      code: 'INVALID_TARGET',
      message: 'The API client only talks to the loopback server.',
    });
  }
  return parsed.origin;
}

/**
 * Combines the explicit options with the target resolved through the bridge.
 * The bridge is only read when a base URL or a token is missing.
 */
async function resolveTarget({ baseUrl, token }) {
  const hasBaseUrl = baseUrl !== undefined;
  const hasToken = token !== undefined;
  if (!target && !(hasBaseUrl && hasToken)) {
    const info = await loadServerInfo();
    target = {
      baseUrl: buildBaseUrl(info.port),
      token: info.token,
      info,
    };
  }
  return {
    baseUrl: hasBaseUrl ? assertLoopbackBaseUrl(baseUrl) : target.baseUrl,
    token: hasToken ? token : target.token,
  };
}

function buildUrl(baseUrl, path, query) {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.startsWith('//')
  ) {
    throw new ApiError({
      code: 'INVALID_TARGET',
      message: 'API paths must be absolute paths on the local server.',
    });
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null) {
      continue;
    }
    for (const item of Array.isArray(value) ? value : [value]) {
      params.append(key, String(item));
    }
  }

  const search = params.toString();
  if (search.length === 0) {
    return `${baseUrl}${path}`;
  }
  return `${baseUrl}${path}${path.includes('?') ? '&' : '?'}${search}`;
}

function buildHeaders(extra, token, hasBody) {
  const headers = { accept: 'application/json', ...extra };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (hasBody && headers['content-type'] === undefined) {
    headers['content-type'] = 'application/json';
  }
  return headers;
}

function toTransportError(error) {
  if (error && error.name === 'AbortError') {
    return new ApiError({
      code: 'ABORTED',
      message: 'The request was cancelled.',
      cause: error,
    });
  }
  return new ApiError({
    code: 'NETWORK_ERROR',
    message: 'The local server cannot be reached.',
    cause: error,
  });
}

function parseJson(text) {
  if (text.length === 0) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toResponseError(status, text) {
  const data = parseJson(text);
  const payload = isPlainObject(data) ? data.error : null;
  if (!isPlainObject(payload) || typeof payload.code !== 'string') {
    return new ApiError({
      status,
      code: 'HTTP_ERROR',
      message: `The request failed with status ${status}.`,
    });
  }
  return new ApiError({
    status,
    code: payload.code,
    message:
      typeof payload.message === 'string'
        ? payload.message
        : 'The request failed.',
    details: payload.details,
  });
}

async function readBody(response) {
  try {
    return await response.text();
  } catch (error) {
    throw toTransportError(error);
  }
}

async function readResponse(response) {
  const text = await readBody(response);

  if (!response.ok) {
    throw toResponseError(response.status, text);
  }
  if (response.status === 204 || text.trim().length === 0) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ApiError({
      status: response.status,
      code: 'INVALID_RESPONSE',
      message: 'The server returned a response that is not valid JSON.',
      cause: error,
    });
  }
}

/**
 * Issues one request against the loopback API.
 *
 * @param {string} path absolute API path, for example `/api/accounts`
 * @param {object} [options]
 * @param {string} [options.method] HTTP method, default `GET`
 * @param {unknown} [options.body] JSON body (strings are sent unchanged)
 * @param {Record<string, unknown>} [options.query] query parameters (arrays
 *   repeat the key, `undefined` and `null` values are omitted)
 * @param {Record<string, string>} [options.headers] extra request headers
 * @param {AbortSignal} [options.signal] abort signal
 * @param {string} [options.baseUrl] loopback base URL (defaults to the bridge)
 * @param {string|null} [options.token] bearer token (`null` sends none)
 * @param {Function} [options.fetch] request implementation, for tests only
 * @returns {Promise<unknown>} parsed JSON, or `null` for an empty response
 * @throws {ApiError} for every non-2xx response and transport failure
 */
export async function request(path, options = {}) {
  const {
    method = 'GET',
    body,
    query,
    headers = {},
    signal,
    baseUrl,
    token,
    fetch: fetchImpl,
  } = options;
  const resolved = await resolveTarget({ baseUrl, token });
  const url = buildUrl(resolved.baseUrl, path, query);
  const send = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  let response;
  try {
    const book = requestBook();
    const scoped =
      path.startsWith('/api/') &&
      !/^\/api\/(?:books(?:\/|$)|device(?:\?|$)|health(?:\?|$))/.test(path);
    response = await send(url, {
      method,
      headers: buildHeaders(
        book && scoped ? { ...headers, 'x-gold-book': book } : headers,
        resolved.token,
        body !== undefined,
      ),
      body:
        body === undefined
          ? undefined
          : typeof body === 'string'
            ? body
            : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    throw toTransportError(error);
  }
  return readResponse(response);
}

/**
 * Resolves the server through the bridge and probes `/api/health` from the
 * renderer. Resolves only when that probe succeeds.
 *
 * @param {object} [options] forwarded to the health `request()`
 * @returns {Promise<{ baseUrl: string, token: string, port: number, version: string, health: object, elapsedMs: number }>}
 */
export async function connect(options = {}) {
  const startedAt = Date.now();
  const info = await loadServerInfo();
  const baseUrl = buildBaseUrl(info.port);
  if (!target) {
    target = { baseUrl, token: info.token, info };
  }
  const health = await request(HEALTH_PATH, {
    ...options,
    baseUrl,
    token: info.token,
  });
  const result = {
    baseUrl,
    token: info.token,
    port: info.port,
    version: info.version,
    health,
    elapsedMs: Date.now() - startedAt,
  };
  connection = { ...result, info };
  return result;
}

/**
 * @returns {{ baseUrl: string, token: string, port: number, version: string, health: object, elapsedMs: number } | null}
 *   the last successful connection
 */
export function getConnection() {
  return connection;
}

/**
 * Drops the cached target and connection (used by tests).
 */
export function resetConnection() {
  target = null;
  connection = null;
}

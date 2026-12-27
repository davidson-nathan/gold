import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { today } from '../server/domain/dates.js';
import { createEmptyStore } from '../server/store/empty-store.js';
import { STORE_VERSION } from '../server/store/migrations.js';
import { openStore } from '../server/store/sqlite-store.js';
import { startServer } from '../server/server.js';

const TEST_HOST = '127.0.0.1';

function buildUrl(baseUrl, path, query) {
  const target = /^https?:\/\//.test(path)
    ? path
    : `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const url = new URL(target);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) {
        continue;
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          url.searchParams.append(key, String(item));
        }
      } else {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url;
}

export function requestRaw(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    let responseStarted = false;
    const outgoing = request(url, { method, headers }, (response) => {
      responseStarted = true;
      let text = '';
      let settled = false;
      response.setEncoding('utf8');
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        resolve({
          status: response.statusCode,
          headers: response.headers,
          text,
        });
      };
      response.on('data', (chunk) => {
        text += chunk;
      });
      response.on('error', reject);
      response.on('end', finish);
      response.on('close', finish);
    });
    outgoing.on('error', (error) => {
      if (!responseStarted) {
        reject(error);
      }
    });
    outgoing.end(body);
  });
}

function assertErrorShape(response, method, url) {
  if (response.status >= 200 && response.status < 300) {
    return;
  }
  const body = response.body;
  const valid =
    body &&
    typeof body === 'object' &&
    body.error &&
    typeof body.error === 'object' &&
    typeof body.error.code === 'string' &&
    typeof body.error.message === 'string';
  if (!valid) {
    throw new Error(
      `Expected a JSON error body with error.code and error.message for ${method} ${url.pathname}, received status ${response.status}`,
    );
  }
}

async function writeDataset(dataDir, dataset, now) {
  if (dataset === undefined) {
    return;
  }
  const store = await openStore({ dataDir, now });
  try {
    const timestamp = now();
    const ctx = { dataDir, now: timestamp, today: today(timestamp) };
    const state = typeof dataset === 'function' ? await dataset(ctx) : dataset;
    await store.commitSchema(state, STORE_VERSION, { backup: false });
  } finally {
    await store.close();
  }
}

/**
 * Starts the real server on a temporary data directory. A `dataset` (a store
 * object or a `(ctx) => store` function receiving `{ dataDir, now, today }`)
 * is written into the directory before the server opens the store. `close()`
 * stops the server and removes the directory unless `dataDir` was supplied.
 */
export async function startTestServer(options = {}) {
  const ownsDataDir = !options.dataDir;
  const dataDir =
    options.dataDir ?? (await mkdtemp(join(tmpdir(), 'gold-server-test-')));
  const now = options.now ?? (() => new Date());
  const removeDataDir = async () => {
    if (ownsDataDir) {
      await rm(dataDir, { recursive: true, force: true });
    }
  };

  let server;
  try {
    if (options.writeDataset !== false) {
      if (options.dataset !== undefined) {
        await writeDataset(dataDir, options.dataset, now);
      } else if (
        ownsDataDir ||
        (!existsSync(join(dataDir, 'gold.db')) &&
          !existsSync(join(dataDir, 'books.json')))
      ) {
        await writeDataset(dataDir, () => createEmptyStore(), now);
      }
    }
    server = await startServer({
      host: TEST_HOST,
      port: 0,
      dataDir,
      allowedOrigins: options.allowedOrigins ?? [],
      now,
    });
  } catch (error) {
    await removeDataDir();
    throw error;
  }

  const baseUrl = `http://${TEST_HOST}:${server.port}`;

  async function api(
    path,
    { method = 'GET', body, query, token = server.token, headers = {} } = {},
  ) {
    const url = buildUrl(baseUrl, path, query);
    const requestHeaders = { ...headers };
    let payload;

    if (body !== undefined) {
      if (typeof body === 'string') {
        payload = body;
      } else {
        payload = JSON.stringify(body);
        if (requestHeaders['content-type'] === undefined) {
          requestHeaders['content-type'] = 'application/json';
        }
      }
    }

    if (token !== null && token !== undefined) {
      requestHeaders.authorization = `Bearer ${token}`;
    }

    const response = await requestRaw(url, {
      method,
      headers: requestHeaders,
      body: payload,
    });
    let parsed = null;
    if (response.text.length > 0) {
      try {
        parsed = JSON.parse(response.text);
      } catch {
        parsed = null;
      }
    }

    const result = {
      status: response.status,
      headers: response.headers,
      body: parsed,
      text: response.text,
    };
    assertErrorShape(result, method, url);
    return result;
  }

  async function close() {
    try {
      await server.close();
    } finally {
      await removeDataDir();
    }
  }

  return { baseUrl, token: server.token, api, dataDir, close };
}

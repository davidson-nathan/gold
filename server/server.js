import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { DEFAULT_HOST, DEFAULT_PORT, TOKEN_BYTES } from './config.js';
import { createEmptyStore } from './store/empty-store.js';
import { openStore } from './store/sqlite-store.js';
import { postDue } from './services/recurring.js';

export function generateToken() {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    function onError(error) {
      server.off('listening', onListening);
      reject(error);
    }
    function onListening() {
      server.off('error', onError);
      resolve();
    }
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') {
        reject(error);
        return;
      }
      resolve();
    });
    server.closeAllConnections?.();
  });
}

function hasStoredRows(store) {
  return Object.keys(store.data).length > 0;
}

/**
 * Brings a freshly opened store into a servable state. A database without
 * rows (a first run, or a recovery that found no backup) is seeded through
 * update(), which unlike replace() writes no pre-import backup. Rows without
 * settings cannot be produced by the application, so they are reported
 * instead of being overwritten: startup fails and the records stay on disk.
 */
async function initializeStore(store) {
  if (!hasStoredRows(store)) {
    await store.update((draft) => {
      Object.assign(draft, createEmptyStore());
    });
  } else if (!store.data.settings) {
    throw new Error(
      `The store at ${store.dbPath} holds records without settings. ` +
        `Restore a backup from ${store.backupDir}.`,
    );
  }

  if (store.recovered) {
    console.log(`[gold] store recovered: "${store.recovered}"`);
  }
}

export async function startServer({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  dataDir,
  allowedOrigins = [],
  now = () => new Date(),
  token = generateToken(),
} = {}) {
  let store = null;

  if (dataDir) {
    await mkdir(dataDir, { recursive: true });
    store = await openStore({ dataDir, now });
    try {
      await initializeStore(store);
    } catch (error) {
      await store.close();
      throw error;
    }
  }

  if (store) {
    // Catch up on occurrences that came due while the app was closed. The
    // routine runs after seeding and never prevents the server from starting.
    try {
      const { posted } = await postDue({ store, now });
      console.log(`[gold] recurring post-due: ${posted} posted`);
    } catch (error) {
      console.error(`[gold] recurring post-due failed: ${error.message}`);
    }
  }

  const app = createApp({ store, allowedOrigins, now, token });
  const server = createServer(app);

  try {
    await listen(server, port, host);
  } catch (error) {
    await store?.close();
    throw error;
  }

  const address = server.address();
  const boundPort =
    address && typeof address === 'object' ? address.port : port;
  let shutdownPromise = null;

  // The listener stops before the store closes so no request reaches a
  // closed database; later calls return the same shutdown.
  function shutdown() {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        await closeServer(server);
        await store?.close();
      })();
    }
    return shutdownPromise;
  }

  return {
    port: boundPort,
    token,
    store,
    close: shutdown,
    cleanup: shutdown,
  };
}

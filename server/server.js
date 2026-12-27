import { randomBytes } from 'node:crypto';
import { access, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createApp } from './app.js';
import { DEFAULT_HOST, DEFAULT_PORT, TOKEN_BYTES } from './config.js';
import { createBookManager, isOpeningError } from './store/books.js';
import { BOOK_REGISTRY_FILE, PERSONAL_BOOK_ID } from './store/book-registry.js';
import { openStore } from './store/sqlite-store.js';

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

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export async function startServer({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  dataDir,
  allowedOrigins = [],
  now = () => new Date(),
  token = generateToken(),
  isLocked = () => false,
} = {}) {
  let store = null;

  if (dataDir) {
    await mkdir(dataDir, { recursive: true });
    const legacyPersonal =
      !(await exists(join(dataDir, BOOK_REGISTRY_FILE))) &&
      (await exists(join(dataDir, 'gold.db')));
    store = createBookManager({
      dataDir,
      now,
      openStore: async (options) => {
        const opened = await openStore(options);
        if (opened.recovered) {
          console.log(`[gold] store recovered: "${opened.recovered}"`);
        }
        return opened;
      },
    });
    try {
      await store.initialize();
      const books = await store.list();
      if (
        legacyPersonal &&
        !books.activeId &&
        books.books.some((book) => book.id === PERSONAL_BOOK_ID)
      ) {
        try {
          await store.open(PERSONAL_BOOK_ID);
        } catch (error) {
          if (!isOpeningError(error)) throw error;
        }
      }
    } catch (error) {
      await store.shutdown();
      throw error;
    }
  }

  let activeToken = token;
  const app = createApp({
    store,
    allowedOrigins,
    now,
    token: () => (isLocked() ? null : activeToken),
  });
  const server = createServer(app);

  try {
    await listen(server, port, host);
  } catch (error) {
    await store?.shutdown();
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
        await store?.shutdown();
      })();
    }
    return shutdownPromise;
  }

  return {
    port: boundPort,
    get token() {
      return isLocked() ? null : activeToken;
    },
    rotateToken() {
      activeToken = generateToken();
    },
    store,
    close: shutdown,
    cleanup: shutdown,
  };
}

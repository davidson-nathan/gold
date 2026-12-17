import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  installSessionPolicy,
  isAllowedRequest,
  isTrustedSender,
} from '../../electron/security.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const API_PORT = 43123;
const OTHER_PORT = 43124;
const API = `http://127.0.0.1:${API_PORT}`;
const DEV_URL = 'http://127.0.0.1:5173/';
const UUID = '3f2a9c1e-8b4d-4e6a-9c2b-7d5f1a0e8c34';
const PINNED_PACKAGES = [
  '@vitejs/plugin-vue',
  '@vue/test-utils',
  'chart.js',
  'electron',
  'electron-builder',
  'eslint',
  'eslint-plugin-vue',
  'express',
  'jsdom',
  'pinia',
  'prettier',
  'vite',
  'vitest',
  'vue',
  'vue-router',
];
const NETWORK_CLIENT = /^(axios|node-fetch|got|undici|stooq|socks)$/;

/**
 * Stand-in for an Electron session that records every installed handler.
 */
function createFakeSession() {
  const session = {
    handlers: {},
    webRequest: {
      onBeforeRequest(filter, listener) {
        session.handlers.onBeforeRequest = { filter, listener };
      },
    },
    setPermissionRequestHandler(listener) {
      session.handlers.permissionRequest = listener;
    },
    setPermissionCheckHandler(listener) {
      session.handlers.permissionCheck = listener;
    },
    setWindowOpenHandler(listener) {
      session.handlers.windowOpen = listener;
    },
  };
  return session;
}

function installPolicy(options) {
  const session = createFakeSession();
  const policy = installSessionPolicy(session, options);
  return { session, policy };
}

/**
 * Issues a request from a web contents (positive id) through the policy.
 */
function decide(session, url) {
  return session.handlers.onBeforeRequest.listener(
    { url, webContentsId: 7 },
    () => {},
  );
}

function navigationGuard(policy, url) {
  const event = {
    url,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
  };
  policy.guardNavigation(event);
  return event.prevented;
}

function walk(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  return entries.flatMap((entry) => {
    const fullPath = join(directory, entry.name);
    return entry.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

function sourceFiles(...directories) {
  const files = directories.flatMap((directory) => walk(join(ROOT, directory)));
  return files
    .filter((file) => /\.(?:[cm]?js|vue)$/.test(file))
    .map((file) => relative(ROOT, file))
    .sort();
}

function scan(files, pattern) {
  const matches = [];
  for (const file of files) {
    const lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
    lines.forEach((text, index) => {
      for (const match of text.matchAll(pattern)) {
        matches.push({ file, line: index + 1, text, match: match[0] });
      }
    });
  }
  return matches;
}

describe('request allowlist', () => {
  const appUrls = [
    'app://gold/',
    'app://gold/index.html',
    'app://gold/assets/app.js',
  ];

  it('allows every path of the app origin', () => {
    for (const url of appUrls) {
      assert.equal(isAllowedRequest(url, { apiPort: API_PORT }), true, url);
    }
  });

  it('denies other hosts under the app scheme', () => {
    for (const url of ['app://evil/', 'app://gold.evil.example/']) {
      assert.equal(isAllowedRequest(url, { apiPort: API_PORT }), false, url);
    }
  });

  it('allows the loopback API origin on its port', () => {
    for (const url of [
      `${API}/api/health`,
      `${API}/api/transactions?limit=50`,
    ]) {
      assert.equal(isAllowedRequest(url, { apiPort: API_PORT }), true, url);
    }
  });

  it('denies the API on another port, another loopback name or https', () => {
    for (const url of [
      `http://127.0.0.1:${OTHER_PORT}/api/health`,
      `http://localhost:${API_PORT}/api/health`,
      `https://127.0.0.1:${API_PORT}/api/health`,
    ]) {
      assert.equal(isAllowedRequest(url, { apiPort: API_PORT }), false, url);
    }
  });

  it('denies remote http and https URLs', () => {
    for (const url of ['https://example.com/', 'http://stooq.com/']) {
      assert.equal(isAllowedRequest(url, { apiPort: API_PORT }), false, url);
    }
  });

  it('denies a websocket to the API port without a dev URL', () => {
    assert.equal(
      isAllowedRequest(`ws://127.0.0.1:${API_PORT}/`, { apiPort: API_PORT }),
      false,
    );
  });

  it('allows data URLs', () => {
    assert.equal(
      isAllowedRequest('data:image/png;base64,AAAA', { apiPort: API_PORT }),
      true,
    );
  });

  it('allows blob URLs of the app origin and denies foreign ones', () => {
    assert.equal(
      isAllowedRequest(`blob:app://gold/${UUID}`, { apiPort: API_PORT }),
      true,
    );
    assert.equal(
      isAllowedRequest(`blob:https://example.com/${UUID}`, {
        apiPort: API_PORT,
      }),
      false,
    );
  });

  it('denies file URLs', () => {
    assert.equal(
      isAllowedRequest('file:///etc/passwd', { apiPort: API_PORT }),
      false,
    );
  });

  it('allows the Vite origin in development', () => {
    assert.equal(
      isAllowedRequest('http://127.0.0.1:5173/src/main.js', {
        devUrl: DEV_URL,
        apiPort: API_PORT,
      }),
      true,
    );
  });

  it('allows the Vite websocket and devtools in development', () => {
    for (const url of [
      'ws://127.0.0.1:5173/',
      'devtools://devtools/bundled/devtools_app.html',
    ]) {
      assert.equal(
        isAllowedRequest(url, { devUrl: DEV_URL, apiPort: API_PORT }),
        true,
        url,
      );
    }
  });

  it('denies other websockets and hosts in development', () => {
    for (const url of [
      'ws://127.0.0.1:5174/',
      'http://localhost:5173/',
      'wss://example.com/',
    ]) {
      assert.equal(
        isAllowedRequest(url, { devUrl: DEV_URL, apiPort: API_PORT }),
        false,
        url,
      );
    }
  });

  it('denies the Vite, websocket and devtools URLs without a dev URL', () => {
    for (const url of [
      'http://127.0.0.1:5173/src/main.js',
      'ws://127.0.0.1:5173/',
      'devtools://devtools/bundled/devtools_app.html',
    ]) {
      assert.equal(isAllowedRequest(url, { apiPort: API_PORT }), false, url);
    }
  });

  it('denies malformed URL strings', () => {
    for (const url of ['', 'not a url', 'http://', '127.0.0.1:43123']) {
      assert.equal(isAllowedRequest(url, { apiPort: API_PORT }), false, url);
    }
    assert.equal(isAllowedRequest(undefined, { apiPort: API_PORT }), false);
    assert.equal(isAllowedRequest(null, { apiPort: API_PORT }), false);
  });
});

describe('session policy', () => {
  it('passes allowed requests through the onBeforeRequest handler', (t) => {
    t.mock.method(console, 'warn', () => {});
    const { session } = installPolicy({ apiPort: API_PORT });
    const callbackCalls = [];
    const listener = session.handlers.onBeforeRequest.listener;

    const allowed = [
      'app://gold/index.html',
      `${API}/api/health`,
      'data:image/png;base64,AAAA',
    ];
    for (const url of allowed) {
      const decision = listener({ url, webContentsId: 7 }, (value) =>
        callbackCalls.push(value),
      );
      assert.deepEqual(decision, { cancel: false }, url);
    }
    assert.deepEqual(
      callbackCalls,
      allowed.map(() => ({ cancel: false })),
    );
  });

  it('cancels denied requests and counts only those', (t) => {
    t.mock.method(console, 'warn', () => {});
    const { session, policy } = installPolicy({ apiPort: API_PORT });
    const callbackCalls = [];
    const listener = session.handlers.onBeforeRequest.listener;

    const denied = [
      'https://example.com/',
      'file:///etc/passwd',
      `http://127.0.0.1:${OTHER_PORT}/api/health`,
    ];
    for (const url of denied) {
      const decision = listener({ url, webContentsId: 7 }, (value) =>
        callbackCalls.push(value),
      );
      assert.deepEqual(decision, { cancel: true }, url);
    }
    assert.equal(policy.blocked(), denied.length);
    assert.deepEqual(
      callbackCalls,
      denied.map(() => ({ cancel: true })),
    );

    decide(session, 'app://gold/index.html');
    decide(session, `${API}/api/health`);
    decide(session, 'data:image/png;base64,AAAA');
    assert.equal(policy.blocked(), denied.length);

    decide(session, 'https://example.com/');
    decide(session, 'ws://127.0.0.1:5173/');
    assert.equal(policy.blocked(), denied.length + 2);
  });

  it('observes every URL scheme', (t) => {
    t.mock.method(console, 'warn', () => {});
    const { session } = installPolicy({ apiPort: API_PORT });

    assert.deepEqual(session.handlers.onBeforeRequest.filter, {
      urls: ['<all_urls>', 'file:///*'],
    });
  });

  it('denies every permission request', () => {
    const { session, policy } = installPolicy({ apiPort: API_PORT });
    const permissions = [
      'local-network-access',
      'loopback-network',
      'clipboard-read',
      'geolocation',
      'media',
      'notifications',
      'fullscreen',
      'openExternal',
    ];
    const results = [];

    for (const permission of permissions) {
      session.handlers.permissionRequest(
        { id: 7 },
        permission,
        (granted) => results.push(granted),
        { requestingUrl: 'app://gold/index.html' },
      );
    }
    assert.deepEqual(
      results,
      permissions.map(() => false),
    );
    assert.deepEqual(policy.deniedPermissions(), permissions);
  });

  it('denies every permission check', () => {
    const { session } = installPolicy({ apiPort: API_PORT });

    for (const permission of [
      'local-network-access',
      'clipboard-read',
      'geolocation',
      'media',
      'notifications',
    ]) {
      assert.equal(
        session.handlers.permissionCheck({ id: 7 }, permission, 'app://gold', {
          requestingUrl: 'app://gold/index.html',
          isMainFrame: true,
        }),
        false,
        permission,
      );
    }
  });

  it('denies every window opened by the renderer', () => {
    const { session, policy } = installPolicy({ apiPort: API_PORT });

    assert.deepEqual(
      session.handlers.windowOpen({ url: 'https://example.com/' }),
      { action: 'deny' },
    );
    assert.deepEqual(policy.denyWindowOpen(), { action: 'deny' });
  });

  it('stops navigation away from the application', () => {
    const { policy } = installPolicy({ apiPort: API_PORT });

    assert.equal(navigationGuard(policy, 'app://gold/index.html'), false);
    assert.equal(navigationGuard(policy, 'https://example.com/'), true);
    assert.equal(navigationGuard(policy, 'app://evil/'), true);
    assert.equal(navigationGuard(policy, 'http://127.0.0.1:5173/'), true);
  });

  it('lets navigation stay inside the app and dev origins', () => {
    const { policy } = installPolicy({ devUrl: DEV_URL, apiPort: API_PORT });

    assert.equal(navigationGuard(policy, 'app://gold/index.html'), false);
    assert.equal(navigationGuard(policy, 'http://127.0.0.1:5173/'), false);
    assert.equal(navigationGuard(policy, 'http://127.0.0.1:5174/'), true);
    assert.equal(navigationGuard(policy, 'http://localhost:5173/'), true);
  });

  it('accepts IPC senders from the app and dev origins only', () => {
    assert.equal(isTrustedSender('app://gold/index.html'), true);
    assert.equal(isTrustedSender('app://gold/'), true);
    assert.equal(
      isTrustedSender('http://127.0.0.1:5173/', { devUrl: DEV_URL }),
      true,
    );
    assert.equal(isTrustedSender('https://example.com/'), false);
    assert.equal(isTrustedSender('app://evil/'), false);
    assert.equal(isTrustedSender(''), false);
  });
});

describe('offline audit', () => {
  const OUTBOUND_CALL =
    /fetch\(|http\.request|https\.request|net\.request|net\.connect|dns\./g;

  it('finds one outbound call in the server and Electron code', () => {
    const files = sourceFiles('server', 'electron').filter(
      (file) => file !== 'electron/smoke.js',
    );
    assert.ok(files.includes('electron/protocol.js'));
    assert.ok(files.includes('electron/main.js'));

    const matches = scan(files, OUTBOUND_CALL);

    assert.equal(matches.length, 1);
    assert.equal(matches[0].file, 'electron/protocol.js');
    assert.ok(matches[0].text.includes('pathToFileURL'), matches[0].text);
  });

  it('keeps fetch in the renderer inside the API client', () => {
    const files = sourceFiles('src');
    assert.ok(files.includes('src/api/client.js'));

    const usingFetch = scan(files, /fetch\(/g).map((match) => match.file);
    const unique = [...new Set(usingFetch)];

    assert.deepEqual(unique, ['src/api/client.js']);
  });

  it('depends on the pinned packages and no network client', () => {
    const manifest = JSON.parse(
      readFileSync(join(ROOT, 'package.json'), 'utf8'),
    );
    const names = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
    }).sort();

    assert.deepEqual(names, [...PINNED_PACKAGES].sort());
    assert.equal(names.length, 15);
    assert.deepEqual(
      names.filter((name) => NETWORK_CLIENT.test(name)),
      [],
    );
  });

  it('names no price provider anywhere in the application code', () => {
    const files = ['src', 'server', 'electron', 'scripts'].flatMap(
      (directory) => walk(join(ROOT, directory)),
    );
    assert.ok(files.length > 0);

    const offenders = files.filter((file) =>
      /stooq/i.test(readFileSync(file, 'utf8')),
    );
    assert.deepEqual(
      offenders.map((file) => relative(ROOT, file)),
      [],
    );
  });
});

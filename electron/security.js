/**
 * Renderer request policy.
 *
 * This module imports nothing from `electron`: the allowlist is a pure
 * function and the session wiring takes the session object as a parameter,
 * so both are exercised under node:test with a plain stand-in for a session.
 */

import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_SCHEME = 'app';
export const APP_HOST = 'gold';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/**
 * Policy applied to every document served by the app scheme. Development
 * responses carry no policy so the Vite dev server keeps working.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' http://127.0.0.1:*",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const LOOPBACK_HOST = '127.0.0.1';
const LOOPBACK_API_PROTOCOL = 'http:';
const LOOPBACK_API_ORIGIN = `${LOOPBACK_API_PROTOCOL}//${LOOPBACK_HOST}`;
const DEVTOOLS_PROTOCOL = 'devtools:';

function parseUrl(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return null;
  }
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function parseDevUrl(devUrl) {
  const parsed = parseUrl(devUrl);
  if (
    !parsed ||
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
  ) {
    return null;
  }
  return parsed;
}

function isAppUrl(url) {
  return url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST;
}

function isWebsocket(url) {
  return url.protocol === 'ws:' || url.protocol === 'wss:';
}

/**
 * The API is reachable on the literal loopback host only. The port is
 * normalized through the URL parser, so an explicit default port matches
 * the portless form the parser produces.
 */
function isLoopbackApiUrl(url, apiPort) {
  if (
    typeof apiPort !== 'number' ||
    !Number.isInteger(apiPort) ||
    apiPort < 1 ||
    apiPort > 65535
  ) {
    return false;
  }
  const api = parseUrl(`${LOOPBACK_API_ORIGIN}:${apiPort}`);
  return (
    url.protocol === api.protocol &&
    url.hostname === LOOPBACK_HOST &&
    url.port === api.port
  );
}

/**
 * A blob URL is resolved inside the renderer against the origin that
 * created it, so it never leaves the machine. The embedded origin is still
 * checked so a blob belongs to the app or, in development, to the dev server.
 */
function isBlobUrl(url, dev) {
  if (url.protocol !== 'blob:') {
    return false;
  }
  const embedded = parseUrl(url.href.slice('blob:'.length));
  if (!embedded) {
    return false;
  }
  return isAppUrl(embedded) || Boolean(dev && embedded.origin === dev.origin);
}

/**
 * The app protocol handler reads renderer files through the session's
 * network stack, so a policy that denies every file URL must still admit
 * reads confined to the renderer bundle.
 */
function isRendererFile(url, rendererRoot) {
  if (
    url.protocol !== 'file:' ||
    typeof rendererRoot !== 'string' ||
    rendererRoot.length === 0
  ) {
    return false;
  }
  let filePath;
  try {
    filePath = fileURLToPath(url);
  } catch {
    return false;
  }
  const root = resolve(rendererRoot);
  return filePath === root || filePath.startsWith(root + sep);
}

/**
 * Decides whether a request may leave the renderer.
 *
 * Allowed: the app origin (any path), the loopback API origin (any path),
 * `data:` and `blob:` URLs, and with a dev URL the Vite origin, its
 * websocket and `devtools:`. Everything else is denied: other hosts and
 * ports, other loopback names, `file:` and every other scheme.
 *
 * `rendererRoot` admits `file:` URLs under the renderer bundle; the session
 * wiring grants it to requests no web contents issued (see below).
 *
 * @param {string} input request URL
 * @param {{ devUrl?: string, apiPort?: number, rendererRoot?: string }} [options]
 * @returns {boolean} true when the request may proceed
 */
export function isAllowedRequest(
  input,
  { devUrl, apiPort, rendererRoot } = {},
) {
  const url = parseUrl(input);
  if (!url) {
    return false;
  }

  if (url.protocol === 'data:') {
    return true;
  }

  const dev = parseDevUrl(devUrl);

  if (isBlobUrl(url, dev)) {
    return true;
  }

  if (isAppUrl(url)) {
    return true;
  }

  if (dev) {
    if (url.protocol === DEVTOOLS_PROTOCOL) {
      return true;
    }
    if (url.origin === dev.origin) {
      return true;
    }
    if (isWebsocket(url) && url.host === dev.host) {
      return true;
    }
  }

  if (isLoopbackApiUrl(url, apiPort)) {
    return true;
  }

  return isRendererFile(url, rendererRoot);
}

function isAllowedNavigation(input, devUrl) {
  const url = parseUrl(input);
  if (!url) {
    return false;
  }
  if (isAppUrl(url)) {
    return true;
  }
  const dev = parseDevUrl(devUrl);
  return Boolean(dev && url.origin === dev.origin);
}

/**
 * Decides whether a frame may talk to the main process over IPC.
 *
 * @param {string} input frame URL
 * @param {{ devUrl?: string }} [options]
 * @returns {boolean} true for the app origin or the dev origin
 */
export function isTrustedSender(input, { devUrl } = {}) {
  return isAllowedNavigation(input, devUrl);
}

/**
 * A positive web contents id or a web contents reference marks a request the
 * renderer issued. Anything else (an absent, zero or negative id) is treated
 * as issued by the main process itself.
 */
function isFromWebContents(details) {
  if (!details || typeof details !== 'object') {
    return false;
  }
  if (details.webContents != null) {
    return true;
  }
  return Number.isInteger(details.webContentsId) && details.webContentsId > 0;
}

/**
 * Wires the policy into a session: every request the allowlist rejects is
 * cancelled and counted, every permission request and check is denied, and
 * the returned handle carries the window-open denial and the navigation
 * guard that are installed on the web contents.
 *
 * @param {object} session Electron session or a compatible stand-in
 * @param {{ devUrl?: string, apiPort?: number, rendererRoot?: string }} [options]
 * @returns {{ blocked: () => number, deniedPermissions: () => string[], denyWindowOpen: () => { action: 'deny' }, guardNavigation: (event: { url?: string, preventDefault: () => void }) => void }}
 */
export function installSessionPolicy(
  session,
  { devUrl, apiPort, rendererRoot } = {},
) {
  const options = { devUrl, apiPort };
  let blockedCount = 0;
  const deniedPermissions = [];

  function onBeforeRequest(details, callback) {
    const request = details && typeof details === 'object' ? details : {};
    const url = typeof request.url === 'string' ? request.url : '';
    const scope = isFromWebContents(request)
      ? options
      : { ...options, rendererRoot };
    const allowed = isAllowedRequest(url, scope);
    if (!allowed) {
      blockedCount += 1;
      console.warn(`[gold] blocked request: ${url}`);
    }
    const decision = { cancel: !allowed };
    if (typeof callback === 'function') {
      callback(decision);
    }
    return decision;
  }

  // The file scheme is listed on its own so the filter does not depend on
  // the scheme set that <all_urls> expands to.
  session.webRequest.onBeforeRequest(
    { urls: ['<all_urls>', 'file:///*'] },
    onBeforeRequest,
  );

  session.setPermissionRequestHandler((webContents, permission, callback) => {
    deniedPermissions.push(String(permission));
    callback(false);
  });

  session.setPermissionCheckHandler(() => false);

  function denyWindowOpen() {
    return { action: 'deny' };
  }

  if (typeof session.setWindowOpenHandler === 'function') {
    session.setWindowOpenHandler(denyWindowOpen);
  }

  function guardNavigation(event) {
    const url = event && typeof event.url === 'string' ? event.url : '';
    if (!isAllowedNavigation(url, devUrl)) {
      event.preventDefault();
    }
  }

  return {
    blocked: () => blockedCount,
    deniedPermissions: () => [...deniedPermissions],
    denyWindowOpen,
    guardNavigation,
  };
}

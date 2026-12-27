/**
 * Application lifecycle: user data location, single instance, the local
 * server, the renderer window and the request policy that keeps the renderer
 * offline.
 */

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  powerMonitor,
  screen,
  session,
  shell,
} from 'electron';
import { mkdirSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_VERSION,
  BODY_LIMIT_BYTES,
  DEFAULT_HOST,
  DEFAULT_PORT,
} from '../server/config.js';
import { startServer } from '../server/server.js';
import { installAppProtocol, registerAppScheme } from './protocol.js';
import {
  APP_ORIGIN,
  CONTENT_SECURITY_POLICY,
  installSessionPolicy,
  isTrustedSender,
} from './security.js';
import { runSmoke } from './smoke.js';
import { createAppLock } from './app-lock.js';
import {
  readWindowState,
  rememberWindowState,
  restoreWindowState,
  WINDOW_MIN,
} from './window-state.js';

const APP_DIR = fileURLToPath(new URL('.', import.meta.url));
const PROJECT_DIR = join(APP_DIR, '..');
const RENDERER_DIR =
  process.env.GOLD_SMOKE === '1' && process.env.GOLD_SMOKE_RENDERER_DIR
    ? resolve(process.env.GOLD_SMOKE_RENDERER_DIR)
    : join(PROJECT_DIR, 'dist', 'renderer');
const PRELOAD_PATH = join(APP_DIR, 'preload.cjs');
const APP_ENTRY_URL = `${APP_ORIGIN}/index.html`;

const BACKGROUND_LIGHT = '#f4f5f7';
const BACKGROUND_DARK = '#0e1014';
const THEME_SOURCES = ['system', 'light', 'dark'];
const MAX_NAME_LENGTH = 255;

let devUrl = null;
let startupError = null;
let serverHandle = null;
let policy = null;
let mainWindow = null;
let shutdownPromise = null;
let serverStopped = false;
let appLock = null;
let idleTimer = null;
let lastActivity = Date.now();

try {
  applyUserDataOverride();
} catch (error) {
  // An unusable override must never fall back to the real user profile.
  failBeforeStart('GOLD_USER_DATA_DIR is not usable.', error);
}

try {
  devUrl = resolveDevUrl();
} catch (error) {
  startupError = error;
}

registerAppScheme();

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', focusMainWindow);
  app.on('web-contents-created', blockWebviewAttach);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', closeServerBeforeQuit);
  start().catch(failStartup);
} else {
  app.quit();
}

async function start() {
  await app.whenReady();
  if (startupError) {
    throw startupError;
  }
  await bootstrap();
}

async function bootstrap() {
  appLock = createAppLock({
    file: join(app.getPath('userData'), 'data', 'app-lock.json'),
    onChange() {
      lastActivity = Date.now();
      serverHandle?.rotateToken();
      // Reload destroys the old renderer and its financial state.
      if (mainWindow && !mainWindow.isDestroyed()) {
        setImmediate(() => {
          if (mainWindow && !mainWindow.isDestroyed())
            mainWindow.webContents.reload();
        });
      }
    },
  });
  const server = await startServer({
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    dataDir: join(app.getPath('userData'), 'data'),
    allowedOrigins: devUrl ? [devUrl] : [APP_ORIGIN],
    isLocked: () => appLock.locked,
  });
  serverHandle = server;

  installAppProtocol(RENDERER_DIR);

  // The policy is in place before the first renderer request is issued.
  const defaultSession = session.defaultSession;
  policy = installSessionPolicy(defaultSession, {
    devUrl,
    apiPort: server.port,
    rendererRoot: RENDERER_DIR,
  });
  if (!devUrl) {
    installContentSecurityPolicy(defaultSession);
  }

  registerIpcHandlers();
  idleTimer = setInterval(() => {
    const state = appLock.status();
    if (
      state.enabled &&
      !state.locked &&
      state.idleMinutes > 0 &&
      Date.now() - lastActivity >= state.idleMinutes * 60_000
    ) {
      appLock.lock();
    }
  }, 15000);
  idleTimer.unref();
  powerMonitor.on('suspend', () => {
    if (appLock.status().enabled) appLock.lock();
  });
  createWindow();
}

/**
 * GOLD_USER_DATA_DIR relocates the profile together with the Chromium
 * profile data that would otherwise still follow the default location.
 */
function applyUserDataOverride() {
  const override = process.env.GOLD_USER_DATA_DIR ?? '';
  if (override.length === 0) {
    return;
  }
  const directory = resolve(override);
  mkdirSync(directory, { recursive: true });
  app.setPath('userData', directory);
  app.setPath('sessionData', directory);
}

/**
 * The development server URL is only honored by an unpackaged build and must
 * stay on the loopback host so development never loads remote code.
 */
function resolveDevUrl() {
  if (app.isPackaged) {
    return null;
  }
  const value = process.env.GOLD_DEV_URL ?? '';
  if (value.length === 0) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('GOLD_DEV_URL must be an absolute http(s) URL.');
  }
  const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
  if (!isHttp || parsed.hostname !== DEFAULT_HOST) {
    throw new Error('GOLD_DEV_URL must point at the loopback host.');
  }
  return parsed.origin;
}

function failBeforeStart(message, error) {
  startupError = error instanceof Error ? error : new Error(String(error));
  console.error(`[gold] ${message}`, error);
  app.exit(1);
}

function failStartup(error) {
  console.error('[gold] startup failed:', error);
  app.exit(1);
}

/**
 * Documents served by the application protocol carry the content security
 * policy as a response header. The development server is left untouched so
 * its module reloading keeps working.
 */
function installContentSecurityPolicy(ses) {
  ses.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith(`${APP_ORIGIN}/`)) {
      callback({});
      return;
    }
    const responseHeaders = {};
    const source = details.responseHeaders ?? {};
    for (const [name, value] of Object.entries(source)) {
      if (name.toLowerCase() !== 'content-security-policy') {
        responseHeaders[name] = value;
      }
    }
    responseHeaders['Content-Security-Policy'] = [CONTENT_SECURITY_POLICY];
    callback({ responseHeaders });
  });
}

function createWindow() {
  const createdAt = Date.now();
  const stateFile = join(app.getPath('userData'), 'window-state.json');
  const state = restoreWindowState(
    readWindowState(stateFile),
    screen.getAllDisplays(),
    screen.getPrimaryDisplay(),
  );
  const browserWindow = new BrowserWindow({
    ...state.bounds,
    minWidth: Math.min(WINDOW_MIN.width, state.bounds.width),
    minHeight: Math.min(WINDOW_MIN.height, state.bounds.height),
    title: 'Gold',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors
      ? BACKGROUND_DARK
      : BACKGROUND_LIGHT,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  rememberWindowState(browserWindow, stateFile, state);
  if (state.maximized) browserWindow.maximize();
  mainWindow = browserWindow;
  browserWindow.on('closed', () => {
    mainWindow = null;
  });

  const { webContents } = browserWindow;
  webContents.setWindowOpenHandler(policy.denyWindowOpen);
  webContents.on('will-navigate', policy.guardNavigation);
  webContents.on('will-frame-navigate', policy.guardNavigation);

  if (process.env.GOLD_SMOKE === '1') {
    runSmoke({
      app,
      window: browserWindow,
      server: serverHandle,
      policy,
      windowCreatedAt: createdAt,
    });
  }

  const entryUrl = devUrl ? `${devUrl}/` : APP_ENTRY_URL;
  browserWindow.loadURL(entryUrl).catch((error) => {
    console.error('[gold] renderer failed to load:', error);
  });
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

function blockWebviewAttach(event, contents) {
  contents.on('will-attach-webview', (attachEvent) => {
    attachEvent.preventDefault();
  });
}

/**
 * Quitting waits for the server to close its database. Every quit request
 * that arrives while the server is still closing is deferred to the moment
 * the close has settled.
 */
function closeServerBeforeQuit(event) {
  if (serverStopped) {
    return;
  }
  event.preventDefault();
  stopServer().finally(() => app.quit());
}

function stopServer() {
  if (!shutdownPromise) {
    clearInterval(idleTimer);
    const closing = serverHandle ? serverHandle.close() : Promise.resolve();
    shutdownPromise = closing
      .catch((error) => {
        console.error('[gold] server close failed:', error);
      })
      .finally(() => {
        serverStopped = true;
      });
  }
  return shutdownPromise;
}

/**
 * Every handler re-validates its arguments and the sender frame. The preload
 * validates too, but the main process is the trust boundary.
 */
function registerIpcHandlers() {
  ipcMain.on('gold:activity', (event) => {
    try {
      assertTrustedSender(event);
      lastActivity = Date.now();
    } catch {
      // Ignore activity from untrusted or locked frames.
    }
  });
  ipcMain.handle('gold:lock-status', (event) => {
    assertTrustedSender(event, true);
    return appLock.status();
  });
  ipcMain.handle('gold:unlock', (event, passphrase) => {
    assertTrustedSender(event, true);
    return appLock.unlock(passphrase);
  });
  ipcMain.handle('gold:lock', (event) => {
    assertTrustedSender(event);
    return appLock.lock();
  });
  ipcMain.handle('gold:configure-lock', (event, options) => {
    assertTrustedSender(event);
    if (!isPlainObject(options)) throw new TypeError('Expected lock settings.');
    const state = appLock.configure(options);
    lastActivity = Date.now();
    return state;
  });
  ipcMain.handle('gold:disable-lock', (event, passphrase) => {
    assertTrustedSender(event);
    return appLock.disable(passphrase);
  });
  ipcMain.handle('gold:server-info', (event) => {
    assertTrustedSender(event);
    return {
      port: serverHandle.port,
      token: serverHandle.token,
      version: APP_VERSION,
      isPackaged: app.isPackaged,
    };
  });

  ipcMain.handle('gold:save-file', async (event, options) => {
    assertTrustedSender(event);
    const { defaultName, content } = validateSaveFile(options);
    const saveOptions = {
      title: 'Save file',
      defaultPath: join(app.getPath('downloads'), defaultName),
    };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const result = owner
      ? await dialog.showSaveDialog(owner, saveOptions)
      : await dialog.showSaveDialog(saveOptions);
    if (result.canceled || !result.filePath) {
      return { canceled: true, path: null };
    }
    assertTrustedSender(event);
    await writeFile(result.filePath, content, 'utf8');
    return { canceled: false, path: result.filePath };
  });

  ipcMain.handle('gold:print-pdf', async (event, options) => {
    assertTrustedSender(event);
    const { defaultName } = validatePrintPdf(options);
    const saveOptions = {
      title: 'Save report as PDF',
      defaultPath: join(app.getPath('downloads'), defaultName),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const result = owner
      ? await dialog.showSaveDialog(owner, saveOptions)
      : await dialog.showSaveDialog(saveOptions);
    if (result.canceled || !result.filePath) {
      return { canceled: true, path: null };
    }
    if (!owner) {
      throw new Error('The requesting window is no longer available.');
    }
    assertTrustedSender(event);
    const pdf = await owner.webContents.printToPDF({
      printBackground: true,
      landscape: true,
    });
    assertTrustedSender(event);
    await writeFile(result.filePath, pdf);
    return { canceled: false, path: result.filePath };
  });

  ipcMain.handle('gold:open-file', async (event, options) => {
    assertTrustedSender(event);
    const { filters } = validateOpenFile(options);
    const openOptions = {
      title: 'Open file',
      properties: ['openFile'],
      filters,
    };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const result = owner
      ? await dialog.showOpenDialog(owner, openOptions)
      : await dialog.showOpenDialog(openOptions);
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true, path: null, content: null };
    }
    assertTrustedSender(event);
    const filePath = result.filePaths[0];
    const info = await stat(filePath);
    if (!info.isFile()) {
      throw new Error('Only regular files can be opened.');
    }
    if (info.size > BODY_LIMIT_BYTES) {
      throw new RangeError('File exceeds the 20 MB limit.');
    }
    const content = await readFile(filePath, 'utf8');
    assertTrustedSender(event);
    return { canceled: false, path: filePath, content };
  });

  ipcMain.handle('gold:show-in-folder', (event, targetPath) => {
    assertTrustedSender(event);
    if (
      typeof targetPath !== 'string' ||
      targetPath.length === 0 ||
      !isAbsolute(targetPath)
    ) {
      throw new TypeError('path must be a non-empty absolute path.');
    }
    shell.showItemInFolder(targetPath);
  });

  ipcMain.handle('gold:set-theme-source', (event, mode) => {
    assertTrustedSender(event);
    if (!THEME_SOURCES.includes(mode)) {
      throw new TypeError(`mode must be one of ${THEME_SOURCES.join(', ')}.`);
    }
    nativeTheme.themeSource = mode;
  });
}

function assertTrustedSender(event, allowLocked = false) {
  const frame = event.senderFrame;
  const url = frame ? frame.url : '';
  if (!isTrustedSender(url, { devUrl })) {
    throw new Error('The sender frame does not belong to the application.');
  }
  if (
    !mainWindow ||
    event.sender !== mainWindow.webContents ||
    frame !== mainWindow.webContents.mainFrame
  ) {
    throw new Error('Only the main application frame may use this bridge.');
  }
  if (!allowLocked && appLock?.locked) throw new Error('Gold is locked.');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateSaveFile(options) {
  if (!isPlainObject(options)) {
    throw new TypeError('saveFile options must be an object.');
  }
  const name = options.defaultName;
  if (
    typeof name !== 'string' ||
    name.length === 0 ||
    name.length > MAX_NAME_LENGTH ||
    basename(name) !== name
  ) {
    throw new TypeError('defaultName must be a plain file name.');
  }
  if (typeof options.content !== 'string') {
    throw new TypeError('content must be a string.');
  }
  if (Buffer.byteLength(options.content, 'utf8') > BODY_LIMIT_BYTES) {
    throw new RangeError('content exceeds the 20 MB limit.');
  }
  return { defaultName: name, content: options.content };
}

function validatePrintPdf(options) {
  if (!isPlainObject(options)) {
    throw new TypeError('printPdf options must be an object.');
  }
  const name = options.defaultName;
  if (
    typeof name !== 'string' ||
    name.length === 0 ||
    name.length > MAX_NAME_LENGTH ||
    basename(name) !== name
  ) {
    throw new TypeError('defaultName must be a plain file name.');
  }
  return { defaultName: name };
}

function validateOpenFile(options) {
  if (options === undefined || options === null) {
    return { filters: [] };
  }
  if (!isPlainObject(options)) {
    throw new TypeError('openFile options must be an object.');
  }
  const filters = options.filters ?? [];
  if (!Array.isArray(filters)) {
    throw new TypeError('filters must be an array.');
  }
  const normalized = filters.map((filter) => {
    if (!isPlainObject(filter)) {
      throw new TypeError('Each filter must be an object.');
    }
    const extensions = filter.extensions ?? [];
    if (!Array.isArray(extensions)) {
      throw new TypeError('Filter extensions must be an array.');
    }
    return {
      name: typeof filter.name === 'string' ? filter.name : '',
      extensions: extensions.map((extension) => String(extension)),
    };
  });
  return { filters: normalized };
}

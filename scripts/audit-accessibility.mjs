// Run with GOLD_AUDIT_DIR pointing to a new, empty task-owned directory.
import { spawn } from 'node:child_process';
import { lstat, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { createServer } from 'vite';
import { startServer } from '../server/server.js';
import { openStore } from '../server/store/sqlite-store.js';
import { createDemoData } from '../server/store/seed.js';
import { STORE_VERSION } from '../server/store/migrations.js';
import { today } from '../server/domain/dates.js';

if (!process.env.GOLD_AUDIT_DIR)
  throw new Error('Set GOLD_AUDIT_DIR to a new, empty directory.');
const root = resolve(process.env.GOLD_AUDIT_DIR);
if (
  !(await lstat(root)).isDirectory() ||
  (await readdir(root)).some((name) => name !== '.codex-disposable-id')
)
  throw new Error('The audit directory must be empty.');
const dataDir = join(root, 'data');
const store = await openStore({ dataDir });
const data = createDemoData({ today: today(), profile: 'usd' });
await store.commitSchema(data, STORE_VERSION, { backup: false });
await store.close();
const vite = await createServer({
  cacheDir: join(root, 'vite-cache'),
  server: { host: '127.0.0.1', port: 0 },
});
await vite.listen();
const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
const server = await startServer({
  host: '127.0.0.1',
  port: 0,
  dataDir,
  allowedOrigins: [origin],
});
const browser = spawn(
  process.env.CHROME_BIN || 'chromium',
  [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--remote-debugging-port=0',
    `--user-data-dir=${join(root, 'chrome')}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
let socket;
let closeBrowser;
try {
  const endpoint = await new Promise((resolveEndpoint, reject) => {
    let output = '';
    const timer = setTimeout(
      () => reject(new Error('Chromium startup timed out.')),
      20000,
    );
    browser.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    browser.stderr.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolveEndpoint(match[1]);
      }
    });
    browser.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited ${code}.`));
    });
  });
  socket = new globalThis.WebSocket(endpoint);
  await new Promise((resolveOpen, reject) => {
    socket.addEventListener('open', resolveOpen, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data: message }) => {
    const response = JSON.parse(message);
    const call = pending.get(response.id);
    if (!call) return;
    pending.delete(response.id);
    if (response.error) call.reject(new Error(response.error.message));
    else call.resolve(response.result);
  });
  function send(method, params = {}, sessionId) {
    const id = ++sequence;
    return new Promise((resolveCall, reject) => {
      pending.set(id, { resolve: resolveCall, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  closeBrowser = () => send('Browser.close').catch(() => {});
  const { targetId } = await send('Target.createTarget', {
    url: 'about:blank',
  });
  const { sessionId } = await send('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  const page = (method, params) => send(method, params, sessionId);
  const evaluate = async (expression) => {
    const result = await page('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  async function waitFor(expression) {
    for (let attempt = 0; attempt < 600; attempt += 1) {
      try {
        if (await evaluate(expression)) return;
      } catch {
        /* navigation may replace the context */
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    const context = await evaluate(
      'JSON.stringify({hash: location.hash, active: document.activeElement?.outerHTML.slice(0, 300)})',
    );
    throw new Error(`Timed out waiting for ${expression}. ${context}`);
  }
  const key = async (key, code, windowsVirtualKeyCode) => {
    await page('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      windowsVirtualKeyCode,
      text: key === 'Enter' ? '\r' : undefined,
    });
    await page('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode,
    });
  };
  await page('Page.enable');
  await page('Runtime.enable');
  await page('Accessibility.enable');
  await page('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.gold = { serverInfo: async () => (${JSON.stringify({ port: server.port, token: server.token })}) };`,
  });
  await page('Page.navigate', { url: `${origin}/#/transactions` });
  await waitFor(
    "!!document.querySelector('[data-view=transactions] .windowed-table')",
  );
  const tree = async () =>
    (await page('Accessibility.getFullAXTree')).nodes.filter(
      (node) => !node.ignored,
    );
  const names = (nodes) =>
    nodes.map((node) => node.name?.value).filter(Boolean);
  const initial = await tree();
  if (!names(initial).includes('Skip to main content'))
    throw new Error('Missing skip link.');
  await evaluate("document.querySelector('.skip-link').focus()");
  await key('Enter', 'Enter', 13);
  if (!(await evaluate("document.activeElement.id === 'main-content'")))
    throw new Error('Skip link failed.');
  await evaluate(
    "[...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'New transaction').focus()",
  );
  await key('Enter', 'Enter', 13);
  await waitFor("!!document.querySelector('[role=dialog]')");
  const dialog = await tree();
  if (!dialog.some((node) => node.role?.value === 'dialog'))
    throw new Error('Missing dialog in accessibility tree.');
  await key('Escape', 'Escape', 27);
  await waitFor("!document.querySelector('[role=dialog]')");
  await page('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-motion', value: 'reduce' },
      { name: 'forced-colors', value: 'active' },
    ],
  });
  await evaluate(
    "document.documentElement.style.zoom = '2'; location.hash = '#/settings?section=data'",
  );
  await waitFor("!!document.querySelector('[data-view=settings]')");
  const settings = await tree();
  await evaluate("location.hash = '#/reports'");
  await waitFor("!!document.querySelector('[data-view=reports]')");
  const reports = await tree();
  console.log(
    JSON.stringify({
      transactionNodes: initial.length,
      dialogNodes: dialog.length,
      settingsNodes: settings.length,
      reportNodes: reports.length,
      keyboardSkipAndEscape: true,
      reducedMotion: await evaluate(
        "matchMedia('(prefers-reduced-motion: reduce)').matches",
      ),
      forcedColors: await evaluate(
        "matchMedia('(forced-colors: active)').matches",
      ),
      zoom: await evaluate('document.documentElement.style.zoom'),
    }),
  );
} finally {
  await closeBrowser?.();
  socket?.close();
  if (browser.exitCode === null) {
    await Promise.race([
      new Promise((done) => browser.once('exit', done)),
      new Promise((done) => setTimeout(done, 3000)),
    ]);
  }
  if (browser.exitCode === null) browser.kill();
  await vite.close();
  await server.close();
}

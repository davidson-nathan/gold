/**
 * Development flow: the Vite dev server and Electron are started and stopped
 * together.
 *
 * Vite serves the renderer on http://127.0.0.1:5173 and Electron loads that
 * URL through GOLD_DEV_URL. When Electron exits (the window is closed, or a
 * GOLD_SMOKE=1 run finishes) the dev server is stopped and Electron's exit
 * code is forwarded. SIGINT and SIGTERM stop both processes; neither is ever
 * left running behind this script.
 */

import { spawn } from 'node:child_process';
import { accessSync, constants, readFileSync } from 'node:fs';
import { get } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEV_HOST = '127.0.0.1';
const DEV_PORT = 5173;
const DEV_URL = `http://${DEV_HOST}:${DEV_PORT}`;
const READY_TIMEOUT_MS = 30_000;
const READY_INTERVAL_MS = 150;
const STOP_GRACE_MS = 3000;
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 };

/**
 * Resolves the Electron executable through the `electron` package, which
 * downloads the binary when it is missing. With ELECTRON_OVERRIDE_DIST_PATH
 * set, the package points at that directory instead and downloads nothing.
 */
function resolveElectronBinary() {
  try {
    const executable = require('electron');
    accessSync(executable, constants.X_OK);
    return executable;
  } catch {
    return null;
  }
}

/**
 * Resolves the Vite CLI entry that the package manifest records. The entry
 * in node_modules/.bin is a shell script under pnpm, so it cannot be run by
 * the Node executable that also runs this launcher.
 */
function resolveViteBinary() {
  const manifestPath = require.resolve('vite/package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const relativeBin =
    typeof manifest.bin === 'string' ? manifest.bin : manifest.bin.vite;
  return join(dirname(manifestPath), relativeBin);
}

function isRunning(child) {
  return Boolean(child) && child.exitCode === null && child.signalCode === null;
}

function exited(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      resolve({ code, signal });
    });
  });
}

/**
 * Ends a process with SIGTERM and escalates to SIGKILL when it does not
 * exit within the grace period.
 */
async function stopChild(child) {
  if (!isRunning(child)) {
    return;
  }
  const done = exited(child).catch(() => null);
  const forceKill = setTimeout(() => {
    child.kill('SIGKILL');
  }, STOP_GRACE_MS);
  child.kill('SIGTERM');
  await done;
  clearTimeout(forceKill);
}

/**
 * Polls the dev server until it answers; an early exit of the Vite process
 * or a startup failure is reported instead of waiting for the timeout.
 */
function waitForDevServer(vite) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let settled = false;

    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      vite.off('exit', onExit);
      vite.off('error', onError);
      if (error) {
        reject(error);
        return;
      }
      resolve();
    };
    const onExit = (code, signal) => {
      finish(
        new Error(
          `The Vite dev server exited before it was ready (code ${String(code ?? signal)}).`,
        ),
      );
    };
    const onError = (error) => {
      finish(error);
    };

    vite.on('exit', onExit);
    vite.on('error', onError);

    const attempt = () => {
      if (settled) {
        return;
      }
      if (Date.now() - startedAt > READY_TIMEOUT_MS) {
        finish(
          new Error(
            `The Vite dev server did not start within ${READY_TIMEOUT_MS / 1000} s.`,
          ),
        );
        return;
      }
      const probe = get(`${DEV_URL}/`, (response) => {
        response.resume();
        finish(null);
      });
      probe.on('error', () => {
        setTimeout(attempt, READY_INTERVAL_MS);
      });
    };
    attempt();
  });
}

async function main() {
  const electronBinary = resolveElectronBinary();
  if (!electronBinary) {
    throw new Error(
      'The Electron binary is not installed; run "pnpm exec install-electron" first.',
    );
  }

  const vite = spawn(
    process.execPath,
    [
      resolveViteBinary(),
      '--port',
      String(DEV_PORT),
      '--strictPort',
      '--host',
      DEV_HOST,
    ],
    { cwd: PROJECT_ROOT, stdio: 'inherit' },
  );
  vite.on('error', (error) => {
    console.error(`[gold] dev: Vite error: ${error.message}`);
  });
  let electronProcess = null;
  let interrupted = null;

  const onSignal = (signal) => {
    if (interrupted === null) {
      interrupted = signal;
    }
    stopChild(electronProcess);
    stopChild(vite);
  };
  const signalHandlers = new Map();
  for (const signal of Object.keys(SIGNAL_EXIT_CODES)) {
    const handler = () => onSignal(signal);
    signalHandlers.set(signal, handler);
    process.on(signal, handler);
  }

  // The renderer is served by Vite, so a dev server that dies leaves the
  // window with nothing to load from; it is stopped as well.
  vite.on('exit', () => {
    if (isRunning(electronProcess)) {
      stopChild(electronProcess);
    }
  });

  try {
    await waitForDevServer(vite);
    electronProcess = spawn(electronBinary, [PROJECT_ROOT], {
      cwd: PROJECT_ROOT,
      stdio: 'inherit',
      env: { ...process.env, GOLD_DEV_URL: DEV_URL },
    });
    electronProcess.on('error', (error) => {
      console.error(`[gold] dev: Electron error: ${error.message}`);
    });
    const outcome = await exited(electronProcess);
    process.exitCode = interrupted
      ? SIGNAL_EXIT_CODES[interrupted]
      : (outcome.code ?? 1);
  } finally {
    await stopChild(electronProcess);
    await stopChild(vite);
    for (const [signal, handler] of signalHandlers) {
      process.off(signal, handler);
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(
    `[gold] dev: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}

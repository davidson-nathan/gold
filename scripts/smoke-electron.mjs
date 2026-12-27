/**
 * Runs the startup smoke check of the desktop shell and forwards its result.
 *
 * Electron is started in smoke mode (GOLD_SMOKE=1) against a temporary user
 * data directory, under `xvfb-run -a` with the X11 ozone platform forced, so
 * no window appears on the desktop, and with the sandbox and GPU switched off
 * for this headless run only. Without `xvfb-run` the script refuses to run
 * unless GOLD_SMOKE_ALLOW_DISPLAY=1 opts into the current display. When
 * GOLD_SMOKE_BINARY names an executable, that packaged binary is run instead
 * of the development Electron binary, without an application directory
 * argument. The process must print a `GOLD_SMOKE_OK` line and exit 0 for this
 * script to exit 0; a missing result, a failure line, a crash or the 90 s
 * timeout all exit 1.
 */

import { spawn } from 'node:child_process';
import {
  accessSync,
  constants,
  existsSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const requestedTimeout = Number(process.env.GOLD_SMOKE_TIMEOUT_MS);
const TIMEOUT_MS =
  Number.isSafeInteger(requestedTimeout) &&
  requestedTimeout >= 90_000 &&
  requestedTimeout <= 600_000
    ? requestedTimeout
    : 90_000;
const OK_MARKER = 'GOLD_SMOKE_OK';
const FAIL_MARKER = 'GOLD_SMOKE_FAIL';
const HEADLESS_FLAGS = [
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--ozone-platform=x11',
];
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 };

/**
 * Resolves the Electron executable through the `electron` package, which
 * downloads the binary when it is missing. With ELECTRON_OVERRIDE_DIST_PATH
 * set, the package points at that directory instead and downloads nothing.
 */
function resolveElectronBinary() {
  try {
    const executable = createRequire(import.meta.url)('electron');
    accessSync(executable, constants.X_OK);
    return executable;
  } catch {
    return null;
  }
}

function findExecutable(name) {
  const directories = (process.env.PATH ?? '').split(delimiter);
  for (const directory of directories) {
    if (directory.length === 0) {
      continue;
    }
    const candidate = join(directory, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Keep searching the remaining directories.
    }
  }
  return null;
}

function report(reason) {
  process.stdout.write(`${FAIL_MARKER} ${reason}\n`);
  process.exitCode = 1;
}

function describeExit(outcome) {
  if (outcome.code !== null) {
    return `code ${outcome.code}`;
  }
  return `signal ${String(outcome.signal)}`;
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      resolve({ code, signal });
    });
  });
}

/**
 * The child leads its own process group, so the whole tree (Xvfb included)
 * ends at once.
 */
function killProcessGroup(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

async function main() {
  const requestedBinary = process.env.GOLD_SMOKE_BINARY ?? '';
  const packaged = requestedBinary.length > 0;
  let electronBinary;
  if (packaged) {
    // Relative paths are resolved from the project root, which is also the
    // working directory of the spawned process.
    electronBinary = resolve(PROJECT_ROOT, requestedBinary);
    try {
      accessSync(electronBinary, constants.X_OK);
    } catch {
      report(`GOLD_SMOKE_BINARY is not an executable: ${requestedBinary}`);
      return;
    }
  } else {
    const entryPage = join(
      process.env.GOLD_SMOKE_RENDERER_DIR ||
        join(PROJECT_ROOT, 'dist', 'renderer'),
      'index.html',
    );
    if (!existsSync(entryPage)) {
      report('the renderer bundle is missing; run "pnpm run build" first.');
      return;
    }
    electronBinary = resolveElectronBinary();
    if (!electronBinary) {
      report(
        'the Electron binary is not installed; run "pnpm exec install-electron" first.',
      );
      return;
    }
  }

  const xvfbRun = findExecutable('xvfb-run');
  if (!xvfbRun && process.env.GOLD_SMOKE_ALLOW_DISPLAY !== '1') {
    report(
      'xvfb-run is not installed; install it (on Debian: apt install xvfb) or set GOLD_SMOKE_ALLOW_DISPLAY=1 to use the current display.',
    );
    return;
  }
  const userDataDir = mkdtempSync(join(tmpdir(), 'gold-smoke-'));
  // The smoke run must exercise the production entry point, so a development
  // URL from the surrounding environment is never passed through.
  const { GOLD_DEV_URL, ...env } = process.env;
  // Dropping the Wayland display and forcing an X11 session keeps Electron on
  // the Xvfb display instead of the user's real compositor.
  delete env.WAYLAND_DISPLAY;
  const childEnv = {
    ...env,
    GOLD_SMOKE: '1',
    GOLD_USER_DATA_DIR: userDataDir,
    GOLD_SMOKE_SHOTS_DIR: join(userDataDir, 'shots'),
    XDG_SESSION_TYPE: 'x11',
    ELECTRON_OZONE_PLATFORM_HINT: 'x11',
  };
  // A packaged binary already contains the application, so it takes no
  // application directory argument.
  const appArguments = packaged ? [] : [PROJECT_ROOT];
  const command = xvfbRun ?? electronBinary;
  const args = xvfbRun
    ? ['-a', electronBinary, ...appArguments, ...HEADLESS_FLAGS]
    : [...appArguments, ...HEADLESS_FLAGS];

  const child = spawn(command, args, {
    cwd: PROJECT_ROOT,
    env: childEnv,
    detached: true,
    stdio: ['inherit', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    output += chunk;
    process.stdout.write(chunk);
  });

  const onSignal = (signal) => {
    report(`interrupted by ${signal}`);
    killProcessGroup(child);
    rmSync(userDataDir, { recursive: true, force: true });
    process.exit(SIGNAL_EXIT_CODES[signal] ?? 1);
  };
  const signalHandlers = new Map();
  for (const signal of Object.keys(SIGNAL_EXIT_CODES)) {
    const handler = () => onSignal(signal);
    signalHandlers.set(signal, handler);
    process.on(signal, handler);
  }

  const timer = setTimeout(() => {
    report(`the smoke run did not finish within ${TIMEOUT_MS / 1000} s`);
    killProcessGroup(child);
  }, TIMEOUT_MS);

  let outcome;
  try {
    outcome = await waitForExit(child);
  } catch (error) {
    outcome = { code: null, signal: null };
    report(`${command} could not be started: ${error.message}`);
  }

  clearTimeout(timer);
  for (const [signal, handler] of signalHandlers) {
    process.off(signal, handler);
  }
  rmSync(userDataDir, { recursive: true, force: true });

  const succeeded = outcome.code === 0 && output.includes(OK_MARKER);
  if (!succeeded && !output.includes(FAIL_MARKER)) {
    report(`Electron exited with ${describeExit(outcome)} without a result`);
  }
  process.exitCode = succeeded ? 0 : 1;
}

try {
  await main();
} catch (error) {
  report(error instanceof Error ? error.message : String(error));
}

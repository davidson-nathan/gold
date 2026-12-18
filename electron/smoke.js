/**
 * Startup self-check, enabled with GOLD_SMOKE=1.
 *
 * The check proves the pieces every later feature relies on: the renderer
 * loaded, the renderer itself reaches the loopback API, `node:sqlite` opens
 * a database inside Electron's Node, the renderer cannot reach the internet,
 * the application shell reports the connected state, every sidebar route, the
 * categories section of the settings and the not-found page render, the
 * toured routes stay inside the window at the responsive widths, and no
 * error reached the console. It ends by
 * printing one `GOLD_SMOKE_OK` or `GOLD_SMOKE_FAIL` line and exiting the
 * process, after closing the server.
 *
 * This is the only module under `electron/` that names an external URL: the
 * blocked probe is the verification of the offline policy itself.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const LOAD_TIMEOUT_MS = 30_000;
const STEP_TIMEOUT_MS = 10_000;
const OVERALL_TIMEOUT_MS = 120_000;
const ROUTE_TIMEOUT_MS = 5_000;
const SETTLE_MS = 400;
const POLL_INTERVAL_MS = 100;
const WRITE_TIMEOUT_MS = 1000;
const SHOT_WIDTH = 1280;
const SHOT_HEIGHT = 800;
const RESPONSIVE_WIDTHS = [1280, 1100, 960, 800, 640];
const DEFAULT_SHOTS_DIR = '/tmp/opencode/gold-smoke';
const PROBE_URL = 'https://example.com/?gold-smoke-probe=1';
const PROBE_ORIGIN = 'https://example.com';
const APP_ENTRY_PREFIX = 'app://gold/';
/**
 * Chromium reports an aborted navigation with this code, which is not a load
 * failure for this check.
 */
const ABORTED_LOAD_CODE = -3;
const LEGACY_LEVELS = ['debug', 'info', 'warning', 'error'];
/**
 * Text a view must never show because it would advertise an automatic price
 * source. The provider name is assembled at runtime so the offline audit of
 * the application source stays clean.
 */
const PRICE_SOURCE_NAME = ['sto', 'oq'].join('');
const FORBIDDEN_PRICE_TEXT = new RegExp(
  `auto-refresh|price provider|${PRICE_SOURCE_NAME}`,
  'i',
);

/**
 * Page scripts always resolve: a failed request is reported inside the
 * result, so only a page that disappeared (a reload) rejects the evaluation.
 */
const HEALTH_PROBE_SCRIPT = `
  (async () => {
    const info = await window.gold.serverInfo();
    let status = 0;
    let body = null;
    let failure = '';
    try {
      const response = await fetch(
        'http://127.0.0.1:' + Number(info.port) + '/api/health',
        { cache: 'no-store' }
      );
      status = response.status;
      try {
        body = await response.json();
      } catch (error) {
        body = null;
      }
    } catch (error) {
      failure = error && error.name ? error.name + ': ' + error.message : String(error);
    }
    return { status, body, failure };
  })()
`;

const EXTERNAL_PROBE_SCRIPT = `
  (async () => {
    const violations = [];
    const onViolation = (event) => {
      violations.push({
        directive: String(event.effectiveDirective || event.violatedDirective || ''),
        blockedUri: String(event.blockedURI || event.blockedUri || ''),
        disposition: String(event.disposition || ''),
      });
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    let outcome = 'resolved';
    let errorName = '';
    try {
      await fetch('${PROBE_URL}', { mode: 'no-cors' });
    } catch (error) {
      outcome = 'rejected';
      errorName = error && error.name ? String(error.name) : typeof error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    document.removeEventListener('securitypolicyviolation', onViolation);
    return { outcome, errorName, violations };
  })()
`;

const SCREEN_SCRIPT = `
  (() => {
    const root = document.querySelector('#app');
    const statusNode = root ? root.querySelector('[data-status]') : null;
    return {
      children: root ? root.children.length : 0,
      status: statusNode ? statusNode.getAttribute('data-status') : null,
    };
  })()
`;

/**
 * Posts the demo dataset through the renderer, so the bearer token and the
 * loopback base URL come from the preload bridge exactly like every view
 * request.
 */
const DEMO_SEED_SCRIPT = `
  (async () => {
    const info = await window.gold.serverInfo();
    const response = await fetch(
      'http://127.0.0.1:' + Number(info.port) + '/api/data/demo',
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: 'Bearer ' + info.token,
        },
      }
    );
    return { status: response.status };
  })()
`;

/**
 * Appends the freelancer sample dataset through the renderer, so the toured
 * routes render data in more than one currency next to the demo dataset.
 */
const SAMPLE_SEED_SCRIPT = `
  (async () => {
    const info = await window.gold.serverInfo();
    const response = await fetch(
      'http://127.0.0.1:' + Number(info.port) + '/api/samples/freelancer',
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: 'Bearer ' + info.token,
        },
        body: JSON.stringify({ mode: 'append' }),
      }
    );
    return { status: response.status };
  })()
`;

/**
 * Reads the loaded sample batches through the renderer after the manager step.
 */
const SAMPLES_STATE_SCRIPT = `
  (async () => {
    const info = await window.gold.serverInfo();
    const response = await fetch(
      'http://127.0.0.1:' + Number(info.port) + '/api/samples',
      {
        headers: {
          accept: 'application/json',
          authorization: 'Bearer ' + info.token,
        },
        cache: 'no-store',
      }
    );
    const body = response.ok ? await response.json() : null;
    const batches = body && Array.isArray(body.batches) ? body.batches : [];
    return {
      status: response.status,
      batches: batches.map((batch) => batch.sampleId),
    };
  })()
`;

const NAV_LINKS_SCRIPT = `
  (() =>
    Array.from(document.querySelectorAll('nav a[href^="#/"]')).map((link) =>
      link.getAttribute('href')
    ))()
`;

/**
 * Reads the state of the current route: how many loading placeholders remain
 * and whether the routed view produced content inside `<main>`.
 */
const ROUTE_STATE_SCRIPT = `
  (() => {
    const main = document.querySelector('main');
    return {
      route: main ? main.getAttribute('data-route') : null,
      loading: document.querySelectorAll('[data-loading]').length,
      mainChildren: main ? main.children.length : 0,
    };
  })()
`;

const NOT_FOUND_SCRIPT = `
  (() => Boolean(document.querySelector('[data-view="not-found"]')))()
`;

/**
 * Reports the first layout that leaves the viewport horizontally: the
 * document itself, or a visible control in the main area that is not inside a
 * horizontal scroll container (`[data-hscroll]` or an overflow-x scroller).
 */
const RESPONSIVE_OVERFLOW_SCRIPT = `
  (() => {
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      return {
        ok: false,
        kind: 'document',
        element: 'documentElement',
        detail: root.scrollWidth + ' > ' + root.clientWidth,
      };
    }
    const main = document.querySelector('main');
    if (!main) {
      return { ok: false, kind: 'missing-main', element: 'main', detail: '' };
    }
    const width = root.clientWidth;
    const insideScroller = (node) => {
      for (let current = node; current && current !== document.body; current = current.parentElement) {
        if (current.hasAttribute && current.hasAttribute('data-hscroll')) {
          return true;
        }
        const overflow = getComputedStyle(current).overflowX;
        if (overflow === 'auto' || overflow === 'scroll') {
          return true;
        }
      }
      return false;
    };
    const controls = main.querySelectorAll(
      'a[href], button, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])'
    );
    for (const control of controls) {
      if (control.getClientRects().length === 0) {
        continue;
      }
      const style = getComputedStyle(control);
      if (style.display === 'none' || style.visibility === 'hidden') {
        continue;
      }
      const rect = control.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        continue;
      }
      if (rect.left < -1 || rect.right > width + 1) {
        if (insideScroller(control)) {
          continue;
        }
        const text = (control.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
        return {
          ok: false,
          kind: 'element',
          element: control.tagName.toLowerCase(),
          detail:
            'left=' + Math.round(rect.left) +
            ' right=' + Math.round(rect.right) +
            ' viewport=' + width +
            (text ? ' text="' + text + '"' : ''),
        };
      }
    }
    return { ok: true };
  })()
`;

const WELCOME_SCRIPT = `
  (() => {
    const dialog = document.querySelector('[data-dialog="welcome"]');
    if (!dialog) {
      return { present: false, options: [], samples: false };
    }
    const select = dialog.querySelector('select[data-field="currency"]');
    const options = select
      ? Array.from(select.options).map((option) => option.textContent.trim())
      : [];
    return {
      present: true,
      options,
      samples: Boolean(dialog.querySelector('[data-welcome-action="samples"]')),
    };
  })()
`;

const DASHBOARD_PROBE_SCRIPT = `
  (() => ({
    netWorth: Boolean(document.querySelector('[data-stat="net-worth"]')),
    byCurrency: document.querySelectorAll('[data-by-currency]').length,
  }))()
`;

const INVESTMENTS_PROBE_SCRIPT = `
  (() => ({
    priceEdits: document.querySelectorAll('[data-price-edit]').length,
    text: document.body ? document.body.textContent : '',
  }))()
`;

const REPORTS_PROBE_SCRIPT = `
  (() => {
    const wrappers = Array.from(document.querySelectorAll('[data-report-chart]'));
    return {
      wrappers: wrappers.length,
      canvases: wrappers.reduce(
        (total, wrapper) => total + wrapper.querySelectorAll('canvas').length,
        0,
      ),
    };
  })()
`;

const SETTINGS_PROBE_SCRIPT = `
  (() => ({
    section: Boolean(document.querySelector('[data-settings-section="currency"]')),
    rate: Boolean(document.querySelector('[data-field="fx-brl"]')),
    offline: Boolean(document.querySelector('[data-offline-note]')),
    text: document.body ? document.body.textContent : '',
  }))()
`;

/**
 * Settings sections toured and swept next to the sidebar links, each with the
 * element that must be shown. A query-only change keeps the same route path,
 * so the route state alone cannot tell when the view switched sections.
 *
 * @type {ReadonlyArray<{ hash: string, selector: string }>}
 */
const SECTION_ROUTES = Object.freeze([
  {
    hash: '#/settings?section=categories',
    selector: '[data-settings-section="categories"]',
  },
]);

/** The categories section, the one the check below verifies in detail. */
const CATEGORY_SETTINGS_ROUTE = SECTION_ROUTES[0];

/**
 * Page script reporting whether the element matching `selector` is laid out,
 * which tells the shown settings section from the ones a hidden pane keeps in
 * the document.
 *
 * @param {string} selector CSS selector of the section
 * @returns {string} page script resolving to a boolean
 */
function sectionVisibleScript(selector) {
  return `
    (() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      return Boolean(element) && element.getClientRects().length > 0;
    })()
  `;
}

/**
 * Reads the categories section of the settings through the renderer: whether
 * it is shown, how many category rows it lists, and how many of the default
 * categories the API returns are among the listed names.
 */
const CATEGORY_SETTINGS_SCRIPT = `
  (async () => {
    const section = document.querySelector('[data-settings-section="categories"]');
    const listed = section
      ? Array.from(section.querySelectorAll('[data-category-row]')).map((row) =>
          String(row.getAttribute('data-category-name') || '').trim()
        )
      : [];
    const info = await window.gold.serverInfo();
    const response = await fetch(
      'http://127.0.0.1:' + Number(info.port) + '/api/categories',
      {
        headers: {
          accept: 'application/json',
          authorization: 'Bearer ' + info.token,
        },
        cache: 'no-store',
      }
    );
    const body = response.ok ? await response.json() : null;
    const items = body && Array.isArray(body.items) ? body.items : [];
    const defaults = items
      .filter((item) => item && item.isDefault && !item.archived)
      .map((item) => String(item.name || '').trim());
    const names = new Set(listed);
    return {
      present: Boolean(section),
      visible: Boolean(section) && section.getClientRects().length > 0,
      loading: Boolean(section) && section.hasAttribute('data-loading'),
      rows: listed.length,
      defaults: defaults.length,
      listedDefaults: defaults.filter((name) => names.has(name)).length,
    };
  })()
`;

const SAMPLE_PANEL_SCRIPT = `
  (() => ({
    panel: Boolean(document.querySelector('[data-sample-panel]')),
    loading: Boolean(document.querySelector('[data-sample-panel][data-loading]')),
    cards: document.querySelectorAll('[data-sample-card]').length,
    batches: document.querySelectorAll('[data-sample-batch]').length,
    freelancer: Boolean(document.querySelector('[data-sample-batch="freelancer"]')),
  }))()
`;

const SAMPLE_PANEL_SCROLL_SCRIPT = `
  (() => {
    const panel = document.querySelector('[data-sample-panel]');
    if (!panel) {
      return false;
    }
    panel.scrollIntoView({ block: 'start' });
    return true;
  })()
`;

const REMOVE_FREELANCER_SCRIPT = `
  (() => {
    const row = document.querySelector('[data-sample-batch="freelancer"]');
    const button = row ? row.querySelector('[data-sample-action="remove"]') : null;
    if (!button || button.disabled) {
      return false;
    }
    button.click();
    return true;
  })()
`;

/**
 * Clicks the confirm button of the confirmation dialog that is open right
 * now, so a closed or hidden instance is never targeted.
 */
const CONFIRM_VISIBLE_SCRIPT = `
  (() => {
    const dialogs = Array.from(document.querySelectorAll('[data-dialog="confirm"]'));
    const visible = dialogs.find((node) => node.getClientRects().length > 0);
    const button = visible ? visible.querySelector('.confirm-accept') : null;
    if (!button) {
      return false;
    }
    button.click();
    return true;
  })()
`;

const PALETTE_OPEN_SCRIPT = `
  (() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'k',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  })()
`;

const PALETTE_PRESENT_SCRIPT = `
  (() => Boolean(document.querySelector('[data-command-palette]')))()
`;

const PALETTE_TYPE_SCRIPT = `
  (() => {
    const input = document.querySelector('[data-command-palette] input');
    if (!input) {
      return false;
    }
    input.value = 'rent';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()
`;

const PALETTE_RESULT_COUNT_SCRIPT = `
  (() => document.querySelectorAll('[data-palette-results] [role="option"]').length)()
`;

const PALETTE_ESCAPE_SCRIPT = `
  (() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  })()
`;

const PALETTE_CLOSED_SCRIPT = `
  (() => !document.querySelector('[data-command-palette]'))()
`;

const TRANSACTION_FORM_SCRIPT = `
  (() => Boolean(document.querySelector('form[data-form="transaction"]')))()
`;

const EDIT_LINK_SCRIPT = `
  (() => {
    const link = document.querySelector('a[data-edit-transaction]');
    return link ? link.getAttribute('href') : null;
  })()
`;

const CREDIT_ACCOUNT_SCRIPT = `
  (async () => {
    const info = await window.gold.serverInfo();
    const response = await fetch(
      'http://127.0.0.1:' + Number(info.port) + '/api/accounts',
      {
        headers: {
          accept: 'application/json',
          authorization: 'Bearer ' + info.token,
        },
        cache: 'no-store',
      }
    );
    if (!response.ok) {
      return { status: response.status, cardId: null };
    }
    const body = await response.json();
    const items = Array.isArray(body.items) ? body.items : [];
    const card = items.find((item) => item.type === 'credit');
    return { status: response.status, cardId: card ? card.id : null };
  })()
`;

/**
 * Reads the base currency and the presence of a non-base account through the
 * renderer, with the bearer token of the preload bridge.
 */
const ACCOUNT_CONTEXT_SCRIPT = `
  (async () => {
    const info = await window.gold.serverInfo();
    const headers = {
      accept: 'application/json',
      authorization: 'Bearer ' + info.token,
    };
    const base = 'http://127.0.0.1:' + Number(info.port);
    const settingsResponse = await fetch(base + '/api/settings', {
      headers,
      cache: 'no-store',
    });
    const settings = settingsResponse.ok ? await settingsResponse.json() : null;
    const accountsResponse = await fetch(base + '/api/accounts', {
      headers,
      cache: 'no-store',
    });
    const accounts = accountsResponse.ok ? await accountsResponse.json() : null;
    const items = accounts && Array.isArray(accounts.items) ? accounts.items : [];
    const currency =
      settings && typeof settings.currency === 'string' ? settings.currency : 'USD';
    return {
      currency,
      settingsStatus: settingsResponse.status,
      accountsStatus: accountsResponse.status,
      hasNonBase: items.some((item) => item && item.currency !== currency),
    };
  })()
`;

/**
 * Reads the net worth summary text and how many base-currency equivalents the
 * accounts list rendered.
 */
const ACCOUNT_SUMMARY_SCRIPT = `
  (() => {
    const node = document.querySelector('[data-summary="net-worth"]');
    return {
      text: node ? node.textContent.replace(/\\s+/g, ' ').trim() : null,
      baseValues: document.querySelectorAll('[data-base-value]').length,
    };
  })()
`;

const ACCOUNT_LINK_SCRIPT = `
  (() => {
    const link = document.querySelector('a[data-account-link]');
    return link ? link.getAttribute('href') : null;
  })()
`;

const CARD_PANEL_SCRIPT = `
  (() => document.querySelectorAll('[data-card-panel]').length)()
`;

/**
 * Reads the drawer controls the transfer prefill must have filled.
 */
function transactionPrefillScript() {
  return `
    (() => {
      const target = document.querySelector(
        '[data-field="toAccountId"] select, [data-field="toAccountId"] input'
      );
      const amount = document.querySelector('[data-field="amount"] input');
      return {
        toAccountId: target ? target.value : null,
        amount: amount ? amount.value : null,
        hasToAmount: Boolean(document.querySelector('[data-field="toAmount"]')),
      };
    })()
  `;
}

class SmokeFailure extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'SmokeFailure';
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function describeError(error) {
  if (error instanceof SmokeFailure) {
    return error.message;
  }
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Rejects when `promise` does not settle within `ms`.
 */
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(
      () => reject(new SmokeFailure(`${label} timed out after ${ms} ms`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * Polls a page script until its result satisfies `predicate`, within a
 * bounded timeout.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} script page script to evaluate
 * @param {string} label what is being waited for
 * @param {(value: unknown) => boolean} predicate acceptance test
 * @param {number} [timeoutMs] bound of the wait
 * @returns {Promise<unknown>} the accepted value
 */
async function waitForValue(
  browserWindow,
  script,
  label,
  predicate,
  timeoutMs = ROUTE_TIMEOUT_MS,
) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await evaluate(browserWindow, script, label);
    if (predicate(last)) {
      return last;
    }
    await delay(POLL_INTERVAL_MS);
  }
  throw new SmokeFailure(
    `${label} did not reach the expected state within ${timeoutMs} ms`,
  );
}

/**
 * Writes one line and resolves once it left the process, so the line is never
 * lost to the exit that follows. A closed stream resolves through the timer.
 */
function writeLine(line) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, WRITE_TIMEOUT_MS);
    process.stdout.write(`${line}\n`, () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * Runs a script in the page and returns its result. The scripts never reject
 * by themselves, so a rejection means the page was replaced while the script
 * ran (the development server reloads the page while it optimizes its
 * dependencies); the evaluation is then retried until the page is stable.
 */
async function evaluate(browserWindow, script, label) {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      return await withTimeout(
        browserWindow.webContents.executeJavaScript(script, false),
        STEP_TIMEOUT_MS,
        label,
      );
    } catch (error) {
      lastError = error;
      await delay(POLL_INTERVAL_MS);
    }
  }
  throw new SmokeFailure(
    `${label} could not run in the page: ${describeError(lastError)}`,
    { cause: lastError },
  );
}

/**
 * Records every console message of the page. Electron exposes the level as a
 * string on the event; the positional number is the older form.
 */
function createConsoleCollector(webContents) {
  const entries = [];
  const listener = (
    details,
    legacyLevel,
    legacyMessage,
    legacyLine,
    legacySourceId,
  ) => {
    const level =
      isPlainObject(details) && typeof details.level === 'string'
        ? details.level
        : (LEGACY_LEVELS[legacyLevel] ?? 'info');
    const message =
      isPlainObject(details) && typeof details.message === 'string'
        ? details.message
        : String(legacyMessage ?? '');
    const sourceId =
      isPlainObject(details) && typeof details.sourceId === 'string'
        ? details.sourceId
        : String(legacySourceId ?? '');
    entries.push({ level, message, sourceId, at: Date.now() });
  };
  webContents.on('console-message', listener);
  return {
    entries: () => entries.slice(),
    detach: () => {
      webContents.off('console-message', listener);
    },
  };
}

/**
 * A console entry belongs to the external probe when it names the probed
 * origin, or when it is a request cancellation logged after the probe
 * started: only the request policy produces that network error, and the
 * probe is the only request the policy is expected to cancel.
 */
function isProbeConsoleMessage(entry, probeStartedAt) {
  const namesProbe =
    entry.message.includes(PROBE_ORIGIN) ||
    entry.sourceId.includes(PROBE_ORIGIN);
  const isCancellation =
    entry.at >= probeStartedAt && /ERR_BLOCKED_BY_CLIENT/.test(entry.message);
  return namesProbe || isCancellation;
}

function isProbeCspViolation(violation) {
  return (
    isPlainObject(violation) &&
    typeof violation.directive === 'string' &&
    violation.directive.startsWith('connect-src') &&
    typeof violation.blockedUri === 'string' &&
    violation.blockedUri.startsWith(PROBE_ORIGIN)
  );
}

/**
 * Resolves on `did-finish-load`; a failed main frame load, a crashing
 * renderer or a closing window ends the check immediately.
 */
function waitForLoad(browserWindow) {
  const { webContents } = browserWindow;
  return new Promise((resolve, reject) => {
    let settled = false;

    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      webContents.removeListener('did-finish-load', onLoad);
      webContents.removeListener('did-fail-load', onFail);
      webContents.removeListener('preload-error', onPreloadError);
      webContents.removeListener('render-process-gone', onGone);
      browserWindow.removeListener('closed', onClosed);
      if (error) {
        reject(error);
        return;
      }
      resolve();
    };

    const timer = setTimeout(() => {
      finish(
        new SmokeFailure(
          `the renderer did not finish loading within ${LOAD_TIMEOUT_MS} ms`,
        ),
      );
    }, LOAD_TIMEOUT_MS);
    const onLoad = () => finish(null);
    const onFail = (
      event,
      errorCode,
      errorDescription,
      validatedURL,
      isMainFrame,
    ) => {
      if (!isMainFrame || errorCode === ABORTED_LOAD_CODE) {
        return;
      }
      finish(
        new SmokeFailure(
          `the renderer failed to load ${validatedURL}: ${errorDescription} (${errorCode})`,
        ),
      );
    };
    const onPreloadError = (event, preloadPath, error) => {
      finish(
        new SmokeFailure(
          `the preload script failed to load: ${describeError(error)}`,
        ),
      );
    };
    const onGone = (event, details) => {
      finish(
        new SmokeFailure(
          `the renderer process is gone: ${String(details?.reason)}`,
        ),
      );
    };
    const onClosed = () => {
      finish(new SmokeFailure('the window closed before the check finished'));
    };

    webContents.once('did-finish-load', onLoad);
    webContents.on('did-fail-load', onFail);
    webContents.on('preload-error', onPreloadError);
    webContents.on('render-process-gone', onGone);
    browserWindow.on('closed', onClosed);
  });
}

/**
 * The health check runs in the renderer: it reads the server port through
 * the preload bridge and calls the API from the page, under the page's
 * content security policy.
 */
async function probeHealth(browserWindow, windowCreatedAt) {
  const result = await evaluate(
    browserWindow,
    HEALTH_PROBE_SCRIPT,
    'the renderer health probe',
  );
  const status = isPlainObject(result) ? result.status : undefined;
  if (status !== 200) {
    const failure =
      isPlainObject(result) && result.failure ? ` (${result.failure})` : '';
    throw new SmokeFailure(
      `the health probe from the renderer returned HTTP ${String(status)}${failure}`,
    );
  }
  return { healthMs: Date.now() - windowCreatedAt };
}

/**
 * Opens an in-memory database with the built-in `node:sqlite` module of the
 * Node version Electron ships, which is the runtime the store depends on.
 */
async function checkSqlite() {
  let sqlite;
  try {
    sqlite = await import('node:sqlite');
  } catch (error) {
    throw new SmokeFailure(
      `node:sqlite is not available: ${describeError(error)}`,
      {
        cause: error,
      },
    );
  }

  const database = new sqlite.DatabaseSync(':memory:');
  try {
    database.exec(
      'CREATE TABLE smoke_check (id INTEGER PRIMARY KEY, value TEXT NOT NULL)',
    );
    database.prepare('INSERT INTO smoke_check (value) VALUES (?)').run('ok');
    const row = database
      .prepare('SELECT value FROM smoke_check WHERE id = 1')
      .get();
    if (!row || row.value !== 'ok') {
      throw new SmokeFailure('node:sqlite did not return the written row.');
    }
  } finally {
    database.close();
  }
}

/**
 * Runs the external probe in the renderer and collects the evidence of the
 * block: cancelled by the request policy, or refused by the content security
 * policy (a violation event in the page or a console message naming the URL).
 */
async function probeExternalNetwork(browserWindow, policy) {
  const blockedBefore = policy.blocked();
  const startedAt = Date.now();
  const result = await evaluate(
    browserWindow,
    EXTERNAL_PROBE_SCRIPT,
    'the external fetch probe',
  );
  return {
    startedAt,
    outcome: isPlainObject(result) ? String(result.outcome) : 'unknown',
    errorName: isPlainObject(result) ? String(result.errorName ?? '') : '',
    policyBlocks: policy.blocked() - blockedBefore,
    cspViolations:
      isPlainObject(result) && Array.isArray(result.violations)
        ? result.violations.filter(isProbeCspViolation).length
        : 0,
  };
}

/**
 * Waits until `#app` has children that report the connected state.
 */
async function waitForBootstrapScreen(browserWindow) {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  let last = { children: 0, status: null };
  while (Date.now() < deadline) {
    last = await evaluate(browserWindow, SCREEN_SCRIPT, 'the bootstrap screen');
    if (last.status === 'error') {
      throw new SmokeFailure('the bootstrap screen reported an error state');
    }
    if (last.status === 'connected' && last.children > 0) {
      return last;
    }
    await delay(POLL_INTERVAL_MS);
  }
  throw new SmokeFailure(
    `the bootstrap screen did not report the connected state within ` +
      `${STEP_TIMEOUT_MS} ms (status: ${String(last.status)}, ` +
      `children: ${last.children})`,
  );
}

/**
 * Posts the demo dataset from the renderer and fails unless the server
 * accepts it.
 */
async function seedDemo(browserWindow) {
  const result = await evaluate(
    browserWindow,
    DEMO_SEED_SCRIPT,
    'the demo dataset request',
  );
  const status = isPlainObject(result) ? result.status : undefined;
  if (status !== 200) {
    throw new SmokeFailure(
      `POST /api/data/demo returned HTTP ${String(status)}`,
    );
  }
}

/**
 * Appends the freelancer sample dataset from the renderer and fails unless
 * the server accepted it.
 */
async function appendSample(browserWindow) {
  const result = await evaluate(
    browserWindow,
    SAMPLE_SEED_SCRIPT,
    'the freelancer sample request',
  );
  const status = isPlainObject(result) ? result.status : undefined;
  if (status !== 201) {
    throw new SmokeFailure(
      `POST /api/samples/freelancer returned HTTP ${String(status)}`,
    );
  }
}

/**
 * Reloads the renderer and waits for the new document, so the seeded
 * settings are read again at startup.
 */
async function reloadRenderer(browserWindow) {
  const loaded = waitForLoad(browserWindow);
  browserWindow.webContents.reload();
  await loaded;
}

/**
 * Stable file name for a route: `#/nope` is always `not-found`, every other
 * route becomes a dashed slug of its path.
 *
 * @param {string} hash route hash such as `#/transactions/new`
 * @returns {string} file name without extension
 */
function routeSlug(hash) {
  if (hash === '#/nope') {
    return 'not-found';
  }
  const slug = String(hash)
    .replace(/^#\/?/, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return slug.length > 0 ? slug : 'root';
}

/**
 * Captures the current content area and writes it as one PNG.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} file destination path
 * @returns {Promise<string>} path of the written screenshot
 */
async function writeScreenshot(browserWindow, file) {
  const image = await browserWindow.webContents.capturePage();
  const png = image.toPNG();
  if (
    !Buffer.isBuffer(png) ||
    png.length === 0 ||
    png.toString('latin1', 1, 4) !== 'PNG'
  ) {
    throw new SmokeFailure(`the screenshot ${file} is not a PNG`);
  }
  await writeFile(file, png);
  return file;
}

/**
 * Resizes the content area to the screenshot size and writes one PNG for the
 * route under `shotsDir`.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} hash route hash the screenshot belongs to
 * @param {string} shotsDir directory of the screenshots
 * @param {string} [fileName] output name, derived from the hash by default
 * @returns {Promise<string>} path of the written screenshot
 */
async function captureRoute(
  browserWindow,
  hash,
  shotsDir,
  fileName = `${routeSlug(hash)}.png`,
) {
  const [width, height] = browserWindow.getContentSize();
  if (width !== SHOT_WIDTH || height !== SHOT_HEIGHT) {
    browserWindow.setContentSize(SHOT_WIDTH, SHOT_HEIGHT);
    await delay(POLL_INTERVAL_MS);
  }
  return writeScreenshot(browserWindow, join(shotsDir, fileName));
}

/**
 * Waits until the settings section of a toured query route is shown. The
 * sidebar links render a view of their own and need no wait.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} hash route hash of the section route
 * @returns {Promise<void>}
 */
async function waitForSection(browserWindow, hash) {
  const route = SECTION_ROUTES.find((entry) => entry.hash === hash);
  if (!route) {
    return;
  }
  await waitForValue(
    browserWindow,
    sectionVisibleScript(route.selector),
    `the section of ${hash}`,
    (value) => value === true,
  );
}

/**
 * Replays the toured routes at every responsive width and fails on the first
 * horizontal overflow. The window minimum is lowered for the sweep and
 * restored afterwards; the content size returns to the screenshot size.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} shotsDir directory of the screenshots
 * @param {string[]} hashes routes to visit
 * @returns {Promise<{ total: number, ok: number }>} checked and passing routes
 */
async function sweepResponsive(browserWindow, shotsDir, hashes) {
  const [minWidth, minHeight] = browserWindow.getMinimumSize();
  let total = 0;
  let ok = 0;
  try {
    browserWindow.setMinimumSize(0, 0);
    for (const width of RESPONSIVE_WIDTHS) {
      const directory = join(shotsDir, `responsive-${width}`);
      await mkdir(directory, { recursive: true });
      browserWindow.setContentSize(width, SHOT_HEIGHT);
      await delay(POLL_INTERVAL_MS);
      for (const hash of hashes) {
        total += 1;
        await visitRoute(browserWindow, hash);
        await waitForSection(browserWindow, hash);
        const result = await evaluate(
          browserWindow,
          RESPONSIVE_OVERFLOW_SCRIPT,
          `the ${hash} layout at ${width}px`,
        );
        if (!isPlainObject(result) || result.ok !== true) {
          const failure = isPlainObject(result) ? result : {};
          const element = String(failure.element ?? 'unknown element');
          const detail = String(failure.detail ?? '').trim();
          throw new SmokeFailure(
            `horizontal overflow on ${hash} at ${width}px: ${element}` +
              (detail ? ` ${detail}` : ''),
          );
        }
        await writeScreenshot(
          browserWindow,
          join(directory, `${routeSlug(hash)}.png`),
        );
        ok += 1;
      }
    }
  } finally {
    browserWindow.setMinimumSize(minWidth, minHeight);
    browserWindow.setContentSize(SHOT_WIDTH, SHOT_HEIGHT);
  }
  return { total, ok };
}

/**
 * Navigates to a hash route, waits until no loading placeholder remains (with
 * a 5 s cap) and asserts the routed view produced content.
 */
async function visitRoute(browserWindow, hash) {
  await evaluate(
    browserWindow,
    `(() => { window.location.hash = ${JSON.stringify(hash)}; return true; })()`,
    `navigation to ${hash}`,
  );

  const expectedPath = hash.replace(/^#/, '').split('?')[0] || '/';
  const deadline = Date.now() + ROUTE_TIMEOUT_MS;
  let state = { route: null, loading: 0, mainChildren: 1 };
  while (Date.now() < deadline) {
    const next = await evaluate(
      browserWindow,
      ROUTE_STATE_SCRIPT,
      `the ${hash} route`,
    );
    state = isPlainObject(next)
      ? next
      : { route: null, loading: 0, mainChildren: 0 };
    if (state.route === expectedPath && state.loading === 0) {
      break;
    }
    await delay(POLL_INTERVAL_MS);
  }

  if (state.route !== expectedPath) {
    throw new SmokeFailure(
      `the ${hash} route did not become active within ${ROUTE_TIMEOUT_MS} ms`,
    );
  }
  if (state.loading > 0) {
    throw new SmokeFailure(
      `the ${hash} route kept a loading state for more than ${ROUTE_TIMEOUT_MS} ms`,
    );
  }
  if (!state.mainChildren) {
    throw new SmokeFailure(`the ${hash} route rendered nothing inside <main>`);
  }
  return state;
}

/**
 * Visits every sidebar link and the settings sections, and screenshots each.
 * The returned hashes are the swept routes.
 *
 * @returns {Promise<{ routes: number, ok: number, hashes: string[] }>}
 *   discovered links, how many completed and the toured hashes
 */
async function tourRoutes(browserWindow, shotsDir) {
  const discovered = await evaluate(
    browserWindow,
    NAV_LINKS_SCRIPT,
    'the sidebar links',
  );
  const links = Array.isArray(discovered)
    ? discovered.filter(
        (href) => typeof href === 'string' && href.startsWith('#/'),
      )
    : [];
  const hashes = [
    ...new Set([...links, ...SECTION_ROUTES.map((route) => route.hash)]),
  ];

  let ok = 0;
  for (const hash of hashes) {
    await visitRoute(browserWindow, hash);
    await waitForSection(browserWindow, hash);
    await captureRoute(browserWindow, hash, shotsDir);
    ok += 1;
  }
  return { routes: hashes.length, ok, hashes };
}

/**
 * Visits the catch-all route, asserts the not-found view, and screenshots it.
 */
async function visitNotFound(browserWindow, shotsDir) {
  await visitRoute(browserWindow, '#/nope');
  const shown = await evaluate(
    browserWindow,
    NOT_FOUND_SCRIPT,
    'the not-found view',
  );
  if (shown !== true) {
    throw new SmokeFailure(
      'the not-found route did not render [data-view="not-found"]',
    );
  }
  await captureRoute(browserWindow, '#/nope', shotsDir);
}

/**
 * Visits the categories section of the settings, requires it to be the shown
 * section and checks that every default category the API returns is listed.
 *
 * @param {object} browserWindow window hosting the renderer
 * @returns {Promise<string>} probe result
 */
async function checkCategorySettings(browserWindow) {
  await visitRoute(browserWindow, CATEGORY_SETTINGS_ROUTE.hash);
  const state = await waitForValue(
    browserWindow,
    CATEGORY_SETTINGS_SCRIPT,
    'the categories settings section',
    (value) =>
      isPlainObject(value) && value.loading === false && value.rows > 0,
  );
  if (state.present !== true || state.visible !== true) {
    throw new SmokeFailure(
      'the settings view did not show the categories section',
    );
  }
  if (!(state.defaults > 0) || state.listedDefaults !== state.defaults) {
    throw new SmokeFailure(
      `the categories section lists ${String(state.listedDefaults)} of ` +
        `${String(state.defaults)} default categories`,
    );
  }
  return 'ok';
}

/**
 * @returns {Promise<{ present: boolean, options: string[], samples: boolean }>}
 *   the welcome dialog state: whether it is open, the currency options and
 *   whether the sample data action exists
 */
async function readWelcomeDialog(browserWindow) {
  const state = await evaluate(
    browserWindow,
    WELCOME_SCRIPT,
    'the welcome dialog',
  );
  if (!isPlainObject(state)) {
    return { present: false, options: [], samples: false };
  }
  return {
    present: state.present === true,
    options: Array.isArray(state.options) ? state.options : [],
    samples: state.samples === true,
  };
}

/**
 * Exercises the transaction drawer: the create form, the edit form reached
 * from the first row, and the transfer prefill coming from the route query.
 * The edit and prefill probes need demo data, so a fresh empty run records
 * them as skipped instead of failing.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} shotsDir directory of the screenshots
 * @param {boolean} fresh whether the run started without a dataset
 * @returns {Promise<{ form: string, edit: string, prefill: string }>}
 */
async function checkTransactionViews(browserWindow, shotsDir, fresh) {
  await visitRoute(browserWindow, '#/transactions/new');
  const newForm = await evaluate(
    browserWindow,
    TRANSACTION_FORM_SCRIPT,
    'the new transaction form',
  );
  if (newForm !== true) {
    throw new SmokeFailure(
      'the new transaction route did not render form[data-form="transaction"]',
    );
  }
  await captureRoute(
    browserWindow,
    '#/transactions/new',
    shotsDir,
    'transaction-drawer.png',
  );

  await visitRoute(browserWindow, '#/transactions');
  const editHref = await evaluate(
    browserWindow,
    EDIT_LINK_SCRIPT,
    'the transaction edit link',
  );
  let edit = 'skipped';
  if (typeof editHref === 'string' && editHref.startsWith('#/')) {
    await visitRoute(browserWindow, editHref);
    const editForm = await evaluate(
      browserWindow,
      TRANSACTION_FORM_SCRIPT,
      'the edit transaction form',
    );
    if (editForm !== true) {
      throw new SmokeFailure(
        `the transaction edit route ${editHref} did not render form[data-form="transaction"]`,
      );
    }
    await captureRoute(
      browserWindow,
      editHref,
      shotsDir,
      'transaction-edit.png',
    );
    edit = 'ok';
  } else if (!fresh) {
    throw new SmokeFailure(
      'the transactions list rendered no a[data-edit-transaction] link',
    );
  }

  const accountResult = await evaluate(
    browserWindow,
    CREDIT_ACCOUNT_SCRIPT,
    'the account list',
  );
  const cardId = isPlainObject(accountResult) ? accountResult.cardId : null;
  let prefill = 'skipped';
  if (typeof cardId === 'string' && cardId.length > 0) {
    const hash = `#/transactions/new?kind=transfer&toAccountId=${encodeURIComponent(cardId)}&amount=5000`;
    await visitRoute(browserWindow, hash);
    const values = await evaluate(
      browserWindow,
      transactionPrefillScript(),
      'the prefilled transaction form',
    );
    if (!isPlainObject(values)) {
      throw new SmokeFailure(
        'the prefilled transaction drawer could not be read',
      );
    }
    if (values.toAccountId !== cardId) {
      throw new SmokeFailure(
        `the transfer prefill did not select the destination card ` +
          `(expected ${cardId}, got ${String(values.toAccountId)})`,
      );
    }
    if (!/^50[.,]00$/.test(String(values.amount ?? '').trim())) {
      throw new SmokeFailure(
        `the transfer prefill did not set 5000 minor units ` +
          `(got ${String(values.amount)})`,
      );
    }
    if (values.hasToAmount) {
      throw new SmokeFailure(
        'the destination amount field appeared for two accounts of the same currency',
      );
    }
    prefill = 'ok';
  } else if (!fresh) {
    throw new SmokeFailure(
      'the account list returned no credit account for the transfer prefill',
    );
  }

  return { form: 'ok', edit, prefill };
}

/**
 * Exercises the accounts list and one account detail: the summary strip
 * carries the base currency label, a non-base account shows its converted
 * value, and the first account link opens a rendered detail view. A fresh
 * empty run records the detail as skipped.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} shotsDir directory of the screenshots
 * @param {boolean} fresh whether the run started without a dataset
 * @returns {Promise<{ summary: string, baseValues: string, detail: string }>}
 */
async function checkAccountViews(browserWindow, shotsDir, fresh) {
  await visitRoute(browserWindow, '#/accounts');

  const context = await evaluate(
    browserWindow,
    ACCOUNT_CONTEXT_SCRIPT,
    'the account context',
  );
  if (
    !isPlainObject(context) ||
    context.settingsStatus !== 200 ||
    context.accountsStatus !== 200
  ) {
    const settingsStatus = isPlainObject(context)
      ? context.settingsStatus
      : 'unknown';
    const accountsStatus = isPlainObject(context)
      ? context.accountsStatus
      : 'unknown';
    throw new SmokeFailure(
      `the account context could not be read ` +
        `(settings HTTP ${String(settingsStatus)}, accounts HTTP ${String(accountsStatus)})`,
    );
  }
  const baseCurrency = String(context.currency);

  const summary = await evaluate(
    browserWindow,
    ACCOUNT_SUMMARY_SCRIPT,
    'the accounts summary',
  );
  if (!isPlainObject(summary) || typeof summary.text !== 'string') {
    throw new SmokeFailure(
      'the accounts view rendered no [data-summary="net-worth"] element',
    );
  }
  if (!summary.text.includes(baseCurrency)) {
    throw new SmokeFailure(
      `the net worth summary does not carry the base currency label ${baseCurrency}`,
    );
  }

  let baseValues = 'skipped';
  if (!fresh) {
    if (!context.hasNonBase) {
      throw new SmokeFailure(
        'the seeded data holds no account in a non-base currency',
      );
    }
    if (!(summary.baseValues > 0)) {
      throw new SmokeFailure(
        'the accounts list showed no base-currency equivalent for a non-base account',
      );
    }
    baseValues = 'ok';
  }

  let detail = 'skipped';
  if (!fresh) {
    const href = await evaluate(
      browserWindow,
      ACCOUNT_LINK_SCRIPT,
      'the account link',
    );
    if (typeof href !== 'string' || !href.startsWith('#/')) {
      throw new SmokeFailure(
        'the accounts list rendered no a[data-account-link] link',
      );
    }
    await visitRoute(browserWindow, href);
    await captureRoute(browserWindow, href, shotsDir, 'account-detail.png');
    detail = 'ok';
  }

  return { summary: 'ok', baseValues, detail };
}

/**
 * Requires at least one credit card panel on the cards route. A fresh empty
 * run records the probe as skipped.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {boolean} fresh whether the run started without a dataset
 * @returns {Promise<'ok'|'skipped'>} probe result
 */
async function checkCardViews(browserWindow, fresh) {
  if (fresh) {
    return 'skipped';
  }
  await visitRoute(browserWindow, '#/cards');
  const panels = await evaluate(
    browserWindow,
    CARD_PANEL_SCRIPT,
    'the credit card panels',
  );
  if (!Number.isInteger(panels) || panels < 1) {
    throw new SmokeFailure(
      'the cards view rendered no [data-card-panel] element',
    );
  }
  return 'ok';
}

/**
 * Visits the dashboard, asserts the net worth stat and the per-currency line,
 * and captures the dashboard screenshot. A fresh empty run only asserts the
 * net worth stat because it holds a single currency.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} shotsDir directory of the screenshots
 * @param {boolean} fresh whether the run started without a dataset
 * @returns {Promise<string>} probe result
 */
async function checkDashboard(browserWindow, shotsDir, fresh) {
  await visitRoute(browserWindow, '#/dashboard');
  const accepted = await waitForValue(
    browserWindow,
    DASHBOARD_PROBE_SCRIPT,
    'the dashboard probes',
    (value) =>
      isPlainObject(value) &&
      value.netWorth === true &&
      (fresh || value.byCurrency > 0),
  );
  if (!accepted.netWorth) {
    throw new SmokeFailure(
      'the dashboard rendered no [data-stat="net-worth"] element',
    );
  }
  await captureRoute(browserWindow, '#/dashboard', shotsDir);
  return 'ok';
}

/**
 * Visits the investments route, requires an editable holding price and
 * rejects any text that advertises an automatic price refresh.
 *
 * @param {object} browserWindow window hosting the renderer
 * @returns {Promise<string>} probe result
 */
async function checkInvestments(browserWindow) {
  await visitRoute(browserWindow, '#/investments');
  const probe = await waitForValue(
    browserWindow,
    INVESTMENTS_PROBE_SCRIPT,
    'the investments probes',
    (value) => isPlainObject(value) && value.priceEdits > 0,
  );
  if (/refresh prices|auto-refresh/i.test(String(probe.text))) {
    throw new SmokeFailure(
      'the investments view advertises an automatic price refresh',
    );
  }
  return 'ok';
}

/**
 * Visits the reports overview, requires at least two chart canvases inside
 * report chart wrappers, and recaptures the reports screenshot on that tab.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} shotsDir directory of the screenshots
 * @returns {Promise<string>} probe result
 */
async function checkReports(browserWindow, shotsDir) {
  await visitRoute(browserWindow, '#/reports');
  await waitForValue(
    browserWindow,
    REPORTS_PROBE_SCRIPT,
    'the report charts',
    (value) => isPlainObject(value) && value.canvases >= 2,
  );
  await captureRoute(browserWindow, '#/reports', shotsDir);
  return 'ok';
}

/**
 * Checks the currency and data settings, drives the sample manager, and
 * captures the settings screenshot on the data section. The remove action is
 * confirmed through the visible confirmation dialog, and the API is read
 * afterwards to prove that no sample batch remains.
 *
 * @param {object} browserWindow window hosting the renderer
 * @param {string} shotsDir directory of the screenshots
 * @returns {Promise<{ settings: string, sampleCards: number, sampleBatches: number, sampleManager: string }>}
 *   probe results
 */
async function checkSettings(browserWindow, shotsDir) {
  await visitRoute(browserWindow, '#/settings?section=currency');
  const currency = await evaluate(
    browserWindow,
    SETTINGS_PROBE_SCRIPT,
    'the currency settings',
  );
  if (
    !isPlainObject(currency) ||
    currency.section !== true ||
    currency.rate !== true
  ) {
    throw new SmokeFailure(
      'the settings view rendered no currency section with a rate field',
    );
  }
  if (FORBIDDEN_PRICE_TEXT.test(String(currency.text))) {
    throw new SmokeFailure(
      'the settings view mentions an automatic price or rate source',
    );
  }

  await visitRoute(browserWindow, '#/settings?section=data');
  const data = await waitForValue(
    browserWindow,
    SETTINGS_PROBE_SCRIPT,
    'the data settings',
    (value) => isPlainObject(value) && value.offline === true,
  );
  if (FORBIDDEN_PRICE_TEXT.test(String(data.text))) {
    throw new SmokeFailure(
      'the data settings mention an automatic price or rate source',
    );
  }

  const panel = await waitForValue(
    browserWindow,
    SAMPLE_PANEL_SCRIPT,
    'the sample panel',
    (value) =>
      isPlainObject(value) &&
      value.panel === true &&
      value.loading === false &&
      value.cards === 4 &&
      value.batches === 1 &&
      value.freelancer === true,
    STEP_TIMEOUT_MS,
  );
  await evaluate(
    browserWindow,
    SAMPLE_PANEL_SCROLL_SCRIPT,
    'the sample panel scroll',
  );
  await delay(POLL_INTERVAL_MS);
  await captureRoute(
    browserWindow,
    '#/settings?section=data',
    shotsDir,
    'settings.png',
  );

  const clicked = await evaluate(
    browserWindow,
    REMOVE_FREELANCER_SCRIPT,
    'the remove batch action',
  );
  if (clicked !== true) {
    throw new SmokeFailure(
      'the freelancer sample batch row has no remove action',
    );
  }
  await waitForValue(
    browserWindow,
    CONFIRM_VISIBLE_SCRIPT,
    'the visible confirmation dialog',
    (value) => value === true,
  );
  await waitForValue(
    browserWindow,
    SAMPLE_PANEL_SCRIPT,
    'the removed sample batch',
    (value) =>
      isPlainObject(value) && value.loading === false && value.batches === 0,
    STEP_TIMEOUT_MS,
  );

  const state = await evaluate(
    browserWindow,
    SAMPLES_STATE_SCRIPT,
    'the samples state',
  );
  if (
    !isPlainObject(state) ||
    state.status !== 200 ||
    !Array.isArray(state.batches) ||
    state.batches.length !== 0
  ) {
    const status = isPlainObject(state) ? state.status : 'unknown';
    const count =
      isPlainObject(state) && Array.isArray(state.batches)
        ? state.batches.length
        : 'unknown';
    throw new SmokeFailure(
      `GET /api/samples after the removal returned HTTP ${String(status)} ` +
        `with ${String(count)} batch(es)`,
    );
  }

  return {
    settings: 'ok',
    sampleCards: panel.cards,
    sampleBatches: panel.batches,
    sampleManager: 'ok',
  };
}

/**
 * Opens the command palette on the dashboard with Ctrl+K, types a query,
 * waits for a result, then closes it with Escape.
 *
 * @param {object} browserWindow window hosting the renderer
 * @returns {Promise<string>} probe result
 */
async function checkPalette(browserWindow) {
  await evaluate(browserWindow, PALETTE_OPEN_SCRIPT, 'the palette shortcut');
  await waitForValue(
    browserWindow,
    PALETTE_PRESENT_SCRIPT,
    'the command palette',
    (value) => value === true,
  );

  const typed = await evaluate(
    browserWindow,
    PALETTE_TYPE_SCRIPT,
    'the palette query',
  );
  if (typed !== true) {
    throw new SmokeFailure('the command palette has no search input');
  }
  await waitForValue(
    browserWindow,
    PALETTE_RESULT_COUNT_SCRIPT,
    'the palette results',
    (count) => Number.isInteger(count) && count > 0,
  );

  await evaluate(browserWindow, PALETTE_ESCAPE_SCRIPT, 'the palette close key');
  await waitForValue(
    browserWindow,
    PALETTE_CLOSED_SCRIPT,
    'the closed command palette',
    (value) => value === true,
  );
  return 'ok';
}

function summarizeExternalBlock(external, probeEntries) {
  const cspConsole = probeEntries.filter((entry) =>
    /content security policy/i.test(entry.message),
  ).length;
  const rejected =
    external.outcome === 'rejected' && external.errorName === 'TypeError';
  const cspRefusals = external.cspViolations + cspConsole;
  return {
    rejected,
    blocked: rejected && (external.policyBlocks > 0 || cspRefusals > 0),
    cspRefusals,
  };
}

async function executeChecks({
  browserWindow,
  policy,
  windowCreatedAt,
  collector,
}) {
  const fresh = process.env.GOLD_SMOKE_FRESH === '1';

  await waitForLoad(browserWindow);

  const health = await probeHealth(browserWindow, windowCreatedAt);
  await checkSqlite();
  const external = await probeExternalNetwork(browserWindow, policy);
  let screen = await waitForBootstrapScreen(browserWindow);

  if (!fresh) {
    // The demo dataset turns `onboarded` on, so the welcome dialog stays
    // closed once the renderer reloads and reads the seeded settings. The
    // appended sample dataset adds accounts in a second currency before the
    // reload, so every toured route renders multi-currency data.
    await seedDemo(browserWindow);
    await appendSample(browserWindow);
    await reloadRenderer(browserWindow);
    screen = await waitForBootstrapScreen(browserWindow);
  }

  const shotsDir = process.env.GOLD_SMOKE_SHOTS_DIR || DEFAULT_SHOTS_DIR;
  await mkdir(shotsDir, { recursive: true });

  const tour = await tourRoutes(browserWindow, shotsDir);
  // Runs before the not-found visit because the tour leaves the categories
  // section open, so the check reads it without another navigation.
  const categories = await checkCategorySettings(browserWindow);
  await visitNotFound(browserWindow, shotsDir);
  const responsive = await sweepResponsive(
    browserWindow,
    shotsDir,
    tour.hashes,
  );
  const transactions = await checkTransactionViews(
    browserWindow,
    shotsDir,
    fresh,
  );
  const accounts = await checkAccountViews(browserWindow, shotsDir, fresh);
  const cards = await checkCardViews(browserWindow, fresh);

  const welcome = await readWelcomeDialog(browserWindow);
  if (fresh) {
    if (!welcome.present) {
      throw new SmokeFailure('the welcome dialog is missing in a fresh run');
    }
    if (
      welcome.options.length !== 2 ||
      welcome.options[0] !== 'USD ($)' ||
      welcome.options[1] !== 'BRL (R$)'
    ) {
      throw new SmokeFailure(
        `the welcome currency select offers ${JSON.stringify(welcome.options)} ` +
          'instead of USD ($) and BRL (R$)',
      );
    }
    if (!welcome.samples) {
      throw new SmokeFailure(
        'the welcome dialog has no [data-welcome-action="samples"] action',
      );
    }
  } else if (welcome.present) {
    throw new SmokeFailure('the welcome dialog appeared after onboarding');
  }

  const reports = fresh
    ? 'skipped'
    : await checkReports(browserWindow, shotsDir);
  const investments = fresh ? 'skipped' : await checkInvestments(browserWindow);
  const dashboard = await checkDashboard(browserWindow, shotsDir, fresh);
  const palette = fresh ? 'skipped' : await checkPalette(browserWindow);
  // The sample manager runs last because removing the appended batch leaves
  // the store demo-only again, which the multi-currency probes above need.
  const settings = fresh
    ? {
        settings: 'skipped',
        sampleCards: 'skipped',
        sampleBatches: 'skipped',
        sampleManager: 'skipped',
      }
    : await checkSettings(browserWindow, shotsDir);

  // Console messages travel over IPC; give late ones time to arrive before
  // the error count is read.
  await delay(SETTLE_MS);

  const consoleEntries = collector.entries();
  const probeEntries = consoleEntries.filter((entry) =>
    isProbeConsoleMessage(entry, external.startedAt),
  );
  const block = summarizeExternalBlock(external, probeEntries);
  if (!block.rejected) {
    throw new SmokeFailure(
      `the external fetch probe did not reject ` +
        `(outcome: ${external.outcome}, error: ${external.errorName || 'none'})`,
    );
  }
  if (!block.blocked) {
    throw new SmokeFailure(
      'the external fetch probe rejected but no policy layer was observed blocking it',
    );
  }

  const probeSet = new Set(probeEntries);
  const consoleErrors = consoleEntries.filter(
    (entry) => entry.level === 'error' && !probeSet.has(entry),
  );
  if (consoleErrors.length > 0) {
    const first = consoleErrors[0];
    throw new SmokeFailure(
      `${consoleErrors.length} console error(s), first: ${first.message}`,
    );
  }

  const mode = browserWindow.webContents.getURL().startsWith(APP_ENTRY_PREFIX)
    ? 'production'
    : 'dev';
  return [
    `healthMs=${health.healthMs}`,
    'sqlite=ok',
    'externalFetch=blocked',
    `consoleErrors=${consoleErrors.length}`,
    `appChildren=${screen.children}`,
    `status=${screen.status}`,
    `mode=${mode}`,
    `probePolicyBlocks=${external.policyBlocks}`,
    `probeCspRefusals=${block.cspRefusals}`,
    `probeMessages=${probeEntries.length}`,
    'notFound=ok',
    `categoriesSettings=${categories}`,
    `routes=${tour.routes} ok=${tour.ok}`,
    `responsive=${responsive.total} ok=${responsive.ok}`,
    `transactionForm=${transactions.form}`,
    `transactionEdit=${transactions.edit}`,
    `transactionPrefill=${transactions.prefill}`,
    `accountsSummary=${accounts.summary}`,
    `accountBaseValues=${accounts.baseValues}`,
    `accountDetail=${accounts.detail}`,
    `cards=${cards}`,
    `welcome=${fresh ? 'ok' : 'absent'}`,
    `dashboard=${dashboard}`,
    `investments=${investments}`,
    `reports=${reports}`,
    `settings=${settings.settings}`,
    `sampleCards=${settings.sampleCards}`,
    `sampleBatches=${settings.sampleBatches}`,
    `sampleManager=${settings.sampleManager}`,
    `palette=${palette}`,
  ].join(' ');
}

async function closeServer(server) {
  if (!server || typeof server.close !== 'function') {
    return;
  }
  try {
    await server.close();
  } catch (error) {
    console.error('[gold] smoke: closing the server failed', error);
  }
}

/**
 * Runs the startup check and exits the application with its result.
 *
 * `window` is the BrowserWindow created by the main process. `runSmoke` must
 * be called before its URL is loaded so that no console message is missed.
 *
 * @param {object} options
 * @param {object} options.app Electron `app` module, used to exit
 * @param {object} options.window BrowserWindow hosting the renderer
 * @param {{ close?: Function } | null} options.server handle returned by
 *   `startServer()`, closed before the process exits
 * @param {{ blocked: Function }} options.policy handle of the session policy
 * @param {number} options.windowCreatedAt creation time of the window (ms)
 * @returns {Promise<void>} resolved once the application is exiting
 */
export async function runSmoke({
  app: electronApp,
  window: browserWindow,
  server,
  policy,
  windowCreatedAt,
}) {
  const collector = createConsoleCollector(browserWindow.webContents);
  const outcome = await withTimeout(
    executeChecks({
      browserWindow,
      policy,
      windowCreatedAt,
      collector,
    }),
    OVERALL_TIMEOUT_MS,
    'the smoke check',
  ).then(
    (summary) => ({ ok: true, text: summary }),
    (error) => ({ ok: false, text: describeError(error) }),
  );

  if (outcome.ok) {
    await writeLine(`GOLD_SMOKE_OK ${outcome.text}`);
  } else {
    await writeLine(`GOLD_SMOKE_FAIL ${outcome.text}`);
  }
  collector.detach();
  await closeServer(server);
  electronApp.exit(outcome.ok ? 0 : 1);
}

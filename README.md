# Gold

Gold is a local-first personal finance application for Linux. An Electron main process hosts a
Node/Express backend and a SQLite store, and a sandboxed Vue 3 renderer talks to that backend over
loopback. Everything stays on the machine: Gold never accesses the internet, and prices and
exchange rates are typed in by the user.

Process model: the main process starts Express on `127.0.0.1` with an ephemeral port and a
per-launch bearer token, opens the SQLite database through the built-in `node:sqlite` module, and
loads the renderer from the `app://gold` scheme. The renderer (Vue 3, Pinia, Chart.js, built by
Vite with hash routing) calls the loopback API and the preload bridge only. A request allowlist in
the main process cancels every request that is not local.

## Features

Grouped the way the sidebar groups the app:

- **Dashboard**: net worth with 30-day change and per-currency breakdown, month summary, net worth
  trend, recent transactions, upcoming bills, budget and goal snapshots, insights.
- **Transactions**: filterable, sortable, paginated ledger; create, edit, duplicate, clear and
  delete; cross-currency transfers with an explicit destination amount.
- **Accounts**: checking, savings, cash, credit, investment, loan and other accounts, each with
  its own currency; native balances with base-currency equivalents; account detail view.
- **Cards**: credit card utilization, statements, due dates, minimum payment and payment
  recording.
- **Investments**: holdings, cost basis, manual price updates, buy and sell activities,
  allocation and portfolio history.
- **Budgets**: monthly limits per category, group or total, pace tracking and copy from the
  previous month.
- **Goals**: savings targets, contributions (optionally as a transfer) and progress status.
- **Income**: income rules with payday allocation across goals, posted paychecks and one-off
  income.
- **Bills and subscriptions**: upcoming bills, subscription costs, bill estimates; pause,
  resume, skip, edit and delete.
- **Reports**: cash flow, spending, income and net worth reports plus insights.
- **Settings**: locale, first day of week, theme and accent, base currency, manual exchange rate,
  and data management.

Across the app: global search and the Ctrl+K command palette, JSON export and import, a demo
dataset, and four loadable sample datasets.

## Install

Requirements:

- Linux x86_64.
- Node.js 22.13 or newer for development (`engines` in `package.json`; `node:sqlite` is used from
  the Node standard library, so no native database module is compiled).
- pnpm. The project declares `packageManager: pnpm@12.29.0` in `package.json`, and pnpm 9.7 or
  newer switches to that version by itself.
- The Electron runtime libraries. On Debian 13: `libgtk-3-0t64`, `libnss3`, `libasound2t64`,
  `libgbm1`, `libxss1`. For the headless smoke check also install `xvfb`.

The installed application needs no internet access. Only installing does, and so does the very
first launch: the Electron binary is downloaded the first time Electron is started.

```sh
pnpm install
pnpm run start
```

`pnpm run start` builds the renderer with Vite and then launches Electron.

## Development

For development with the Vite dev server on `http://127.0.0.1:5173` (hot module replacement) and
Electron loading that URL:

```sh
pnpm run dev
```

Closing the Electron window stops the dev server as well; Ctrl+C stops both. To build the renderer
bundle only:

```sh
pnpm run build
```

## Testing

```sh
pnpm run test
```

`pnpm run test` runs the backend suite and then the renderer suite.

- `pnpm run test:server`: backend tests with `node:test` and `node:assert/strict` against a real
  server on a temporary SQLite directory.
- `pnpm run test:renderer`: renderer tests with Vitest in a jsdom environment (pure modules, API
  query building, Pinia stores, mounted components).
- `pnpm run test:watch`: Vitest in watch mode.
- `pnpm run lint`: ESLint with zero warnings allowed.
- `pnpm run format:check`: Prettier check.
- `pnpm run check:sfc`: compiles every `.vue` single-file component.

### Smoke check

```sh
pnpm run smoke
```

This builds the renderer, then runs Electron in smoke mode against a temporary user data
directory. When `xvfb-run` is installed the run happens under `xvfb-run -a`. The script passes
`--no-sandbox`, `--disable-gpu` and `--disable-dev-shm-usage`; these headless flags are passed only
by the smoke script, never by the installed application, which keeps the Chromium sandbox
enabled. The run has a 90 second timeout. The smoke check requires `xvfb-run` (on Debian: `apt install xvfb`) and never shows windows: it runs Electron on a virtual X display with the X11 ozone platform forced, and refuses to run without `xvfb-run` unless `GOLD_SMOKE_ALLOW_DISPLAY=1` explicitly opts into the current display.

On success the smoke prints a line beginning `GOLD_SMOKE_OK { ... }` with its counters (health
latency, SQLite, external fetch probe, console errors, route tour, view checks, sample manager,
palette) and the process exits 0. On failure it prints `GOLD_SMOKE_FAIL <reason>` and exits 1.
Screenshots of each visited route are written to `/tmp/opencode/gold-smoke` by default; set
`GOLD_SMOKE_SHOTS_DIR` to choose another directory.

Variants:

```sh
GOLD_SMOKE_FRESH=1 pnpm run smoke
GOLD_SMOKE_BINARY=release/linux-unpacked/gold pnpm run smoke
```

The first runs against a fresh profile (welcome dialog, no seeded data). The second runs the
packaged binary instead of the development Electron binary, proving the asar build starts, serves
its assets and reaches the API.

## Packaging

```sh
pnpm run pack:dir
pnpm run dist
```

- `pnpm run pack:dir` builds the renderer and produces an unpacked application directory at
  `release/linux-unpacked/` (the executable is `release/linux-unpacked/gold`).
- `pnpm run dist` builds the renderer and produces the Linux installers (`AppImage` and `deb`)
  under `release/`.

The packaged application is a single `app.asar` holding `electron/**`, `server/**`,
`dist/renderer/**` and `package.json` (test files excluded), with `npmRebuild: false` because there
are no native modules. The database lives in the user data directory, outside the asar.

Building the AppImage and the deb may download electron-builder packaging tooling on first use.
That happens at build time only, never in the installed application. Without network access, the
unpacked directory build (`pnpm run pack:dir`) is the offline proof that packaging works.

## Data and backups

Gold stores everything in one SQLite database:

- `<userData>/data/gold.db`, where `<userData>` is Electron's user data directory: on Linux
  `~/.config/Gold`. Set `GOLD_USER_DATA_DIR` to relocate the whole profile.
- Journal mode: WAL (`PRAGMA journal_mode=WAL`) with `PRAGMA synchronous=FULL`.
- Backups live in `<userData>/data/backups/`.

Backups:

- **Daily**: before the first write of each local day, the committed database is copied with
  `VACUUM INTO` to `backups/gold-YYYY-MM-DD.db` (a `-N` suffix is added if that name already
  exists). The newest 14 daily backups are kept.
- **Pre-import**: every replacement (import, demo data, sample data in replace mode) first writes
  `backups/pre-import-YYYYMMDD-HHMMSS.db`.
- **Corrupt-file recovery**: at startup an unreadable database is moved to
  `backups/corrupt-<timestamp>.db`, the newest daily backup is copied into its place, or an empty
  database is created when no backup exists.

Settings > Data shows the data directory and lists the backups, and offers export, import, demo
data and reset.

To restore a backup manually:

1. Quit Gold.
2. Move `gold.db` and any `gold.db-wal` and `gold.db-shm` files aside (for example into a `keep/`
   directory).
3. Copy the chosen backup to `data/gold.db` inside the user data directory.
4. Start Gold.

## Currencies and exchange rates

Gold supports exactly two currencies, USD and BRL.

- The base currency is a setting; every aggregate (net worth, reports, dashboard totals, income
  plan) is reported in it.
- Every account has its own currency, and records carry the currency of their account.
- A transfer between accounts with different currencies requires an explicit amount for both
  legs, so no transfer assumes a 1:1 rate.
- Exchange rates are entered manually in Settings as units of BRL per 1 USD. The USD rate is fixed
  at 1; the BRL rate must be a positive finite number with at most 6 decimals.
- Nothing is looked up: no rate provider, no price provider, no internet access.

## Offline operation

- The request policy (`electron/security.js`) allows only the app origin `app://gold`, the
  loopback API origin `http://127.0.0.1:<apiPort>`, `data:` URLs, blob URLs created by the app
  origin, and, only in development, the Vite origin, its websocket and `devtools:`. The app
  protocol handler's own `file:` reads confined to the renderer bundle are admitted as well.
  Every other `http`, `https`, `ws`, `wss`, `file:` and unknown-scheme request is cancelled and
  counted.
- Every permission request and permission check is denied, `window.open` is denied, and
  navigation away from the app (or dev) origin is prevented.
- In production the main process injects a Content Security Policy into `app://` responses that
  restricts scripts, styles, images, fonts and connections to the app and the loopback API.
- The `app://` protocol handler (`electron/protocol.js`) serves files only from `dist/renderer`
  and rejects paths outside it.
- Investment prices and exchange rates are entered by the user. There is no telemetry, no update
  check and no outbound network use at runtime.

## Sample data

Four deterministic sample datasets are available:

- `young-professional`: Young professional
- `family`: Family
- `freelancer`: Freelancer
- `debt-payoff-investor`: Debt payoff investor

Load them from Settings > Data (the sample datasets panel) or from the welcome dialog's "Browse
sample data" link.

- **Replace** swaps the whole store for the dataset (settings included) and marks onboarding as
  done.
- **Append** adds the dataset next to the existing data, leaves settings untouched, and reuses an
  existing category with the same name and kind instead of duplicating it. A dataset can be loaded
  once; appending an already loaded dataset is refused.
- Each load is tracked as a batch. Removing a batch deletes the records it created, keeps records
  that surviving data still references (and counts them), and a "remove all" action clears every
  sample batch. Data added outside the batches is kept.

## Third-party notices

The icons under `src/assets/icons/` are vendored SVG files, copied byte for byte from upstream:

- **Lucide** (`https://github.com/lucide-icons/lucide`, commit `33a44aa8`): ISC License. The
  license file also carries the MIT notice for Feather-derived icons.
- **Font Awesome Free 7.3.1** (`https://github.com/FortAwesome/Font-Awesome`, commit `14c65a37`):
  icons under CC BY 4.0, Copyright 2026 Fonticons, Inc. Only the `solid` and `regular` collections
  are vendored; `brands` is not.

The full license texts are in `src/assets/icons/licenses/` (`LUCIDE-MIT.txt`,
`FONT-AWESOME-FREE.txt`). See `THIRD_PARTY_NOTICES.md` for provenance and attribution.
`scripts/icon-manifest.json` lists every vendored icon and its source set. Refresh the set from
local clones with `pnpm run icons:vendor`, and verify the committed bytes with
`pnpm exec node scripts/vendor-icons.mjs --check`.

## Known limitations

- Linux desktop only: no mobile clients, web hosting, multi-user access or cloud sync.
- USD and BRL only; no automatic exchange-rate lookup and no historical rate series (stored
  history is converted with the current manual rates).
- No internet access at runtime: no price or rate providers, remote fonts or icons, telemetry or
  auto-update.
- No bank aggregation or bank-file import (OFX, QIF, CSV) and no receipt OCR; import accepts only
  Gold's own JSON export.
- No encryption at rest: data protection relies on the OS user account and file permissions.
- No trading features (order placement, lot-level FIFO accounting, dividend reinvestment).
- No TypeScript, end-to-end browser drivers or snapshot testing.
- English UI strings only; no migration framework beyond the schema version check, no code
  signing and no window state persistence.
- No icon fonts and no brand logos.

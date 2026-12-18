# Gold

Gold is a local-first personal finance application for Linux. It helps you manage accounts,
transactions, budgets, goals, bills, and investments while keeping your data on your device.
Prices and exchange rates are entered manually; Gold does not access the internet at runtime.

## Features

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
  category management, and data management.

App-wide tools include global search, the Ctrl+K command palette, JSON export and import, demo
data, and four sample datasets.

## Install

Requirements:

- Linux x86_64.
- Node.js 22.13 or newer.
- pnpm, matching the `packageManager` field in `package.json` (pnpm 12.29.0).
- The Electron runtime libraries on a minimal distribution. On Debian 13: `libgtk-3-0t64`,
  `libnss3`, `libasound2t64`, `libgbm1`, `libxss1`. For the headless smoke check also install
  `xvfb`.

```sh
pnpm install
pnpm run start
```

`pnpm run start` builds the renderer with Vite and then launches Gold. The installed application
needs no internet access; installation does, and so does the first Electron start if its binary
has not been downloaded yet.

## Development

For development, start the Vite server with hot module replacement and launch Electron against
`http://127.0.0.1:5173`:

```sh
pnpm run dev
```

Closing the Electron window also stops the dev server. Ctrl+C stops both processes. To build only
the renderer bundle:

```sh
pnpm run build
```

## Testing

```sh
pnpm run test
```

`pnpm run test` runs the backend suite followed by the renderer suite.

- `pnpm run test:server`: backend tests with `node:test` and `node:assert/strict` against a real
  server on a temporary SQLite directory.
- `pnpm run test:renderer`: renderer tests with Vitest in a jsdom environment.
- `pnpm run test:watch`: Vitest in watch mode.
- `pnpm run lint`: ESLint with zero warnings allowed.
- `pnpm run format:check`: Prettier check.
- `pnpm run check:sfc`: compiles every `.vue` single-file component.
- `pnpm run smoke`: builds the renderer and runs a headless Electron startup check. Requires
  `xvfb` (on Debian: `apt install xvfb`).

## Packaging

```sh
pnpm run pack:dir
pnpm run dist
```

- `pnpm run pack:dir` builds the renderer and creates an unpacked application in
  `release/linux-unpacked/`. Its executable is `release/linux-unpacked/gold`.
- `pnpm run dist` builds the renderer and creates Linux `AppImage` and `deb` installers in
  `release/`.

Packaging may download electron-builder tooling the first time. Without network access, use
`pnpm run pack:dir` to build the unpacked application.

## Data and backups

Gold stores everything in one SQLite database at `<userData>/data/gold.db`, where `<userData>` is
Electron's user data directory. On Linux this is `~/.config/Gold`. Set `GOLD_USER_DATA_DIR` to
relocate the profile.

Backups are written to `<userData>/data/backups/`:

- **Daily**: before the first write of each local day, the database is copied to
  `backups/gold-YYYY-MM-DD.db` (a `-N` suffix is added if that name already exists). The newest 14
  daily backups are kept.
- **Pre-import**: every replacement (import, demo data, sample data in replace mode) first writes
  `backups/pre-import-YYYYMMDD-HHMMSS.db`.
- **Corrupt-file recovery**: at startup an unreadable database is moved to
  `backups/corrupt-<timestamp>.db`, and the newest daily backup is copied into its place. If no
  backup exists, an empty database is created.

Settings > Data shows the data directory and available backups, and provides export, import, demo
data, and reset actions.

To restore a backup manually:

1. Quit Gold.
2. Move `gold.db` and any `gold.db-wal` and `gold.db-shm` files aside.
3. Copy the chosen backup to `data/gold.db` inside the user data directory.
4. Start Gold.

## Currencies and exchange rates

Gold supports exactly two currencies, USD and BRL.

- The base currency is configurable. Net worth, reports, dashboard totals, and the income plan
  are reported in it.
- Every account has its own currency, and records carry the currency of their account.
- A transfer between accounts with different currencies requires an explicit amount for both
  legs, so no transfer assumes a 1:1 rate.
- Exchange rates are entered manually in Settings as BRL per USD. The USD rate is fixed at 1; the
  BRL rate must be a positive finite number with at most six decimal places.
- Gold does not look up exchange rates or investment prices.

## Privacy and offline use

Gold runs fully offline. It makes no outbound network requests at runtime: there is no telemetry,
no update check, and no price or rate provider. The renderer can reach only the application and
its loopback API; permission requests, pop-up windows, and navigation away from the app are
denied. In development, the local Vite server is allowed as well.

## Sample data

Gold includes four sample datasets:

- `young-professional`: Young professional
- `family`: Family
- `freelancer`: Freelancer
- `debt-payoff-investor`: Debt payoff investor

Load a dataset from Settings > Data (the sample datasets panel) or from the welcome dialog's
"Browse sample data" link.

- **Replace** swaps all existing data, including settings, for the dataset and marks onboarding
  as complete.
- **Append** adds the dataset without changing settings. Existing categories with the same name
  and kind are reused. Each dataset can be appended only once.
- Each load is tracked as a batch. Removing a batch deletes the records it created while keeping
  records referenced by surviving data. Remove all clears every sample batch and leaves other
  data intact.

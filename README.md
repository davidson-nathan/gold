# Gold

Gold is a local-first personal finance application for Linux. It helps you manage accounts,
transactions, budgets, goals, bills, and investments while keeping your data on your device.
Prices and exchange rates are entered manually; Gold does not access the internet at runtime.

## Documentation

- [User guide](docs/user-guide.md) covers setup, everyday workflows, exports and recovery.
- [Verification details](docs/verification.md) describe the separate Electron smoke check.
- [Database upgrades](docs/database-upgrades.md) explains migrations and recovery.

Development proposals and plans live under `dev/`. User-facing instructions live in `docs/`.
The project license decision is pending.

## Features

- **Dashboard**: net worth with 30-day change and per-currency breakdown, month summary, net worth
  trend, recent transactions, upcoming bills, budget and goal snapshots, insights including budget
  overspend warnings, and a spending forecast with projected month-end expenses and liquid balance.
- **Overview**: one screen with the net worth, investment performance and balance forecast
  headline figures for a chosen window plus the current insights, each linking to its full view.
- **Transactions**: filterable, sortable, paginated ledger; create, edit, duplicate, clear and
  delete; cross-currency transfers with an explicit destination amount; typing a payee in the
  drawer suggests a category from a saved payee rule or the most used category, with an
  "Always use this category for <payee>" toggle to pin or replace the rule. Income and expense
  entries carry an optional payment method (debit card, direct debit, cash, credit, other, or
  none) that the ledger can filter by; transfers have no payment method. Income and expenses
  can be split across categories using exact minor-unit amounts. Balances still move once
  per transaction, and category reports and budgets use the allocated amounts.
- **Accounts**: checking, savings, cash, credit, investment, loan and other accounts, each with
  its own currency; native balances with base-currency equivalents; account detail view.
- **Cards**: credit card utilization, statements, due dates, minimum payment and payment
  recording, plus a monthly reduction workspace with a month selector, per-currency totals,
  card comparison, per-card usage (gross purchases, other debt increases, combined usage,
  refunds and payments), reduction targets and remaining allowance, a month-by-month schedule,
  known recurring commitments next to projections, and statement and due facts. Versioned
  per-card reduction plans set a starting monthly target and a zero-target month, effective
  from a chosen month.
- **Debits**: monthly bank-account activity for checking and savings accounts, with native USD
  and BRL summaries, separate cleared expenses, debit-card purchases, unclassified expenses,
  transfers out (including card payments) and pending activity; filter by month, account and
  activity status, narrow the summary by currency, and page through the activity. Both this view
  and Cards show category budgets, essential and discretionary categories, previous-month
  comparison, daily allowance, upcoming payments, read-only what-if previews and compact payoff
  summaries linking to Goals.
- **Investments**: holdings on investment accounts with product types (CDB, RDB, LCI, LCA,
  Tesouro Selic/Prefixado/IPCA+, debenture, CRI, CRA, COE, stock, FII, BDR, ETF, fund,
  international stock, REIT, bond, US Treasury, CD, time deposit, crypto, cash, other or custom),
  editable Nubank and Inter presets, product terms and valuation modes, lots, events and dated
  valuations, plus manual price updates, buy and sell activities, allocation and portfolio
  history. The holding detail view shows gross and net value, accrued income, deductions,
  income, realized and unrealized gains, product terms, lots, events, dated valuations and a
  12-month value history; the portfolio view adds per-currency totals, an
  actual/estimated/unavailable basis summary, returns, FX effects, upcoming maturities and price
  freshness.
- **Budgets**: monthly limits per category, group or total, pace tracking, copy from the
  previous month, and moving an amount between budgets of the same month from a row's Move
  action.
- **Goals**: savings targets, schedules, contributions and withdrawals (optionally as transfers),
  round-ups and challenges. Debt goals track credit and loan balances, payment terms and estimated
  payoff schedules. The monthly plan allocates available cash between savings and extra debt
  payments after expenses, minimums and a cash buffer. Previews and saved preferences never move
  money. Record a payment through the transaction form.
- **Income**: income rules with payday allocation across goals, posted paychecks and one-off
  income.
- **Calendar**: month grid of bills, income and subscriptions per day with the expected running
  liquid balance; in-app bill reminders within each rule's reminder days, in the shell bell menu
  and as a dashboard snapshot.
- **Bills and subscriptions**: upcoming bills, subscription costs, bill estimates; pause,
  resume, skip, edit and delete. Review suggestions from cleared expense history before
  creating a rule. Dismissed suggestions return when their evidence changes.
- **Reports**: cash flow, spending, income and net worth reports, Performance and Forecast
  tabs, plus insights and a financial health score.
- **Books**: separate ledgers, each with its own accounts, transactions and settings; create an
  empty book or start one from a sample, then enter, switch, rename or delete it.
- **Settings**: locale, first day of week, theme and accent, base currency, manual exchange rates
  with dated FX observations, category management, and data management, including removal of
  loaded sample batches.

App-wide tools include global search, the Ctrl+K command palette, JSON export and import, CSV
export (transactions, budgets, goals and contributions), PDF report export, demo accounts, and
sample books.

## Install

### From source

Clone the private repository first. With GitHub access and a registered SSH key, run

```sh
git clone git@github.com:davidson-nathan/gold.git
cd gold
```

Alternatively, use `gh repo clone davidson-nathan/gold` with an authenticated GitHub CLI.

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

### From a release

When a release is available, download the Linux x86_64 AppImage or `.deb` from the
[release page](https://github.com/davidson-nathan/gold/releases). No releases have been published
yet. For an AppImage, make the downloaded file executable and open it. For a Debian package,
install it with `sudo apt install ./<downloaded-file>.deb`, replacing the filename with the one
you downloaded.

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

`pnpm run test` runs the server, Electron and renderer suites in that order.

- `pnpm run test:server`: backend tests with `node:test` and `node:assert/strict` against a real
  server on a temporary SQLite directory.
- `pnpm run test:renderer`: renderer tests with Vitest in a jsdom environment.
- `pnpm run test:electron`: Electron process tests with Node's test runner.
- `pnpm run verify`: lint, formatting, all three test suites and Vue compilation.
- `pnpm run test:watch`: Vitest in watch mode.
- `pnpm run lint`: ESLint with zero warnings allowed.
- `pnpm run format:check`: Prettier check.
- `pnpm run check:sfc`: compiles every `.vue` single-file component.
- `pnpm run smoke`: builds the renderer and runs an isolated Electron workflow check. Requires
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

Local packaging never uploads installers. The GitHub publishing destination is
`davidson-nathan/gold`. Releases are currently published manually, and no release workflow is
configured. Build installers from the intended release commit with `pnpm run dist`, then attach
the AppImage and `.deb` from `release/` to the corresponding GitHub release. Verify the tag and
uploaded files on the release page before sharing the link.

## Books (ledgers)

Gold keeps each ledger in its own book. A book owns its accounts, transactions, budgets, goals,
bills, investments, categories, settings and history, so separate books never share financial data.
One book is open at a time.

- The Books screen (`#/books`) lists **My books** and the **Sample books** catalog. When no book
  is open, Gold shows this screen instead of the main shell.
- A fresh profile starts with no books. An upgraded profile keeps its original ledger as the
  **Personal** book, which cannot be deleted.
- **New book** opens a dialog with a name, a color, a currency (USD or BRL) and a starting point:
  **Start empty** (default categories, no accounts) or **Start from a sample**. A sample book
  keeps the sample's own base currency.
- Creating a book adds it to My books. **Enter** opens it, loads its settings and theme, and shows
  its dashboard. Every card shows the book's currency icons, and a book created from a sample
  keeps a Sample badge.
- Switch books with the book switcher at the top of the sidebar or the Ctrl+K entries
  `Open book (ledger): <name>`. The switcher shows the active book's name and currency icons.
  **Close book (ledger)** leaves the open book and returns to the Books screen. Gold reopens the
  last opened book at startup unless it was closed.
- Rename changes a book's name. Delete writes a JSON export to `<userData>/data/exports/` first,
  then removes the book; the Personal book and the open book cannot be deleted.
- Theme, accent, locale and first day of week are device preferences, so they stay the same when
  you switch books.

## Data and backups

Gold stores one SQLite database per book. Everything lives under `<userData>` (Electron's user
data directory; on Linux `~/.config/Gold`), and `GOLD_USER_DATA_DIR` relocates the profile.

- `data/books.json` is the book registry: book order and the last opened book.
- The Personal book is `data/gold.db`.
- Every other book is `data/books/<book-id>/gold.db`, with metadata in `book-meta.json`.
- `data/device.json` holds the device preferences shared by every book.

Backups are written inside each book's directory, under `backups/`:

- **Daily**: before the first write of each local day, the database is copied to
  `backups/gold-YYYY-MM-DD.db` (a `-N` suffix is added if that name already exists). The newest 14
  daily backups are kept.
- **Pre-import**: imports and sample replacements first write
  `backups/pre-import-YYYYMMDD-HHMMSS.db`.
- **Pre-reset and pre-demo**: reset and demo replacement write
  `backups/pre-reset-YYYYMMDD-HHMMSS.db` and `backups/pre-demo-YYYYMMDD-HHMMSS.db`.
- **Pre-restore**: restoring a backup first writes `backups/pre-restore-YYYYMMDD-HHMMSS.db`.
  Recovery snapshots, including pre-restore and pre-upgrade snapshots, are kept until
  the user removes them. Daily retention applies only to daily backups.
- **Corrupt-file recovery**: at startup an unreadable database is moved to
  `backups/corrupt-<timestamp>.db`, and the newest daily backup is copied into its place. If no
  backup exists, an empty database is created.

Settings > Data shows the open book's data directory and available backups, and provides export,
import, demo account switching, and reset actions. Verify a backup to inspect its record counts,
then confirm Restore to replace the active book. Gold verifies it again before writing the
recovery copy and committing the replacement. Older snapshots without a recorded book identity
cannot be restored from the screen. Keep a copy and use the manual recovery procedure below.
All actions apply to the open book only. The
Demo account panel shows the active demo account, if any, with a Switch button for each profile
and an **Exit demo and start fresh** action.

Replacement candidates are validated and serialized before the recovery snapshot is
written. SQLite commits the data and storage version together. If snapshot creation or
the commit fails, the active book remains unchanged. Retry after checking disk space and
permissions, or verify and restore a snapshot in Settings > Data.

### Deleted item recovery

Transactions and unreferenced accounts can be restored using the Undo notification or
Settings > Data. Recovery records belong to the book and survive restarts for 30 days.
Restoring rechecks identifiers and references. A conflict leaves the recovery record in
place so it can be retried or permanently deleted. Expired records are hidden and removed
on the next deletion in that book.

Deleted books remain on disk for 30 days and appear in the Books recovery list.
Personal and currently open books cannot be deleted. Expired books cannot be restored
and remain listed until explicitly deleted permanently. Book deletion also writes a JSON
export. Permanent deletion requires confirmation.

JSON exports exclude deletion recovery records. SQLite snapshots include the recovery
table, but restoring a snapshot or replacing a book clears pending recovery records.
Keep snapshots and exports private because they contain financial data.

To restore a backup manually:

1. Quit Gold.
2. Open the directory of the book to restore (`data/` for Personal, `data/books/<book-id>/` for
   another book) and move `gold.db` and any `gold.db-wal` and `gold.db-shm` files aside.
3. Copy the chosen backup to `gold.db` in that directory.
4. Start Gold.

## Currencies and exchange rates

Gold supports USD, BRL and JPY. USD and BRL use two minor-unit decimals; JPY is whole yen.

- The base currency is configurable in Settings. Net worth, reports, dashboard totals, and the
  income plan are reported in it.
- Every account has its own currency, and records carry the currency of their account.
- A transfer between accounts with different currencies requires an explicit amount for both
  legs, so no transfer assumes a 1:1 rate.
- Exchange rates are entered manually in Settings as units per 1 USD. The USD rate is fixed at
  1; the BRL rate is required and the JPY rate is optional. Each entered rate must be a positive
  number with at most six decimal places.
- Settings stores dated FX observations for currency pairs. The rate is target units per one
  base unit, with exactly six decimal places and one observation per pair and date. The source
  can be manual, official or estimated. A conversion uses the latest direct or inverse
  observation on or before its date. If there is no direct pair, it uses USD legs and flags
  any missing leg that falls back to the current manual rate. Older observations use USD as
  their base. Conversion rounds once to the target minor unit, with ties away from zero.
- Reports and posted spending forecasts use the transaction date. Balance and portfolio
  valuations use the valuation date, and scheduled forecast flows use their occurrence date.
  Reports show the rates used and flag current-setting fallbacks. Editing the current rate
  leaves conversions with complete dated history unchanged.
- A transaction may override a specific pair with target units per one source unit, up to eight
  decimal places. The override also applies in the inverse direction for that pair. Other pairs
  continue to use observations or the marked current-rate fallback. Transfer account balances
  always use the explicitly recorded amounts on each leg.
- Loading a demo account sets the exchange rates to the demo defaults (USD 1, BRL 5.4, JPY 150)
  so the generated amounts are consistent. The previous store is backed up first, so earlier
  rates are preserved in that backup.
- Gold does not look up exchange rates or investment prices.

## Investments

Savings goals earmark cash for a purpose. Debt goals track liabilities in the ledger. Investments
remain in Investments, where holdings, prices and returns are tracked separately. Savings and debt
estimates do not assume investment returns.

A holding belongs to an investment account and inherits that account's currency. Its records
are product terms, lots, events, dated valuations and activities.

- **Purchases and sales**: each purchase creates a dated lot. Sales consume the oldest
  available lots first, including fractional units. Purchase fees enter cost basis and
  sale fees reduce proceeds. A full sale archives the holding while retaining its history.
  Editing or deleting a trade replays later events and rejects overselling.
- **Dividends**: record the payment date, gross amount and withholding. The net payment
  enters the investment account once. An optional linked purchase uses the proceeds
  for reinvestment. Investment events can be exported as CSV.
- **Legacy books**: the version 4 upgrade preserves original cash activities and converts
  their position effects into events. Where the original opening lots are unavailable,
  Gold records an explicitly labelled opening position using the legacy average cost.
  This estimate can differ from the original historical tax basis. The upgrade creates
  a recoverable pre-upgrade backup.

- **Values**: every value carries a basis. It is actual when all required inputs are recorded and
  dated, estimated when an assumption or fallback was used, and unavailable when an input is
  missing. An estimate is labelled with its as-of date, assumptions and warnings, and an
  unavailable value shows no amount instead of zero.
- **Returns**: economic gain excludes external contributions and withdrawals. Time-weighted
  return needs a valuation at every flow boundary, money-weighted return needs dated flows, and
  FX decomposition needs historical rates for both the start and end dates. Each shows
  unavailable, with a reason, when its inputs are missing.

## Demo accounts

The welcome dialog and Settings > Data offer three demo accounts:

| Demo account     | Base currency | Accounts                                                     |
| ---------------- | ------------- | ------------------------------------------------------------ |
| Dollar only      | USD           | Every account in USD.                                        |
| Real only        | BRL           | Every account in BRL.                                        |
| Real with dollar | BRL           | Daily accounts in BRL; the brokerage and travel card in USD. |

- Each demo account loads a complete demo ledger with its own accounts, transactions, budgets,
  goals and investments. The base currency becomes the account's: USD for Dollar only, BRL for
  the other two. In the welcome dialog, choosing a demo account also sets the currency select to
  its base currency.
- Loading a demo account also sets the exchange rates to the demo defaults (USD 1, BRL 5.4,
  JPY 150), as described under Currencies and exchange rates. Exchange rates stay manual; Gold
  does not fetch them.
- In Settings > Data, the Demo account panel shows the active demo account. **Switch** confirms,
  replaces the current data with the chosen demo account, and sets the base currency to that
  profile's. A pre-import backup is written first.
- **Exit demo and start fresh** clears the demo data, turns onboarding off and reopens the
  welcome dialog.

## Privacy and offline use

Gold runs fully offline. It makes no outbound network requests at runtime: there is no telemetry,
no update check, and no price or rate provider. The renderer can reach only the application and
its loopback API; permission requests, pop-up windows, and navigation away from the app are
denied. In development, the local Vite server is allowed as well.

### Optional app lock

Enable the device-wide lock in Settings > General. Choose a passphrase of at least eight
characters and an inactivity timeout, or use the lock button in the header. Gold locks on
restart and on system suspend when enabled. The lock uses a salted scrypt verifier and
throttles repeated failed attempts during the running session. Unlocking requires the
passphrase and does not rely on an OS keychain.

The lock protects casual access to the open application. SQLite books, backups and exports
remain readable to anyone with filesystem access. Requests already authorized when locking
may finish, and committed changes remain saved. Switching books does not unlock Gold.
Keep the passphrase in a safe place. Gold has no passphrase recovery or bypass. If it is lost,
close Gold and preserve a copy of the entire application data directory before manually
resetting the device profile. The lock configuration is `data/app-lock.json` in Gold's
application data directory. Removing that file manually disables the lock for that profile
on the next launch. This requires filesystem access and should only be done by the owner.

## Sample books

Gold includes five sample books: complete ledgers with realistic data that you can enter and edit
like any other book.

| Sample id              | Name                 | Base currency | Account currencies |
| ---------------------- | -------------------- | ------------- | ------------------ |
| `young-professional`   | Young professional   | USD           | USD                |
| `family`               | Family               | USD           | USD                |
| `freelancer`           | Freelancer           | USD           | USD, BRL           |
| `debt-payoff-investor` | Debt payoff investor | BRL           | BRL                |
| `real-with-dollars`    | Real with dollars    | BRL           | BRL, USD           |

`real-with-dollars` is a Brazilian household earning in reais while holding dollar investments
and a USD credit card. Its base currency is BRL, and its accounts include USD, so its card shows
both currency icons.

On the Books screen each sample card shows the Sample badge, a badge with its base currency and
one currency icon per account currency. The filter chips (All, Dollar only, Real only, Mixed)
narrow the catalog by those account currencies. **Create from sample** opens the New book dialog
with that sample selected; the created book is an independent copy, so editing it never changes
the catalog.

From the welcome dialog, **Try a sample book (ledger)** finishes onboarding and opens the Books
screen.

When the open book holds sample batches, Settings > Data shows a **Loaded sample data** panel.
Each batch lists its name, how it was loaded (Replace or Append), its load time and its record
counts, with **Remove** for one batch and **Remove all sample data** for every batch. Removing a
batch deletes only the records it created; data added outside the batch is kept.

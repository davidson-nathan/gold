<h1 align="left">
  <img
    src="src/assets/icons/brand/icon.png"
    width="48"
    height="48"
    alt="Gold logo"
    style="vertical-align: middle;"
  />
  <span style="vertical-align: middle;">Gold</span>
</h1>

Gold is a local-first finance app for Linux. Track personal finances or manage
business bookkeeping in separate books on your device.

Gold works offline. You enter exchange rates and investment prices manually.
Your financial data stays on your device.

## Get started

### Download a GitHub release

Open the [latest release](https://github.com/davidson-nathan/gold/releases/latest)
and download the Linux x86_64 AppImage or Debian package from **Assets**.

- For the AppImage, make it executable with `chmod +x ./Gold-X.Y.Z.AppImage`, then
  run `./Gold-X.Y.Z.AppImage`.
- For the Debian package, install it with `sudo apt install ./Gold-X.Y.Z.deb`.

Replace `X.Y.Z` with the release version.

### Build and run from source

To run Gold from source, you need Node.js 22.13 or newer and the pnpm version
specified in `package.json`. From the repository directory, run

```sh
pnpm install --frozen-lockfile
pnpm run start
```

To build Linux distribution packages locally, run `pnpm run dist`.

On the Books screen, choose **New book** to start with your own data or create
a copy of a sample book. Select **Enter** to open it.

## Explore Gold

- **Accounts and transactions** — record income, expenses, transfers and splits.
- **Budgets and goals** — set spending limits and plan savings or debt payments.
- **Bills and calendar** — schedule recurring activity and review upcoming payments.
- **Investments** — track holdings, purchases, sales, dividends and returns.
- **Reports** — explore cash flow, spending, net worth and forecasts.
- **Business bookkeeping** — record sales, bills and payments, reconcile
  accounts and review accrual-based financial statements.

## User guides

### Using Gold to manage your finances

- [Daily workflows](docs/app-workflows.md) — set up accounts and check transactions
- [Budgeting and cash flow](docs/budgeting-and-cash-flow.md) — plan spending and bills
- [Savings planning](docs/savings-planning.md) — build emergency funds and reserves
- [Debt payoff](docs/debt-payoff.md) — compare repayment strategies
- [Investing with Gold](docs/investing-with-gold.md) — track holdings, risk and returns
- [Financial review](docs/financial-review.md) — build a weekly and monthly routine

### Reference

- [User guide](docs/user-guide.md) — setup, everyday workflows and exports
- [Books](docs/books.md) — create, switch and recover books
- [Sample books](docs/sample-books.md) — explore example data
- [Currencies](docs/currencies.md) — manage exchange rates and conversions
- [Investments](docs/investments.md) — understand holdings and returns
- [Backups and privacy](docs/backups-and-privacy.md) — restore data and protect access
- [Business bookkeeping](docs/business-bookkeeping.md) — set up and maintain a business book

Keep backups and exports private. Gold's optional app lock does not encrypt
your books or backups.

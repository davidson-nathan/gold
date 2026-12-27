# Gold

Gold is a local-first personal finance app for Linux. Track accounts and
transactions, plan budgets and goals, manage bills, and follow investments
in separate books on your device.

Gold works offline. You enter exchange rates and investment prices manually.
Your financial data stays on your device.

## Get started

When available, download the Linux x86_64 AppImage or Debian package from the
[releases page](https://github.com/davidson-nathan/gold/releases). Make the
AppImage executable before opening it, or install the downloaded Debian package
with `sudo apt install ./FILE.deb`, replacing `FILE.deb` with its filename.

To run Gold from source, you need Node.js 22.13 or newer and the pnpm version
specified in `package.json`. From the repository directory, run

```sh
pnpm install --frozen-lockfile
pnpm run start
```

On the Books screen, choose **New book** to start with your own data or create
a copy of a sample book. Select **Enter** to open it.

## Explore Gold

- **Accounts and transactions** — record income, expenses, transfers and splits.
- **Budgets and goals** — set spending limits and plan savings or debt payments.
- **Bills and calendar** — schedule recurring activity and review upcoming payments.
- **Investments** — track holdings, purchases, sales, dividends and returns.
- **Reports** — explore cash flow, spending, net worth and forecasts.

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

Keep backups and exports private. Gold's optional app lock does not encrypt
your books or backups.

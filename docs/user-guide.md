# User guide

Gold is a Linux desktop app. Your books stay on your device. Gold does not sync
bank accounts, place trades, fetch prices or exchange rates, or encrypt data at
rest. Protect your OS account and any copies of your financial data.

For practical workflows, see [Using Gold day to day](app-workflows.md),
[Budgeting and cash flow](budgeting-and-cash-flow.md),
[Savings planning](savings-planning.md), [Debt payoff](debt-payoff.md),
[Investing with Gold](investing-with-gold.md) and
[Financial review](financial-review.md). For business books, see
[Business bookkeeping](business-bookkeeping.md).

## Install and start

For a source installation, use Linux x86_64, Node.js 22.13 or newer and the pnpm
version in `package.json` (currently 12.29.0). On a minimal Debian 13 system,
Electron also needs `libgtk-3-0t64`, `libnss3`, `libasound2t64`, `libgbm1`
and `libxss1`. Installation requires network access.

Clone the repository with your authorized GitHub credentials, then run these
commands from the checkout.

```sh
pnpm install --frozen-lockfile
pnpm run start
```

The start command builds the renderer and launches Electron. If an Electron
binary is missing, run `pnpm exec install-electron` and retry. If a release is
available, use the [release page](https://github.com/davidson-nathan/gold/releases)
for the Linux AppImage or Debian package. Make the AppImage executable before
opening it, or install the downloaded package with `sudo apt install ./FILE.deb`
after replacing `FILE.deb` with its filename.

## Create and switch books

On the Books screen, choose **New book**, enter a name and choose a currency.
Choose Personal or Business. Business books use a separate bookkeeping workspace
and require an opening date, financial year start and template. Book type and
the business accounting currency cannot be changed after creation.
Start empty for default categories, or copy a sample to explore with example
data. Sample copies retain their base currency. Select **Enter** to open the
book. Use the sidebar book switcher to change books or close the current one.
Each book has its own accounts, transactions, budgets and other financial data.
Device appearance and locale preferences are shared.

## Record activity

1. Open **Accounts** and add an account with its type, currency and starting
   balance.
2. Open **Transactions** and choose **New transaction**. Select expense, income
   or transfer, then enter the date, account and amount. For income and expenses,
   select a category and optionally a payment method, payee, note and status.
3. For a transfer, select the destination account. If currencies differ, enter
   the destination amount too. For a split, allocate the full amount across
   categories before saving.
4. Save, then use ledger filters and sorting to find the entry. Edit or
   duplicate it as needed. A deleted transaction can be recovered from the
   undo notification or Settings > Data while its recovery record is retained.

## Recurring items and investments

In **Bills and subscriptions**, choose **New rule** and enter the schedule and
account. Review upcoming items, record a payment, skip an occurrence or pause
the rule. Suggestions from cleared expenses can be reviewed before creating a
rule. The Calendar shows scheduled activity and projected liquid balances.

For investments, first create an investment account. In **Investments**, use
**Add investment** to create a holding and **Record activity** for purchases
and sales. Record dividends with **Record dividend** and enter valuations or
prices manually. Sales consume the oldest available lots first. Values and
returns may be estimated or unavailable when dated inputs are missing.
Investment tax figures are estimates and require independent review.

Use **Budgets** to set monthly limits and **Goals** to plan savings or debt
payments. A plan or preview does not move money. Record actual payments as
transactions. Set manual exchange rates and dated observations in Settings
when reporting across currencies.

## Export and recover

- **Settings > Data > Export to file** saves the active book as JSON. Keep a
  private copy outside the application data directory. **Import** accepts Gold
  JSON exports and replaces the active book after confirmation and a backup.
  CSV and bank statement files cannot be imported.
- Use **Export CSV** in Transactions or Budgets, the export actions in Goals,
  or **Export events** in Investments. In Reports, choose **Export PDF** for
  the displayed report. These exports are for sharing or analysis.
- In **Settings > Data > Book backups**, select **Verify** to inspect a backup,
  then **Restore** to replace the active book. Gold first saves a recovery copy
  of the current data. Older backups without a book identity require manual
  recovery. Deleted items can also be restored from the recovery list for up to
  30 days.

On Linux the default application data directory is `~/.config/Gold`. Settings
shows the active book directory. Personal uses `data/gold.db`; other books use
`data/books/<book-id>/gold.db`. Backups live in the corresponding book's
`backups/` directory. `GOLD_USER_DATA_DIR` can relocate the profile.

For manual recovery, quit Gold and copy the entire application data directory
to a safe location first. In a separate recovery copy of the book directory,
move `gold.db` and any `gold.db-wal` and `gold.db-shm` aside, then copy the
chosen backup to `gold.db`. Use a Gold version that supports the backup's
schema and verify the recovered book before replacing any original data.

If an upgrade fails, check disk space and directory permissions, then retry.
If Gold reports a newer book version, open it with an updated Gold installation.
Upgrade snapshots are saved in the book's backups directory.

# Business bookkeeping

Create a book from Books and select Business. Choose a currency, opening date,
financial year start and template. Example activity is optional and is created
only in the new book. The accounting currency and book type cannot be changed
after creation.

## Opening setup

Review the suggested chart in Accounts. Rename the cash drawer and bank accounts
or add financial accounts with the appropriate role. Enter signed opening
balances, opening receivables and payables, and opening stock where applicable.
Opening balances use the opening equity account for the offset. Finish setup
when the balances have been reviewed. The opening date can be changed before
any entries are posted.

## Daily work

- Sales supports itemized sales, split tenders, cash change, invoices and
  refunds. Daily sales uses gross sales before discounts, returns and tax.
  A stream and date can have one summary or individual sales. Reverse the
  original coverage before replacing it.
- Journal includes drawer closing, deposits, transfers, card settlements,
  owner contributions and withdrawals, reviewed adjustments and tax
  remittances. A card settlement moves clearing to the bank and records fees.
- Expenses and bills supports paid expenses, supplier bills and recurring
  templates. Create a due bill from a template and review it before posting.
- Record customer and vendor payments against open documents. Unallocated
  amounts remain as credits and can be allocated later. Credit notes and
  reversals preserve the original journal.
- Reconcile cash, bank and clearing accounts against statements. Reopen a
  session with a reason before changing its covered entries. Close periods
  after reviewing outstanding drafts and reconciliation differences.

## Reports and customization

Reports use accrual accounting and include profit and loss, balance sheet,
trial balance, general ledger, aging, cash movements, sales, tax and inventory.
Select a date range and open linked journal entries for detail. Local print
views can be saved as PDF.

Business settings controls optional inventory and sales tax. Configure the tax
code, rate and inclusive pricing explicitly. Inventory uses a single location
and weighted-average cost. Tracked books use itemized sales. Stock counts
require a reason and a unit cost for surplus stock.

Custom fields have stable IDs and versions. Renaming or retiring a field
preserves historical values. Template defaults can be added explicitly while
retaining existing settings and records.

## Recovery

Gold's JSON export and local database backups include the complete business
book. Import and restore validate the ledger and its references before
replacement. Use a backup of the same book type. Keep a separate copy before
resetting or restoring a book.

Gold does not process payments or file taxes. Have a qualified accountant
review the chart and tax configuration for the intended jurisdiction.

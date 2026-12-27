# Demo accounts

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

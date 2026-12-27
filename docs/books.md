# Books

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

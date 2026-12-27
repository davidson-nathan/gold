# Data and backups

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

If a restore or import fails, check disk space and directory permissions
before retrying. You can verify available snapshots in Settings > Data.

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

1. Quit Gold and copy the entire application data directory to a safe location.
2. In a separate recovery copy of the book directory (`data/` for Personal,
   `data/books/<book-id>/` for another book), move `gold.db` and any
   `gold.db-wal` and `gold.db-shm` files aside.
3. Copy the chosen backup to `gold.db` in the recovery directory.
4. Open the recovered book with a compatible Gold version and verify its data
   before replacing any original data.

## Privacy and offline use

Gold runs fully offline. It makes no outbound network requests at runtime: there is no telemetry,
no update check, and no price or rate provider.

### Optional app lock

Enable the device-wide lock in Settings > General. Choose a passphrase of at least eight
characters and an inactivity timeout, or use the lock button in the header. Gold locks on
restart and on system suspend when enabled. Unlocking requires the passphrase.
Repeated failed attempts are throttled during the running session.

The lock protects casual access to the open application. SQLite books, backups and exports
remain readable to anyone with filesystem access. Requests already authorized when locking
may finish, and committed changes remain saved. Switching books does not unlock Gold.
Keep the passphrase in a safe place. Gold has no passphrase recovery or bypass. If it is lost,
close Gold and preserve a copy of the entire application data directory before manually
resetting the device profile. The lock configuration is `data/app-lock.json` in Gold's
application data directory. Removing that file manually disables the lock for that profile
on the next launch. This requires filesystem access and should only be done by the owner.

# Database upgrades

Each book stores its application schema version in the SQLite
`store_metadata` table. This version describes the book data and is independent
of SQLite's table layout and the JSON export envelope. Books without a version
are treated as version 1. New books start at the current version.

On opening a book, Gold applies each registered migration in order to a copy
of the data and validates the complete result. Before committing an upgrade,
Gold creates a consistent SQLite snapshot named `pre-upgrade-*.db` in that
book's `backups` directory. The data and version are committed in one
transaction. Recurring entries are posted only after the upgrade succeeds.
Opening a current book does not create another upgrade snapshot.

## Recovery

If Gold reports a newer book version, open the book with an updated Gold
installation. If an upgrade fails, the original data and version remain in
place. Check disk space and backup-directory permissions, then retry opening
the book. The Books screen remains available so another book can be opened.

Before manual recovery, close Gold and copy the entire book directory,
including any SQLite sidecar files and backups, to a safe location. The
Personal book lives in the application data directory and other books live
under `books/<id>`. A pre-upgrade snapshot can be inspected with SQLite.
To restore it manually, keep the original directory copy, then use a copy
of the snapshot as `gold.db` in a separate recovery copy of the book directory
with Gold closed. Ensure that no stale `gold.db-wal` or `gold.db-shm` from the
original database accompanies the restored database. Use the Gold version
that supports the snapshot's schema. Preserve the original backup until
the recovered book has been verified.

## Registering a migration

1. Increment `STORE_VERSION` in `server/store/migrations.js` and register
   a deterministic transformation under its source version in
   `STORE_MIGRATIONS`. Keep released steps unchanged. The transformation
   receives a cloned draft and must return the next state without I/O.
2. Update the store validator and new-book defaults to match the new format.
   Coordinate the change with other data-model plans.
3. If the JSON format changes, update the export version and its mapping to
   the corresponding store format in `server/services/data.js`. Keep support
   for older exports through the migration chain.
4. Add fixtures and tests for each step, chained upgrades, repeated opening,
   future versions, and failures during validation, snapshot and commit.

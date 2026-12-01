# Stage 14.4 — Backup and restore

1 December 2026. macOS 14.5 (23F79), arm64, Rust 1.99.1. The native archive round trip ran on Postgres.app 16.8. The workspace suite reused PostgreSQL 17.4, Node 24.22.2, Python, pnpm, and Memcached fixtures for other checks. Browser verification used Chrome 158.0.8127.88.

## Behavior

The project’s **Databases → Backup and restore** form accepts a saved managed MySQL or PostgreSQL connection, or SQLite. It uses native open and save dialogs and accepts an absolute path typed into the form. The engine tracks transfers and supports cancellation in Activity while the project view remains available. Existing project connections are preserved. Restored server databases and SQLite files stay separate from the current project selections.

The engine publishes backups with an exclusive rename. Failed writes and cancelled copies leave the chosen destination untouched. New files use mode `0600` on macOS. SQLite copies use its online backup API and run `quick_check` before publishing. [SQLite online backup API](https://sqlite.org/backup.html)

PostgreSQL uses a custom archive and a transactional restore into a fresh database. MySQL uses a logical dump and a database-scoped restore account. Restore accounts are disabled after use. A failed or interrupted server restore can leave a fresh target for inspection, so retry with an unused name. PostgreSQL plain SQL archives from the earlier CLI cannot be restored directly through this workflow. Use a trusted disposable PostgreSQL instance to re-export them as custom archives. [PostgreSQL pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html) [MySQL client commands](https://dev.mysql.com/doc/refman/8.4/en/mysql-commands.html)

## Verification

- `sh .artifacts/S14-DATABASES/verify-native.sh` passed 174 Rust tests. The PostgreSQL fixture restored application rows from a real archive into a new database, preserved a newer live row, refused same-name and occupied targets, rejected the wrong format, left an empty target after a corrupt archive, and rejected a stopped server. Cancellation while a dump waited on a live table lock left no backup file or staging file. Temporary restore accounts could no longer log in.
- The SQLite engine fixture restored rows into an unselected file and refused to replace the live selection. A real SQLite WAL test checked committed WAL data, cancellation, a corrupt or missing source, and an existing output.
- Strict workspace Clippy, Rust formatting, the production desktop build, all four frontend tests, and `git diff --check` passed. Chrome at 1440, 840, and 390 px exercised the backup form, mock open/save and picker cancellation, restoring to a new target, Activity cancellation, and SQLite restore. The browser used a mock desktop bridge.
- The shared Cargo target remained 5.8 GiB. Ignored artifacts rounded to 474 MiB before and after this stage. Test logs, screenshots, and the browser script are under `.artifacts/S14-BACKUP/`. Native database fixtures stop and remove their disposable state on teardown.

Native MySQL execution, Windows, and live native file dialogs remain pending. Stage 15.1 covers project Site configuration and publication.

# Known limitations

Updated 4 November 2026. This is not a claim that the full Windows 10 and macOS 14.5 acceptance run has passed.

## Acceptance machines

- No Stage 8 run has been done on Windows 10 x64 or on the M1 Pro running macOS 14.5. Sleep and wake, a live desktop window, and startup time with an editor and browser on those machines are not measured.
- The user's own projects were not in this workspace, so they were not part of the run.
- macOS Node 24.22.2, CPython 3.12.16, uv 0.13.6, and pnpm 12.16.1 are in the catalog after a payload check on macOS 14.5 arm64. Catalog downloads for Apache, MySQL, and PostgreSQL are pending. To use PostgreSQL from an existing installation, follow the [macOS setup instructions](SETUP.md#postgresql-on-macos).
- macOS Apache has no approved archive. macOS MySQL has no approved archive. The macOS PostgreSQL zip has no published digest.

## Packages

- The runnable catalog has the Stage 0 Windows pins plus the macOS arm64 Node, CPython, uv, and pnpm pins checked on 3 November 2026. No second digest-checked Node or Python version has been added, so a newer runtime was not downloaded.
- MySQL 8.4.13 is in the Windows catalog. The publisher ships an MD5 sidecar and no SHA256, so that entry is checked with the published MD5.
- The Windows Apache and PostgreSQL catalog entries were checked in Stage 0 and were not launched again from the catalog in later stages.
- `uv` was not on the Linux machine used for the Stage 8 fixture check, so the uv path was not run there. Windows uv 0.13.6 was checked in Stage 2.

## Behavior that is intentional

- Database major versions are not migrated. `db migrate` returns an error, and the runtime switch refuses a MySQL or PostgreSQL version change.
- PostgreSQL restore accepts custom `.dump` archives. Legacy plain PostgreSQL dumps require conversion through a trusted disposable database. MySQL restore uses a database-scoped account, so dumps that require privileged definers or server-level changes can fail. A failed or cancelled server restore can leave a separate, unselected target for inspection. Transfers time out, and backups need an existing destination directory and a new file name. [Stage 14.4 evidence](evidence/S14-BACKUP.md)
- External installations are recorded and left in place. Removing a package does not delete them, and an observed version change does not overwrite the file.
- Removing a runtime does not delete database files. Stopping a project does not stop a shared database. Detach of an external connection does not stop that server.
- Ports below 1024 are refused. A busy high port is reported and the program already listening is left running.
- The system trust store is not modified. Trust install copies only `stackyard-ca.pem` into a directory you name.
- Application updates are not downloaded. Upstream release news is not an installable package.
- `deps recover` reinstalls from the lockfile. It does not roll back package scripts.
- Passwords are mode `0600` files under the data directory. Windows Credential Manager and macOS Keychain are not wired up.
- A reviewed `.env` export can write plaintext database credentials to the service's working directory. Keep the file out of version control. Stackyard leaves existing assignments and file permissions in place. A newly created file has mode `0600` on macOS and inherits the folder's ACL on Windows. Some raw credentials require a Connection URL mapping so they can be percent-encoded.
- Application-emitted service and exec logs can contain credentials. Review raw logs before sharing them. Diagnostic exports omit raw logs and `.env` contents. Startup and exec summaries direct you to the logs for launches with mapped credentials or a `.env` file in the working directory.
- Mailpit is not included.
- Windows PHP 8.5.11/8.5.12-1 NTS, Composer 2.11.1 and publisher-verified memcached 3.4.0 are available. The extension is supplied by ServBay's verified archive. Desktop PHP Stack supports isolated profiles, compatible extension downloads and PHP-only live rollout and rollback.
- PHP FastCGI document roots, `.htaccess` rewrites, POST/upload and generated-CA HTTPS passed on Windows. Actual OS/browser trust is still unverified; curl's explicit test CA is not system trust.
- The unofficial Memcached 1.6.8 server's direct TCP mode is unsafe and is never used by the managed provider. The engine holds an exclusive loopback listener and relays to a private native socket. Real PHP client managed/external set/get passed. Cache values are volatile; the initial provider uses 16 MiB, one worker and at most 32 simultaneous connections. It does not advertise current-upstream Memcached or SASL/TLS parity.
- A disposable source-built Memcached 1.6.45 binary passed native macOS engine lifecycle and endpoint checks. The managed server catalog, PHP/Composer/extensions and integrated macOS desktop acceptance remain pending. [Stage 13.4 evidence](evidence/S13-UPDATE-WORKFLOWS.md)
- Windows lifecycle tests initially timed out intermittently in concurrent runs; subsequent focused/full runs passed without a production lifecycle change. The cause is unresolved; see `evidence/S8A-WINDOWS-REGRESSIONS.md`.

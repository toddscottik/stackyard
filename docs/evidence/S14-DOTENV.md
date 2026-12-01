# Stage 14.3 — Reviewed .env export

1 December 2026. macOS 14.5 (23F79), arm64, Rust 1.99.1. Native database fixtures used Postgres.app 16.8 and 17.4 and retained Node 24.22.2. Browser checks used Chrome 158.0.8127.88.

## Export behavior

In the project's **Databases** tab, **Service environment → Export to .env** targets the selected service's working directory. The preview shows its absolute path and the names to add or keep. Credential values stay inside the engine until apply writes them to disk. The engine binds the review to the file and the proposed additions. Apply rechecks both, rejects stale reviews, and appends only missing assignments. Existing names are matched case-insensitively. A new file uses mode `0600` on macOS. Existing file permissions and contents are preserved, including comments, line endings, and a UTF-8 BOM.

The exporter accepts ordinary UTF-8 files up to 1 MiB, rejects linked destinations and unterminated quoted values, and refuses raw values that it cannot represent as portable literals. A Connection URL mapping percent-encodes credentials when their raw value cannot be exported. Files can be exported while a managed database is stopped. Exported fields are plaintext and stay in the project until the user edits or removes them. [Node .env format](https://nodejs.org/api/environment_variables.html#dotenv)

Startup and exec summaries omit application output for services with mapped credentials or a local `.env`. Raw logs remain available and can include anything the application prints. Diagnostic exports omit log and `.env` contents and continue to redact stored secrets and URL-encoded credentials from included metadata.

## Verification

- `sh .artifacts/S14-DATABASES/verify-native.sh` passed 171 Rust tests while reusing the retained native PostgreSQL, Node, Python, pnpm and Memcached fixtures. The Stage 14.3 database case validated preview without writes, new-file mode, append in a nested service directory, byte-for-byte preservation of existing entries, stale file and mapping changes, token reuse, a read-only no-op, linked-file rejection, and export with a stopped instance.
- Node 24.22.2 parsed the exported PostgreSQL URL, the original host assignment and the SQLite path. The fixture authenticated through libpq using the mapped URL with a reserved-character password. A second service loaded the shared `.env` directly and intentionally printed values before failing. Its raw log contained the values, while the startup result, failed-service detail, exec error and diagnostics excluded them.
- `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `pnpm --dir apps/desktop run build`, `pnpm --dir apps/desktop test` (4 tests), and `git diff --check` passed.
- `.artifacts/S14-DOTENV/browser-qa.mjs` exercised the built panel at 1440 and 920 px with a mock Tauri bridge. It verified explicit preview and confirmation, the plaintext warning, stale review recovery, and an all-kept preview. Screenshots were reviewed at both sizes. The app layout inspector reported zero failures and one empty-space warning in the existing Projects split pane.

The shared Cargo target measured 5.8 GiB before and after the run, and total ignored artifacts rounded to 472 MiB both times. The stage retained its browser script, screenshots, inspector report and test logs under `.artifacts/S14-DOTENV/`. The disposable database fixture stops the engine and removes its data on teardown.

Windows runtime, native MySQL, clipboard, and a live Tauri window remain pending. Stage 14.4 covers database backup and restore into disposable targets.

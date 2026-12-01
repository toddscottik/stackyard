# Stage 15.4 — Settings, data maintenance and diagnostics

1 December 2026. macOS 14.5 (23F79) arm64, Rust 1.99.1, Apple Apache 2.4.58, Node 24.22.2, CPython 3.12.16, Chrome 158.0.8127.88, and pnpm 12.15.0 for the desktop build.

## Behavior

- **Settings.** General preserves the editor, display name and quit policy. Web preserves the existing network and trust controls. Data opens and copies the running engine’s data and log paths. About displays local desktop build information offline, and shows the connected engine version, API version, registry schema and actual bundled catalog revision when available.
- **Cleanup.** Data and Components share the same review. The user chooses which reviewed packages to remove, and apply checks references and directory identity again. Database and cache bindings, published Apache, PHP profiles, active operations, and project selections protect their packages. Runtime and tool files stay in place while project services are active because process records do not pin each launch-time runtime. A missing app-owned package directory can be cleared from inventory with a separate review.
- **Diagnostics.** The report contains structured project, package and database status. Free-form process details, setting values and raw logs stay out of the report. The native Save dialog writes the reviewed text to a new file, with exclusive publication and no overwrite.

## Verification

- `sh .artifacts/S15-SITE/verify-native.sh --offline` passed 177 Rust tests. Engine IPC verified read-only preview, stale batch rejection, removal of only the selected package, an inventory-only cleanup, and preservation of package references, linked destinations and persistent database data. The live Apache and Node fixture verified that runtime packages stayed protected while project services were running.
- The diagnostics test verified Unicode paths, known credential redaction, omitted process output, truncated private key redaction and an exact report save. A second save to the same file preserved the first copy. The engine build information returned catalog revision 3.
- Chrome covered keyboard tabs, the General quit setting, open and copy requests, stale and selective cleanup, diagnostics save and cancellation, and offline About at 1440, 840 and 390 px. The Chrome fixture used a mock Tauri bridge. Visual inspection had zero failures and flagged the exposed background below idle desktop panels.
- The desktop build, four frontend tests, strict Clippy, Rust formatting, source lint and `git diff --check` passed. The shared Cargo target measured 6.5 GiB before and after. Ignored artifacts grew from 476 MiB to 477 MiB. Native tests used disposable state. Browser scripts, screenshots and logs are in `.artifacts/S15-SETTINGS/`.

Native Windows and live Tauri file picker, clipboard and file manager checks remain open. The earlier PHP and OS/browser trust acceptance gaps remain documented. Stage 16.1 is next.

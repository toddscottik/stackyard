# Desktop usability audit follow-up

8 December 2026. Windows 10 x64 build 19045, Edge 158.0.4370.61, Node 24.13.0, pnpm 12.16.1 and Rust 1.99.1. The browser exercised the production bundle through a disposable profile and fixture Tauri responses.

## Desktop workflow checks

| Workflow | Evidence |
| --- | --- |
| New and imported projects | The populated and empty directory offer New project and Import project. Returning from review with Space kept the fields and moved focus to Project setup. A running generation stayed reachable from Projects while a new draft opened. Its background result offered Open project. The explicit open went to the generated dependency scope. The import draft survived the detour. The fixture recorded one generation invoke for each reviewed project. |
| Recovery | A failed installer appeared in Dependencies with its output and retry action. Reloading with a legacy attempt and missing task history displayed “Project saved. Installation status unknown.” The browser recorded zero automatic installs on reload. |
| Start and shortcuts | The missing runtime disabled Start without an invoke. Choosing the runtime enabled dependency actions. The PHP shortcut selected the PHP scope, logs opened on the second service, and Activity opened the chosen task while excluding an unrelated job. |
| Drafts and action placement | The original Site draft survived tab changes. An external route edit showed a conflict and preserved the draft. The other project opened with an empty route. Updating the second dependency carried its package and scope. The project database screen put connection choices above Restore. A whitespace-only SQLite path disabled submission. The registration detour chose MySQL and returned through Database instances to the initiating project control. |
| Settings | Saving an edited name and editor with one failed write recovered the name as confirmed, preserved the editor draft, and wrote only the remaining setting on retry. Editing again cleared Saved. |

Run `pnpm --dir apps/desktop run build` and `pnpm --dir apps/desktop test`, then run `node apps/desktop/tests/usability-browser.mjs` from the repository root. Set `STACKYARD_BROWSER` to a Chromium browser executable if Edge is installed elsewhere. Screenshots in `.artifacts/desktop-usability/` cover the populated directory, review footer, dependency failure, restored installation status, database setup and registration at 1024 × 700, 1120 × 760 and 1440 × 900. The browser profile is disposable and removed on exit.

## Rust and compatibility checks

- `cargo fmt --all -- --check` and `git diff --check` passed. `cargo clippy --workspace --all-targets --offline -- -D warnings` passed.
- `cargo test -p stackyard-core --offline --quiet` passed 113 unit tests and one integration test. The scope test demonstrated missing selection, valid inherited selection, and an unusable override. The Python starter tests now pass with the explicit project-local `.venv` used by the shipped Flask and FastAPI recipes. Existing implicit Python environments still resolve under the engine data directory.
- `cargo test --workspace --offline --no-run` compiled the test suite, including a new native test that checks that a blocked restart preserves the live worker PID and endpoint. The active desktop held the binary in the default target open. The compile used the existing `.artifacts/CI-WINDOWS-TARGET` with incremental builds and debug symbols disabled.
- The default target measured 23,130,893,165 bytes before and 21,971,305,135 bytes after. Ignored artifacts measured 7,941,524,789 and 7,945,533,068 bytes. The reused CI target within that directory measured 3,329,510,650 bytes before its compile and 3,333,259,055 bytes after. No project-specific Cargo target was found in the OS temp directory.

## Projects and Packages layout follow-up

**Manage packages** now opens a secondary page from the project header. A new project opens on Overview. The browser fixture confirms the Overview makes zero dependency overview requests and Back restores focus to Manage packages. The package table presents declarations, enables Update and Remove only for a selected eligible row, and keeps Install dependencies in its toolbar. The desktop List installed button was removed. The Add field and submit button align at 1024 × 700.

More opens an anchored actions panel. The browser fixture checked that opening it leaves the Start button’s position and size unchanged and verified keyboard dismissal with Escape. The frontend build, four desktop tests, and extended browser walkthrough passed. Run the existing browser script with `STACKYARD_SCREENSHOT_DIR=.artifacts/desktop-packages` to capture the package table, add form and project actions at 1024 × 700.

The project menu now presents removal as a plain command row. The same Windows Edge fixture verified that selecting it closes the menu and opens a separate confirmation focused on Cancel. Cancelling returns focus to More and sends zero removal requests. Confirming sends one request for the selected fixture project. Captures are in `.artifacts/desktop-project-menu/`.

The package operation row now shares a text baseline with View activity. The browser check failed against the original layout and passed after the spacing and alignment fix. It compares rendered text positions to within one CSS pixel in failed and successful states at 1024 × 700. Build and frontend tests passed. The updated capture is in `.artifacts/desktop-package-alignment/`.

## Components tabs

Components uses one full-width panel with Inventory, Updates and Memcached tabs. The Windows Edge fixture verified arrow and End key navigation, visible panels, aligned Inventory heading and actions, and a single empty result after checking updates. It also checked that cache status first loads when Memcached opens and that a server registration shortcut selects Inventory and focuses the requested component. The frontend build and four frontend tests passed. The browser walkthrough and captures at 1024 × 700 and 1440 × 900 used `STACKYARD_SCREENSHOT_DIR=.artifacts/components-tabs`.

The shared disclosure style supplies the pointer cursor and underlines plain labels on hover. The Edge walkthrough moved the pointer over Paths and references and Restore from file and verified both styles at 1440 × 900 and 1024 × 700 respectively. The frontend build and four tests passed.

### Components inventory table

Inventory uses a grouped table for component, version, source, and usage. Installed rows open one inline detail at a time with paths, references, and aligned management actions. Catalog rows keep Install at row level.

The production frontend build, four desktop tests, and the fixture passed on Windows 10 x64 with Edge 158.0.4370.61. The fixture opened details with Space, verified wrapping and action alignment, and checked that a protected component had no removal action. Cancelling removal restored focus and sent zero calls. Confirming removal and selecting a global default each sent one call for the intended package. Inspect the captures at 1024 × 700, 1120 × 760, and 1440 × 900 with `STACKYARD_SCREENSHOT_DIR=.artifacts/component-inventory`. Component operations in this check used a mocked engine.

### Expanded component details

Installation, usage references, and management now have distinct headings and dividers. File paths prefer wrapping at directory boundaries. The disposable Edge walkthrough shows PostgreSQL as the global default and as a database instance dependency. It checks divider and heading styles, keeps the full executable name on one line, and verifies that the removal restriction is visible at 1024 × 700, 1120 × 760, and 1440 × 900. Screenshots are in `.artifacts/component-detail-sections/`. The frontend build and four desktop tests passed.

## Database instances rework

The shared Database instances page opens on the instance table. New instance opens server and port setup, followed by a separate review of the server version, package source, endpoint and data path. From a project, recording a server returns to setup. After creation, Project databases opens with the running instance selected. The fleet table shows status and connected project counts, with lifecycle actions and expandable details per instance.

The production build, four desktop tests, and Windows 10 x64 Edge 158.0.4370.61 walkthrough passed. The fixture covered an occupied port, a missing server package, a recoverable start failure, cancellation of shared-instance stop, exact instance IDs, duplicate creation prevention, and keyboard focus on return. It verified the layout at 1024 × 700, 1120 × 760, and 1440 × 900. Screenshots are in `.artifacts/database-instances/`. The walkthrough used a mocked engine. Native MySQL and integrated desktop acceptance remain open.

## Settings web actions

Hosts entries and Local HTTPS certificate show their actions as buttons. Radio options show the selected destination, and file or folder previews become available after a destination is chosen. A file-copy apply submits the exact change and revision returned by preview. System hosts and certificate trust continue to show manual instructions.

The Windows 10 x64 Edge walkthrough used mocked commands. It checked the direct action payloads, keyboard destination changes, focus on preview and close, a cancelled picker, and invalidation on a destination change. It verified that system workflows issued no apply calls, a copy apply used the selected action and matching revision, and the port preview still applied. The production build and four desktop tests passed. Captures at 1024 × 700, 1120 × 760, and 1440 × 900 are in `.artifacts/settings-web-actions/`.

## Acceptance still open

Run the full workspace integration suite and native desktop checks on an isolated Windows runner while candidate execution is paused on this host. Run native macOS 14.5 arm64 separately. Browser fixtures do not exercise native pickers, real runtime and database processes, fresh-target restore, or assistive technology. The supervised minimum-size pilot and release gates are pending. [Audit](DESKTOP-USABILITY-AUDIT-2026-12-08.md) · [Windows candidate](S17-2-WINDOWS.md) · [macOS candidate](S17-2-CANDIDATE.md)

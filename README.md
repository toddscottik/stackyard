# Local development environment

A planned desktop application for managing native development runtimes and services on Windows 10 and macOS. Personal use first: Next.js, Node.js, Flask, FastAPI, Apache, MySQL, PostgreSQL, and SQLite, with existing installations or managed downloads.

The desktop is named Stackyard. Start development with these documents:

Repository working rules are in [AGENTS.md](AGENTS.md). For parallel development, use the [agent workflow](docs/AGENT_WORKFLOW.md) and [work queue](docs/WORK_QUEUE.md). Downloaded packages and disposable test state belong under ignored `.artifacts/` directories.

1. [Development stages and agent handoff](docs/DEVELOPMENT_PLAN.md) — current execution scope, stage dependencies, deliverables, acceptance checks, and task prompt.
2. [Implementation status](docs/IMPLEMENTATION_STATUS.md) — completed preparation and the next task.
3. [Package verification](docs/PACKAGE_VERIFICATION.md) — sources, local checks, candidate artifacts, and unresolved compatibility gates.
   [Dependency management](docs/DEPENDENCY_MANAGEMENT.md) specifies pnpm/pip workflows and PHP/Composer/native extensions, including Memcached server/client separation.
4. [Product plan](docs/PRODUCT_PLAN.md) and [review](docs/PRODUCT_PLAN_REVIEW.md) — research and broader roadmap. The development plan takes precedence for current implementation scope.

Stage 0 recorded Windows package probes. macOS package execution is still pending on the M1 Pro. Stage 4 is the desktop: Projects, Components, and Settings call the engine. Closing the window hides it; Quit stops managed projects unless background mode is on. Linux UI evidence is in `docs/evidence/S4-DESKTOP.md`. Windows and macOS window checks are still pending.

Stage 5 publishes projects through one Apache. A `[site]` table proxies a service or serves a directory. The listener stays on high loopback ports. Evidence is in `docs/evidence/S5-APACHE.md`.

Stage 6 adds MySQL, PostgreSQL, and SQLite. A managed instance has its own data directory and is not stopped when a project stops. An external connection has no process. Evidence is in `docs/evidence/S6-DATABASES.md`.

On macOS, install Postgres.app and register its server executable in Stackyard. [PostgreSQL setup on macOS](docs/SETUP.md#postgresql-on-macos)

Stage 7 checks the bundled catalog for compatible runtime updates and installs them beside the current version. Switching one project leaves the others. Database versions, external tools, project dependencies, and application updates stay on separate paths. Evidence is in `docs/evidence/S7-UPDATES.md`.

Stage 8 adds setup steps, a redacted diagnostics report, and the personal-release limits. The Windows 10 and macOS 14.5 acceptance run is still open. See [setup](docs/SETUP.md), [known limitations](docs/KNOWN_LIMITATIONS.md), and `docs/evidence/S8-PERSONAL.md`.

Stage 8A Windows providers include publisher-checked PHP 8.5.11/8.5.12-1, Composer 2.11.1 and the PHP memcached 3.4.0 client. Profiles support PHP-only live restart and rollback, and Apache can serve PHP FastCGI document roots and rewrites. The managed Windows Memcached server archive has been withdrawn pending antivirus review. The endpoint probe can check a separately installed server. Mac PHP/extension execution remains pending. [PHP fixture](fixtures/php-http/README.md) and [Windows antivirus report](docs/evidence/S17-2-WINDOWS.md#antivirus-report).

Stage 9 adds schema-2 dependency scopes with independent runtime/tool selections and Python environments, optional HTTP/TCP/FastCGI endpoints, explicit readiness, and read-only draft preview. Existing schema-1 manifests are normalized without rewriting them or moving their environments. See [the schema/API contract](docs/decisions/0008-project-scopes.md) and [Stage 9 acceptance](docs/evidence/S9-INTEGRATE.md). Desktop workflow changes begin in Stage 10.

Stage 10 adds remembered project tabs, shared Activity for installs and dependency tasks, and a service log tail with pause and resume. Windows native acceptance is recorded in [Stage 10 evidence](docs/evidence/S10-DESKTOP.md).

Stage 11 adds **Create project** for Node HTTP, Next.js, Flask, and FastAPI. Choose a parent folder, runtime and dependency manager, then review the files, component downloads and commands. After generation, install dependencies and start the app from the same panel. The CLI can save a read-only JSON plan and apply the reviewed file later. See [starter versions](fixtures/starters/README.md).

Stage 12 adds **Import project** for existing applications. Inspect a folder, review the evidence and edit the proposed scopes, commands, ports and site. Preview shows the proposed `stackyard.toml` before you save it. Use the project's **Configuration** tab for later edits, editor access and reload. Forget detaches a stopped, unpublished project and keeps its files and database data. See [import detection and preservation rules](docs/decisions/0010-import-configuration.md).

To export database mappings, open the project's **Databases** tab and choose **Service environment → Export to .env**. Select a service and preview the path and variable names before writing. The file goes in the service's working directory, and existing assignments keep their values. Exported credentials are plaintext. Keep the file out of version control. [Stage 14.3 evidence](docs/evidence/S14-DOTENV.md)

Use **Databases → Backup and restore** inside a project to save a managed database or a consistent SQLite copy. A restore creates a new database or SQLite file and preserves the project's current selection. Transfers appear in Activity. [Stage 14.4 evidence](docs/evidence/S14-BACKUP.md)

Use the project’s **Site** tab to save an HTTP service, static directory, or PHP FastCGI route. Publish or apply the saved route explicitly. The tab shows both published URLs, their current target, and the effect of restarting shared Apache. [Stage 15.1 evidence](docs/evidence/S15-SITE.md)

Open **Settings → Web** to preview and change Apache’s loopback ports. Review hosts entries before applying them to a file copy. The same page shows the lines for a system hosts edit and the certificate identity for adding or removing current-user HTTPS trust through the operating system. [Stage 15.2 evidence](docs/evidence/S15-WEB.md)

In the project **Overview**, use **Action scope** to open a terminal, editor, or folder for a runtime scope. Choose **Project root** to work at the root. The **Logs** tab opens the project’s log folder. [Stage 15.3 evidence](docs/evidence/S15-ACTIONS.md)

In **Settings → Data**, open or copy the engine’s data and log paths and review which managed packages can be removed. **Settings → About** shows build and catalog versions and saves the reviewed diagnostics report as a text file. [Stage 15.4 evidence](docs/evidence/S15-SETTINGS.md)

`stackyard status` connects to the engine and starts it in the background when needed. Use `stackyard serve` to run a foreground engine for a state directory that has no running engine.

Run `cargo test-ci` from a standard-user shell on Windows or from your regular account on macOS. It runs the locked workspace suite and reports failures across every test target. Verify both jobs on a review branch or pull request before integrating changes on `main`.

Development commands, from the repository root:

```text
cargo test-ci
cargo run -p stackyard-cli -- status
cargo run -p stackyard-cli -- serve
cargo run -p stackyard-cli -- stop
cargo run -p stackyard-cli -- catalog
cargo run -p stackyard-cli -- install node-24.22.2-windows-x64
cargo run -p stackyard-cli -- use-existing python "C:\Python\Python312\python.exe"
cargo run -p stackyard-cli -- import PATH
cargo run -p stackyard-cli -- configure inspect PATH > DRAFT.json
cargo run -p stackyard-cli -- configure preview DRAFT.json
cargo run -p stackyard-cli -- configure apply DRAFT.json FINGERPRINT
cargo run -p stackyard-cli -- configure reload PROJECT
cargo run -p stackyard-cli -- configure forget PROJECT
cargo run -p stackyard-cli -- create recipes
cargo run -p stackyard-cli -- create plan PARENT NAME node-http npm catalog:node-24.22.2-windows-x64 > PLAN.json
cargo run -p stackyard-cli -- create apply PLAN.json --wait
cargo run -p stackyard-cli -- create status TASK_ID
cargo run -p stackyard-cli -- create cancel TASK_ID
cargo run -p stackyard-cli -- start PROJECT
cargo run -p stackyard-cli -- stop-project PROJECT
cargo run -p stackyard-cli -- deps install PROJECT
cargo run -p stackyard-cli -- deps install PROJECT --scope-id backend
cargo run -p stackyard-cli -- select-scope PROJECT backend PACKAGE_ID
cargo run -p stackyard-cli -- preview ROOT [DRAFT_FILE]
cargo run -p stackyard-cli -- publish PROJECT
cargo run -p stackyard-cli -- sites
cargo run -p stackyard-cli -- apache restart
cargo run -p stackyard-cli -- db list
cargo run -p stackyard-cli -- db create mysql
cargo run -p stackyard-cli -- sqlite PROJECT data/app.sqlite
cargo run -p stackyard-cli -- diagnostics
cargo run -p stackyard-cli -- updates
cargo run -p stackyard-cli -- cleanup
cargo run -p stackyard-cli -- deps recover PROJECT
cargo run -p stackyard-cli -- php status PROJECT
cargo run -p stackyard-cli -- php profile PROJECT openssl mbstring
cargo run -p stackyard-cli -- memcached-probe 127.0.0.1 11211
cargo run -p stackyard-cli -- php install-extension PROJECT php-memcached-3.4.0-php8.5.11-windows-x64
cargo run -p stackyard-cli -- cache list
cargo run -p stackyard-cli -- cache stop INSTANCE
pnpm --dir apps/desktop install --frozen-lockfile
pnpm --dir apps/desktop run dev
pnpm --dir apps/desktop test
pnpm --dir apps/desktop run build
cargo clippy --workspace --all-targets -- -D warnings
```

The product name is Stackyard. Node projects default to pnpm; an existing npm lockfile stays on npm. The engine state defaults to `%LOCALAPPDATA%\stackyard` on Windows and `~/Library/Application Support/stackyard` on macOS. A previous `%LOCALAPPDATA%\localdev` directory is renamed on first launch. Tests use disposable directories. Rust is installed with rustup during Stage 1; the pinned toolchain is `rust-toolchain.toml`. WebView2 and Visual Studio 2022 C++ tools were already present on the Windows 10 machine. The Mac still needs its own Rust and Xcode Command Line Tools check. A build on a newer macOS runner does not replace testing on macOS 14.5.

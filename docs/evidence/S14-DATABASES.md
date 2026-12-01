# Stage 14.1 database instances and project connections

1 December 2026. macOS 14.5 build 23F79, arm64, Rust 1.99.1. The native
test ran the existing Postgres.app 16.8 arm64 server and client tools in a
disposable profile. Postgres.app 17.4 was the separate global selection.
The existing installs were used through their executables.

## Package selection and ownership

The global Databases screen manages server instances. Creation reviews
the exact package and version, download need, loopback port and data
directory. The engine checks the plan again before initialization. Stop
confirmation names projects with recorded connections to the endpoint.

An instance needs its own package reference because multiple versions can
coexist. Schema 10 stores that reference and prevents removing a package
used by an instance. Existing records take the stored default package
for their engine during migration when one is available. Older records
without a package can resolve and save a valid selection on startup.
The data directory and credentials retain their original paths. Desktop
creation does not set a global default.

The project’s Databases tab provisions a database and matching user,
attaches existing loopback connections and selects or creates SQLite
files. PostgreSQL and MySQL checks authenticate with a local native
client and run `SELECT 1`. SQLite checks read the schema. Detaching
removes the project connection record and leaves the server and data in
place. The desktop uses dedicated read-only checks and clean database
creation. The Stage 6 CLI fixture commands retain their probe-row behavior.

## Verification

- Native engine/IPC checks provisioned separate databases for two projects.
  The review wrote no database data. The engine rejected changed plan
  metadata, an occupied port and a duplicate connection. The selected 16.8
  instance retained its pinned package and application row after stop and
  restart while 17.4 remained the default. Removal of the pinned package
  was refused.
- A second project attached and checked the live PostgreSQL endpoint.
  Detach preserved the running instance. The suite also checked failed
  authentication without exposing the password, a stopped server, and
  the absence of a probe table in the provisioned database.
- SQLite selection and probing preserved the bytes in an existing fixture.
  A new file was empty, and a missing path below a symlink outside the
  project was refused. A migration fixture preserved an existing database
  data and secret path and pinned its server package.
- Chrome used the production frontend with fixture Tauri responses to
  check review and download routing, shared-stop confirmation, scoped
  provisioning, external attach/check/detach, and SQLite selection/check.
  Both screens were inspected at 1440, 768 and 390 px with no failures.
  The one-instance fixture has unused space below the fleet controls on
  desktop. The screens retain the app’s Framed sheet design.
- `cargo test --workspace` passed 167 tests.
  `cargo clippy --workspace --all-targets -- -D warnings`,
  `cargo fmt --all -- --check`, `pnpm --dir apps/desktop test`,
  `pnpm --dir apps/desktop run build`, and `git diff --check` passed.

The gitignored `.artifacts/S14-DATABASES/` directory retains the native
suite launcher, browser smoke script, logs and screenshots at 532 KiB.
The shared Cargo target grew from 5.5 GiB to 5.8 GiB. The disposable
database profiles and project copies were removed. Native MySQL and the
integrated Tauri desktop run remain pending. The macOS server catalog
still requires approved archives.

Next is Stage 14.2 credential reveal and per-service connection mapping.
[Work queue](../WORK_QUEUE.md)

# Setup

Stackyard is a personal local development manager for Windows 10 x64 and macOS 14.5 arm64. This file is how to build and run the private tree. It is not a public installer.

## Machines

The acceptance machines are Windows 10 x64 and a MacBook with an M1 Pro running macOS 14.5. A build on this repository's Linux agent, or on a newer macOS runner, does not replace those checks. The known limits are in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

## Build

Install Rust with rustup. The pinned toolchain is `rust-toolchain.toml`. The desktop also needs Node.js and the platform webview libraries (WebView2 on Windows, the system web view on macOS).

From the repository root:

```text
cargo test --workspace
cargo run -p stackyard-cli -- status
pnpm --dir apps/desktop install --frozen-lockfile
pnpm --dir apps/desktop run dev
```

`status` starts the per-user engine if it is not already running. `stop` stops managed projects, the shared Apache, and managed database instances.

## Data on this machine

The engine state defaults to `%LOCALAPPDATA%\stackyard` on Windows and `~/Library/Application Support/stackyard` on macOS. A previous `%LOCALAPPDATA%\localdev` directory is renamed on first launch. Pass `--data-dir` to use another directory. Tests use disposable directories and do not write to the default location.

Package files live under `packages/` and `tools/`. Database files live under `databases/`. Passwords live under `secrets/` and are not printed by `diagnostics`.

## First project

Record a runtime you already have, or install a catalog package. Recording does not copy or upgrade that installation.

```text
cargo run -p stackyard-cli -- use-existing python "C:\Python\Python312\python.exe"
cargo run -p stackyard-cli -- import PATH
cargo run -p stackyard-cli -- deps install PROJECT
cargo run -p stackyard-cli -- start PROJECT
cargo run -p stackyard-cli -- diagnostics
```

`deps install` follows the project's lockfile. `deps update` changes that project's dependencies only. It does not switch the runtime. `diagnostics` prints a redacted report, or writes it when given a path.

The desktop bundles its fonts and can open with the internet disconnected. Projects with an installed runtime and dependencies can still start through the local engine. Installing a component from the catalog requires access to its download source. Dependency commands may contact the registries or other sources configured for the project when packages are missing from the package manager’s cache.

Closing the desktop window hides it. Quit stops managed work unless Settings has background mode on.

## PostgreSQL on macOS

Stackyard can run a PostgreSQL instance using the server files from Postgres.app. Install Postgres.app separately while the macOS catalog download is pending.

Open **Set up PostgreSQL on macOS** in **Create project**, in the main **Databases** screen, or in a project’s **Databases** tab. After generating a starter, **Set up a database** takes you straight to the project’s **Databases** tab.

1. Download the **Universal** Postgres.app build for PostgreSQL 16, the major version used in Stackyard’s native restore check. Open the disk image and drag **Postgres.app** to **Applications**. [Official Postgres.app downloads](https://postgresapp.com/downloads.html) · [Native restore check](evidence/S14-BACKUP.md)
2. In Stackyard, open **Components → Use an existing component** and choose **PostgreSQL**. Paste `/Applications/Postgres.app/Contents/Versions/16/bin/postgres` into **File path**. If you installed a different major version, use its version directory. Click **Validate**, then **Record existing**. The absolute path works with your current shell settings.
3. Open the main **Databases** screen. Under **Create instance**, select the recorded PostgreSQL package and leave **Loopback port** blank for automatic allocation. Click **Review instance**, check the data directory and endpoint, then click **Create and start**. Stackyard initializes a separate data directory and runs the server itself. You can leave Postgres.app closed.
4. Open a project’s **Databases** tab, choose **Create database and user**, and select the running instance. After creation, use **Check connection** to verify access.

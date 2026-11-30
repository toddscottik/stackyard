# Stage 13.2 dependency recovery

1 December 2026. Windows 10 Pro 22H2, build 19045, x64, with Rust
1.99.1. The workspace used an isolated engine and WebView2 profile, project
paths containing spaces and Cyrillic characters, and offline package
resolution.

The Dependencies tab shows the lockfile, manager and working directory
before recovery. Recovery is a dependency task, so the existing Activity
controller handles output, cancellation and retry for both scope IDs and
workspace paths. Managers may replace installed files and run project
scripts during recovery. Effects from previous script runs can persist.

| Manager | Recovery command |
| --- | --- |
| npm | `npm ci` with `npm-shrinkwrap.json` or `package-lock.json`. |
| pnpm | `pnpm install --frozen-lockfile` with `pnpm-lock.yaml`. |
| uv | `uv sync --locked` with `uv.lock`. Stale inputs fail without relocking. [uv locking and syncing](https://docs.astral.sh/uv/concepts/projects/sync/) |
| Composer | Validate the existing `composer.lock` with scripts and plugins disabled, then install and check platform requirements through the selected PHP profile. [Composer commands](https://getcomposer.org/doc/03-cli.md) |
| pip | Install dependencies reapplies `requirements.txt`. pip may resolve versions from those requirements, so this manager has no lockfile recovery action. |

Dependency results report detected changes to manifests and lockfiles in
the manager's working directory. Successful pip add, remove and update
results explain where pip manages installed packages and how to persist
the intended dependencies.

## Windows native verification

- Node 24.22.2 and npm 11.19.1 restored a locally packed dependency.
  The desktop showed a deliberately slow lifecycle script and cancelled
  recovery. Running recovery again succeeded and List installed showed
  the package. The lockfile stayed byte-identical.
- pnpm 12.16.1 restored and listed the same local package from a frozen
  lockfile. The manifest and lockfile stayed byte-identical.
- uv 0.13.6 and CPython 3.12.3 restored and listed annotated-types 0.8.0
  from the existing wheelhouse. Changing the constraint caused recovery
  to fail without rewriting `uv.lock`.
- Composer 2.11.1 and PHP 8.5.12 with a scoped OpenSSL profile restored
  a locked local metapackage and generated the autoloader. List installed
  showed the package. A changed declaration failed lockfile validation
  and left `composer.lock` byte-identical.
- Recovery without an npm lockfile failed through the workspace-directory
  command without creating `node_modules` or a lockfile. A pip scope
  showed requirements guidance and refused lockfile recovery without
  creating a virtual environment.
- pip installed and listed annotated-types 0.8.0, removed it, and added
  it again from the wheelhouse. `requirements.txt` stayed byte-identical.

`cargo test --workspace --offline` reported 167 tests passing with
unconfigured native gates returning early. Strict Clippy, changed-file
Rust formatting, the four frontend tests, the production frontend build,
and the custom-protocol Tauri build passed. The desktop smoke also
checked the Dependencies panel at 390 px.

Native macOS acceptance remains pending. The larger Next.js pnpm symlink
failure from Stage 13.2 feedback remains open. [Earlier Windows evidence](S13-DEPENDENCY-FEEDBACK.md)

## Storage

The shared Cargo target grew by approximately 1 MiB. The checkout
target grew by approximately 3 MiB. Stage-specific artifacts total
approximately 87 KiB after cleaning up test projects, caches, virtual
environments and the isolated WebView profile. Verification reused the
existing runtime installations and wheelhouse.

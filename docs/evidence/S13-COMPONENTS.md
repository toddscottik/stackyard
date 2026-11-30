# Stage 13.1 shared component operations

30 November 2026. Windows 10 Pro 22H2, build 19045, x64, with the
repository-pinned Rust 1.99.1 toolchain.

The desktop inventory groups installed and catalog versions by runtime,
tool and server. Rows show source, version, target, launch location,
explicit global, project, scope and cache instance references, and
installation status. The engine rechecks package ownership and references
when removing a managed version. Global default changes and removal
require explicit confirmation in the desktop.

Discovery checks common installation paths and absolute PATH entries.
The user can choose a candidate, browse for a file or enter its path.
Validation runs a bounded version probe. Recording keeps selection
separate, so the existing installation is available for explicit use
without changing the default automatically. The CLI's existing registration
command keeps its original version probe and default selection behavior.

## Verification

- The Windows native `component_inventory_keeps_scope_versions_isolated`
  test installed PHP 8.5.11 and PHP 8.5.12-1 through the checksum-verifying
  installer from the cached publisher ZIPs. Both launch paths remained
  present. Switching the first scope left the second on the previous
  version. The engine refused removal of both selected packages, then
  removed the older version after switching its last scope. It also
  validated and recorded Node 24.13.0 without a default, rejected the
  wrong role, and refused to remove the existing executable.
- The custom-protocol Tauri app and its engine ran with a disposable
  Windows profile. Discovery, invalid-path feedback, Python 3.12.3
  validation and registration, explicit default selection, and cleanup
  confirmation passed. Layout checks passed at 1440, 768 and 390 px.
- The four frontend tests, frontend build, native build and strict
  workspace Clippy passed. The final `cargo test --workspace --offline`
  run reported 166 passing tests, including both Windows junction tests.
  The PHP component test used the two explicit ZIP inputs. Other
  unconfigured native artifact gates returned early.
- pnpm 12.16.1 installed an unlocked local directory dependency in about
  one second offline with a fresh store. The existing mixed-scope
  integration test passed in 13.32 seconds with Node 24.22.2, managed
  CPython 3.12.16, an isolated pnpm home/cache/store, and offline package
  resolution. It covered both real dependency installs, project launches,
  and reinstalling pnpm dependencies while the Python scope stayed live.
  The earlier larger Next.js symlink failure remains open.

macOS runtime and desktop acceptance remain pending. The native file
picker compiled on Windows. The desktop smoke used discovery and manual
path entry.

Publisher ZIP provenance is recorded in
[native PHP and cache evidence](S8A-NATIVE-CACHE.md).

## Storage

The verification reused the Stage 11 Cargo target under Windows Temp
with incremental compilation and dev/test debug symbols disabled. That
target grew from 0.33 GiB to 3.52 GiB during the checks. The checkout
target measured 10.79 GiB before and 11.41 GiB afterward. The Stage 13.1
artifact directory retained about 0.17 MiB of scripts, logs, and a
screenshot after removing the disposable profiles, pnpm store, and test
projects. Sizes are logical bytes measured without following filesystem
links.

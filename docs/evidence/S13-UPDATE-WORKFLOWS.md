# Stage 13.4 update workflows and Memcached controls

1 December 2026. macOS Sonoma 14.5 build 23F79, arm64, Rust 1.99.1,
Node 25.8.0 and Vite 8.3.5. The change covers desktop Components,
Dependencies and PHP Stack plus the Tauri cache status adapter. It uses
the existing engine operations and bundled catalog.

- **Components** reads the bundled catalog and lists runtime and tool
  update candidates independently. Both use the side-by-side Activity
  installer. The user selects an installed version for the intended scope
  in Dependencies. Component health and compatibility diagnostics remain
  visible.
- **Dependencies** sends the named package to the chosen scope's manager
  and reports the task through Activity. **PHP Stack** offers newer,
  ABI-compatible extension versions alongside the saved version. Download
  and selection prepare a candidate for the existing profile apply and
  restart flow. Update comparisons use dotted numeric release versions.
- **Memcached** creates, starts, stops and forgets local server instances
  through the engine. The endpoint form checks an IPv4 or IPv6 address and
  port by writing, reading and removing a temporary value. PHP Stack
  identifies the memcached extension as the client.

## Verification

- The workspace suite reported 164 passing tests with socket access and
  `LC_ALL=en_US.UTF-8`. Native cases used the retained macOS Node 24.22.2,
  pnpm 12.16.1 and CPython 3.12.16 artifacts. Scoped pnpm and pip installs,
  HTTP launches, and environment isolation passed. The catalog archive
  test also verified installation and launch for uv 0.13.6.
- The native cache tests ran with `STACKYARD_TEST_MEMCACHED` set to the
  disposable arm64 executable and `STACKYARD_TEST_MEMCACHED_VERSION=1.6.45`.
  They passed private-socket startup, loopback port exclusivity, stop and
  restart, process exit recovery and cleanup. A separate CLI smoke against
  the real server verified external set/get and delete, occupied-port
  refusal, closed-endpoint error, and create, stop, start and forget. The
  external server stayed running throughout Stackyard's checks.
- Chrome exercised the production frontend with fixture Tauri responses:
  runtime and tool installs, scope selection, the selected dependency
  update, extension download and profile apply, and Memcached lifecycle
  and endpoint checks. Layouts were inspected at 1440, 768 and 390 px.
  Components had no inspector findings. PHP Stack kept the existing
  Projects split, which showed a large blank area below the single
  project at 1440 px. The screens retain the app's Framed sheet design
  and IBM Plex Mono for ports, versions and paths.
- `pnpm --dir apps/desktop run build`, `pnpm --dir apps/desktop test`,
  `cargo clippy --workspace --all-targets -- -D warnings`,
  `cargo fmt --all -- --check` and `git diff --check` passed.

The Mac cache fixture used the upstream Memcached 1.6.45 source archive.
Its SHA256 matched the Homebrew formula
`d362c64e6d8d5287153501eabf7c85b4a761432fbf53f5d7b085d0bb1653c1dd`.
The disposable build used
`./configure --with-libevent=/opt/homebrew/opt/libevent` and `make -j 4`
with installed libevent 2.1.12_1. No global installation was performed.
[Upstream release](https://github.com/memcached/memcached/wiki/ReleaseNotes1645),
[Homebrew formula](https://raw.githubusercontent.com/Homebrew/homebrew-core/HEAD/Formula/m/memcached.rb).

The local `.artifacts/S13-UPDATE-WORKFLOWS/` directory retains the
verified source archive, reusable fixture executable, logs, screenshots,
and `native-cache.py` and `browser-qa.mjs` smoke scripts. The Cargo target
grew from 4.2 GiB to 5.5 GiB. Retained Stage 13.4 evidence and test inputs
occupy 2.6 MiB. The disposable extraction, test profiles and project copies
were removed.

## Target capability and outstanding acceptance

| Capability | Windows 10 x64 | macOS 14.5 arm64 |
| --- | --- | --- |
| Managed runtime and tool packages, plus existing references | Stage 13.1 native inventory and scope selection verified | Managed Node, CPython, pnpm and uv verified. Native desktop workflow pending |
| PHP runtime, Composer and PHP memcached client | PHP 8.5.11/8.5.12-1 NTS, Composer 2.11.1 and memcached client 3.4.0 verified in earlier native checks | No approved managed artifacts. Native PHP and Composer acceptance pending |
| Managed Memcached server | Catalog-pinned 1.6.8 passed guarded native execution in Stage 8A. Stage 13.4 controls tested in Chrome with fixtures | No approved managed artifact. Engine lifecycle passed with a one-off source-built binary recorded in a disposable fixture |
| Existing Memcached endpoint | Stage 8A native PHP set/get verified. Stage 13.4 desktop probe pending | Native engine and CLI probe verified with Memcached 1.6.45. Native desktop probe pending |

The next implementation task is Stage 14.1. Keep the full Stage 13.4 native
desktop run open on both platforms. [Work queue](../WORK_QUEUE.md)

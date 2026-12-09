# Work queue

The coordinator owns this file. Status is separate from stage completion. Claim a task by setting an owner and status before assigning writes. Stage 0 Windows probes and integration were completed on 31 October 2026.

| ID | Status / owner | Scope and writable paths | Acceptance / dependency |
| --- | --- | --- | --- |
| S0-WIN-RUNTIMES | Done / coordinator | `scripts/verification/windows/runtimes.ps1`, `docs/evidence/S0-WIN-RUNTIMES.md` | Windows 10 x64 accepted 31 October 2026. Managed Node 24.22.2, CPython 3.12.16, uv 0.13.6, and pnpm 12.16.1 matched publisher digests and launched. Local Node 24.13.0 and Python 3.12.3 were reused unchanged. macOS launch remains pending |
| S0-WIN-SERVERS | Done / coordinator | `scripts/verification/windows/servers.ps1`, `docs/evidence/S0-WIN-SERVERS.md` | Windows 10 x64 accepted 31 October 2026. Apache 2.4.69, MySQL 8.4.13, and PostgreSQL 18.6 launched on loopback against disposable data. No Windows service was registered. MySQL integrity is MD5-only. Postgres is not in the upstream Windows 10 certification table |
| S0-MAC-PACKAGES | Blocked / coordinator | `scripts/verification/macos/`, `docs/evidence/S0-MAC-PACKAGES.md` | Research accepted 31 October 2026. Execution is blocked on the M1 Pro. Apache and MySQL archive URLs are unresolved. The PostgreSQL Mac zip has no published digest |
| S0-INTEGRATE | Done / coordinator | `docs/PACKAGE_VERIFICATION.md`, `docs/IMPLEMENTATION_STATUS.md`, this queue | Windows combinations accepted or limited as recorded in the package verification integration section. Mac checks remain pending or blocked. Fixture convention recorded there |
| S1-BOOTSTRAP | Review / coordinator | `Cargo.toml`, `rust-toolchain.toml`, `crates/core/`, `crates/engine/`, `crates/cli/`, `apps/desktop/`, `.github/workflows/ci.yml`, `README.md`, `docs/evidence/S1-BOOTSTRAP.md`, and the status files | Windows skeleton reviewed 1 November 2026. CLI and desktop share one engine. Mac desktop open, Mac toolchain, and a live second Windows user connection remain pending |
| S2-PACKAGES | Review / coordinator | `catalog/`, `crates/core/`, `crates/engine/`, `crates/cli/`, `apps/desktop/`, `Cargo.toml`, `Cargo.lock`, `docs/evidence/S2-PACKAGES.md`, and the status files | Windows review 1 November 2026. Managed Node 24.22.2 and CPython 3.12.16 coexist with existing Python 3.12.3. uv 0.13.6 and pnpm 12.16.1 are in tool storage. Mac catalog entries remain out until a Mac payload check |
| S3-PROJECTS | Review / coordinator | `crates/core/`, `crates/engine/`, `crates/cli/`, `fixtures/`, `Cargo.toml`, `Cargo.lock`, `docs/evidence/S3-PROJECTS.md`, `docs/decisions/0002-project-runner.md`, and the status files | Linux x86_64 review 1 November 2026. Project processes, npm/pnpm/pip commands, and the four fixtures ran here. Windows 10 and macOS 14.5 process launches remain pending |
| S4-DESKTOP | Review / coordinator | `apps/desktop/`, `crates/core/src/project.rs`, `docs/evidence/S4-DESKTOP.md`, and the status files | Linux review 1 November 2026. Projects, components, settings, logs, and dependency actions call the engine. Tray hide and Quit policy are in the shell. A live Windows or macOS window is pending |
| S5-APACHE | Review / coordinator | `crates/core/`, `crates/engine/`, `crates/cli/`, `apps/desktop/`, `catalog/packages.json`, `fixtures/`, `docs/evidence/S5-APACHE.md`, `docs/decisions/0003-apache-sites.md`, and the status files | Linux review 1 November 2026. Shared Apache, static rewrite, proxy, and generated HTTPS ran against distro Apache 2.4.58. Windows catalog pin was not launched again. macOS Apache, system trust, and ports 80/443 remain pending |
| S6-DATABASES | Review / coordinator | `crates/core/`, `crates/engine/`, `crates/cli/`, `apps/desktop/`, `catalog/packages.json`, `docs/evidence/S6-DATABASES.md`, `docs/decisions/0004-databases.md`, and the status files | Linux review 1 November 2026. Distro MySQL 8.0.46, PostgreSQL 16.15, and SQLite 3.45.1 kept a row across restart and restore. Windows catalog PostgreSQL was not launched again. MySQL has no SHA256 catalog entry. macOS archives and OS keychains remain pending |
| S7-UPDATES | Review / coordinator | `crates/core/`, `crates/engine/`, `crates/cli/`, `apps/desktop/`, `catalog/packages.json`, `docs/evidence/S7-UPDATES.md`, `docs/decisions/0005-updates.md`, and the status files | Linux review 1 November 2026. Notices, one-project switch, cleanup, external drift, and interrupted-install recovery passed. No second digest-checked Node or Python payload was downloaded. macOS pins remain out |
| S8-PERSONAL | Review / coordinator | `crates/core/`, `crates/engine/`, `crates/cli/`, `apps/desktop/`, `docs/SETUP.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/evidence/S8-PERSONAL.md`, `docs/decisions/0006-personal-release.md`, and the status files | Linux review 1 November 2026. Diagnostics redaction, npm and pip fixtures, and pnpm Next.js with the requested pnpm 12.16.1 ran here. Windows 10 and macOS 14.5 acceptance, the user's projects, and sleep/wake remain open |

All workers may read existing documentation. Runtime caches and test data belong under `.artifacts/<task-id>/` and stay out of Git. Root instructions, root dependency manifests/lockfiles, shared APIs, PACKAGE_VERIFICATION.md, IMPLEMENTATION_STATUS.md, and this queue remain coordinator-owned unless explicitly reassigned.

`scripts/verification/windows/runtimes.ps1`, `scripts/verification/windows/servers.ps1`, and `scripts/verification/macos/packages.sh` exist. Each provides help, explicit paths or ports, non-destructive defaults, and structured results. Do not treat missing software or a compiler as a passed check.

## Remaining work — 7 December 2026

Stage 17.2 has partial results on both targets. Windows 10 x64 passed the native starter and migrated-profile checks and exercised native PHP, Apache, PostgreSQL and SQLite. macOS passed the patched Next.js HTTPS/HMR check. The remaining native desktop, managed artifact and OS/browser trust gates are open. [Windows results](evidence/S17-2-WINDOWS.md), [macOS results](evidence/S17-2-CANDIDATE.md), and [development plan](DEVELOPMENT_PLAN.md).

The macOS desktop now links to Postgres.app and explains how to register it. The native desktop passed registration, instance startup, and a project query using an existing installation. The managed PostgreSQL package still needs verification. [Setup guide](SETUP.md#postgresql-on-macos).

| ID | Status / owner | Bounded scope | Dependency |
| --- | --- | --- | --- |
| S8A-PHP | PHP accepted on Windows / coordinator; managed server withdrawn | Windows PHP patches, Composer, FastCGI, PHP-only rollout and the PHP memcached client have native evidence. | Replace or clear the withdrawn Windows Memcached server artifact before accepting managed cache again. Mac checks stay pending. [Antivirus report](evidence/S17-2-WINDOWS.md#antivirus-report) |
| S9-CONTRACTS | Done on Windows / coordinator; Mac pending | Tasks 9.1-9.4 implemented; accepted contract in decisions/0008-project-scopes.md; evidence in S9-INTEGRATE.md | Native scope isolation, migration/reopen, worker/TCP/HTTP/PHP readiness, pure preview and client boundaries accepted; repeat Mac checks later |
| S10-DESKTOP | Done on Windows / coordinator | Tasks 10.1-10.4. Workspace, resources, activity and logs. | Native smoke and regression gates passed. Mac pending. See S10-DESKTOP.md. |
| S11-CREATE | Usability follow-up implemented / coordinator | Preserve human-readable names, show declared dependencies and installer output, and create project-local Python environments in new starters. | Rerun native generation, venv creation and dependency install after antivirus review. [Stage 11 evidence](evidence/S11-CREATE.md) |
| S12-IMPORT | Done on Windows / coordinator; Mac pending | Bounded detection and launch suggestions, configuration review and safe stopped-project forget | Native desktop and CLI flows passed. See S12-IMPORT.md. |
| S13-COMPONENTS | Implemented / coordinator, target checks pending | 13.1–13.3 verified on Windows. Stage 13.4 update workflows and Memcached controls passed browser checks. The grouped Inventory table, inline component details, Updates and Memcached tabs passed the desktop usability fixture. Native Mac cache lifecycle and endpoint checks passed with an explicit test binary. | [Components](evidence/S13-COMPONENTS.md), [dependency recovery](evidence/S13-DEPENDENCY-RECOVERY.md), [PHP Stack](evidence/S13-PHP-STACK.md), and [update workflows](evidence/S13-UPDATE-WORKFLOWS.md). |
| S14-DATABASES | Implemented / coordinator; target checks pending | Stage 14.4 restores managed database archives or SQLite copies into fresh targets. The Database instances table and project setup handoff passed the desktop browser fixture. | [Instance workflows](evidence/S14-DATABASES.md), [credential mappings](evidence/S14-DATABASE-MAPPINGS.md), [reviewed `.env` export](evidence/S14-DOTENV.md) and [backup and restore](evidence/S14-BACKUP.md). Native MySQL and integrated desktop checks remain open. |
| S15-WEB | Implemented / coordinator, target checks pending | Site configuration, Web settings, scoped project actions, data maintenance and About implemented through Stage 15.4. Direct Hosts and certificate preview actions passed the desktop browser fixture. | [Site](evidence/S15-SITE.md), [Web](evidence/S15-WEB.md), [project actions](evidence/S15-ACTIONS.md) and [settings](evidence/S15-SETTINGS.md). Native PHP, Windows and OS/browser trust remain open. |
| S16-USABILITY | Audit follow-up implemented / coordinator | Project entry points, draft recovery, contextual navigation and action placement passed the Windows browser fixture. | Isolated Windows and macOS native checks and the supervised pilot are pending. [Implementation evidence](evidence/S16-UX-AUDIT-IMPLEMENTATION.md) · [Earlier operation recovery](evidence/S16-RECOVERY.md) |
| S17-ACCEPTANCE | In progress / coordinator | Stage 17.2 partial. Fresh starter workflows and schema-11 upgrade/reopen have native evidence on both targets. Windows candidate execution on the current host is paused for antivirus review. | Review the engine detections and rerun affected startup cases in an isolated Windows runner before candidate acceptance. [Acceptance procedures](evidence/S17-ACCEPTANCE.md), [Windows evidence](evidence/S17-2-WINDOWS.md), and [macOS evidence](evidence/S17-2-CANDIDATE.md). |
| S18-PUBLIC | Deferred / unassigned | Signing, notarization, verified distribution/updater and clean-machine release tests | Stage 17 and distribution/license decisions |

A stage is a sequence of small assignments, not one instruction to implement everything concurrently. Before dispatch, choose one numbered task and assign exact writable paths, inputs, output examples, checks, evidence and a handoff under AGENT_WORKFLOW.md. Coordinator owns schema/protocol/lockfiles/status; no workers are assigned here.

After Stage 9 contracts, independent owners can prepare recipe content, desktop resource infrastructure and platform package checks. Dependency order still governs integration. Stages 13–15 may overlap after their declared dependencies, using disjoint files; shared App.tsx/protocol edits must have one owner.

## Stage 8A assignments — 4 November 2026

| Slice | Owner | Exclusive writable paths | Acceptance |
| --- | --- | --- | --- |
| S8A-ARTIFACTS | Reviewed / artifact worker | scripts/verification/windows/php.ps1; docs/evidence/S8A-ARTIFACTS.md | PHP/Composer publisher digests and CLI/CGI launches passed; memcached integrity blocked, Mac pending |
| S8A-PROFILES | Reviewed / profile worker | crates/core/src/php.rs; crates/engine/tests/php.rs; docs/evidence/S8A-PROFILES.md | Native ABI/profile rollback/isolation and PHP/Composer/Apache HTTP+HTTPS integration passed on Windows |
| S8A-MEMCACHED | Reviewed, managed blocked / cache worker | crates/core/src/memcached.rs; scripts/verification/windows/memcached.ps1; docs/evidence/S8A-MEMCACHED.md | Seven protocol tests passed; native Windows candidate failed occupied-port refusal and was cleaned up/excluded |
| S8A-WINDOWS-REGRESSIONS | Reviewed / artifact worker | crates/engine/tests/projects.rs; crates/engine/src/bin/fixture.rs; crates/core/src/client.rs; crates/engine/tests/cli_startup.rs; docs/evidence/S8A-WINDOWS-REGRESSIONS.md | Copied npm fixture/read-only pip version fixes passed; deterministic autostart baseline failure now passes with no inherited pipe handles; real CLI workflow passed |
| S9.1-AUDIT | Proposed / cache worker | docs/decisions/0008-project-scopes.md | Source audit and JSON/TOML examples checked; no schema migration or runtime acceptance claimed |
| S8A-INTEGRATE | coordinator | Shared models/protocol/store/engine/CLI/catalog/manifests/status and integration fixtures | Review workers; wire PHP/Composer/profiles; validate combined behavior and retain target gaps |

## Resumed Stage 8A Windows completion — 4 November 2026

The user explicitly directed continued implementation without waiting for Mac access. Mac execution stays pending for the user's later check. Complete independent Windows work; artifact research failures are inputs to provider/build work, not a reason to stop.

| Slice | Owner | Exclusive writable paths | Acceptance |
| --- | --- | --- | --- |
| S8A-FASTCGI | Reviewed / FastCGI worker | crates/core/src/apache.rs; crates/engine/src/front.rs; crates/engine/tests/php_fastcgi.rs; docs/evidence/S8A-FASTCGI.md | Native Apache PHP document roots/.htaccess/POST/HTTPS through selected profiled php-cgi; no source leakage and invalid config rollback |
| S8A-RECONFIGURE | Reviewed / PHP worker | crates/core/src/php.rs; crates/engine/src/supervisor.rs; crates/engine/tests/php_reconfigure.rs; docs/evidence/S8A-RECONFIGURE.md | Probe before promotion; restart only affected PHP services on same ports; rollback failed activation/restart; PHP-CGI TCP readiness |
| S8A-NATIVE-CACHE | Reviewed / Native artifact worker | scripts/verification/windows/php-memcached.ps1; scripts/verification/windows/memcached-native.ps1; docs/evidence/S8A-NATIVE-CACHE.md | Resolve publisher verification/build route for real PHP memcached and safe native server; no guessed pins, no execution before approved provenance/digest |
| S8A-COMPLETE-INTEGRATE | coordinator | Shared models/protocol/manifest/project/php_project/catalog/CLI/exports/status; new engine cache provider/test files | Freeze interfaces, native server safety, package/profile operations, review and combined native acceptance |

## CI resolver test portability — 5 November 2026

Fixed locally / coordinator. In `crates/core/src/apache.rs`, replaced the assumption that an arbitrary `.localhost` name cannot resolve with fixed loopback/non-loopback IP checks and a separate bounded subdomain lookup check. Production resolver behavior is unchanged; the reported macOS runner correctly returned loopback for that name.

Retested 5 November on Windows 10 build 19045 x64, Rust 1.99.1 (`x86_64-pc-windows-msvc`): `cargo test --workspace --offline` passed (74 core tests); `cargo clippy --workspace --all-targets --offline -- -D warnings`, `rustfmt --check --edition 2021 crates/core/src/apache.rs`, and `git diff --check` passed. The earlier unrelated workspace Clippy warning is resolved in the current baseline. No artifact downloads or native Mac execution were performed. Next: push the portability fix and verify a new Windows/macOS CI run.

| S8A-CACHE-PROVIDER | Reviewed / cache worker | crates/engine/src/cache.rs; crates/engine/tests/cache_transport.rs; docs/evidence/S8A-CACHE-PROVIDER.md | Native private socket/exclusive TCP, crash/retry/cancel/ownership/volatile restart passed |

Windows Stage 8A now has complete native provider acceptance; no Mac pass is implied. Continue Stage 9 without waiting for the deferred target run. See the resumed handoff in IMPLEMENTATION_STATUS.md.

## Stage 9 assignments and acceptance

Stage 8A Windows acceptance is committed in 79d5bb1. Mac execution is deferred, not a reason to pause source work. Coordinator freezes the shared schema/DTO/store interfaces; workers have disjoint ownership and do not stage/commit.

| Task | Owner | Exclusive writable paths | Acceptance |
| --- | --- | --- | --- |
| 9.2 manifest contract | Reviewed / Luna worker | crates/core/src/manifest.rs; docs/evidence/S9-MANIFEST.md | Schema2 scopes/endpoints/readiness, legacy in-memory normalization, pure validation |
| 9.2 scope execution | Reviewed / Sol medium worker | crates/core/src/scopes.rs; crates/core/src/deps.rs; crates/core/src/project.rs; crates/engine/src/control.rs; crates/engine/tests/scopes.rs; docs/evidence/S9-SCOPES.md | Stable scope selections/env/lockfile ownership, independent Node/Python/PHP launches/dependency actions, no legacy environment moves |
| 9.3 readiness | Reviewed / Luna worker | crates/engine/src/readiness.rs; crates/engine/src/supervisor.rs; crates/core/src/apache.rs; crates/engine/tests/readiness.rs; docs/evidence/S9-READINESS.md | Worker/TCP/HTTP explicit checks, status observation, legacy behavior and FastCGI preserved; reject non-HTTP proxy |
| 9.1/9.4 integration | Done on Windows / coordinator | Store/protocol/exports/preview.rs/CLI/Tauri/api.ts/shared docs | Migration8 preservation, pure preview + structured diagnostics, boundary agreement, combined native gates |
Stage 9 resumed with the compact plan in S9_AGENT_PLAN.md: Luna workers own manifest/readiness; Sol at medium reasoning owns tightly coupled scope execution. Coordinator owns migration/preview/adapters/review. Previous interrupted agents are not resumed.

Stage 9 completed Windows review on 5 November 2026. Coordinator evidence: S9-INTEGRATE.md. All canonical gates passed with native fixtures enabled; scoped live pnpm/Python service checks are recorded in S9-SCOPES.md. Legacy state, venv paths and PHP profile pointers survive migration. Independent CI resolver-test work remains outside this stage's commit. Stage 10.1 is ready; Mac acceptance stays pending.

## CI relay test synchronization — 5 November 2026

Fixed locally / coordinator. `crates/engine/src/cache.rs` now synchronizes each backend connection before testing the 32-client limit, checks exact client closure, and separates active-connection shutdown from idle-listener rebinding. Production behavior and the two-second shutdown limit are unchanged. The original deadline failure reproduced locally under concurrency; final stress passed 20/20 runs with four concurrent processes. Windows workspace tests (74 core/14 engine), workspace Clippy, formatting and whitespace checks passed. Evidence and reproduction: [CI-RELAY](evidence/CI-RELAY.md). Next: push and verify new Windows/macOS CI runs; native Mac acceptance remains pending.


## Stage 10 assignments and acceptance

| Task | Owner | Scope |
| --- | --- | --- |
| 10.1 feature panels | Luna worker | Components, Databases and Settings extraction with install delegation |
| 10.2 shell and resources | Coordinator | Remembered selection, resource ownership, lifecycle, integration and verification |
| 10.3 activity | Sol medium worker | Engine job/task boards and desktop Activity controller |
| 10.4 log tail | Luna worker | Core offset reads and desktop Logs panel |

Reviewed on 6 November 2026. See [desktop acceptance](evidence/S10-DESKTOP.md). Stage 11.1 is ready on the accepted Windows baseline.

## Stage 11 assignments

| Slice | Owner | Write scope |
| --- | --- | --- |
| 11.1 templates | Luna worker | crates/core/src/recipes.rs and fixtures/starters/ |
| 11.2 planning and generation | Sol medium worker | crates/core/src/create.rs |
| 11.3–11.4 wizard | Luna worker | apps/desktop/src/panels/CreateProject.tsx and create-project.css |
| Integration | Coordinator | Protocol, engine tasks, CLI, Tauri picker, App/API, acceptance and status |

Reviewed on 6 November 2026. The managed download retry, four Windows flows
and remaining macOS acceptance are recorded in [Stage 11 evidence](evidence/S11-CREATE.md).

## Stage 12 assignments

| Slice | Owner | Scope |
| --- | --- | --- |
| 12.1–12.2 detection | Sol medium worker | Read-only evidence, bounded traversal and launch suggestions |
| 12.3–12.4 desktop | Luna medium worker | Import review and project Configuration form |
| 12.4 forget | Sol medium worker | Active-operation guard, store detachment and integration test |
| Integration | Coordinator | Config preview/apply, protocol, CLI and Tauri wiring, native acceptance and status |

Reviewed on 6 November 2026. [Stage 12 evidence](evidence/S12-IMPORT.md)

The elevated Windows CI fix for the forget regression passed local
workspace tests. Hosted verification is pending.
[Stage 12.4 CI follow-up](IMPLEMENTATION_STATUS.md#stage-124-ci-follow-up--2-december-2026).

## Stage 13.2 dependency feedback follow-up

The Dependencies panel shows the install inputs and current task output,
including empty list results. The engine bounds dependency preparation,
owner waits and output drain. See [dependency feedback evidence](evidence/S13-DEPENDENCY-FEEDBACK.md).
Scope runtime and tool selection were added during Stage 13.1. The
Dependencies tab now also exposes confirmed lockfile recovery as a shared
Activity task. [Windows recovery checks](evidence/S13-DEPENDENCY-RECOVERY.md)

## Windows CI project lifecycle and dependencies

The hosted Windows workflow runs the workspace as a temporary standard user.
The project lifecycle suite and both junction tests passed as part of the 183
hosted Windows tests.
[Windows CI verification](IMPLEMENTATION_STATUS.md#windows-ci-standard-user-session--8-december-2026)

The dependency fixture now supports isolated Python provisioning and waits
for actual pip startup before testing cancellation. `cargo test-ci` is the
shared local and hosted workspace check. Both hosted jobs passed on 28006db.
[CI suite parity](IMPLEMENTATION_STATUS.md#ci-suite-parity--9-december-2026)

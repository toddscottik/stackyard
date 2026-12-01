# Stage 16.1 — Desktop states and action reviews

1 December 2026. macOS 14.5 (23F79) arm64, Chrome 158.0.8127.88, Rust 1.99.1, and pnpm 12.15.0 for the desktop build. The browser exercised the production frontend through a mock Tauri bridge.

## UI regression checklist

| Surface | Check | Evidence |
| --- | --- | --- |
| Connection and Projects | Loading, an unavailable registry and an empty list show distinct states. Reconnect or retry the named resource. An empty list offers Import and Create. | Chrome exercised offline reconnect, a delayed list, a rejected list and a successful retry. |
| Create and import | Retry the failed folder picker or starter catalog. The form names the missing input before review. Generation and dependency install hand off to the workspace for Start. | Chrome exercised a folder picker failure and retry, an invalid manifest, a failed starter fetch, and generation through the completed handoff. |
| Project workspace and configuration | Start and stop stay in the workspace. Review project restart. Read failed service output in Logs. A running, published or busy project explains what blocks registration changes. Reload reviews the loss of local edits. | Chrome cancelled and confirmed restart, checked the published blocker and opened a manifest diagnostic. Config reload and edit-loss branches were reviewed in source. |
| Dependencies and Activity | Retry a failed dependency read before running actions. Show the named package and scope before removal. Recovery describes lockfile and script effects. Activity names the task being cancelled or retried. | Chrome checked read failure and retry and the removal request after confirmation. Recovery and Activity labels were reviewed in source. |
| PHP Stack and Memcached | A missing PHP runtime directs the user to Dependencies. A live worker profile change names the workers. Cache Stop explains that cached values are discarded. | Chrome verified live PHP profile and cache stop reviews and requests. The PHP desktop test used fixture data. |
| Project Site and Web settings | Site identifies how to recover an unavailable Apache view or unpublish a route. Web owns the shared restart and names its impact. Port edits explain invalid inputs. | Chrome verified Site-to-Web handoff, restart and unpublish review before invoke. Earlier Web tests cover reviewed ports and file operations. |
| Database fleet, project connections and transfers | Fleet Stop names affected clients. Project database loading and errors have a named retry. Transfer readiness names the missing instance or file. Mapping removal explains which service loses the variable. | Chrome verified shared stop and mapping removal. Attach, detach, transfer readiness and dotenv states were reviewed in source and retain their native contract tests. |
| Components and Settings | Component reads and failures are distinct from an empty inventory. Components routes bulk cleanup to Data settings. Data and About retain path, cleanup and report actions. | Chrome verified the cleanup handoff and reran the Stage 15.4 Settings fixture. |

## Verification

- `pnpm --dir apps/desktop run build`, four frontend tests, Rust formatting, strict Clippy, changed-source visual lint and `git diff --check` passed.
- `sh .artifacts/S15-SITE/verify-native.sh --offline` passed 177 Rust tests. The native regression run used disposable fixtures, including Apache 2.4.58, Node 24.22.2, CPython 3.12.16, PostgreSQL and Memcached. Stage 16.1 changed only the frontend.
- Chrome exercised the workflows at 1440×900, 1024×700 and 390×844. The action review places initial focus on Cancel. Escape closes the review, restores focus and sends no command. The screenshot inspector reported zero failures or warnings for the restart review. Scripts, logs and screenshots are under `.artifacts/S16-STATES/`.
- The shared Cargo target measured 6.5 GiB before and after. Ignored artifacts measured 477 MiB before and after at the reported precision.

The browser checked invoke contracts without a live Tauri window. Native desktop dialogs, full keyboard traversal, and target-specific accessibility checks remain for Stage 16.2.

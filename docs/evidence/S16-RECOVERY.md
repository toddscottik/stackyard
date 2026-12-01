# Stage 16.4 — Operation recovery

1 December 2026. macOS 14.5 (23F79) arm64, Chrome 158.0.8127.88, Rust 1.99.1 and pnpm 12.15.0. Browser checks used a disposable profile, the production frontend and a fixture Tauri bridge.

| Workflow | Checks and results |
| --- | --- |
| Component downloads | Activity recovered the running operation after navigation and frontend reload. After the fixture engine replaced its task board, the package inventory confirmed installation. A separate case lost the start reply after the installation finished. The managed inventory refreshed, and Retry sent no second download. |
| Dependency work | The same task ID appeared after navigation and reload. When reconnect returned a new engine and the old ID was absent, the result became interrupted. Activity directed the user to inspect the project. No dependency command was replayed. |
| Creation and install | The wizard resumed by task ID after navigation and relaunch. A lost start reply also resumed from a fresh Activity snapshot. After the engine lost the completed generation result, the registry identified the project at the reviewed destination. The next dependency step reattached to its task and reported success when that task finished. No duplicate generation or install was submitted. |
| Registered project configuration | Switching tabs preserved an edit. After a lost save reply and reconnect, the editor checked the actual manifest. It prompted a registration reload when the reviewed changes were on disk. When the manifest was unchanged, it kept the draft and required a new preview. A frontend relaunch read the saved form from disk. |

The wizard stores its most recent submitted plan, operation kind and task ID in the local webview profile, scoped to the engine data directory. Project configuration drafts are session-only. Activity history comes from the current engine and the open window's ledger. A simultaneous engine and frontend restart can discard older dependency or download results. The project registry, installed package inventory and files remain the sources for observing durable changes.

## Verification

- `pnpm --dir apps/desktop run build`, four frontend tests, Rust formatting, strict workspace Clippy, and `git diff --check` passed.
- `sh .artifacts/S15-SITE/verify-native.sh --offline` passed 178 Rust tests. The extended creation regression stopped and restarted the engine against the same disposable state. The old task ID was absent, the registered project and source were present, and explicit replay of the reviewed plan kept one registration and identical source bytes. The full suite also exercised interrupted download cleanup, dependency cancellation and stale configuration rejection.
- `node .artifacts/S16-RECOVERY/browser-qa.mjs` exercised the recovery cases at 1024×700 with `CHROME_PATH` set to the installed Chrome executable. The Stage 16.1 workflow regression passed at 1440×900, 1024×700 and 390×844 using `node .artifacts/S16-RECOVERY/states-regression.mjs --regression`. Screenshots and logs are under `.artifacts/S16-RECOVERY/`.
- The shared Cargo target measured 6.5 GiB before and after. Ignored artifacts measured 479 MiB at the same precision. Browser profiles and the creation restart fixture were disposable.

Forced termination during real package work and packaged Windows and macOS webview recovery remain open for integrated acceptance.

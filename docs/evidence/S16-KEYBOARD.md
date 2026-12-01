# Stage 16.2 — Keyboard and native controls

1 December 2026. macOS 14.5 (23F79) arm64, Chrome 158.0.8127.88, Node 25.8.0, Rust 1.99.1 and pnpm 12.15.0. Chrome ran the production frontend with a disposable profile and fixture Tauri responses.

| Surface | Checks and results |
| --- | --- |
| Navigation | The skip link reached main content. The compact menu focused the current section and wrapped Tab and Shift+Tab. Chrome's accessibility tree exposed the named dialog and hid the underlying main landmark. Escape returned focus to Menu, and section activation focused the new heading. Command+comma and Command+Shift+1 switched sections. The shortcut left the focused settings input alone. |
| Projects and Settings tabs | Arrow keys, Home and End moved focus and selected the matching panel. Tab moved from the tab list to the panel and then its first input in General. |
| Import picker and diagnostics save | The import action used the existing-project folder command. Cancellation, error and success kept focus at the initiating control. Retry returned to Browse for project folder after inspection. Deliberate focus elsewhere survived the dialog response. The report save passed the reviewed text verbatim and announced a destination only on success. Picker and save results were supplied by the fixture. |
| Clipboard and status | A database credential copy invoked the named connection, exposed a contextual button name in the accessibility tree and announced completion. The real AppKit adapter copied a multiline Unicode string and read it back from a private pasteboard. |
| Window size and motion | Tauri config sets a 1024×700 minimum and opens at 1120×760. Chrome checks passed at 1024×700 and 1440×900, with a 390×844 narrow-layout stress check. The tested pages fit the viewport without horizontal overflow. The progress indicator remained visible under reduced motion with the animation disabled. |

## Commands and artifacts

- `pnpm --dir apps/desktop run build`, `pnpm --dir apps/desktop test` (four tests), `cargo fmt --all -- --check` and `git diff --check` passed.
- `sh .artifacts/S15-SITE/verify-native.sh --offline` passed 178 Rust tests, including the new private pasteboard round trip. The suite reused disposable Apache, Node, Python, PostgreSQL and Memcached fixtures. `CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 cargo clippy --workspace --all-targets --offline -- -D warnings` passed.
- `node .artifacts/S16-KEYBOARD/browser-qa.mjs`, its `--regression` run, and `node .artifacts/S15-SETTINGS/browser-qa.mjs` passed with `CHROME_PATH` set to the installed Chrome executable. Screenshots and logs are under `.artifacts/S16-KEYBOARD/`. The design lint found zero failures and three existing monospace notices in the stylesheet.
- The shared Cargo target measured 6.5 GiB before and after. Ignored artifacts grew from 477 MiB to 478 MiB. Chrome profiles were disposable.

Live Tauri picker and save dialog interaction, Windows clipboard and shortcut checks, and VoiceOver or Narrator walkthroughs remain open for integrated acceptance.

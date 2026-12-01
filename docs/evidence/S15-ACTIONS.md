# Stage 15.3 — Project desktop actions

1 December 2026. macOS 14.5 (23F79) arm64, Rust 1.99.1, Node 24.22.2, CPython 3.12.16, and Chrome 158.0.8127.88.

## Behavior

- **Overview.** The project remembers its action scope. The terminal, editor, and folder use that directory. Choosing Project root also lets the user open an editor to repair a broken manifest. A scoped terminal puts the selected runtime and applicable tools on its PATH, including the managed Python environment when present and configured PHP profile variables. The engine resolves this context independently of service launch variables and database mappings.
- **Launch.** A private, one-shot macOS Terminal launcher passes the working directory and environment as data to zsh. The Windows adapter starts Windows PowerShell in a separate console with the scoped environment. Both launch shells without user profiles so the selected PATH takes precedence. The editor receives the directory as one argument. Desktop tools, service starts and custom engine commands require an ordinary user process. [Apple Terminal guide](https://support.apple.com/guide/terminal/execute-commands-and-run-tools-apdb66b5242-0d18-49fc-9c47-a2498b7c91d5/mac) [Windows PowerShell command options](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_powershell_exe?view=powershell-5.1)
- **Logs.** The action opens the same project directory used by the engine’s service logs. It creates an empty folder when needed and rejects redirected destinations.

## Verification

- `sh .artifacts/S15-SITE/verify-native.sh --offline` passed 176 Rust tests. The engine IPC fixture resolved Node and pnpm paths, selected the managed Python interpreter, and used it to import a package installed only in that environment. It kept service variables out of the action context. The fixture covered missing runtimes and scopes, redirected log and scope folders, and opening the editor at the root after the manifest became invalid.
- The native macOS adapter tests started the real interactive zsh launcher and selected Node, preserved a literal directory containing shell characters, and removed the one-shot files. A disposable executable received a single editor argument and the selected working directory and scope.
- The frontend production build, four frontend tests, strict Clippy, Rust formatting, and source and diff checks passed. Chrome exercised the scope selector and persistence, native action requests through a mock Tauri bridge, a terminal failure and retry, and the log folder at 1440, 840, and 390 px. Visual inspection reported zero failures or warnings.
- The shared Cargo target measured 6.5 GiB before and after. Ignored artifacts grew from 475 MiB to 476 MiB. The reusable Chrome script, screenshots and logs are in `.artifacts/S15-ACTIONS/`. Test-owned processes and working directories were cleaned up.

Live Tauri window and native Windows PowerShell acceptance remain open. The macOS test exercised the terminal launcher directly. PHP runtime and OS/browser trust acceptance from the earlier stages remain open.

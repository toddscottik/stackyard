# Stage 15.2 — Web settings

1 December 2026. macOS 14.5 (23F79) arm64, Rust 1.99.1, Apple Apache 2.4.58, Node 24.22.2, CPython 3.12.16, Chrome 158.0.8127.88, and pnpm 12.15.0 for the desktop build.

## Behavior

- **Ports.** The preview shows both configured listeners, the proposed pair, and whether Apache will restart. Apply checks the reviewed settings and the listeners again, then updates the shared port pair. The page can refill the previous values for a reviewed reversal.
- **Hosts.** The engine computes additions and removals for published names that need a mapping. It preserves unrelated lines, leaves unmarked aliases in place, reports conflicting non-loopback aliases, and rejects updates when the selected file has changed since review. The system hosts file uses a manual edit with system permission. A selected ordinary file copy supports direct apply and removal.
- **Certificates.** The review identifies the app’s public CA by its SHA-256 fingerprint and Windows thumbprint. Current-user trust changes use Keychain Access on macOS or Certificate Manager on Windows. A separate test-folder workflow copies the public certificate and removes it only when the certificate and ownership marker match. Folder copies provide a CA file for explicit TLS verification. Browser trust depends on the user’s trust store. [Apple Keychain Access trust settings](https://support.apple.com/en-euro/guide/keychain-access/kyca11871/mac) [Microsoft Certificate Manager guide](https://learn.microsoft.com/en-us/windows-server/identity/ad-cs/inspect-certificates-manage-certificate-stores)

## Verification

- `sh .artifacts/S15-SITE/verify-native.sh --offline` passed 174 Rust tests. The native Site fixture moved running static, Node, and Python routes to a new HTTP/HTTPS pair and back. A listener acquired after review blocked Apply, and the original sites stayed accessible. A completed port change invalidated its earlier preview. TLS used the disposable CA with `curl --cacert`.
- The local engine fixture applied and removed hosts entries in a UTF-8 BOM/CRLF file while preserving the original bytes, including a line without a final newline. It preserved an existing loopback alias, reported a conflicting non-loopback alias, and rejected a file edited after review. It refused to replace or remove an unrelated certificate, then installed and removed its matching copy and marker. It rejected direct apply for both system hosts and current-user trust.
- The frontend build, four frontend tests, strict Clippy, Rust formatting, source lint and `git diff --check` passed. Chrome exercised keyboard tabs, occupied and stale port errors, applying and reversing changes, manual system previews, and file-copy workflows at 1440, 840, and 390 px. Visual inspection reported zero failures and one warning about unused space at the bottom of the existing desktop sheet. Browser testing used a mock Tauri bridge.
- The shared Cargo target grew from 5.9 GiB to 6.5 GiB. Ignored artifacts remained 475 MiB at the reported precision. Browser scripts, logs, and responsive screenshots are under `.artifacts/S15-WEB/`. Native tests stopped their own processes and removed disposable state.

Native Windows, a live Tauri window, PHP execution on macOS, and real OS/browser trust installation and reversal remain pending. Stage 15.3 covers runtime-aware terminal, editor, project folder, and log folder actions.

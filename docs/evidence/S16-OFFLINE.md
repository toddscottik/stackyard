# Stage 16.3 — Offline startup and rendering

1 December 2026. macOS 14.5 (23F79) arm64, Chrome 158.0.8127.88, Rust 1.99.1 and pnpm 12.15.0. The native project used Node 24.22.2 and the npm 11.19.1 shipped with the retained Node distribution.

## Bundled fonts

The desktop uses IBM Plex Sans at 400, 500 and 600 and IBM Plex Mono at 400 and 500. Vite emitted five local WOFF2 assets totaling 303 kB and the shared SIL Open Font License 1.1 notice. Both npm archives matched their published SHA-512 integrity values before extraction. The font binaries came from `fonts/complete/woff2/` without modification. The shared upstream notice was normalized to LF and packaged in `dist/licenses/IBM-Plex-OFL.txt`. [IBM publisher repository and package list](https://github.com/IBM/plex)

| IBM package | Pinned version | Registry SHA-512 integrity |
| --- | --- | --- |
| [IBM Plex Sans](https://www.npmjs.com/package/@ibm/plex-sans/v/2.0.0) | 2.0.0 | `sha512-iGvuyYd1nBw5ojlspC+uMKvQNd1rlbPR4LX9bzn6KsnXULPemANYmHyZPlrDGDBWaJb84crU/A4rNoH5dl3/Wg==` |
| [IBM Plex Mono](https://www.npmjs.com/package/@ibm/plex-mono/v/2.5.0) | 2.5.0 | `sha512-STBJIPxPomOYPmBMO7z5TKPJUotAF9u3gAUumTqVgwgrAO+K4FRNh0MlhsoJjKhJKsMbBJR10/bk4inkj/wc1w==` |

## Verification

- `sh .artifacts/S16-OFFLINE/verify-native.sh` ran a disposable engine with non-loopback TCP denied and its local IPC still available. A copied `node-http` fixture installed its vendored dependency, stopped the engine, and started from the same registry after relaunch. A loopback GET returned the value exported by the installed dependency. A missing catalog Node archive and an uncached npm add failed with connection errors. The installed service continued serving and both it and its engine stopped before cleanup.
- `node .artifacts/S16-OFFLINE/browser-qa.mjs` ran the production frontend with a fixture Tauri bridge and Chrome's cache disabled. Requests outside the fixture origin were blocked. At 1024×700, 1440×900 and 390×844 all five font faces loaded and Chrome reported zero external rendering requests. Its font inspection confirmed IBM Plex Sans in the heading and IBM Plex Mono for a Cyrillic project path. The Projects Start workflow and download guidance in Dependencies and Components passed without horizontal overflow.
- `node .artifacts/S16-OFFLINE/browser-qa.mjs --inspect` measured the Projects screen with zero failures and warnings. Screenshots and logs are under `.artifacts/S16-OFFLINE/`. The changed-source lint had zero failures. Its monospace notices refer to the font-face declarations and existing code and path styles.
- `pnpm --dir apps/desktop run build`, four frontend tests, Rust formatting, strict workspace Clippy, and `git diff --check` passed. `sh .artifacts/S15-SITE/verify-native.sh --offline` passed 178 Rust tests using the retained disposable runtime and server fixtures.
- The Cargo target measured 6.5 GiB before and after. Ignored artifacts grew from 478 MiB to 479 MiB after the verified font tarballs and disposable profiles were removed. The retained production frontend measured 732 KiB on disk.

Packaged Tauri rendering under disconnected conditions remains open on Windows and macOS. The browser used fixture invoke responses, and the offline project launch ran against the real macOS engine.

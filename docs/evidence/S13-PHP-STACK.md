# Stage 13.3 PHP Stack

1 December 2026. Windows 10 Pro 22H2, build 19045, x64, with Rust
1.99.1. Desktop checks used the native Tauri app and its engine, isolated
WebView2 state and project paths containing spaces and Cyrillic characters.

Open the project's **Stack** tab and choose its PHP scope. The panel
displays the runtime ABI, saved profile, installed artifacts and catalog
downloads. Incompatible downloads show the artifact build and the
selected runtime before activation. Downloads use Activity and place
artifacts in the inventory for a separate profile review.

Profile changes run through the existing native probe and rollout. A
successful apply reports the actual PHP workers restarted by the engine.
The desktop preserves the candidate selection and shows the engine
diagnostic when application fails.

## Windows native desktop verification

- Two projects shared PHP 8.5.12 NTS, Visual C++ 2022, x64, PHP API
  20250925. The stopped second project saved an mbstring profile and
  reported zero restarts. The live first project enabled and disabled
  OpenSSL. Each change restarted its `web` worker on the original port
  while the second worker retained its PID and mbstring profile. Both
  HTTP endpoints reported the expected extensions.
- An unknown artifact request failed before modifying the first project's
  profile or restarting its worker.
- With PHP 8.0.9 ZTS from the existing XAMPP installation, the same
  memcached download appeared under incompatible downloads and showed
  both ABI identities. The engine rejected the artifact request without
  starting a download or changing the profile.
- On the compatible runtime, the desktop downloaded the catalog-pinned
  ServBay memcached 3.4.0 package through Activity. The engine checked the
  publisher SHA256 before extracting it. HTTP showed memcached inactive
  until the project applied the installed artifact, then active for that
  project only. [Package provenance](S8A-NATIVE-CACHE.md)
- The desktop checks passed at 1440, 768 and 390 px with no horizontal
  page overflow or uncaught frontend exceptions.

## Regression checks

`cargo test --workspace --offline` passed 167 tests. Enabled native
checks used the cached publisher archives for PHP 8.5.11 and 8.5.12,
Composer 2.11.1, the ServBay PHP memcached artifacts and the managed
Memcached 1.6.8 server. They passed CLI and HTTP profile checks,
FastCGI and HTTPS checks, failed rollout recovery, and Memcached set/get.
The restart test also asserted that the engine reported both and only
the restarted PHP worker IDs. Strict Clippy, changed-file Rust
formatting, four frontend tests and both desktop builds passed.

macOS runtime, extension artifact and desktop acceptance remain pending.

## Storage

The shared Cargo target grew by less than 1 MiB and the checkout target
grew by about 13 MiB. The stage retained about 156 KiB of scripts, logs
and screenshots. The disposable desktop profiles, project copies and
the one downloaded and extracted extension were cleaned up.

# Stage 15.1 — Project Site configuration and publication

1 December 2026. macOS 14.5 (23F79), arm64, Rust 1.99.1. The fixture recorded Apple’s existing `/usr/sbin/httpd` (Apache 2.4.58, LibreSSL 3.3.6), Node 24.22.2 and CPython 3.12.16. Chrome 158.0.8127.88 exercised the production desktop frontend through a mock Tauri bridge.

## Behavior

The project’s Site tab saves a static directory, HTTP service, or PHP FastCGI route in `stackyard.toml`. A revision check protects newer edits and saves only the site section. Publish, apply, and unpublish are explicit actions. The right side shows HTTP and HTTPS on the Apache listener ports, the published target, Apache state, and shared restart impact.

Schema 12 records the published service’s port selection. A fixed port remains part of the published route, and an automatic port resolves from the selected running service when Apache applies its routes. The tab compares the active route with the observed service port and offers to apply the saved route when it changes. Older publication rows retain their saved host and target fields. The engine checks candidate syntax and listener availability before replacing the live configuration. Apache startup checks the owned PID and both listeners. A failed replacement attempts to restore the prior configuration. [Apache process control](https://httpd.apache.org/docs/2.4/stopping.html) [Apache proxy and protocol upgrade](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html)

## Verification

- `sh .artifacts/S15-SITE/verify-native.sh` passed 175 Rust tests. The native Site fixture served a static `.htaccess` rewrite and simultaneous Node and Python sites on high loopback ports. It checked HTTPS using the generated CA, HTTP and HTTPS forwarding, an HTTPS redirect with the correct port, a forwarded POST body, and a WebSocket handshake plus data frame.
- The fixture saved a hostname and service change while the original was live. Publishing another project kept the original target, and an explicit apply switched both URLs. Stale revisions, a root outside the project, malformed Apache syntax, and an occupied port preserved working routes. Unpublishing kept the saved manifest and the neighboring routes. An inactive PHP backend returned 503 without serving the test script’s source.
- Strict Clippy, Rust formatting, the frontend build, four frontend tests, visual source lint, and `git diff --check` passed. Chrome exercised both URL actions, PHP service filtering, a rejected save, a rejected publish with the current route intact, applying a saved route, restarting Apache and unpublishing at 1440, 840, and 390 px. Visual inspection reported zero failures and a tablet warning for the different heights of the editor and status sections.
- The shared Cargo target grew from 5.8 GiB to 5.9 GiB. Ignored artifacts grew from 474 MiB to 475 MiB. Reproducible scripts, logs, and screenshots are under `.artifacts/S15-SITE/`. The test stops its own Apache and backends and removes disposable data on teardown.

The TLS check used `curl --cacert` and `--resolve`. Native Windows, PHP execution on macOS, a live Tauri window, and OS/browser trust remain open. Stage 15.2 covers front ports, hosts and trust controls.

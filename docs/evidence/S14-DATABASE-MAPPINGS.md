# Stage 14.2 credential and service mappings

1 December 2026. macOS 14.5 build 23F79, arm64, Rust 1.99.1.
The native test used PostgreSQL 16.8 from Postgres.app and retained Node
24.22.2. The engine ran against disposable instance and project data.

## Ownership and precedence

- Schema 11 stores the project, service, variable and reference to the
  selected database value in Stackyard’s local database. It stores no
  credential values in the mapping. The existing connection secret
  files retain their ownership. The shareable manifest remains unchanged.
- A service can map a MySQL or PostgreSQL URL, host, port, database, user,
  or password, or the selected SQLite file’s path. Driver URLs encode
  reserved characters, Unicode and literal percent signs in credentials.
  [PostgreSQL connection URIs](https://www.postgresql.org/docs/17/libpq-connect.html),
  [MySQL connection URIs](https://dev.mysql.com/doc/refman/8.4/en/connecting-using-uri-or-key-value-pairs.html).
- Variable names use uppercase ASCII and are unique within the service.
  A mapping overrides the same inherited variable. Stackyard rejects
  manifest conflicts case-insensitively on every platform, duplicate
  mappings, and reserved runtime variables such as `PATH` and `PORT`.
  Mappings are applied on launch or restart. They also apply to Stackyard
  exec commands scoped to that service.
- A detached connection leaves its mapping visible as missing. A missing
  connection or SQLite file, a stopped managed instance, or an unreachable
  loopback endpoint blocks startup with a specific error. Project start
  checks mappings before launching services. Forgetting a project removes
  its mapping records.
- Revealing and copying require explicit actions. Copy can target the
  password or URL without revealing either in the view. The engine keeps
  credential values out of passive status and mapping replies, startup
  failure summaries and service exec task output. Application output is
  still available in direct logs and can contain credentials.

## Verification

- A real Node fixture consumed its mapped PostgreSQL URL and used the
  native client to authenticate with a password containing reserved
  characters, Unicode and spaces. The fixture exercised CRUD and repeat
  launch after project restart. Its sibling received none of its mapped
  variables. SQLite path injection passed.
- The native regression exercised manifest and reserved-variable
  conflicts, duplicate mappings, detachment, stopped instances, and a
  missing SQLite file. A failed scoped exec and the diagnostics export
  excluded the mapped credentials. URL encoding also passed a MySQL unit
  check.
- Chrome used fixture Tauri responses to verify copy routing, reveal and
  hide, network and SQLite mapping, conflicts, and mapping removal. At
  1440, 768 and 390 px the inspector reported zero failures and one warning
  for unused space below the project list in the existing desktop split.
- The desktop build, four frontend tests, 169 Rust tests, strict Clippy,
  Rust formatting and `git diff --check` passed.

Native MySQL, integrated Tauri acceptance and system clipboard writes
remain unverified. The gitignored `.artifacts/S14-DATABASE-MAPPINGS/`
directory retains browser scripts, screenshots and test logs at 388 KiB.
The shared Cargo target rounded to 5.8 GiB before and after verification.
Native fixtures reuse `.artifacts/S14-DATABASES/verify-native.sh`. Disposable
test directories were removed.

Next is Stage 14.3 reviewed .env output and diagnostics.
[Work queue](../WORK_QUEUE.md)

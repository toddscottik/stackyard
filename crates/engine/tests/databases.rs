//! Disposable MySQL, PostgreSQL, and SQLite on this machine.
//! PostgreSQL 14.1 acceptance accepts explicitly selected native binaries.

use std::fs;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use stackyard_core::{
    prepare_data_dir, roundtrip, roundtrip_within, Command as EngineCommand, Outcome,
};

fn temp_dir(label: &str) -> PathBuf {
    prepare_data_dir(&stackyard_core::disposable_dir(label)).expect("temp dir")
}

struct Engine {
    dir: PathBuf,
    thread: Option<thread::JoinHandle<stackyard_core::Result<()>>>,
}

impl Engine {
    fn start() -> Self {
        let dir = temp_dir("db-engine");
        let owned = dir.clone();
        let thread = thread::spawn(move || stackyard_engine::serve(&owned));
        Self {
            dir,
            thread: Some(thread),
        }
    }

    async fn ready(&self) {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            if roundtrip(&self.dir, EngineCommand::DbList).await.is_ok() {
                return;
            }
            if tokio::time::Instant::now() > deadline {
                panic!("engine did not accept a database request");
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        let dir = self.dir.clone();
        let stopper = thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .expect("stop runtime");
            let _ = runtime.block_on(roundtrip(&dir, EngineCommand::Stop));
        });
        let _ = stopper.join();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn view(outcome: Outcome) -> stackyard_core::DbView {
    match outcome {
        Outcome::Databases { view } => view,
        other => panic!("expected databases, got {other:?}"),
    }
}

async fn call(dir: &Path, command: EngineCommand) -> stackyard_core::DbView {
    let timeout = if matches!(
        command,
        EngineCommand::DbCreate { .. } | EngineCommand::DbCreatePlanned { .. }
    ) {
        // Match the desktop's budget for initializing and starting an instance.
        Duration::from_secs(180)
    } else {
        Duration::from_secs(5)
    };
    view(
        roundtrip_within(dir, command, timeout)
            .await
            .expect("database command"),
    )
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn mysql_postgres_and_sqlite_keep_a_row_across_restart_and_restore() {
    let mysqld = Path::new("/usr/sbin/mysqld");
    let postgres = Path::new("/usr/lib/postgresql/16/bin/postgres");
    assert!(mysqld.is_file(), "mysqld is required");
    assert!(postgres.is_file(), "postgres is required");
    let engine = Engine::start();
    engine.ready().await;

    let migrate = roundtrip(&engine.dir, EngineCommand::DbMigrate).await;
    let message = migrate.expect_err("migration").to_string();
    assert!(message.contains("not supported"), "{message}");

    let nonempty = temp_dir("nonempty");
    fs::write(nonempty.join("marker.txt"), "keep").unwrap();
    let refused = stackyard_core::require_empty_data_dir(&nonempty);
    assert!(refused.is_err());
    assert_eq!(
        fs::read_to_string(nonempty.join("marker.txt")).unwrap(),
        "keep"
    );

    roundtrip(
        &engine.dir,
        EngineCommand::UseExisting {
            role: "mysql".to_string(),
            path: mysqld.display().to_string(),
        },
    )
    .await
    .expect("adopt mysql");
    roundtrip(
        &engine.dir,
        EngineCommand::UseExisting {
            role: "postgres".to_string(),
            path: postgres.display().to_string(),
        },
    )
    .await
    .expect("adopt postgres");

    let root = temp_dir("projects");
    for name in ["alpha", "beta"] {
        let project = root.join(name);
        fs::create_dir_all(&project).unwrap();
        fs::write(
            project.join("stackyard.toml"),
            format!("schema = 1\nname = \"{name}\"\n\n[site]\nroot = \"public\"\n"),
        )
        .unwrap();
        fs::create_dir_all(project.join("public")).unwrap();
        roundtrip(
            &engine.dir,
            EngineCommand::ImportProject {
                path: project.display().to_string(),
            },
        )
        .await
        .expect("import");
    }

    for (engine_name, label) in [("mysql", "my"), ("postgres", "pg")] {
        let created = call(
            &engine.dir,
            EngineCommand::DbCreate {
                engine: engine_name.to_string(),
                port: 0,
            },
        )
        .await;
        let instance = created
            .instances
            .iter()
            .find(|row| row.engine == engine_name)
            .unwrap_or_else(|| panic!("missing {engine_name}: {created:?}"));
        assert_eq!(instance.state, "running");
        assert_eq!(instance.secret_path, "[redacted]");
        let id = instance.id.clone();
        let data_dir = StorePath::from_message(&created.message, &engine.dir, &id);
        call(
            &engine.dir,
            EngineCommand::DbAdd {
                instance_id: id.clone(),
                project_id: "alpha".to_string(),
                name: format!("{label}db"),
            },
        )
        .await;
        call(
            &engine.dir,
            EngineCommand::DbAdd {
                instance_id: id.clone(),
                project_id: "beta".to_string(),
                name: format!("{label}other"),
            },
        )
        .await;
        let backup = engine.dir.join(format!("{label}.sql"));
        call(
            &engine.dir,
            EngineCommand::DbBackup {
                instance_id: id.clone(),
                database: format!("{label}db"),
                destination: backup.display().to_string(),
            },
        )
        .await;
        call(
            &engine.dir,
            EngineCommand::DbRestore {
                instance_id: id.clone(),
                database: format!("{label}db"),
                source: backup.display().to_string(),
                into: format!("{label}restored"),
            },
        )
        .await;
        call(
            &engine.dir,
            EngineCommand::DbStop {
                instance_id: id.clone(),
            },
        )
        .await;
        let restarted = call(
            &engine.dir,
            EngineCommand::DbStart {
                instance_id: id.clone(),
            },
        )
        .await;
        assert!(restarted
            .instances
            .iter()
            .any(|row| row.id == id && row.state == "running"));
        let kept = call(
            &engine.dir,
            EngineCommand::DbProbe {
                project_id: "alpha".to_string(),
                name: format!("{label}db"),
            },
        )
        .await;
        assert_eq!(kept.message, "kept");
        call(
            &engine.dir,
            EngineCommand::DbDetach {
                project_id: "beta".to_string(),
                connection_id: format!("{label}other"),
            },
        )
        .await;
        let still = call(&engine.dir, EngineCommand::DbList).await;
        assert!(still
            .instances
            .iter()
            .any(|row| row.id == id && row.state == "running"));
        assert!(data_dir.exists(), "database files stay after detach");
        let _ = label;
    }

    roundtrip(
        &engine.dir,
        EngineCommand::StopProject {
            project_id: "alpha".to_string(),
        },
    )
    .await
    .expect("stop project");
    let shared = call(&engine.dir, EngineCommand::DbList).await;
    assert!(
        shared
            .instances
            .iter()
            .any(|row| row.engine == "mysql" && row.state == "running"),
        "stopping a project leaves the shared mysql instance running: {shared:?}"
    );
    assert!(
        shared
            .instances
            .iter()
            .any(|row| row.engine == "postgres" && row.state == "running"),
        "stopping a project leaves the shared postgres instance running: {shared:?}"
    );

    call(
        &engine.dir,
        EngineCommand::SqliteUse {
            project_id: "alpha".to_string(),
            path: "data/app.sqlite".to_string(),
        },
    )
    .await;
    let copy = engine.dir.join("app-copy.sqlite");
    call(
        &engine.dir,
        EngineCommand::SqliteBackup {
            project_id: "alpha".to_string(),
            destination: copy.display().to_string(),
        },
    )
    .await;
    let restored = engine.dir.join("app-restored.sqlite");
    let checked = call(
        &engine.dir,
        EngineCommand::SqliteRestore {
            project_id: "alpha".to_string(),
            source: copy.display().to_string(),
            destination: restored.display().to_string(),
        },
    )
    .await;
    assert!(checked.message.contains("verified"), "{checked:?}");
    let password = "super-secret-value";
    let attached = call(
        &engine.dir,
        EngineCommand::DbAttach {
            project_id: "alpha".to_string(),
            engine: "postgres".to_string(),
            host: "127.0.0.1".to_string(),
            port: 15432,
            database: "outside".to_string(),
            user: "outside".to_string(),
            password: password.to_string(),
        },
    )
    .await;
    let rendered = format!("{attached:?}");
    assert!(!rendered.contains(password), "{rendered}");
    assert!(attached
        .bindings
        .iter()
        .any(|row| row.external && row.instance_id.is_empty()));
    call(
        &engine.dir,
        EngineCommand::DbDetach {
            project_id: "alpha".to_string(),
            connection_id: "external-outside".to_string(),
        },
    )
    .await;
    let after = call(&engine.dir, EngineCommand::DbList).await;
    assert!(after.instances.iter().any(|row| row.state == "running"));
}

#[cfg(target_os = "linux")]
struct StorePath;

#[cfg(target_os = "linux")]
impl StorePath {
    fn from_message(message: &str, engine: &Path, id: &str) -> PathBuf {
        let _ = message;
        engine.join("databases").join(id).join("data")
    }
}

async fn import_fixture(engine: &Engine, name: &str) -> PathBuf {
    let project = engine.dir.join(name);
    fs::create_dir_all(&project).unwrap();
    fs::create_dir(project.join("public")).unwrap();
    fs::write(
        project.join("stackyard.toml"),
        format!("schema = 1\nname = \"{name}\"\n\n[site]\nroot = \"public\"\n"),
    )
    .unwrap();
    roundtrip(
        &engine.dir,
        EngineCommand::ImportProject {
            path: project.display().to_string(),
        },
    )
    .await
    .expect("import database fixture");
    project
}

#[tokio::test]
async fn sqlite_selection_and_check_preserve_an_existing_database() {
    let engine = Engine::start();
    engine.ready().await;
    let project = import_fixture(&engine, "sqlite-fixture").await;
    let file = project.join("existing.sqlite");
    stackyard_core::sqlite_init(&file).unwrap();
    stackyard_core::sqlite_write(&file, 1, "user data").unwrap();
    let bytes = fs::read(&file).unwrap();
    let selected = call(
        &engine.dir,
        EngineCommand::SqliteSelect {
            project_id: "sqlite-fixture".into(),
            path: "existing.sqlite".into(),
        },
    )
    .await;
    assert_eq!(selected.sqlite[0].path, file.to_str().unwrap());
    let checked = call(
        &engine.dir,
        EngineCommand::DbCheck {
            project_id: "sqlite-fixture".into(),
            connection_id: None,
        },
    )
    .await;
    assert!(checked.message.contains("readable"));
    assert_eq!(fs::read(file).unwrap(), bytes);
    call(
        &engine.dir,
        EngineCommand::SqliteSelect {
            project_id: "sqlite-fixture".into(),
            path: "data/new.sqlite".into(),
        },
    )
    .await;
    assert_eq!(
        fs::metadata(project.join("data/new.sqlite")).unwrap().len(),
        0
    );
    #[cfg(unix)]
    {
        let outside = engine.dir.join("external-data");
        fs::create_dir(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, project.join("linked")).unwrap();
        let rejected = roundtrip(
            &engine.dir,
            EngineCommand::SqliteSelect {
                project_id: "sqlite-fixture".into(),
                path: "linked/missing/new.sqlite".into(),
            },
        )
        .await;
        assert!(rejected
            .unwrap_err()
            .to_string()
            .contains("inside the project"));
        assert!(fs::read_dir(outside).unwrap().next().is_none());
    }
}

#[tokio::test]
async fn reviewed_postgres_instance_keeps_its_package_and_project_data() {
    let (Some(primary), Some(other)) = (
        std::env::var_os("STACKYARD_TEST_POSTGRES"),
        std::env::var_os("STACKYARD_TEST_POSTGRES_OTHER"),
    ) else {
        eprintln!("Native PostgreSQL workflow skipped. Set STACKYARD_TEST_POSTGRES and STACKYARD_TEST_POSTGRES_OTHER.");
        return;
    };
    let engine = Engine::start();
    engine.ready().await;
    for name in ["alpha", "beta"] {
        import_fixture(&engine, name).await;
    }
    let primary = PathBuf::from(primary);
    let store = stackyard_core::Store::open(&engine.dir).unwrap();
    for (id, executable) in [
        ("postgres-reviewed", primary.clone()),
        ("postgres-default", other.into()),
    ] {
        let output = std::process::Command::new(&executable)
            .arg("--version")
            .output()
            .unwrap();
        assert!(output.status.success());
        let version = String::from_utf8(output.stdout)
            .unwrap()
            .split_whitespace()
            .nth(2)
            .unwrap()
            .to_string();
        let package_dir = engine.dir.join("packages").join(id);
        fs::create_dir_all(&package_dir).unwrap();
        store
            .insert_package(&stackyard_core::PackageRecord {
                id: id.into(),
                kind: "server".into(),
                name: "postgres".into(),
                version,
                target: stackyard_core::current_target().into(),
                source: "managed".into(),
                path: package_dir.display().to_string(),
                launch: executable.display().to_string(),
                digest: None,
                removable: true,
            })
            .unwrap();
    }
    store
        .select_package(
            stackyard_core::DEFAULT_PROJECT,
            "postgres",
            "postgres-default",
        )
        .unwrap();

    let plan = match roundtrip(
        &engine.dir,
        EngineCommand::DbPlanCreate {
            package_id: "postgres-reviewed".into(),
            port: 0,
        },
    )
    .await
    .unwrap()
    {
        Outcome::DbCreatePlan { plan } => plan,
        other => panic!("expected instance plan, got {other:?}"),
    };
    assert!(!plan.requires_download);
    assert!(!Path::new(&plan.data_dir).exists(), "review is read-only");
    let mut changed_plan = plan.clone();
    changed_plan.version = "changed after review".into();
    let changed = roundtrip(
        &engine.dir,
        EngineCommand::DbCreatePlanned { plan: changed_plan },
    )
    .await;
    assert!(changed.unwrap_err().to_string().contains("plan changed"));
    let occupied = std::net::TcpListener::bind(("127.0.0.1", plan.port)).unwrap();
    let refused = roundtrip(
        &engine.dir,
        EngineCommand::DbCreatePlanned { plan: plan.clone() },
    )
    .await;
    assert!(refused.is_err());
    assert!(!Path::new(&plan.data_dir).exists());
    drop(occupied);

    let created = call(
        &engine.dir,
        EngineCommand::DbCreatePlanned { plan: plan.clone() },
    )
    .await;
    let instance = &created.instances[0];
    assert_eq!(instance.package_id.as_deref(), Some("postgres-reviewed"));
    assert_eq!(instance.data_dir, plan.data_dir);
    assert_eq!(
        store
            .get_selection(stackyard_core::DEFAULT_PROJECT, "postgres")
            .unwrap()
            .as_deref(),
        Some("postgres-default")
    );
    let protected = roundtrip(
        &engine.dir,
        EngineCommand::RemovePackage {
            package_id: "postgres-reviewed".into(),
        },
    )
    .await;
    assert!(protected
        .unwrap_err()
        .to_string()
        .contains("database instance"));
    let id = instance.id.clone();

    call(
        &engine.dir,
        EngineCommand::DbProvision {
            instance_id: id.clone(),
            project_id: "alpha".into(),
            name: "app_db".into(),
        },
    )
    .await;
    call(
        &engine.dir,
        EngineCommand::DbProvision {
            instance_id: id.clone(),
            project_id: "beta".into(),
            name: "other_db".into(),
        },
    )
    .await;
    let duplicate = roundtrip(
        &engine.dir,
        EngineCommand::DbProvision {
            instance_id: id.clone(),
            project_id: "beta".into(),
            name: "app_db".into(),
        },
    )
    .await;
    assert!(duplicate
        .unwrap_err()
        .to_string()
        .contains("already recorded"));
    let binding = store
        .bindings_for_instance(&id)
        .unwrap()
        .into_iter()
        .find(|row| row.project_id == "alpha")
        .unwrap();
    let password = fs::read_to_string(&binding.secret_path).unwrap();
    let psql = primary.with_file_name(if cfg!(windows) { "psql.exe" } else { "psql" });
    let sql = |query: &str| {
        let output = std::process::Command::new(&psql)
            .env("PGPASSWORD", &password)
            .args([
                "-X",
                "-w",
                "-A",
                "-t",
                "-v",
                "ON_ERROR_STOP=1",
                "-h",
                "127.0.0.1",
                "-p",
                &plan.port.to_string(),
                "-U",
                "app_db",
                "-d",
                "app_db",
                "-c",
                query,
            ])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    };
    assert_eq!(
        sql("SELECT count(*) FROM pg_tables WHERE schemaname='public'").trim(),
        "0"
    );
    sql("CREATE TABLE app_data (key integer PRIMARY KEY, note text); INSERT INTO app_data VALUES (1, 'persisted');");
    let external = call(
        &engine.dir,
        EngineCommand::DbAttach {
            project_id: "beta".into(),
            engine: "postgres".into(),
            host: "127.0.0.1".into(),
            port: plan.port,
            database: "app_db".into(),
            user: "app_db".into(),
            password: password.clone(),
        },
    )
    .await;
    assert!(!format!("{external:?}").contains(&password));
    for (project, connection) in [("alpha", "app_db"), ("beta", "external-app_db")] {
        assert!(call(
            &engine.dir,
            EngineCommand::DbCheck {
                project_id: project.into(),
                connection_id: Some(connection.into()),
            }
        )
        .await
        .message
        .contains("succeeded"));
    }
    let detached = call(
        &engine.dir,
        EngineCommand::DbDetach {
            project_id: "beta".into(),
            connection_id: "external-app_db".into(),
        },
    )
    .await;
    assert_eq!(detached.instances[0].state, "running");
    let invalid_password = "wrong:password?'with quotes";
    call(
        &engine.dir,
        EngineCommand::DbAttach {
            project_id: "beta".into(),
            engine: "postgres".into(),
            host: "127.0.0.1".into(),
            port: plan.port,
            database: "app_db".into(),
            user: "app_db".into(),
            password: invalid_password.into(),
        },
    )
    .await;
    let failed = roundtrip(
        &engine.dir,
        EngineCommand::DbCheck {
            project_id: "beta".into(),
            connection_id: Some("external-app_db".into()),
        },
    )
    .await
    .unwrap_err()
    .to_string();
    assert!(failed.contains("Connection check failed"));
    assert!(!failed.contains(invalid_password));
    call(
        &engine.dir,
        EngineCommand::DbStop {
            instance_id: id.clone(),
        },
    )
    .await;
    let offline = roundtrip(
        &engine.dir,
        EngineCommand::DbCheck {
            project_id: "alpha".into(),
            connection_id: Some("app_db".into()),
        },
    )
    .await;
    assert!(offline.unwrap_err().to_string().contains("Start"));
    let restarted = call(&engine.dir, EngineCommand::DbStart { instance_id: id }).await;
    assert_eq!(
        restarted.instances[0].package_id.as_deref(),
        Some("postgres-reviewed")
    );
    assert_eq!(
        sql("SELECT note FROM app_data WHERE key=1").trim(),
        "persisted"
    );
    assert_eq!(
        sql("SELECT count(*) FROM pg_tables WHERE tablename='stackyard_probe'").trim(),
        "0"
    );
}

#[tokio::test]
async fn native_service_mappings_use_the_driver_url_and_keep_credentials_out_of_controls() {
    use stackyard_core::database_env::{DbMapping, DbValue};
    use std::io::Write;
    use std::process::{Command, Stdio};

    let (Some(postgres), Some(node)) = (
        std::env::var_os("STACKYARD_TEST_POSTGRES"),
        std::env::var_os("STACKYARD_TEST_SCOPE_NODE"),
    ) else {
        eprintln!("Native database mapping test needs PostgreSQL and Node fixture paths.");
        return;
    };
    let engine = Engine::start();
    engine.ready().await;
    for (role, path) in [("postgres", postgres.clone()), ("node", node.clone())] {
        roundtrip(
            &engine.dir,
            EngineCommand::UseExisting {
                role: role.into(),
                path: PathBuf::from(path).display().to_string(),
            },
        )
        .await
        .unwrap();
    }
    let project = engine.dir.join("mapped");
    let working_directory = project.join("service with spaces");
    fs::create_dir_all(&working_directory).unwrap();
    let manifest = r#"schema = 2
name = "mapped"
[[scope]]
id = "app"
directory = "."
runtime = "node"
manager = "npm"
lockfile_root = "."
[[service]]
id = "driver"
scope = "app"
working_directory = "service with spaces"
command = ["node", "fixture.mjs"]
readiness = {kind = "process", grace_ms = 600}
[service.env]
app_clash = "manifest value"
[[service]]
id = "other"
scope = "app"
working_directory = "service with spaces"
command = ["node", "fixture.mjs"]
readiness = {kind = "process", grace_ms = 600}
"#;
    fs::write(project.join("stackyard.toml"), manifest).unwrap();
    let psql =
        PathBuf::from(postgres).with_file_name(if cfg!(windows) { "psql.exe" } else { "psql" });
    fs::write(
        working_directory.join("fixture-psql"),
        psql.display().to_string(),
    )
    .unwrap();
    // The app reads only its injected environment, then runs libpq through the verified local client.
    fs::write(working_directory.join("fixture.mjs"), r#"import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
if (process.env.STACKYARD_SERVICE === "other") {
    if (process.env.APP_DATABASE_URL || process.env.APP_DB_HOST || process.env.APP_SQLITE_PATH) process.exit(21);
} else {
    if (process.env.APP_DB_HOST !== "127.0.0.1" || !process.env.APP_SQLITE_PATH.endsWith("local.sqlite")) process.exit(22);
    const uri = new URL(process.env.APP_DATABASE_URL);
    if (uri.protocol !== "postgresql:") process.exit(23);
    const query = "CREATE TABLE IF NOT EXISTS mapped_fixture (id integer PRIMARY KEY, note text); "
        + "INSERT INTO mapped_fixture VALUES (1, 'created'), (2, 'temporary') ON CONFLICT DO NOTHING; "
        + "UPDATE mapped_fixture SET note='mapped data' WHERE id=1; DELETE FROM mapped_fixture WHERE id=2; "
        + "SELECT note FROM mapped_fixture WHERE id=1;";
    const user = decodeURIComponent(uri.username);
    const database = decodeURIComponent(uri.pathname.slice(1));
    const password = decodeURIComponent(uri.password);
    const passfile = "fixture.pgpass";
    const escape = value => value.replace(/[\\:]/g, "\\$&");
    // A passfile passes UTF-8 bytes to libpq on Windows, where the client's
    // narrow environment can encode PGPASSWORD using a different code page.
    writeFileSync(passfile, [uri.hostname, uri.port, database, user, password].map(escape).join(":") + "\n",
        { mode: 0o600, flag: "wx" });
    let run;
    try {
        const env = { ...process.env, PGHOST: uri.hostname, PGPORT: uri.port, PGUSER: user,
            PGDATABASE: database, PGPASSFILE: passfile, PGCONNECT_TIMEOUT: "3" };
        delete env.PGPASSWORD;
        run = spawnSync(readFileSync("fixture-psql", "utf8"), ["-X", "-w", "-A", "-t", "-v", "ON_ERROR_STOP=1"], {
            input: query, encoding: "utf8", env,
        });
    } finally {
        unlinkSync(passfile);
    }
    if (run.status !== 0 || !run.stdout.includes("mapped data")) process.exit(24);
}
writeFileSync(process.env.STACKYARD_SERVICE + ".verified", "passed");
setInterval(() => {}, 1000);
"#).unwrap();
    roundtrip(
        &engine.dir,
        EngineCommand::ImportProject {
            path: project.display().to_string(),
        },
    )
    .await
    .unwrap();
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let database = call(
        &engine.dir,
        EngineCommand::DbCreate {
            engine: "postgres".into(),
            port,
        },
    )
    .await;
    let instance_id = database.instances[0].id.clone();
    call(
        &engine.dir,
        EngineCommand::DbProvision {
            instance_id: instance_id.clone(),
            project_id: "mapped".into(),
            name: "app_db".into(),
        },
    )
    .await;
    call(
        &engine.dir,
        EngineCommand::SqliteSelect {
            project_id: "mapped".into(),
            path: "local.sqlite".into(),
        },
    )
    .await;

    let store = stackyard_core::Store::open(&engine.dir).unwrap();
    let binding = store.bindings_for_instance(&instance_id).unwrap().remove(0);
    let generated = fs::read_to_string(binding.secret_path).unwrap();
    let password = " a:/?#@%+'пароль ";
    let mut change = Command::new(&psql)
        .env("PGPASSWORD", generated)
        .env("PGCLIENTENCODING", "UTF8")
        .args([
            "-X",
            "-w",
            "-v",
            "ON_ERROR_STOP=1",
            "-h",
            "127.0.0.1",
            "-p",
            &port.to_string(),
            "-U",
            "app_db",
            "-d",
            "app_db",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    writeln!(
        change.stdin.take().unwrap(),
        "ALTER ROLE app_db PASSWORD '{}';",
        password.replace('\'', "''")
    )
    .unwrap();
    assert!(change.wait().unwrap().success());

    call(
        &engine.dir,
        EngineCommand::DbAttach {
            project_id: "mapped".into(),
            engine: "postgres".into(),
            host: "127.0.0.1".into(),
            port,
            database: "app_db".into(),
            user: "app_db".into(),
            password: password.into(),
        },
    )
    .await;
    let Outcome::DbCredentials { credentials } = roundtrip(
        &engine.dir,
        EngineCommand::DbCredentials {
            project_id: "mapped".into(),
            connection_id: "external-app_db".into(),
        },
    )
    .await
    .unwrap() else {
        panic!("expected deliberate credential reply")
    };
    assert_eq!(credentials.password, password);
    assert!(credentials.url.contains("%20a%3A%2F%3F%23%40%25%2B%27"));
    assert!(!format!("{credentials:?}").contains(password));
    let mapping = |variable: &str, connection: Option<&str>, value| EngineCommand::DbAddMapping {
        project_id: "mapped".into(),
        mapping: DbMapping {
            service_id: "driver".into(),
            variable: variable.into(),
            connection_id: connection.map(str::to_owned),
            value,
        },
    };
    for (variable, message) in [
        ("APP_CLASH", "conflicts with the manifest"),
        ("PATH", "reserved"),
        ("lowercase", "uppercase"),
    ] {
        let result = roundtrip(
            &engine.dir,
            mapping(variable, Some("app_db"), DbValue::Host),
        )
        .await;
        assert!(result.unwrap_err().to_string().contains(message));
    }
    roundtrip(
        &engine.dir,
        mapping("APP_DB_HOST", Some("app_db"), DbValue::Host),
    )
    .await
    .unwrap();
    roundtrip(
        &engine.dir,
        mapping("APP_DATABASE_URL", Some("external-app_db"), DbValue::Url),
    )
    .await
    .unwrap();
    roundtrip(
        &engine.dir,
        mapping("APP_SQLITE_PATH", None, DbValue::SqlitePath),
    )
    .await
    .unwrap();
    let duplicate = roundtrip(
        &engine.dir,
        mapping("APP_DATABASE_URL", Some("app_db"), DbValue::Host),
    )
    .await;
    assert!(duplicate
        .unwrap_err()
        .to_string()
        .contains("already assigns"));
    assert_eq!(
        fs::read_to_string(project.join("stackyard.toml")).unwrap(),
        manifest
    );
    let mappings = roundtrip(
        &engine.dir,
        EngineCommand::DbMappings {
            project_id: "mapped".into(),
        },
    )
    .await
    .unwrap();
    assert!(!format!("{mappings:?}").contains(password));

    verify_dotenv_export(&engine, &working_directory, Path::new(&node), &credentials).await;
    assert!(!project.join(".env").exists());

    roundtrip(
        &engine.dir,
        EngineCommand::StartProject {
            project_id: "mapped".into(),
        },
    )
    .await
    .unwrap();
    wait_for_mapped_services(&engine, &working_directory, "mapped").await;
    for id in ["driver", "other"] {
        fs::remove_file(working_directory.join(format!("{id}.verified"))).unwrap();
    }
    roundtrip(
        &engine.dir,
        EngineCommand::RestartProject {
            project_id: "mapped".into(),
        },
    )
    .await
    .unwrap();
    wait_for_mapped_services(&engine, &working_directory, "mapped").await;
    let Outcome::Task { id, .. } = roundtrip(
        &engine.dir,
        EngineCommand::Exec {
            project_id: "mapped".into(),
            service_id: "driver".into(),
            args: vec![
                "node".into(),
                "-e".into(),
                "console.log(process.env.APP_DATABASE_URL); process.exit(2)".into(),
            ],
        },
    )
    .await
    .unwrap() else {
        panic!("expected exec task")
    };
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        let Outcome::Task { state, message, .. } = roundtrip(
            &engine.dir,
            EngineCommand::DepStatus {
                operation_id: id.clone(),
            },
        )
        .await
        .unwrap() else {
            panic!("expected exec task status")
        };
        if state == "failed" {
            assert!(message.contains("exec log"));
            assert!(!message.contains(&credentials.url));
            assert!(!message.contains(password));
            break;
        }
        assert_eq!(state, "running");
        assert!(tokio::time::Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let Outcome::Diagnostics { report } = roundtrip(&engine.dir, EngineCommand::Diagnostics)
        .await
        .unwrap()
    else {
        panic!("expected diagnostics")
    };
    assert!(!report.contains(&credentials.url) && !report.contains(password));
    assert!(!report.contains("existing-private-value"));
    roundtrip(
        &engine.dir,
        EngineCommand::StopProject {
            project_id: "mapped".into(),
        },
    )
    .await
    .unwrap();
    // The second service has no Stackyard mapping and loads the shared .env itself.
    let script = working_directory.join("fixture.mjs");
    let original = fs::read(&script).unwrap();
    fs::write(
        &script,
        r#"import { loadEnvFile } from 'node:process';
if (process.env.STACKYARD_SERVICE === 'other') {
  loadEnvFile();
  console.log(process.env.APP_DATABASE_URL, process.env.OTHER);
  process.exit(11);
}
setInterval(() => {}, 1000);
"#,
    )
    .unwrap();
    let startup = roundtrip(
        &engine.dir,
        EngineCommand::StartProject {
            project_id: "mapped".into(),
        },
    )
    .await;
    if let Err(error) = startup {
        assert!(!error.to_string().contains(&credentials.url));
        assert!(!error.to_string().contains("existing-private-value"));
    }
    let deadline = tokio::time::Instant::now() + Duration::from_secs(6);
    loop {
        let Outcome::Project { project: status } = roundtrip(
            &engine.dir,
            EngineCommand::ProjectStatus {
                project_id: "mapped".into(),
            },
        )
        .await
        .unwrap() else {
            panic!("expected project status");
        };
        let other = status
            .services
            .iter()
            .find(|service| service.id == "other")
            .unwrap();
        if other.state == "failed" {
            assert!(other.detail.contains("service log"));
            assert!(!other.detail.contains(&credentials.url));
            assert!(!other.detail.contains("existing-private-value"));
            break;
        }
        assert!(tokio::time::Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let Outcome::Logs { text, .. } = roundtrip(
        &engine.dir,
        EngineCommand::ReadLogs {
            project_id: "mapped".into(),
            service_id: "other".into(),
            offset: 0,
        },
    )
    .await
    .unwrap() else {
        panic!("expected application log");
    };
    assert!(text.contains(&credentials.url));
    assert!(text.contains("existing-private-value"));
    let Outcome::Diagnostics { report } = roundtrip(&engine.dir, EngineCommand::Diagnostics)
        .await
        .unwrap()
    else {
        panic!("expected diagnostics");
    };
    assert!(!report.contains(&credentials.url) && !report.contains(password));
    assert!(!report.contains("existing-private-value"));
    roundtrip(
        &engine.dir,
        EngineCommand::StopProject {
            project_id: "mapped".into(),
        },
    )
    .await
    .unwrap();
    fs::write(script, original).unwrap();
    call(
        &engine.dir,
        EngineCommand::DbDetach {
            project_id: "mapped".into(),
            connection_id: "external-app_db".into(),
        },
    )
    .await;
    let start = || EngineCommand::StartProject {
        project_id: "mapped".into(),
    };
    let missing = roundtrip(&engine.dir, start()).await;
    assert!(missing
        .unwrap_err()
        .to_string()
        .contains("external-app_db is missing"));
    roundtrip(
        &engine.dir,
        EngineCommand::DbRemoveMapping {
            project_id: "mapped".into(),
            service_id: "driver".into(),
            variable: "APP_DATABASE_URL".into(),
        },
    )
    .await
    .unwrap();
    call(
        &engine.dir,
        EngineCommand::DbStop {
            instance_id: instance_id.clone(),
        },
    )
    .await;
    let stopped = roundtrip(&engine.dir, start()).await;
    assert!(stopped
        .unwrap_err()
        .to_string()
        .contains(&format!("Start {instance_id}")));
    fs::remove_file(working_directory.join(".env")).unwrap();
    let stopped_export = dotenv_preview(&engine).await;
    assert!(stopped_export
        .additions
        .iter()
        .any(|name| name == "APP_DB_HOST"));
    roundtrip(
        &engine.dir,
        EngineCommand::DbRemoveMapping {
            project_id: "mapped".into(),
            service_id: "driver".into(),
            variable: "APP_DB_HOST".into(),
        },
    )
    .await
    .unwrap();
    fs::remove_file(project.join("local.sqlite")).unwrap();
    let missing_file = roundtrip(&engine.dir, start()).await;
    assert!(missing_file
        .unwrap_err()
        .to_string()
        .contains("SQLite file is missing"));
}

async fn dotenv_preview(engine: &Engine) -> stackyard_core::database_dotenv::DotenvPreview {
    let Outcome::DbDotenvPreview { preview } = roundtrip(
        &engine.dir,
        EngineCommand::DbPreviewDotenv {
            project_id: "mapped".into(),
            service_id: "driver".into(),
        },
    )
    .await
    .unwrap() else {
        panic!("expected .env preview");
    };
    preview
}

async fn verify_dotenv_export(
    engine: &Engine,
    working_directory: &Path,
    node: &Path,
    credentials: &stackyard_core::database_env::DbCredentials,
) {
    use stackyard_core::database_env::{DbMapping, DbValue};

    let path = working_directory.join(".env");
    let apply = |id: &str| EngineCommand::DbApplyDotenv {
        project_id: "mapped".into(),
        service_id: "driver".into(),
        review_id: id.into(),
    };
    let created = dotenv_preview(engine).await;
    assert!(!path.exists());
    assert!(created.contains_credentials);
    assert!(matches!(
        roundtrip(&engine.dir, apply(&created.review_id))
            .await
            .unwrap(),
        Outcome::DbDotenvApplied { added: 3 }
    ));
    assert!(!working_directory
        .join(format!(".env.stackyard-{}", created.review_id))
        .exists());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    let existing = b"\xef\xbb\xbf# retained\r\nexport app_db_host = 'keep local choice'\r\nOTHER=existing-private-value";
    fs::write(&path, existing).unwrap();
    let stale = dotenv_preview(engine).await;
    let changed = [existing.as_slice(), b"\r\n# external edit"].concat();
    fs::write(&path, &changed).unwrap();
    let error = roundtrip(&engine.dir, apply(&stale.review_id))
        .await
        .unwrap_err()
        .to_string();
    assert!(error.contains("Preview the export again"));
    assert_eq!(fs::read(&path).unwrap(), changed);

    let stale = dotenv_preview(engine).await;
    roundtrip(
        &engine.dir,
        EngineCommand::DbAddMapping {
            project_id: "mapped".into(),
            mapping: DbMapping {
                service_id: "driver".into(),
                variable: "APP_DB_PORT".into(),
                connection_id: Some("app_db".into()),
                value: DbValue::Port,
            },
        },
    )
    .await
    .unwrap();
    let error = roundtrip(&engine.dir, apply(&stale.review_id))
        .await
        .unwrap_err()
        .to_string();
    assert!(error.contains("Preview the export again"));
    assert_eq!(fs::read(&path).unwrap(), changed);
    roundtrip(
        &engine.dir,
        EngineCommand::DbRemoveMapping {
            project_id: "mapped".into(),
            service_id: "driver".into(),
            variable: "APP_DB_PORT".into(),
        },
    )
    .await
    .unwrap();

    let preview = dotenv_preview(engine).await;
    assert_eq!(
        Path::new(&preview.path),
        fs::canonicalize(working_directory)
            .map(stackyard_core::plain_path)
            .unwrap()
            .join(".env")
    );
    assert_eq!(preview.additions, ["APP_DATABASE_URL", "APP_SQLITE_PATH"]);
    assert_eq!(preview.kept, ["APP_DB_HOST"]);
    assert!(preview.contains_credentials);
    let reply = format!("{preview:?}");
    assert!(!reply.contains(&credentials.password) && !reply.contains(&credentials.url));
    assert!(!reply.contains("existing-private-value"));
    assert_eq!(fs::read(&path).unwrap(), changed);
    assert!(matches!(
        roundtrip(&engine.dir, apply(&preview.review_id))
            .await
            .unwrap(),
        Outcome::DbDotenvApplied { added: 2 }
    ));
    let bytes = fs::read(&path).unwrap();
    let suffix = bytes
        .strip_prefix(changed.as_slice())
        .expect("existing bytes preserved");
    assert!(suffix.starts_with(b"\r\nAPP_DATABASE_URL="));
    assert!(suffix.ends_with(b"\r\n"));

    let application = std::process::Command::new(node)
        .current_dir(working_directory)
        .args([
            "-e",
            r#"
const values = require('node:util').parseEnv(require('node:fs').readFileSync('.env', 'utf8'));
if (values.APP_DATABASE_URL !== process.env.FIXTURE_URL ||
    values.app_db_host !== 'keep local choice' ||
    values.OTHER !== 'existing-private-value' ||
    !values.APP_SQLITE_PATH?.endsWith('local.sqlite')) process.exit(12);
"#,
        ])
        .env("FIXTURE_URL", &credentials.url)
        .status()
        .unwrap();
    assert!(application.success());
    assert!(roundtrip(&engine.dir, apply(&preview.review_id))
        .await
        .is_err());
    let settled = dotenv_preview(engine).await;
    assert!(settled.additions.is_empty());
    assert!(!settled.contains_credentials);
    #[cfg(unix)]
    let original_permissions = {
        use std::os::unix::fs::PermissionsExt;
        let permissions = fs::metadata(&path).unwrap().permissions();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
        permissions
    };
    assert!(matches!(
        roundtrip(&engine.dir, apply(&settled.review_id))
            .await
            .unwrap(),
        Outcome::DbDotenvApplied { added: 0 }
    ));
    assert_eq!(fs::read(&path).unwrap(), bytes);
    #[cfg(unix)]
    fs::set_permissions(&path, original_permissions).unwrap();

    let link = working_directory.join("fixture-linked.env");
    fs::hard_link(&path, &link).unwrap();
    let refuses_link = |result: stackyard_core::Result<Outcome>| {
        assert!(result
            .unwrap_err()
            .to_string()
            .contains("ordinary, unlinked file"));
    };
    let request = || EngineCommand::DbPreviewDotenv {
        project_id: "mapped".into(),
        service_id: "driver".into(),
    };
    refuses_link(roundtrip(&engine.dir, request()).await);
    fs::remove_file(&link).unwrap();
    #[cfg(unix)]
    {
        fs::rename(&path, &link).unwrap();
        std::os::unix::fs::symlink(&link, &path).unwrap();
        refuses_link(roundtrip(&engine.dir, request()).await);
        assert_eq!(fs::read(&link).unwrap(), bytes);
        fs::remove_file(&path).unwrap();
        fs::rename(link, path).unwrap();
    }
}

async fn wait_for_mapped_services(engine: &Engine, project: &Path, project_id: &str) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(6);
    loop {
        let Outcome::Project { project: state } = roundtrip(
            &engine.dir,
            EngineCommand::ProjectStatus {
                project_id: project_id.into(),
            },
        )
        .await
        .unwrap() else {
            panic!("expected project")
        };
        assert!(
            !state.services.iter().any(|item| item.state == "failed"),
            "{state:?}"
        );
        if state.services.iter().all(|item| item.state == "running") {
            break;
        }
        assert!(tokio::time::Instant::now() < deadline, "{state:?}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    for id in ["driver", "other"] {
        assert_eq!(
            fs::read_to_string(project.join(format!("{id}.verified"))).unwrap(),
            "passed"
        );
    }
}

#[tokio::test]
async fn native_postgres_archive_restores_application_rows_into_a_new_database() {
    use stackyard_core::{DatabaseTransfer, Store};
    let Some(postgres) = std::env::var_os("STACKYARD_TEST_POSTGRES") else {
        eprintln!("Native PostgreSQL backup test needs STACKYARD_TEST_POSTGRES.");
        return;
    };
    let engine = Engine::start();
    engine.ready().await;
    let server = PathBuf::from(postgres);
    let psql = server.with_file_name(if cfg!(windows) { "psql.exe" } else { "psql" });
    roundtrip(
        &engine.dir,
        EngineCommand::UseExisting {
            role: "postgres".into(),
            path: server.display().to_string(),
        },
    )
    .await
    .unwrap();
    let project = engine.dir.join("archive");
    fs::create_dir_all(project.join("public")).unwrap();
    fs::write(
        project.join("stackyard.toml"),
        "schema = 1\nname = \"archive\"\n[site]\nroot = \"public\"\n",
    )
    .unwrap();
    roundtrip(
        &engine.dir,
        EngineCommand::ImportProject {
            path: project.display().to_string(),
        },
    )
    .await
    .unwrap();
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let view = call(
        &engine.dir,
        EngineCommand::DbCreate {
            engine: "postgres".into(),
            port,
        },
    )
    .await;
    let instance = Store::open(&engine.dir)
        .unwrap()
        .get_db_instance(&view.instances[0].id)
        .unwrap()
        .unwrap();
    call(
        &engine.dir,
        EngineCommand::DbProvision {
            instance_id: instance.id.clone(),
            project_id: "archive".into(),
            name: "ledger".into(),
        },
    )
    .await;
    let admin = fs::read_to_string(&instance.secret_path).unwrap();
    let client = |database: &str| {
        let mut command = std::process::Command::new(&psql);
        command.env("PGPASSWORD", admin.trim()).args([
            "-X",
            "-w",
            "-A",
            "-t",
            "-v",
            "ON_ERROR_STOP=1",
            "-h",
            "127.0.0.1",
            "-p",
            &port.to_string(),
            "-U",
            "stackyard",
            "-d",
            database,
        ]);
        command
    };
    let query = |database: &str, sql: &str| {
        let output = client(database).args(["-c", sql]).output().unwrap();
        assert!(
            output.status.success(),
            "native SQL fixture query failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap().trim().to_owned()
    };
    query("ledger", "CREATE TABLE entries (id int primary key, note text); INSERT INTO entries VALUES (1, 'from application');");
    let backup = engine.dir.join("Ledger backup.dump");
    let backup_path = backup.display().to_string();
    let saved = run_database_transfer(
        &engine,
        DatabaseTransfer::Backup {
            connection_id: "ledger".into(),
            destination: backup_path.clone(),
        },
    )
    .await;
    assert_eq!(saved.0, "succeeded", "{}", saved.1);
    assert!(fs::read(&backup).unwrap().starts_with(b"PGDMP"));
    let archived = fs::read(&backup).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&backup).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    let attempted_overwrite = run_database_transfer(
        &engine,
        DatabaseTransfer::Backup {
            connection_id: "ledger".into(),
            destination: backup_path.clone(),
        },
    )
    .await;
    assert_eq!(attempted_overwrite.0, "failed");
    assert!(attempted_overwrite.1.contains("already exists"));
    assert_eq!(fs::read(&backup).unwrap(), archived);

    let mut lock_holder = client("ledger")
        .env("PGAPPNAME", "stackyard fixture lock")
        .args([
            "-c",
            "BEGIN; LOCK TABLE entries IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(20)",
        ])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while query("postgres", "SELECT count(*) FROM pg_stat_activity WHERE application_name='stackyard fixture lock' AND wait_event='PgSleep'") != "1" {
        assert!(tokio::time::Instant::now() < deadline, "fixture did not hold the lock");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let cancelled_path = engine.dir.join("cancelled.dump");
    let running = start_database_transfer(
        &engine,
        DatabaseTransfer::Backup {
            connection_id: "ledger".into(),
            destination: cancelled_path.display().to_string(),
        },
    )
    .await;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while query(
        "postgres",
        "SELECT count(*) FROM pg_stat_activity WHERE datname='ledger' AND wait_event_type='Lock'",
    ) != "1"
    {
        assert!(
            tokio::time::Instant::now() < deadline,
            "backup did not wait on the lock"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    roundtrip(
        &engine.dir,
        EngineCommand::DepCancel {
            operation_id: running.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        wait_database_transfer(&engine, &running).await.0,
        "cancelled"
    );
    assert!(!cancelled_path.exists());
    assert!(fs::read_dir(&engine.dir).unwrap().all(|entry| {
        !entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".stackyard-backup-")
    }));
    lock_holder.kill().unwrap();
    lock_holder.wait().unwrap();
    query("postgres", "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='stackyard fixture lock'");

    query(
        "ledger",
        "UPDATE entries SET note = 'current data' WHERE id = 1;",
    );
    let restore = |source: &str, name: &str| DatabaseTransfer::Restore {
        connection_id: "ledger".into(),
        source: source.into(),
        new_database: name.into(),
    };
    let wrong = engine.dir.join("wrong.sql");
    fs::write(&wrong, "SELECT 'fixture secret';").unwrap();
    let failed =
        run_database_transfer(&engine, restore(wrong.to_str().unwrap(), "rejected_format")).await;
    assert_eq!(failed.0, "failed");
    assert!(failed.1.contains("PostgreSQL custom archive"));
    assert!(!failed.1.contains("fixture secret"));
    assert_eq!(
        query(
            "postgres",
            "SELECT count(*) FROM pg_database WHERE datname='rejected_format'"
        ),
        "0"
    );
    let current = run_database_transfer(&engine, restore(&backup_path, "ledger")).await;
    assert!(current.1.contains("differs from the current database"));
    let restored = run_database_transfer(&engine, restore(&backup_path, "ledger_recovered")).await;
    assert_eq!(restored.0, "succeeded", "{}", restored.1);
    assert_eq!(
        query("ledger_recovered", "SELECT note FROM entries WHERE id=1"),
        "from application"
    );
    assert_eq!(
        query("ledger", "SELECT note FROM entries WHERE id=1"),
        "current data"
    );
    assert_eq!(
        query(
            "postgres",
            "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'sy_restore_%' AND rolcanlogin"
        ),
        "0"
    );

    query(
        "ledger_recovered",
        "UPDATE entries SET note = 'independent target' WHERE id = 1;",
    );
    let retry = run_database_transfer(&engine, restore(&backup_path, "ledger_recovered")).await;
    assert_eq!(retry.0, "failed");
    assert!(retry.1.contains("name is unused"));
    assert_eq!(
        query("ledger_recovered", "SELECT note FROM entries WHERE id=1"),
        "independent target"
    );
    let bindings = Store::open(&engine.dir)
        .unwrap()
        .list_db_bindings()
        .unwrap();
    assert_eq!(bindings[0].database_name, "ledger");
    assert_eq!(bindings.len(), 1);

    let truncated = engine.dir.join("truncated.dump");
    fs::write(&truncated, b"PGDMP\x01").unwrap();
    let failed = run_database_transfer(
        &engine,
        restore(truncated.to_str().unwrap(), "ledger_failed"),
    )
    .await;
    assert_eq!(failed.0, "failed");
    assert!(failed.1.contains("left unselected"));
    assert_eq!(
        query(
            "ledger_failed",
            "SELECT count(*) FROM pg_tables WHERE schemaname='public'"
        ),
        "0"
    );
    assert_eq!(
        query(
            "postgres",
            "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'sy_restore_%' AND rolcanlogin"
        ),
        "0"
    );

    call(
        &engine.dir,
        EngineCommand::DbStop {
            instance_id: instance.id,
        },
    )
    .await;
    let stopped = run_database_transfer(
        &engine,
        DatabaseTransfer::Backup {
            connection_id: "ledger".into(),
            destination: engine.dir.join("stopped.dump").display().to_string(),
        },
    )
    .await;
    assert_eq!(stopped.0, "failed");
    assert!(stopped.1.contains("before transferring"));
    assert!(!engine.dir.join("stopped.dump").exists());
}

async fn run_database_transfer(
    engine: &Engine,
    transfer: stackyard_core::DatabaseTransfer,
) -> (String, String) {
    let id = start_database_transfer(engine, transfer).await;
    wait_database_transfer(engine, &id).await
}

async fn start_database_transfer(
    engine: &Engine,
    transfer: stackyard_core::DatabaseTransfer,
) -> String {
    let Outcome::Task { id, .. } = roundtrip(
        &engine.dir,
        EngineCommand::StartDatabaseTransfer {
            project_id: "archive".into(),
            transfer,
        },
    )
    .await
    .unwrap() else {
        panic!("expected a database transfer task");
    };
    assert!(matches!(
        roundtrip(&engine.dir, EngineCommand::Status).await.unwrap(),
        Outcome::Status { .. }
    ));
    id
}

async fn wait_database_transfer(engine: &Engine, id: &str) -> (String, String) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
    loop {
        let Outcome::Task { state, message, .. } = roundtrip(
            &engine.dir,
            EngineCommand::DepStatus {
                operation_id: id.into(),
            },
        )
        .await
        .unwrap() else {
            panic!("expected database transfer status");
        };
        if state != "running" {
            return (state, message);
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "database transfer did not settle"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test]
async fn sqlite_transfer_restores_a_separate_unselected_file() {
    use stackyard_core::{sqlite_init, sqlite_read, sqlite_write, DatabaseTransfer};
    let engine = Engine::start();
    engine.ready().await;
    let project = engine.dir.join("archive");
    fs::create_dir_all(project.join("public")).unwrap();
    fs::write(
        project.join("stackyard.toml"),
        "schema = 1\nname = \"archive\"\n[site]\nroot = \"public\"\n",
    )
    .unwrap();
    roundtrip(
        &engine.dir,
        EngineCommand::ImportProject {
            path: project.display().to_string(),
        },
    )
    .await
    .unwrap();
    let database = project.join("live.sqlite");
    sqlite_init(&database).unwrap();
    sqlite_write(&database, 42, "application entry").unwrap();
    call(
        &engine.dir,
        EngineCommand::SqliteSelect {
            project_id: "archive".into(),
            path: "live.sqlite".into(),
        },
    )
    .await;
    let output = engine.dir.join("archive back up.sqlite");
    let result = run_database_transfer(
        &engine,
        DatabaseTransfer::SqliteBackup {
            destination: output.display().to_string(),
        },
    )
    .await;
    assert_eq!(result.0, "succeeded", "{}", result.1);
    sqlite_write(&database, 43, "later entry").unwrap();
    let restored = project.join("separate.sqlite");
    let result = run_database_transfer(
        &engine,
        DatabaseTransfer::SqliteRestore {
            source: output.display().to_string(),
            destination: restored.display().to_string(),
        },
    )
    .await;
    assert_eq!(result.0, "succeeded", "{}", result.1);
    assert_eq!(
        sqlite_read(&restored, 42).unwrap().as_deref(),
        Some("application entry")
    );
    assert!(sqlite_read(&restored, 43).unwrap().is_none());
    let view = call(&engine.dir, EngineCommand::DbList).await;
    assert!(view.sqlite[0].path.ends_with("live.sqlite"));
    let overwrite = run_database_transfer(
        &engine,
        DatabaseTransfer::SqliteRestore {
            source: output.display().to_string(),
            destination: database.display().to_string(),
        },
    )
    .await;
    assert_eq!(overwrite.0, "failed");
    assert!(overwrite.1.contains("already exists"));
    assert_eq!(
        sqlite_read(&database, 43).unwrap().as_deref(),
        Some("later entry")
    );
}

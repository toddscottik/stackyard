//! Interrupted installs and offline project state.
//! The bundled catalog is not downloaded during refresh.

use std::fs;
use std::path::PathBuf;
use std::thread;
use std::time::Duration;

use stackyard_core::{prepare_data_dir, roundtrip, Command, Outcome, Store};

fn temp_dir(label: &str) -> PathBuf {
    prepare_data_dir(&stackyard_core::disposable_dir(label)).expect("temp dir")
}

struct Engine {
    dir: PathBuf,
    thread: Option<thread::JoinHandle<stackyard_core::Result<()>>>,
}

impl Engine {
    fn start(dir: PathBuf) -> Self {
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
            if roundtrip(&self.dir, Command::RefreshUpdates).await.is_ok() {
                return;
            }
            if tokio::time::Instant::now() > deadline {
                panic!("engine did not accept an update request");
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
            let _ = runtime.block_on(roundtrip(&dir, Command::Stop));
        });
        let _ = stopper.join();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[tokio::test]
async fn interrupted_install_is_cleared_and_a_cached_project_stays_listed() {
    let dir = temp_dir("updates-engine");
    let kept = dir.join("packages").join("node").join("24.22.2");
    fs::create_dir_all(&kept).unwrap();
    fs::write(kept.join("node"), b"kept").unwrap();
    let partial = dir.join("incoming").join("node-next");
    fs::create_dir_all(&partial).unwrap();
    fs::write(partial.join("payload"), b"partial").unwrap();
    Store::open(&dir)
        .unwrap()
        .mark_install("node-next", "running", "downloading")
        .unwrap();

    let engine = Engine::start(dir.clone());
    engine.ready().await;
    assert!(!partial.exists(), "partial download remains");
    assert_eq!(fs::read(kept.join("node")).unwrap(), b"kept");

    let project = temp_dir("cached-project");
    fs::write(
        project.join("stackyard.toml"),
        "schema = 1\nname = \"cached\"\n\n[site]\nroot = \"public\"\n",
    )
    .unwrap();
    fs::create_dir_all(project.join("public")).unwrap();
    roundtrip(
        &engine.dir,
        Command::ImportProject {
            path: project.display().to_string(),
        },
    )
    .await
    .expect("import");
    let updates = roundtrip(&engine.dir, Command::RefreshUpdates)
        .await
        .expect("refresh");
    let Outcome::Updates { notices } = updates else {
        panic!("expected updates, got {updates:?}");
    };
    assert!(notices.iter().any(|notice| notice.kind == "app"));
    assert!(notices.iter().any(|notice| notice.kind == "news"));
    assert!(notices
        .iter()
        .any(|notice| notice.kind == "dependency" && notice.detail.contains("deps update")));
    assert!(notices
        .iter()
        .all(|notice| notice.kind != "installable" || !notice.detail.contains("http")));
    let listed = roundtrip(&engine.dir, Command::ListProjects)
        .await
        .expect("projects");
    let Outcome::Projects { projects } = listed else {
        panic!("expected projects, got {listed:?}");
    };
    assert!(projects.iter().any(|project| project.id == "cached"));
}

#[tokio::test]
async fn cleanup_review_refuses_stale_selection_and_only_removes_approved_package() {
    use stackyard_core::cleanup::Selection;
    use stackyard_core::{CacheInstanceRecord, DbInstanceRecord, PackageRecord, ProcessRecord};

    let engine = Engine::start(temp_dir("reviewed-cleanup"));
    engine.ready().await;
    let data = &engine.dir;
    let store = Store::open(data).unwrap();

    let record = |name: &str, version: &str, kind: &str| {
        let path = data
            .join(if kind == "tool" { "tools" } else { "packages" })
            .join(name)
            .join(version);
        fs::create_dir_all(&path).unwrap();
        fs::write(path.join("fixture"), format!("{name} {version}")).unwrap();
        let id = format!("{name}-{version}");
        store
            .insert_package(&PackageRecord {
                id: id.clone(),
                kind: kind.into(),
                name: name.into(),
                version: version.into(),
                target: stackyard_core::current_target().into(),
                source: "managed".into(),
                path: path.display().to_string(),
                launch: path.join("fixture").display().to_string(),
                removable: true,
                digest: None,
            })
            .unwrap();
        (id, path)
    };
    let (remove_id, remove_path) = record("node", "24.1", "runtime");
    let (other_id, other_path) = record("node", "24.2", "runtime");
    let (global_id, global_path) = record("node", "24.3", "runtime");
    let (database_id, database_package) = record("postgres", "16", "server");
    let (cache_id, cache_package) = record("memcached", "1", "server");
    store
        .select_package(stackyard_core::DEFAULT_PROJECT, "node", &global_id)
        .unwrap();
    let db_data = data.join("databases/keep");
    fs::create_dir_all(&db_data).unwrap();
    fs::write(db_data.join("data"), "keep persistent data").unwrap();
    store
        .upsert_db_instance(&DbInstanceRecord {
            id: "database-fixture".into(),
            engine: "postgres".into(),
            port: 15432,
            data_dir: db_data.display().to_string(),
            secret_path: String::new(),
            state: "stopped".into(),
            pid: None,
            identity: None,
            package_id: Some(database_id.clone()),
        })
        .unwrap();
    store
        .upsert_cache_instance(&CacheInstanceRecord {
            id: "cache-fixture".into(),
            package_id: cache_id.clone(),
            port: 11212,
            state: "stopped".into(),
            pid: None,
            identity: None,
            socket_path: String::new(),
            detail: String::new(),
        })
        .unwrap();

    let Outcome::BuildInfo {
        version,
        catalog_revision,
    } = roundtrip(data, Command::BuildInfo).await.unwrap()
    else {
        panic!("expected build information");
    };
    assert!(!version.is_empty());
    assert_eq!(
        catalog_revision,
        stackyard_core::catalog_revision().unwrap()
    );

    let Outcome::CleanupReview { review } = roundtrip(data, Command::PreviewCleanup).await.unwrap()
    else {
        panic!("expected cleanup preview");
    };
    assert_eq!(review.items.len(), 2);
    assert!(remove_path.is_dir() && other_path.is_dir());
    for id in [&global_id, &database_id, &cache_id] {
        assert!(review.protected.iter().any(|protected| &protected.id == id));
    }
    let selection = |id: &str| {
        let item = review.items.iter().find(|item| item.id == id).unwrap();
        Selection {
            id: item.id.clone(),
            revision: item.revision.clone(),
        }
    };
    let cleanup = |ids: &[&str]| Command::ApplyCleanup {
        selected: ids.iter().map(|id| selection(id)).collect(),
    };

    let mut status = ProcessRecord {
        project_id: "starting-fixture".into(),
        service_id: "web".into(),
        state: "running".into(),
        pid: None,
        process_group: None,
        started_at: None,
        identity: None,
        port: None,
        exit_code: None,
        detail: "private output".into(),
    };
    store.upsert_process(&status).unwrap();
    let blocked = roundtrip(data, cleanup(&[&remove_id]))
        .await
        .unwrap_err()
        .to_string();
    assert!(blocked.contains("active project"));
    assert!(remove_path.is_dir());
    status.state = "stopped".into();
    store.upsert_process(&status).unwrap();

    let held = data.join("held-directory");
    fs::rename(&other_path, &held).unwrap();
    fs::create_dir(&other_path).unwrap();
    fs::write(other_path.join("replacement"), "preserve new directory").unwrap();
    assert!(roundtrip(data, cleanup(&[&remove_id, &other_id]))
        .await
        .is_err());
    assert!(
        remove_path.is_dir(),
        "a stale batch applied part of its selection"
    );
    assert!(other_path.join("replacement").is_file());
    let Outcome::CleanupApplied { result } = roundtrip(data, cleanup(&[&remove_id])).await.unwrap()
    else {
        panic!("expected cleanup result");
    };
    assert_eq!(result.removed, [remove_id]);
    assert!(result.failures.is_empty());
    assert!(!remove_path.exists());

    let (missing_id, missing_path) = record("uv", "1", "tool");
    fs::remove_dir_all(&missing_path).unwrap();
    #[cfg(unix)]
    let (linked_id, _linked_path) = {
        let (id, path) = record("uv", "2", "tool");
        fs::remove_dir_all(&path).unwrap();
        std::os::unix::fs::symlink(&db_data, &path).unwrap();
        (id, path)
    };
    let Outcome::CleanupReview { review } = roundtrip(data, Command::PreviewCleanup).await.unwrap()
    else {
        panic!("expected cleanup review");
    };
    #[cfg(unix)]
    assert!(review.protected.iter().any(|row| row.id == linked_id));
    let missing = review
        .items
        .iter()
        .find(|row| row.id == missing_id)
        .unwrap();
    assert!(!missing.present);
    roundtrip(
        data,
        Command::ApplyCleanup {
            selected: vec![Selection {
                id: missing.id.clone(),
                revision: missing.revision.clone(),
            }],
        },
    )
    .await
    .unwrap();
    assert!(store.get_package(&missing_id).unwrap().is_none());

    for path in [
        other_path,
        global_path,
        database_package,
        cache_package,
        held,
        db_data,
    ] {
        assert!(path.is_dir(), "cleanup touched {}", path.display());
    }
}

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use stackyard_core::create::{ComponentChoice, CreateRequest};
use stackyard_core::{roundtrip, Command, Outcome, PackageRecord, Store};

struct Engine {
    root: PathBuf,
    data: PathBuf,
    thread: Option<std::thread::JoinHandle<stackyard_core::Result<()>>>,
}

impl Drop for Engine {
    fn drop(&mut self) {
        let data = self.data.clone();
        let _ = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let _ = runtime.block_on(roundtrip(&data, Command::Stop));
        })
        .join();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[tokio::test]
async fn reviewed_source_and_scope_register_once_over_ipc() {
    let root = stackyard_core::disposable_dir("create-ipc");
    fs::create_dir_all(&root).unwrap();
    let data = stackyard_core::prepare_data_dir(&root.join("engine")).unwrap();
    let parent = root.join("projets générés");
    fs::create_dir(&parent).unwrap();
    let python = std::env::var_os("STACKYARD_TEST_SCOPE_PYTHON").map(PathBuf::from);
    let (role, version, recipe, manager, source) = if python.is_some() {
        ("python", "3.12.16", "flask-app", "pip", "app.py")
    } else {
        eprintln!("Using the Node source fixture. Set STACKYARD_TEST_SCOPE_PYTHON for native venv provisioning.");
        ("node", "24.22.2", "node-http", "npm", "server.js")
    };
    let runtime = python.unwrap_or_else(|| {
        let runtime = root.join("recorded-node");
        fs::write(
            &runtime,
            b"Node source generation does not execute this fixture.",
        )
        .unwrap();
        let npm = root.join("node_modules").join("npm").join("bin");
        fs::create_dir_all(&npm).unwrap();
        fs::write(npm.join("npm-cli.js"), b"// npm source fixture").unwrap();
        runtime
    });
    let store = Store::open(&data).unwrap();
    store
        .insert_package(&PackageRecord {
            id: "recorded-runtime".into(),
            kind: "runtime".into(),
            name: role.into(),
            version: version.into(),
            target: stackyard_core::current_target().into(),
            source: "existing".into(),
            path: root.display().to_string(),
            launch: runtime.display().to_string(),
            digest: None,
            removable: false,
        })
        .unwrap();
    let owned = data.clone();
    let mut engine = Engine {
        root,
        data,
        thread: Some(std::thread::spawn(move || stackyard_engine::serve(&owned))),
    };
    wait_for_engine(&engine.data).await;
    let request = CreateRequest {
        parent: parent.display().to_string(),
        name: "Café Starter".into(),
        recipe: recipe.into(),
        manager: manager.into(),
        runtime: ComponentChoice {
            kind: "installed".into(),
            id: "recorded-runtime".into(),
        },
        tool: None,
    };
    let Outcome::CreatePlan { plan } = roundtrip(&engine.data, Command::PlanCreate { request })
        .await
        .unwrap()
    else {
        panic!("expected a creation plan");
    };
    let target = PathBuf::from(&plan.target);
    let project_id = plan.project_id().to_owned();
    assert!(!target.exists());
    assert_eq!(target.file_name().unwrap(), "Café Starter");
    assert!(store.get_project(&project_id).unwrap().is_none());

    let finished_id = apply(&engine.data, (*plan).clone()).await;
    assert!(target.join(source).is_file());
    let environment = target.join(".venv");
    if role == "python" {
        assert_eq!(plan.virtual_environment.as_deref(), Some(".venv"));
        let executable = stackyard_core::venv_python(&environment);
        assert!(executable.is_file());
        assert!(!engine.data.join("environments").exists());
        assert_eq!(
            stackyard_core::load_manifest(&target).unwrap().scopes[0].environment,
            stackyard_core::EnvironmentOwnership::Project
        );
        fs::write(environment.join("keep.txt"), b"keep on retry").unwrap();
    } else {
        assert!(plan.virtual_environment.is_none());
        assert!(!environment.exists());
    }
    assert_eq!(
        store
            .get_scope_selection(&project_id, "app", role)
            .unwrap()
            .as_deref(),
        Some("recorded-runtime")
    );
    assert!(store.get_selection("default", role).unwrap().is_none());
    let original = fs::read(target.join(source)).unwrap();
    roundtrip(&engine.data, Command::Stop).await.unwrap();
    engine.thread.take().unwrap().join().unwrap().unwrap();

    let owned = engine.data.clone();
    engine.thread = Some(std::thread::spawn(move || stackyard_engine::serve(&owned)));
    wait_for_engine(&engine.data).await;
    let missing = roundtrip(
        &engine.data,
        Command::DepStatus {
            operation_id: finished_id.clone(),
        },
    )
    .await
    .unwrap_err();
    assert!(missing
        .to_string()
        .contains(&format!("task {finished_id} was not found")));
    let Outcome::Project { project } = roundtrip(
        &engine.data,
        Command::ProjectStatus {
            project_id: project_id.clone(),
        },
    )
    .await
    .unwrap() else {
        panic!("expected the registered project after the engine restart");
    };
    assert_eq!(project.id, project_id);
    assert_eq!(project.name, "Café Starter");
    assert_eq!(Path::new(&project.root), target);
    assert_eq!(fs::read(target.join(source)).unwrap(), original);

    apply(&engine.data, (*plan).clone()).await;
    assert_eq!(store.list_projects().unwrap().len(), 1);
    assert_eq!(original, fs::read(target.join(source)).unwrap());
    if role == "python" {
        assert_eq!(
            fs::read(environment.join("keep.txt")).unwrap(),
            b"keep on retry"
        );
    }
    drop(store);
}

async fn wait_for_engine(data: &Path) {
    let deadline = Instant::now() + Duration::from_secs(8);
    while roundtrip(data, Command::Status).await.is_err() {
        assert!(Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
}

async fn apply(data: &Path, plan: stackyard_core::create::CreatePlan) -> String {
    let Outcome::Task { id, .. } = roundtrip(
        data,
        Command::ApplyCreate {
            plan: Box::new(plan),
        },
    )
    .await
    .unwrap() else {
        panic!("expected a creation task");
    };
    let deadline = Instant::now() + Duration::from_secs(100);
    loop {
        let Outcome::Task { state, message, .. } = roundtrip(
            data,
            Command::DepStatus {
                operation_id: id.clone(),
            },
        )
        .await
        .unwrap() else {
            panic!("expected task status");
        };
        if state != "running" {
            assert_eq!(state, "succeeded", "{message}");
            return id;
        }
        assert!(Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

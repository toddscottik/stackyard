use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use std::time::Duration;

use stackyard_core::project_actions::Action as ProjectAction;
use stackyard_core::{default_data_dir, ensure_engine, roundtrip_within, Command, Outcome};
use tauri::{AppHandle, Manager};

use crate::open::{
    accept_site_url, loopback_url, open_target, quit_stops_projects, spawn_detached,
};

async fn engine_dir() -> Result<PathBuf, String> {
    ensure_engine(&default_data_dir())
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn php_status(
    project_id: String,
) -> Result<stackyard_core::php_project::PhpProjectView, String> {
    match call_within(Command::PhpStatus { project_id }, Duration::from_secs(45)).await? {
        Outcome::Php { view } => Ok(*view),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn php_apply_profile(
    project_id: String,
    extensions: Vec<String>,
) -> Result<stackyard_core::php_project::PhpProjectView, String> {
    match call_within(
        Command::PhpApplyProfile {
            project_id,
            extensions,
        },
        Duration::from_secs(120),
    )
    .await?
    {
        Outcome::Php { view } => Ok(*view),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn php_install_extension(
    project_id: String,
    catalog_id: String,
) -> Result<Outcome, String> {
    call_within(
        Command::PhpInstallExtension {
            project_id,
            catalog_id,
        },
        Duration::from_secs(45),
    )
    .await
}

#[tauri::command]
pub async fn memcached_probe(
    address: String,
    port: u16,
) -> Result<stackyard_core::memcached::MemcachedProbe, String> {
    let endpoint = stackyard_core::memcached::MemcachedEndpoint {
        address: address
            .parse()
            .map_err(|_| "Memcached requires a numeric IP address".to_string())?,
        port,
    };
    match call(Command::MemcachedProbe { endpoint }).await? {
        Outcome::Memcached { probe } => Ok(probe),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

async fn call(command: Command) -> Result<Outcome, String> {
    call_within(command, Duration::from_secs(5)).await
}

async fn query(command: Command) -> Result<Outcome, String> {
    roundtrip_within(&default_data_dir(), command, Duration::from_secs(5))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn inspect_config(
    path: String,
) -> Result<stackyard_core::configuration::ConfigInspection, String> {
    match call(Command::InspectConfig { path }).await? {
        Outcome::ConfigInspection { inspection } => Ok(*inspection),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn preview_config(
    draft: stackyard_core::configuration::ConfigDraft,
) -> Result<stackyard_core::configuration::ConfigReview, String> {
    match call(Command::PreviewConfig {
        draft: Box::new(draft),
    })
    .await?
    {
        Outcome::ConfigReview { review } => Ok(*review),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn apply_config(
    draft: stackyard_core::configuration::ConfigDraft,
    fingerprint: String,
) -> Result<ProjectView, String> {
    one_project(
        call(Command::ApplyConfig {
            draft: Box::new(draft),
            fingerprint,
        })
        .await?,
    )
}

#[tauri::command]
pub async fn reload_project(project_id: String) -> Result<ProjectView, String> {
    one_project(call(Command::ReloadProject { project_id }).await?)
}

#[tauri::command]
pub async fn forget_project(project_id: String) -> Result<(), String> {
    match call(Command::ForgetProject { project_id }).await? {
        Outcome::ProjectForgotten { .. } => Ok(()),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub fn list_recipes() -> Vec<stackyard_core::recipes::RecipeInfo> {
    stackyard_core::recipes::recipes()
}

#[tauri::command]
pub async fn plan_create(
    request: stackyard_core::create::CreateRequest,
) -> Result<stackyard_core::create::CreatePlan, String> {
    match query(Command::PlanCreate { request }).await? {
        Outcome::CreatePlan { plan } => Ok(*plan),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn apply_create(
    plan: Box<stackyard_core::create::CreatePlan>,
) -> Result<TaskView, String> {
    task(call(Command::ApplyCreate { plan }).await?)
}

#[tauri::command]
pub async fn record_create_runtime(role: String, path: String) -> Result<String, String> {
    match call_within(
        Command::RecordCreateRuntime { role, path },
        Duration::from_secs(45),
    )
    .await?
    {
        Outcome::Packages { packages } => packages
            .into_iter()
            .next()
            .map(|package| package.id)
            .ok_or_else(|| "No recorded package was returned".to_string()),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

async fn cache_outcome(
    command: Command,
) -> Result<Vec<stackyard_core::CacheInstanceRecord>, String> {
    match call_within(command, Duration::from_secs(30)).await? {
        Outcome::Caches { instances } => Ok(instances),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn caches_status() -> Result<CacheStatusView, String> {
    Ok(CacheStatusView {
        instances: cache_outcome(Command::CacheList).await?,
        managed_available: stackyard_core::memcached::managed_memcached_unavailable(
            stackyard_core::current_target(),
        )
        .is_none(),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStatusView {
    instances: Vec<stackyard_core::CacheInstanceRecord>,
    managed_available: bool,
}

#[tauri::command]
pub async fn cache_create(
    package_id: String,
    port: u16,
) -> Result<Vec<stackyard_core::CacheInstanceRecord>, String> {
    cache_outcome(Command::CacheCreate { package_id, port }).await
}
#[tauri::command]
pub async fn cache_start(
    instance_id: String,
) -> Result<Vec<stackyard_core::CacheInstanceRecord>, String> {
    cache_outcome(Command::CacheStart { instance_id }).await
}
#[tauri::command]
pub async fn cache_stop(
    instance_id: String,
) -> Result<Vec<stackyard_core::CacheInstanceRecord>, String> {
    cache_outcome(Command::CacheStop { instance_id }).await
}
#[tauri::command]
pub async fn cache_forget(
    instance_id: String,
) -> Result<Vec<stackyard_core::CacheInstanceRecord>, String> {
    cache_outcome(Command::CacheForget { instance_id }).await
}

async fn call_within(command: Command, limit: Duration) -> Result<Outcome, String> {
    let dir = engine_dir().await?;
    roundtrip_within(&dir, command, limit)
        .await
        .map_err(|err| err.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusView {
    pid: u32,
    data_dir: String,
    api_version: u32,
    schema_version: u32,
    last_event: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageView {
    id: String,
    kind: String,
    target: String,
    removable: bool,
    source: String,
    version: String,
    path: String,
    launch: String,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogView {
    id: String,
    kind: String,
    name: String,
    version: String,
    target: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceView {
    id: String,
    runtime: String,
    state: String,
    pid: Option<u32>,
    port: Option<u16>,
    detail: String,
    scope_id: String,
    readiness_state: String,
    readiness: Option<stackyard_core::ReadinessSpec>,
    http_status: Option<u16>,
    endpoint: Option<EndpointView>,
    runtime_blocker: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointView {
    protocol: String,
    requested_port: u16,
    resolved_port: Option<u16>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeView {
    id: String,
    directory: String,
    runtime: String,
    manager: String,
    manager_detail: String,
    selections: Vec<SelectionView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionView {
    role: String,
    package_id: String,
    version: String,
    source: String,
    origin: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectView {
    id: String,
    name: String,
    root: String,
    manager: String,
    manager_detail: String,
    selections: Vec<SelectionView>,
    services: Vec<ServiceView>,
    scopes: Vec<ScopeView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationView {
    id: String,
    catalog_id: String,
    state: String,
    bytes: u64,
    total: u64,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskView {
    project_id: Option<String>,
    task_kind: Option<String>,
    scope_id: Option<String>,
    id: String,
    label: String,
    state: String,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogView {
    offset: u64,
    next_offset: u64,
    text: String,
}

fn show_path(value: impl AsRef<str>) -> String {
    stackyard_core::plain_path(PathBuf::from(value.as_ref()))
        .display()
        .to_string()
}

fn project_view(project: stackyard_core::ProjectView) -> ProjectView {
    ProjectView {
        id: project.id,
        name: project.name,
        root: show_path(project.root),
        manager: project.manager,
        manager_detail: project.manager_detail,
        selections: project
            .selections
            .into_iter()
            .map(|item| SelectionView {
                role: item.role,
                package_id: item.package_id,
                version: item.version,
                source: item.source,
                origin: item.origin,
            })
            .collect(),
        scopes: project
            .scopes
            .into_iter()
            .map(|s| ScopeView {
                id: s.id,
                directory: s.directory,
                runtime: s.runtime,
                manager: s.manager,
                manager_detail: s.manager_detail,
                selections: s
                    .selections
                    .into_iter()
                    .map(|v| SelectionView {
                        role: v.role,
                        package_id: v.package_id,
                        version: v.version,
                        source: v.source,
                        origin: v.origin,
                    })
                    .collect(),
            })
            .collect(),
        services: project
            .services
            .into_iter()
            .map(|service| ServiceView {
                id: service.id,
                runtime: service.runtime,
                state: service.state,
                pid: service.pid,
                port: service.port,
                detail: service.detail,
                scope_id: service.scope_id,
                readiness_state: service.readiness_state,
                readiness: service.readiness,
                http_status: service.http_status,
                runtime_blocker: service.runtime_blocker,
                endpoint: service.endpoint.map(|e| EndpointView {
                    protocol: e.protocol,
                    requested_port: e.requested_port,
                    resolved_port: e.resolved_port,
                }),
            })
            .collect(),
    }
}

fn one_project(outcome: Outcome) -> Result<ProjectView, String> {
    match outcome {
        Outcome::Project { project } => Ok(project_view(project)),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn engine_status() -> Result<StatusView, String> {
    status_view(call(Command::Status).await?)
}

#[tauri::command]
pub async fn probe_engine() -> Result<StatusView, String> {
    status_view(query(Command::Status).await?)
}

fn status_view(outcome: Outcome) -> Result<StatusView, String> {
    match outcome {
        Outcome::Status {
            pid,
            data_dir,
            api_version,
            schema_version,
            last_event,
        } => Ok(StatusView {
            pid,
            data_dir: show_path(data_dir),
            api_version,
            schema_version,
            last_event,
        }),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn engine_setting(key: String) -> Result<Option<String>, String> {
    match query(Command::GetSetting { key }).await? {
        Outcome::Setting { value, .. } => Ok(value),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn put_setting(key: String, value: String) -> Result<(), String> {
    call(Command::PutSetting { key, value }).await.map(|_| ())
}

#[tauri::command]
pub async fn list_packages() -> Result<Vec<PackageView>, String> {
    match query(Command::ListPackages).await? {
        Outcome::Packages { packages } => Ok(packages
            .into_iter()
            .map(|package| PackageView {
                id: package.id,
                kind: package.kind,
                target: package.target,
                removable: package.removable,
                name: package.name,
                source: package.source,
                version: package.version,
                path: show_path(package.path),
                launch: show_path(package.launch),
            })
            .collect()),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn list_catalog() -> Result<Vec<CatalogView>, String> {
    match query(Command::ListCatalog).await? {
        Outcome::Catalog { packages } => Ok(packages
            .into_iter()
            .map(|package| CatalogView {
                id: package.id,
                kind: package.kind,
                name: package.name,
                version: package.version,
                target: package.target,
            })
            .collect()),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn start_install(catalog_id: String) -> Result<OperationView, String> {
    operation(call(Command::StartInstall { catalog_id }).await?)
}

#[tauri::command]
pub async fn install_status(operation_id: String) -> Result<OperationView, String> {
    operation(query(Command::InstallStatus { operation_id }).await?)
}

#[tauri::command]
pub async fn cancel_install(operation_id: String) -> Result<OperationView, String> {
    operation(call(Command::CancelInstall { operation_id }).await?)
}

fn operation(outcome: Outcome) -> Result<OperationView, String> {
    match outcome {
        Outcome::Operation {
            id,
            catalog_id,
            state,
            bytes,
            total,
            message,
        } => Ok(OperationView {
            id,
            catalog_id,
            state,
            bytes,
            total,
            message,
        }),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn use_existing(role: String, path: String) -> Result<String, String> {
    match call_within(
        Command::RecordComponent { role, path },
        Duration::from_secs(45),
    )
    .await?
    {
        Outcome::Packages { packages } => Ok(packages
            .first()
            .map(|package| format!("{} {}", package.version, package.path))
            .unwrap_or_else(|| "recorded".to_string())),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageUseView {
    project_id: String,
    scope_id: Option<String>,
    role: String,
    package_id: String,
}

#[tauri::command]
pub async fn list_package_uses() -> Result<Vec<PackageUseView>, String> {
    match query(Command::ListPackageUses).await? {
        Outcome::PackageUses { uses } => Ok(uses
            .into_iter()
            .map(|item| PackageUseView {
                project_id: item.project_id,
                scope_id: (!item.scope_id.is_empty()).then_some(item.scope_id),
                role: item.role,
                package_id: item.package_id,
            })
            .collect()),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn discover_components() -> Result<Vec<stackyard_core::DiscoveredRuntime>, String> {
    match query(Command::Discover).await? {
        Outcome::Discovered { items } => Ok(items),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn validate_component(role: String, path: String) -> Result<String, String> {
    match call_within(
        Command::ValidateComponent { role, path },
        Duration::from_secs(30),
    )
    .await?
    {
        Outcome::ComponentVersion { version } => Ok(version),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn remove_package(package_id: String) -> Result<(), String> {
    call_within(
        Command::RemovePackage { package_id },
        Duration::from_secs(45),
    )
    .await
    .map(|_| ())
}

#[tauri::command]
pub async fn select_package(project_id: String, package_id: String) -> Result<(), String> {
    call_within(
        Command::SelectPackage {
            project_id,
            package_id,
        },
        Duration::from_secs(45),
    )
    .await
    .map(|_| ())
}

#[tauri::command]
pub async fn list_projects() -> Result<Vec<ProjectView>, String> {
    match query(Command::ListProjects).await? {
        Outcome::Projects { projects } => Ok(projects.into_iter().map(project_view).collect()),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn import_project(path: String) -> Result<ProjectView, String> {
    one_project(call(Command::ImportProject { path }).await?)
}

#[tauri::command]
pub async fn project_status(project_id: String) -> Result<ProjectView, String> {
    one_project(call(Command::ProjectStatus { project_id }).await?)
}

#[tauri::command]
pub async fn start_project(project_id: String) -> Result<ProjectView, String> {
    one_project(call(Command::StartProject { project_id }).await?)
}

#[tauri::command]
pub async fn stop_project(project_id: String) -> Result<ProjectView, String> {
    one_project(call(Command::StopProject { project_id }).await?)
}

#[tauri::command]
pub async fn restart_project(project_id: String) -> Result<ProjectView, String> {
    one_project(call(Command::RestartProject { project_id }).await?)
}

#[tauri::command]
pub async fn cancel_start(project_id: String) -> Result<ProjectView, String> {
    one_project(call(Command::CancelStart { project_id }).await?)
}

#[tauri::command]
pub async fn read_logs(
    project_id: String,
    service_id: String,
    offset: u64,
) -> Result<LogView, String> {
    match call(Command::ReadLogs {
        project_id,
        service_id,
        offset,
    })
    .await?
    {
        Outcome::Logs {
            offset,
            next_offset,
            text,
            ..
        } => Ok(LogView {
            offset,
            next_offset,
            text,
        }),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn dependency_overview(
    project_id: String,
    scope: String,
    scope_id: Option<String>,
) -> Result<stackyard_core::dependency_overview::DependencyOverview, String> {
    match query(Command::DependencyOverview {
        project_id,
        scope,
        scope_id,
    })
    .await?
    {
        Outcome::DependencyOverview { overview } => Ok(overview),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn start_dependency(
    project_id: String,
    action: String,
    package: String,
    scope: String,
) -> Result<TaskView, String> {
    let command = match action.as_str() {
        "install" => Command::DepInstall { project_id, scope },
        "recover" => Command::DepRecover { project_id, scope },
        "add" => Command::DepAdd {
            project_id,
            package,
            scope,
        },
        "remove" => Command::DepRemove {
            project_id,
            package,
            scope,
        },
        "update" => Command::DepUpdate {
            project_id,
            package,
            scope,
        },
        "list" => Command::DepList { project_id, scope },
        other => return Err(format!("unknown dependency action {other:?}")),
    };
    task(call(command).await?)
}

#[tauri::command]
pub async fn task_status(operation_id: String) -> Result<TaskView, String> {
    task(query(Command::DepStatus { operation_id }).await?)
}

#[tauri::command]
pub async fn cancel_task(operation_id: String) -> Result<TaskView, String> {
    task(call(Command::DepCancel { operation_id }).await?)
}

fn task(outcome: Outcome) -> Result<TaskView, String> {
    match outcome {
        Outcome::Task {
            id,
            label,
            state,
            message,
            project_id,
            task_kind,
            scope_id,
        } => Ok(TaskView {
            project_id,
            task_kind,
            scope_id,
            id,
            label,
            state,
            message,
        }),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[derive(Serialize)]
pub struct ActivityView {
    operations: Vec<OperationView>,
    tasks: Vec<TaskView>,
}

#[tauri::command]
pub async fn list_activity() -> Result<ActivityView, String> {
    match query(Command::ListActivity).await? {
        Outcome::Activity { operations, tasks } => Ok(ActivityView {
            operations: operations
                .into_iter()
                .map(operation)
                .collect::<Result<_, _>>()?,
            tasks: tasks.into_iter().map(task).collect::<Result<_, _>>()?,
        }),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowLogView {
    offset: u64,
    next_offset: u64,
    text: String,
    generation: String,
    reset: bool,
}

#[tauri::command]
pub async fn follow_logs(
    project_id: String,
    service_id: String,
    offset: u64,
    generation: Option<String>,
) -> Result<FollowLogView, String> {
    match query(Command::FollowLogs {
        project_id,
        service_id,
        offset,
        generation,
    })
    .await?
    {
        Outcome::FollowLogs {
            offset,
            next_offset,
            text,
            generation,
            reset,
        } => Ok(FollowLogView {
            offset,
            next_offset,
            text,
            generation,
            reset,
        }),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn open_project(
    project_id: String,
    action: String,
    service_id: String,
    scope_id: Option<String>,
) -> Result<(), String> {
    if action == "url" {
        let project = one_project(call(Command::ProjectStatus { project_id }).await?)?;
        let service = project
            .services
            .iter()
            .find(|service| service.id == service_id)
            .ok_or_else(|| format!("service {service_id} was not found"))?;
        if !service
            .endpoint
            .as_ref()
            .is_some_and(|endpoint| endpoint.protocol == "http")
        {
            return Err("this service has no HTTP endpoint".into());
        }
        let url = loopback_url(
            service
                .port
                .ok_or("this service has no loopback port yet")?,
        );
        let program = if cfg!(windows) {
            "explorer"
        } else if cfg!(target_os = "macos") {
            "/usr/bin/open"
        } else {
            "xdg-open"
        };
        return spawn_detached(program, &[url], None);
    }
    let action = match action.as_str() {
        "folder" => ProjectAction::Folder,
        "editor" => ProjectAction::Editor,
        "terminal" | "shell" => ProjectAction::Terminal,
        "log_folder" => ProjectAction::LogFolder,
        _ => return Err(format!("Unknown project action {action:?}.")),
    };
    let Outcome::ProjectAction { target } = call(Command::ResolveProjectAction {
        project_id,
        scope_id,
        action,
    })
    .await?
    else {
        return Err("The engine did not resolve the project action.".into());
    };
    tauri::async_runtime::spawn_blocking(move || open_target(action, target))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteLink {
    project_id: String,
    host: String,
    mode: String,
    upstream: String,
    service_id: String,
    document_root: String,
    declared_port: Option<u16>,
    route_changed: bool,
    http_url: String,
    https_url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontView {
    state: String,
    pid: Option<u32>,
    http_port: u16,
    https_port: u16,
    restart_impact: String,
    ca_path: String,
    resolves_localhost: bool,
    sites: Vec<SiteLink>,
}

fn front_view(outcome: Outcome) -> Result<FrontView, String> {
    match outcome {
        Outcome::Front {
            state,
            pid,
            http_port,
            https_port,
            restart_impact,
            ca_path,
            resolves_localhost,
            sites,
        } => Ok(FrontView {
            state,
            pid,
            http_port,
            https_port,
            restart_impact,
            ca_path: show_path(ca_path),
            resolves_localhost,
            sites: sites
                .into_iter()
                .map(|site| SiteLink {
                    project_id: site.project_id,
                    host: site.host,
                    mode: site.mode,
                    upstream: site.upstream,
                    service_id: site.service_id,
                    document_root: site.document_root,
                    declared_port: site.declared_port,
                    route_changed: site.route_changed,
                    http_url: site.http_url,
                    https_url: site.https_url,
                })
                .collect(),
        }),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn front_status() -> Result<FrontView, String> {
    front_view(query(Command::FrontStatus).await?)
}

#[tauri::command]
pub async fn preview_web_change(
    change: stackyard_core::web_settings::Change,
) -> Result<stackyard_core::web_settings::Review, String> {
    match query(Command::PreviewWebChange { change }).await? {
        Outcome::WebChangeReview { review } => Ok(review),
        _ => Err("The engine did not return a Web settings preview.".into()),
    }
}

#[tauri::command]
pub async fn apply_web_change(
    change: stackyard_core::web_settings::Change,
    revision: String,
) -> Result<FrontView, String> {
    front_view(
        call_within(
            Command::ApplyWebChange { change, revision },
            Duration::from_secs(30),
        )
        .await?,
    )
}

#[tauri::command]
pub async fn publish_project(project_id: String) -> Result<FrontView, String> {
    front_view(
        call_within(
            Command::PublishProject { project_id },
            Duration::from_secs(30),
        )
        .await?,
    )
}

#[tauri::command]
pub async fn inspect_project_site(
    project_id: String,
) -> Result<stackyard_core::configuration::SiteInspection, String> {
    match query(Command::InspectProjectSite { project_id }).await? {
        Outcome::SiteInspection { inspection } => Ok(inspection),
        _ => Err("The engine did not return the project site configuration.".into()),
    }
}

#[tauri::command]
pub async fn save_project_site(
    project_id: String,
    revision: String,
    site: Option<stackyard_core::configuration::ConfigSite>,
) -> Result<stackyard_core::configuration::SiteInspection, String> {
    match call(Command::SaveProjectSite {
        project_id,
        revision,
        site,
    })
    .await?
    {
        Outcome::SiteInspection { inspection } => Ok(inspection),
        _ => Err("The engine did not confirm the site configuration.".into()),
    }
}

#[tauri::command]
pub async fn publish_reviewed_site(
    project_id: String,
    revision: String,
) -> Result<FrontView, String> {
    front_view(
        call_within(
            Command::PublishReviewedSite {
                project_id,
                revision,
            },
            Duration::from_secs(30),
        )
        .await?,
    )
}

#[tauri::command]
pub async fn unpublish_project(project_id: String) -> Result<FrontView, String> {
    front_view(
        call_within(
            Command::UnpublishProject { project_id },
            Duration::from_secs(30),
        )
        .await?,
    )
}

#[tauri::command]
pub async fn restart_front() -> Result<FrontView, String> {
    front_view(call_within(Command::RestartFront, Duration::from_secs(30)).await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbInstanceView {
    id: String,
    engine: String,
    package_id: Option<String>,
    port: i64,
    data_dir: String,
    state: String,
    pid: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbBindingView {
    project_id: String,
    connection_id: String,
    instance_id: String,
    engine: String,
    host: String,
    port: i64,
    database_name: String,
    user_name: String,
    external: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqliteView {
    project_id: String,
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabasesView {
    instances: Vec<DbInstanceView>,
    bindings: Vec<DbBindingView>,
    sqlite: Vec<SqliteView>,
    message: String,
}

fn databases_view(outcome: Outcome) -> Result<DatabasesView, String> {
    match outcome {
        Outcome::Databases { view } => Ok(DatabasesView {
            instances: view
                .instances
                .into_iter()
                .map(|row| DbInstanceView {
                    id: row.id,
                    engine: row.engine,
                    package_id: row.package_id,
                    port: row.port,
                    data_dir: show_path(row.data_dir),
                    state: row.state,
                    pid: row.pid,
                })
                .collect(),
            bindings: view
                .bindings
                .into_iter()
                .map(|row| DbBindingView {
                    project_id: row.project_id,
                    connection_id: row.connection_id,
                    instance_id: row.instance_id,
                    engine: row.engine,
                    host: row.host,
                    port: row.port,
                    database_name: row.database_name,
                    user_name: row.user_name,
                    external: row.external,
                })
                .collect(),
            sqlite: view
                .sqlite
                .into_iter()
                .map(|row| SqliteView {
                    project_id: row.project_id,
                    path: show_path(row.path),
                })
                .collect(),
            message: view.message,
        }),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn databases_status() -> Result<DatabasesView, String> {
    databases_view(query(Command::DbList).await?)
}

#[tauri::command]
pub async fn database_plan_create(
    package_id: String,
    port: u16,
) -> Result<stackyard_core::DbCreatePlan, String> {
    match call(Command::DbPlanCreate { package_id, port }).await? {
        Outcome::DbCreatePlan { plan } => Ok(plan),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn database_create(plan: stackyard_core::DbCreatePlan) -> Result<DatabasesView, String> {
    databases_view(call_within(Command::DbCreatePlanned { plan }, Duration::from_secs(180)).await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredView {
    role: String,
    path: String,
}

#[tauri::command]
pub async fn discover_runtimes() -> Result<Vec<DiscoveredView>, String> {
    match call(Command::Discover).await? {
        Outcome::Discovered { items } => Ok(items
            .into_iter()
            .map(|item| DiscoveredView {
                role: item.role,
                path: show_path(item.path),
            })
            .collect()),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn database_start(instance_id: String) -> Result<DatabasesView, String> {
    databases_view(call_within(Command::DbStart { instance_id }, Duration::from_secs(180)).await?)
}

#[tauri::command]
pub async fn database_stop(instance_id: String) -> Result<DatabasesView, String> {
    databases_view(call_within(Command::DbStop { instance_id }, Duration::from_secs(15)).await?)
}

#[tauri::command]
pub async fn database_add(
    instance_id: String,
    project_id: String,
    name: String,
) -> Result<DatabasesView, String> {
    databases_view(
        call_within(
            Command::DbProvision {
                instance_id,
                project_id,
                name,
            },
            Duration::from_secs(30),
        )
        .await?,
    )
}

#[tauri::command]
pub async fn database_check(
    project_id: String,
    connection_id: Option<String>,
) -> Result<DatabasesView, String> {
    databases_view(
        call_within(
            Command::DbCheck {
                project_id,
                connection_id,
            },
            Duration::from_secs(10),
        )
        .await?,
    )
}

#[tauri::command]
pub async fn start_database_transfer(
    project_id: String,
    transfer: stackyard_core::DatabaseTransfer,
) -> Result<TaskView, String> {
    task(
        call(Command::StartDatabaseTransfer {
            project_id,
            transfer,
        })
        .await?,
    )
}

#[tauri::command]
pub async fn database_credentials(
    project_id: String,
    connection_id: String,
) -> Result<stackyard_core::database_env::DbCredentials, String> {
    match call(Command::DbCredentials {
        project_id,
        connection_id,
    })
    .await?
    {
        Outcome::DbCredentials { credentials } => Ok(credentials),
        _ => Err("The engine did not return database credentials".into()),
    }
}

#[tauri::command]
pub async fn database_copy(
    window: tauri::WebviewWindow,
    project_id: String,
    connection_id: String,
    url: bool,
) -> Result<(), String> {
    let credentials = database_credentials(project_id, connection_id).await?;
    let value = if url {
        credentials.url
    } else {
        credentials.password
    };
    crate::clipboard::write(window, value).await
}

fn database_mapping_rows(
    outcome: Outcome,
) -> Result<Vec<stackyard_core::database_env::DbMapping>, String> {
    match outcome {
        Outcome::DbMappings { mappings } => Ok(mappings),
        _ => Err("The engine did not return database mappings".into()),
    }
}

#[tauri::command]
pub async fn database_mappings(
    project_id: String,
) -> Result<Vec<stackyard_core::database_env::DbMapping>, String> {
    database_mapping_rows(query(Command::DbMappings { project_id }).await?)
}

#[tauri::command]
pub async fn database_preview_dotenv(
    project_id: String,
    service_id: String,
) -> Result<stackyard_core::database_dotenv::DotenvPreview, String> {
    match call(Command::DbPreviewDotenv {
        project_id,
        service_id,
    })
    .await?
    {
        Outcome::DbDotenvPreview { preview } => Ok(preview),
        _ => Err("The engine did not return an .env preview".into()),
    }
}

#[tauri::command]
pub async fn database_apply_dotenv(
    project_id: String,
    service_id: String,
    review_id: String,
) -> Result<usize, String> {
    match call(Command::DbApplyDotenv {
        project_id,
        service_id,
        review_id,
    })
    .await?
    {
        Outcome::DbDotenvApplied { added } => Ok(added),
        _ => Err("The engine did not confirm the .env export".into()),
    }
}

#[tauri::command]
pub async fn database_add_mapping(
    project_id: String,
    mapping: stackyard_core::database_env::DbMapping,
) -> Result<Vec<stackyard_core::database_env::DbMapping>, String> {
    database_mapping_rows(
        call(Command::DbAddMapping {
            project_id,
            mapping,
        })
        .await?,
    )
}

#[tauri::command]
pub async fn database_remove_mapping(
    project_id: String,
    service_id: String,
    variable: String,
) -> Result<Vec<stackyard_core::database_env::DbMapping>, String> {
    database_mapping_rows(
        call(Command::DbRemoveMapping {
            project_id,
            service_id,
            variable,
        })
        .await?,
    )
}

#[tauri::command]
pub async fn database_attach(
    project_id: String,
    engine: String,
    host: String,
    port: u16,
    database: String,
    user: String,
    password: String,
) -> Result<DatabasesView, String> {
    databases_view(
        call(Command::DbAttach {
            project_id,
            engine,
            host,
            port,
            database,
            user,
            password,
        })
        .await?,
    )
}

#[tauri::command]
pub async fn database_detach(
    project_id: String,
    connection_id: String,
) -> Result<DatabasesView, String> {
    databases_view(
        call(Command::DbDetach {
            project_id,
            connection_id,
        })
        .await?,
    )
}

#[tauri::command]
pub async fn sqlite_use(project_id: String, path: String) -> Result<DatabasesView, String> {
    databases_view(call(Command::SqliteSelect { project_id, path }).await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNoticeView {
    kind: String,
    subject: String,
    detail: String,
}

fn update_notices(outcome: Outcome) -> Result<Vec<UpdateNoticeView>, String> {
    match outcome {
        Outcome::Updates { notices } => Ok(notices
            .into_iter()
            .map(|notice| UpdateNoticeView {
                kind: notice.kind,
                subject: notice.subject,
                detail: notice.detail,
            })
            .collect()),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn export_diagnostics() -> Result<String, String> {
    match call(Command::Diagnostics).await? {
        Outcome::Diagnostics { report } => Ok(report),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}

#[tauri::command]
pub async fn list_updates() -> Result<Vec<UpdateNoticeView>, String> {
    update_notices(call(Command::RefreshUpdates).await?)
}

#[tauri::command]
pub async fn preview_cleanup() -> Result<stackyard_core::cleanup::Review, String> {
    match query(Command::PreviewCleanup).await? {
        Outcome::CleanupReview { review } => Ok(review),
        _ => Err("The engine did not return a cleanup preview.".into()),
    }
}

#[tauri::command]
pub async fn apply_cleanup(
    selected: Vec<stackyard_core::cleanup::Selection>,
) -> Result<stackyard_core::cleanup::Applied, String> {
    match call_within(Command::ApplyCleanup { selected }, Duration::from_secs(90)).await? {
        Outcome::CleanupApplied { result } => Ok(result),
        _ => Err("The engine did not confirm cleanup.".into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPaths {
    data_dir: String,
    logs_dir: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SettingsPath {
    Data,
    Logs,
}

async fn settings_data_dir() -> Result<PathBuf, String> {
    match query(Command::Status).await? {
        Outcome::Status { data_dir, .. } => Ok(PathBuf::from(data_dir)),
        _ => Err("The engine did not return its data directory.".into()),
    }
}

#[tauri::command]
pub async fn settings_paths() -> Result<SettingsPaths, String> {
    let data = settings_data_dir().await?;
    Ok(SettingsPaths {
        data_dir: data.display().to_string(),
        logs_dir: data.join("logs").display().to_string(),
    })
}

#[tauri::command]
pub async fn settings_path_action(
    window: tauri::WebviewWindow,
    location: SettingsPath,
    copy: bool,
) -> Result<(), String> {
    let data = settings_data_dir().await?;
    if copy {
        let path = match location {
            SettingsPath::Data => data,
            SettingsPath::Logs => data.join("logs"),
        };
        return crate::clipboard::write(window, path.display().to_string()).await;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = match location {
            SettingsPath::Data => data,
            SettingsPath::Logs => stackyard_core::project_actions::open_logs_directory(&data)
                .map_err(|error| error.to_string())?,
        };
        open_target(
            ProjectAction::Folder,
            stackyard_core::project_actions::Target {
                directory: path,
                editor: None,
                env: Vec::new(),
            },
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsBuildInfo {
    desktop_version: String,
    engine_version: Option<String>,
    catalog_revision: Option<u32>,
    engine_error: Option<String>,
    target: String,
}

#[tauri::command]
pub async fn settings_build_info(app: AppHandle, connected: bool) -> SettingsBuildInfo {
    let mut info = SettingsBuildInfo {
        desktop_version: app.package_info().version.to_string(),
        engine_version: None,
        catalog_revision: None,
        engine_error: None,
        target: stackyard_core::current_target().into(),
    };
    if connected {
        match query(Command::BuildInfo).await {
            Ok(Outcome::BuildInfo {
                version,
                catalog_revision,
            }) => {
                info.engine_version = Some(version);
                info.catalog_revision = Some(catalog_revision);
            }
            Ok(_) => {
                info.engine_error = Some("The engine did not return its build information.".into())
            }
            Err(error) => info.engine_error = Some(error),
        }
    }
    info
}

#[tauri::command]
pub async fn save_diagnostics(
    window: tauri::WebviewWindow,
    report: String,
) -> Result<Option<String>, String> {
    let Some(path) = crate::folder::pick_diagnostics_destination(window).await? else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        stackyard_core::save_diagnostics_report(std::path::Path::new(&path), &report)
            .map_err(|error| error.to_string())?;
        Ok(Some(path))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn open_site(url: String) -> Result<(), String> {
    open_in_browser(accept_site_url(&url)?)
}

#[tauri::command]
pub async fn open_postgres_downloads() -> Result<(), String> {
    open_in_browser("https://postgresapp.com/downloads.html".into())
}

fn open_in_browser(url: String) -> Result<(), String> {
    if cfg!(windows) {
        spawn_detached("explorer", &[url], None)
    } else if cfg!(target_os = "macos") {
        spawn_detached("open", &[url], None)
    } else {
        spawn_detached("xdg-open", &[url], None)
    }
}

pub async fn quit_from_tray(app: &AppHandle) {
    let background = match call(Command::GetSetting {
        key: "background_mode".to_string(),
    })
    .await
    {
        Ok(Outcome::Setting { value, .. }) => value,
        _ => None,
    };
    if quit_stops_projects(background.as_deref()) {
        let _ = call(Command::Stop).await;
    }
    app.exit(0);
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

// Preview deliberately bypasses engine autostart and opens existing state read-only.
#[tauri::command]
pub fn preview_project(
    draft: stackyard_core::preview::PreviewRequest,
) -> Result<stackyard_core::preview::ProjectPreview, String> {
    let store =
        stackyard_core::Store::open_read_only(&default_data_dir()).map_err(|e| e.to_string())?;
    stackyard_core::preview::preview_request(&draft, store.as_ref()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn select_scope_package(
    project_id: String,
    scope_id: String,
    package_id: String,
) -> Result<ProjectView, String> {
    one_project(
        call_within(
            Command::SelectScopePackage {
                project_id,
                scope_id,
                package_id,
            },
            Duration::from_secs(45),
        )
        .await?,
    )
}

#[tauri::command]
pub async fn start_dependency_scoped(
    project_id: String,
    scope_id: String,
    action: String,
    package: String,
) -> Result<TaskView, String> {
    let command = match action.as_str() {
        "install" => Command::DepInstallScoped {
            project_id,
            scope_id,
        },
        "list" => Command::DepListScoped {
            project_id,
            scope_id,
        },
        "recover" => Command::DepRecoverScoped {
            project_id,
            scope_id,
        },
        "add" => Command::DepAddScoped {
            project_id,
            scope_id,
            package,
        },
        "remove" => Command::DepRemoveScoped {
            project_id,
            scope_id,
            package,
        },
        "update" => Command::DepUpdateScoped {
            project_id,
            scope_id,
            package,
        },
        _ => return Err("unknown dependency action".into()),
    };
    task(call(command).await?)
}

#[tauri::command]
pub async fn php_status_scoped(
    project_id: String,
    scope_id: String,
) -> Result<stackyard_core::php_project::PhpProjectView, String> {
    match call_within(
        Command::PhpStatusScoped {
            project_id,
            scope_id,
        },
        Duration::from_secs(45),
    )
    .await?
    {
        Outcome::Php { view } => Ok(*view),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}
#[tauri::command]
pub async fn php_apply_profile_scoped(
    project_id: String,
    scope_id: String,
    extensions: Vec<String>,
) -> Result<stackyard_core::php_project::PhpProjectView, String> {
    match call_within(
        Command::PhpApplyProfileScoped {
            project_id,
            scope_id,
            extensions,
        },
        Duration::from_secs(120),
    )
    .await?
    {
        Outcome::Php { view } => Ok(*view),
        other => Err(format!("unexpected engine reply: {other:?}")),
    }
}
#[tauri::command]
pub async fn php_install_extension_scoped(
    project_id: String,
    scope_id: String,
    catalog_id: String,
) -> Result<OperationView, String> {
    operation(
        call_within(
            Command::PhpInstallExtensionScoped {
                project_id,
                scope_id,
                catalog_id,
            },
            Duration::from_secs(45),
        )
        .await?,
    )
}

#[cfg(test)]
mod contract_tests {
    use super::*;
    #[test]
    fn scope_endpoint_observations_survive_the_desktop_adapter() {
        let project = stackyard_core::ProjectView {
            id: "demo".into(),
            name: "demo".into(),
            root: ".".into(),
            manager: "".into(),
            manager_detail: "multiple scopes".into(),
            selections: vec![],
            scopes: vec![stackyard_core::ScopeView {
                id: "web".into(),
                directory: "web".into(),
                runtime: "node".into(),
                manager: "pnpm".into(),
                manager_detail: "explicit".into(),
                selections: vec![],
            }],
            services: vec![stackyard_core::ServiceView {
                runtime_blocker: None,
                id: "web".into(),
                runtime: "node".into(),
                state: "running".into(),
                pid: Some(20),
                port: Some(3100),
                detail: "ready".into(),
                scope_id: "web".into(),
                readiness_state: "ready".into(),
                readiness: Some(stackyard_core::ReadinessSpec::Http {
                    path: "/".into(),
                    statuses: vec![302],
                    timeout_secs: 15,
                }),
                http_status: Some(302),
                endpoint: Some(stackyard_core::EndpointView {
                    protocol: "http".into(),
                    requested_port: 0,
                    resolved_port: Some(3100),
                }),
            }],
        };
        let value = serde_json::to_value(project_view(project)).unwrap();
        assert_eq!(value["scopes"][0]["id"], "web");
        assert_eq!(value["services"][0]["scopeId"], "web");
        assert_eq!(value["services"][0]["httpStatus"], 302);
        assert_eq!(value["services"][0]["readinessState"], "ready");
        assert_eq!(value["services"][0]["endpoint"]["resolvedPort"], 3100);
        assert_eq!(value["services"][0]["endpoint"]["requestedPort"], 0);
        assert!(value["services"][0].get("scope_id").is_none());
    }
}

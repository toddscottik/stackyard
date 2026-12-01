//! Engine-resolved desktop targets. Interactive tools get the selected runtime
//! and tool paths without service-specific environment variables or credentials.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::create::{is_redirect, open_directory};
use crate::project::scope_runtime;
use crate::scopes::{
    canonical_scope_dir, resolve_scope_tool, scope_profile_key, scope_spec,
    validate_scope_ownership,
};
use crate::{Error, Result, RuntimeRole, Store};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Folder,
    Editor,
    Terminal,
    LogFolder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Target {
    pub directory: PathBuf,
    pub editor: Option<String>,
    pub env: Vec<(String, String)>,
}

// A desktop application started from another project shell can already have
// these variables. Clear them before applying a new scope.
pub const RESET_ENV: &[&str] = &[
    "VIRTUAL_ENV",
    "PYTHONHOME",
    "PYTHONPATH",
    "PHPRC",
    "PHP_INI_SCAN_DIR",
    "PHP_CLI_SERVER_WORKERS",
    "STACKYARD_PROJECT",
    "STACKYARD_SCOPE",
    "STACKYARD_SERVICE",
    "STACKYARD_RUNTIME",
];

pub fn resolve(
    data: &Path,
    store: &Store,
    project_id: &str,
    scope_id: Option<&str>,
    action: Action,
) -> Result<Target> {
    let project = store
        .get_project(project_id)?
        .ok_or_else(|| Error::ProjectNotFound {
            id: project_id.into(),
        })?;
    if action == Action::LogFolder {
        let mut parts = Path::new(&project.id).components();
        if !matches!(parts.next(), Some(Component::Normal(_))) || parts.next().is_some() {
            return Err(invalid("Invalid project log directory."));
        }
        let path = crate::logs::project_log_dir(data, &project.id);
        open_logs_directory(data)?;
        ensure_log_directory(&path)?;
        return Ok(Target {
            directory: path,
            editor: None,
            env: Vec::new(),
        });
    }
    if matches!(action, Action::Editor | Action::Terminal) {
        require_unprivileged()?;
    }

    let root = canonical_scope_dir(Path::new(&project.root), Path::new("."))?;
    let editor = if action == Action::Editor {
        Some(store.get("editor_command")?.unwrap_or_default())
    } else {
        None
    };
    let mut target = Target {
        directory: root.clone(),
        editor,
        env: Vec::new(),
    };
    if action != Action::Folder {
        target
            .env
            .push(("STACKYARD_PROJECT".into(), project.id.clone()));
    }
    let Some(scope_id) = scope_id else {
        // Keep the project root available for static sites and if the manifest
        // needs repair in the editor.
        return Ok(target);
    };

    let manifest = crate::load_manifest(&root)?;
    let scope = scope_spec(&manifest, scope_id)?;
    target.directory = canonical_scope_dir(&root, &scope.directory)?;
    if action == Action::Folder {
        return Ok(target);
    }
    validate_scope_ownership(&root, &manifest)?;
    target
        .env
        .push(("STACKYARD_SCOPE".into(), scope.id.clone()));
    let Some(runtime) = resolve_scope_tool(data, project_id, scope_id, scope.runtime.as_str())?
    else {
        if action == Action::Editor {
            return Ok(target);
        }
        return Err(invalid(format!(
            "Select a {} runtime for scope {scope_id} before opening its terminal.",
            scope.runtime.as_str()
        )));
    };
    let selection = scope_runtime(data, &project, &manifest, scope, &runtime)?;
    target.env.push((
        "STACKYARD_RUNTIME".into(),
        selection.executable.display().to_string(),
    ));
    if let Some(venv) = selection.virtual_env {
        target
            .env
            .push(("VIRTUAL_ENV".into(), venv.display().to_string()));
    }

    let mut bin_paths = Vec::new();
    bin_paths.extend(selection.executable.parent().map(Path::to_path_buf));
    if selection.executable != selection.runtime_path {
        bin_paths.extend(selection.runtime_path.parent().map(Path::to_path_buf));
    }
    let tool = match scope.runtime {
        RuntimeRole::Node => "pnpm",
        RuntimeRole::Python => "uv",
        RuntimeRole::Php => "composer",
    };
    // A legacy mixed project can have valid runtime scopes with no declared
    // dependency manager. Expose its recorded tool without choosing a manager.
    if scope.manager.is_none_or(|manager| manager.as_str() == tool) {
        if let Some(tool) = resolve_scope_tool(data, project_id, scope_id, tool)? {
            bin_paths.extend(Path::new(&tool.launch).parent().map(Path::to_path_buf));
        }
    }
    if scope.runtime == RuntimeRole::Node {
        let owner = canonical_scope_dir(&root, &scope.lockfile_root)?;
        for directory in [&target.directory, &owner] {
            let bin = directory.join("node_modules").join(".bin");
            if bin.is_dir() && !bin_paths.contains(&bin) {
                bin_paths.push(bin);
            }
        }
    }
    if scope.runtime == RuntimeRole::Php {
        let key = scope_profile_key(project_id, scope_id, manifest.schema)?;
        let (_, php_env) =
            crate::php_project::php_launch_config(data, &key, &selection.runtime_path)?;
        for (key, value) in php_env {
            if key == "PATH" {
                bin_paths.extend(std::env::split_paths(&value));
            } else {
                target.env.push((key, value));
            }
        }
    }
    for path in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        if !bin_paths.contains(&path) {
            bin_paths.push(path);
        }
    }
    let path = std::env::join_paths(bin_paths).map_err(|source| {
        invalid(format!(
            "Cannot add the selected scope directory to PATH: {source}"
        ))
    })?;
    let path = path
        .into_string()
        .map_err(|_| invalid("The scope PATH must be valid UTF-8."))?;
    target.env.push(("PATH".into(), path));
    Ok(target)
}

pub fn open_logs_directory(data: &Path) -> Result<PathBuf> {
    let path = data.join("logs");
    ensure_log_directory(&path)?;
    Ok(path)
}

fn ensure_log_directory(path: &Path) -> Result<()> {
    match fs::create_dir(path) {
        Ok(()) => {}
        Err(source) if source.kind() == io::ErrorKind::AlreadyExists => {}
        Err(source) => return Err(Error::io("create project log folder", source)),
    }
    let metadata = path
        .symlink_metadata()
        .map_err(|source| Error::io("inspect project log folder", source))?;
    if !metadata.is_dir() || is_redirect(&metadata) {
        return Err(invalid(
            "The project log path must be an ordinary folder inside Stackyard data.",
        ));
    }
    open_directory(path)?;
    Ok(())
}

pub fn require_unprivileged() -> Result<()> {
    if is_elevated()? {
        return Err(invalid(
            "Restart Stackyard without administrator privileges before running project tools.",
        ));
    }
    Ok(())
}

#[cfg(unix)]
fn is_elevated() -> Result<bool> {
    // These calls return this process's real and effective user IDs.
    Ok(unsafe { libc::geteuid() == 0 || libc::geteuid() != libc::getuid() })
}

#[cfg(windows)]
fn is_elevated() -> Result<bool> {
    use std::ffi::c_void;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcess() -> *mut c_void;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn OpenProcessToken(process: *mut c_void, access: u32, token: *mut *mut c_void) -> i32;
        fn GetTokenInformation(
            token: *mut c_void,
            class: u32,
            value: *mut u32,
            size: u32,
            result_size: *mut u32,
        ) -> i32;
    }
    const TOKEN_QUERY: u32 = 0x0008;
    const TOKEN_ELEVATION: u32 = 20;
    let mut token = std::ptr::null_mut();
    let mut elevation = 0u32;
    let mut size = 0;
    // TokenElevation returns TOKEN_ELEVATION, which contains a single DWORD.
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return Err(Error::io(
                "open project launch token",
                io::Error::last_os_error(),
            ));
        }
        let read = GetTokenInformation(token, TOKEN_ELEVATION, &mut elevation, 4, &mut size);
        let error = io::Error::last_os_error();
        let _ = CloseHandle(token);
        if read == 0 {
            return Err(Error::io("check project launch privileges", error));
        }
    }
    Ok(elevation != 0)
}

fn invalid(detail: impl Into<String>) -> Error {
    Error::InvalidMessage(detail.into())
}

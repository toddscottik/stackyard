use std::path::{Path, PathBuf};
use std::process::Command;

use stackyard_core::project_actions::{Action, Target, RESET_ENV};

pub fn quit_stops_projects(background_mode: Option<&str>) -> bool {
    background_mode != Some("on")
}

pub fn loopback_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/")
}

pub fn accept_site_url(url: &str) -> Result<String, String> {
    let (scheme, rest) = if let Some(rest) = url.strip_prefix("https://") {
        ("https", rest)
    } else if let Some(rest) = url.strip_prefix("http://") {
        ("http", rest)
    } else {
        return Err("a site URL must start with http:// or https://".to_string());
    };
    if rest.contains('@') || rest.contains('?') || rest.contains('#') || rest.contains('\\') {
        return Err("a site URL is only a host and a port".to_string());
    }
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    if !path.is_empty() {
        return Err("a site URL does not include a path".to_string());
    }
    let Some((host, port_text)) = authority.rsplit_once(':') else {
        return Err("a site URL includes its port".to_string());
    };
    let port: u16 = port_text
        .parse()
        .map_err(|_| "a site URL port is invalid".to_string())?;
    if port < 1024 {
        return Err("a site URL uses a high port".to_string());
    }
    let Some((label, suffix)) = host.rsplit_once('.') else {
        return Err("a site host ends in .localhost or .test".to_string());
    };
    let label_ok = !label.is_empty()
        && !label.contains('.')
        && !label.starts_with('-')
        && !label.ends_with('-')
        && label
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !label_ok || (suffix != "localhost" && suffix != "test") {
        return Err("a site host is one label under .localhost or .test".to_string());
    }
    Ok(format!("{scheme}://{host}:{port}/"))
}

pub fn accept_editor(raw: &str) -> Result<String, String> {
    let value = raw.trim();
    let value = if value.is_empty() { "code" } else { value };
    let allowed = value.chars().all(|c| {
        !c.is_control() && !matches!(c, '&' | '|' | ';' | '<' | '>' | '`' | '$' | '\n' | '\r')
    });
    if !allowed || value.len() > 260 {
        return Err("editor must be a program name or path, without shell syntax".to_string());
    }
    Ok(value.to_string())
}

pub fn folder_program(path: &Path) -> (String, Vec<String>) {
    if cfg!(windows) {
        ("explorer".to_string(), vec![path.display().to_string()])
    } else if cfg!(target_os = "macos") {
        (
            "/usr/bin/open".to_string(),
            vec![path.display().to_string()],
        )
    } else {
        ("xdg-open".to_string(), vec![path.display().to_string()])
    }
}

pub fn spawn_detached(program: &str, args: &[String], cwd: Option<&Path>) -> Result<(), String> {
    let mut command = Command::new(program);
    command.args(args);
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }
    spawn_background(command)
}

pub fn apply_target(command: &mut Command, target: &Target) {
    command.current_dir(&target.directory);
    for key in RESET_ENV {
        command.env_remove(key);
    }
    command.envs(target.env.iter().map(|(key, value)| (key, value)));
}

pub fn spawn_background(mut command: Command) -> Result<(), String> {
    let child = command.spawn().map_err(|error| {
        format!(
            "Could not start {}: {error}",
            command.get_program().to_string_lossy()
        )
    })?;
    std::thread::spawn(move || {
        let mut child = child;
        let _ = child.wait();
    });
    Ok(())
}

pub fn open_target(action: Action, target: Target) -> Result<(), String> {
    match action {
        Action::Folder | Action::LogFolder => {
            let (program, args) = folder_program(&target.directory);
            spawn_detached(&program, &args, None)
        }
        Action::Editor | Action::Terminal => {
            stackyard_core::project_actions::require_unprivileged()
                .map_err(|error| error.to_string())?;
            if action == Action::Terminal {
                return crate::terminal::open_terminal(&target);
            }
            let editor = accept_editor(target.editor.as_deref().unwrap_or_default())?;
            let program = editor_program(&editor)?;
            let mut command = Command::new(program);
            command.arg(&target.directory);
            apply_target(&mut command, &target);
            spawn_background(command)
        }
    }
}

fn editor_program(editor: &str) -> Result<PathBuf, String> {
    let path = Path::new(editor);
    if path.is_absolute() && editor_is_executable(path) {
        return Ok(path.to_path_buf());
    }
    if path.components().count() == 1 {
        let system_path = std::env::var_os("PATH").unwrap_or_default();
        for dir in std::env::split_paths(&system_path).filter(|dir| dir.is_absolute()) {
            let candidate = dir.join(path);
            if editor_is_executable(&candidate) {
                return Ok(candidate);
            }
            #[cfg(windows)]
            {
                let candidate = dir.join(format!("{editor}.exe"));
                if editor_is_executable(&candidate) {
                    return Ok(candidate);
                }
                if editor.eq_ignore_ascii_case("code") && dir.join("code.cmd").is_file() {
                    if let Some(code) = dir
                        .parent()
                        .map(|parent| parent.join("Code.exe"))
                        .filter(|path| path.is_file())
                    {
                        return Ok(code);
                    }
                }
            }
        }
    }
    Err(format!(
        "Editor {editor:?} was not found. Set its executable path in Settings → General."
    ))
}

#[cfg(unix)]
fn editor_is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

#[cfg(windows)]
fn editor_is_executable(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        && path.is_file()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quit_keeps_projects_only_when_background_mode_is_on() {
        assert!(quit_stops_projects(None));
        assert!(quit_stops_projects(Some("off")));
        assert!(!quit_stops_projects(Some("on")));
    }

    #[test]
    fn editor_rejects_shell_syntax_and_defaults_to_code() {
        assert_eq!(accept_editor("").expect("default"), "code");
        assert_eq!(accept_editor("  code ").expect("trim"), "code");
        assert!(accept_editor("code & calc").is_err());
        assert!(accept_editor("code\nrm").is_err());
    }

    #[test]
    fn loopback_url_stays_on_localhost() {
        assert_eq!(loopback_url(4312), "http://127.0.0.1:4312/");
    }

    #[test]
    fn site_url_is_a_local_host_and_a_high_port() {
        assert_eq!(
            accept_site_url("https://notes.localhost:18443").expect("url"),
            "https://notes.localhost:18443/"
        );
        assert!(accept_site_url("https://notes.localhost:443").is_err());
        assert!(accept_site_url("https://example.com:18443/").is_err());
        assert!(accept_site_url("https://user@notes.localhost:18443/").is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn editor_receives_a_single_scope_path_and_its_environment() {
        use std::fs;
        use std::os::unix::fs::PermissionsExt;
        use std::time::{Duration, Instant};

        let root = stackyard_core::disposable_dir("editor-action");
        let scope = root.join("scope with spaces & symbols");
        fs::create_dir_all(&scope).unwrap();
        let scope = scope.canonicalize().unwrap();
        let editor = root.join("test editor");
        fs::write(
            &editor,
            "#!/bin/sh\nprintf '%s\\n' \"$#\" \"$1\" \"$PWD\" \"$STACKYARD_SCOPE\" > reply.tmp\n/bin/mv reply.tmp reply\n",
        )
        .unwrap();
        fs::set_permissions(&editor, fs::Permissions::from_mode(0o700)).unwrap();
        open_target(
            Action::Editor,
            Target {
                directory: scope.clone(),
                editor: Some(editor.display().to_string()),
                env: vec![("STACKYARD_SCOPE".into(), "backend".into())],
            },
        )
        .unwrap();
        let reply = scope.join("reply");
        let deadline = Instant::now() + Duration::from_secs(3);
        while !reply.is_file() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(
            fs::read_to_string(reply).unwrap(),
            format!("1\n{}\n{}\nbackend\n", scope.display(), scope.display())
        );
        fs::remove_dir_all(root).unwrap();
    }
}

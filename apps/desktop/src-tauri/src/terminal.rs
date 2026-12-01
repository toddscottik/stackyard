use stackyard_core::project_actions::Target;

#[cfg(target_os = "macos")]
pub fn open_terminal(target: &Target) -> Result<(), String> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    let mut launcher =
        Launcher::prepare(target).map_err(|err| format!("Could not prepare Terminal: {err}"))?;
    let mut child = Command::new("/usr/bin/open")
        .args(["-a", "Terminal"])
        .arg(launcher.script())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| format!("Could not open Terminal: {err}"))?;
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => {
                // Terminal consumes and removes this one-shot launcher.
                launcher.keep = true;
                return Ok(());
            }
            Ok(Some(status)) => {
                return Err(format!(
                    "Terminal could not open the scoped session ({status})."
                ))
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(result.err().map_or_else(
                    || "Terminal did not accept the session within five seconds.".into(),
                    |err| format!("Could not check Terminal: {err}"),
                ));
            }
        }
    }
}

#[cfg(target_os = "macos")]
struct Launcher {
    dir: std::path::PathBuf,
    keep: bool,
}

#[cfg(target_os = "macos")]
impl Launcher {
    fn prepare(target: &Target) -> std::io::Result<Self> {
        use std::fs::{DirBuilder, OpenOptions};
        use std::io::{self, Write};
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};

        let name = stackyard_core::random_secret().map_err(io::Error::other)?;
        let dir = std::env::temp_dir().join(format!("stackyard-terminal-{name}"));
        DirBuilder::new().mode(0o700).create(&dir)?;
        let launcher = Self { dir, keep: false };
        let mut payload = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(launcher.dir.join("environment"))?;
        // Transport the directory, reset keys, and environment pairs as data.
        // An empty record ends the reset list.
        payload.write_all(target.directory.as_os_str().as_bytes())?;
        payload.write_all(&[0])?;
        for key in stackyard_core::project_actions::RESET_ENV {
            payload.write_all(key.as_bytes())?;
            payload.write_all(&[0])?;
        }
        payload.write_all(&[0])?;
        for (key, value) in &target.env {
            payload.write_all(key.as_bytes())?;
            payload.write_all(&[0])?;
            payload.write_all(value.as_bytes())?;
            payload.write_all(&[0])?;
        }
        let mut script = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o700)
            .open(launcher.script())?;
        script.write_all(include_bytes!("terminal.command"))?;
        Ok(launcher)
    }

    fn script(&self) -> std::path::PathBuf {
        self.dir.join("start.command")
    }
}

#[cfg(target_os = "macos")]
impl Drop for Launcher {
    fn drop(&mut self) {
        if !self.keep {
            let _ = std::fs::remove_file(self.script());
            let _ = std::fs::remove_file(self.dir.join("environment"));
            let _ = std::fs::remove_dir(&self.dir);
        }
    }
}

#[cfg(windows)]
pub fn open_terminal(target: &Target) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::process::Command;

    const CREATE_NEW_CONSOLE: u32 = 0x10;
    let system = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .filter(|dir| dir.is_absolute())
        .ok_or("Windows did not provide its system directory.")?;
    let program = system.join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut command = Command::new(program);
    command
        .args(["-NoLogo", "-NoProfile", "-NoExit"])
        .creation_flags(CREATE_NEW_CONSOLE);
    crate::open::apply_target(&mut command, target);
    crate::open::spawn_background(command)
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn open_terminal(target: &Target) -> Result<(), String> {
    use std::path::Path;
    use std::process::Command;

    let mut command = if Path::new("/usr/bin/gnome-terminal").is_file() {
        let mut command = Command::new("/usr/bin/gnome-terminal");
        command
            .arg("--working-directory")
            .arg(&target.directory)
            .arg("--");
        command
    } else {
        let mut command = Command::new("x-terminal-emulator");
        command.arg("-e");
        command
    };
    command.args(["/bin/sh", "-i"]);
    crate::open::apply_target(&mut command, target);
    crate::open::spawn_background(command)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Write;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    #[test]
    fn mac_terminal_handoff_keeps_literal_directory_and_runtime_environment() {
        let temp = stackyard_core::disposable_dir("terminal-test");
        let directory = temp.join("scoped & literal `name`");
        fs::create_dir_all(&directory).unwrap();
        let directory = directory.canonicalize().unwrap();
        let mut target = Target {
            directory: directory.clone(),
            editor: None,
            env: vec![
                ("STACKYARD_PROJECT".into(), "fixture".into()),
                ("STACKYARD_SCOPE".into(), "web".into()),
                ("STACKYARD_RUNTIME".into(), "/bin/zsh".into()),
                ("VIRTUAL_ENV".into(), "literal $HOME & value".into()),
            ],
        };
        let native_node = std::env::var_os("STACKYARD_TEST_SCOPE_NODE").map(PathBuf::from);
        if let Some(node) = native_node.as_ref() {
            target.env[2].1 = node.display().to_string();
            target.env.push((
                "PATH".into(),
                format!("{}:/usr/bin:/bin", node.parent().unwrap().display()),
            ));
        }
        let launcher = Launcher::prepare(&target).unwrap();
        let mut process = Command::new(launcher.script())
            .env("PYTHONHOME", "/ignored")
            .env("STACKYARD_SERVICE", "previous-project")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stdin = process.stdin.take().unwrap();
        stdin
            .write_all(
                br#"print -r -- "cwd=$PWD"
print -r -- "virtual=$VIRTUAL_ENV"
print -r -- "tool=$STACKYARD_RUNTIME"
[[ -z ${PYTHONHOME:-} && -z ${STACKYARD_SERVICE:-} ]] || exit 9
"#,
            )
            .unwrap();
        if native_node.is_some() {
            stdin
                .write_all(b"command -v node\nnode --version\n")
                .unwrap();
        }
        stdin.write_all(b"exit\n").unwrap();
        drop(stdin);
        let output = process.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let text = String::from_utf8(output.stdout).unwrap();
        assert!(text.contains(&format!("cwd={}", directory.display())));
        assert!(text.contains("virtual=literal $HOME & value"));
        assert!(text.contains(&format!("tool={}", target.env[2].1)));
        if let Some(node) = native_node {
            let expected = Command::new(&node).arg("--version").output().unwrap();
            assert!(expected.status.success());
            assert!(text.lines().any(|line| line == node.to_str().unwrap()));
            assert!(text
                .lines()
                .any(|line| line == String::from_utf8_lossy(&expected.stdout).trim()));
        }
        assert!(!launcher.dir.exists());
        fs::remove_dir_all(temp).unwrap();
    }
}

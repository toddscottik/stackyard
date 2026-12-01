//! Pass text to the platform clipboard over stdin, never in the process arguments.

#[cfg(any(windows, target_os = "macos"))]
pub fn write(text: String) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    #[cfg(target_os = "macos")]
    let (mut command, contents) = {
        let mut command = Command::new("/usr/bin/pbcopy");
        command.env("LC_ALL", "en_US.UTF-8");
        (command, text.into_bytes())
    };

    #[cfg(windows)]
    let (mut command, contents) = {
        use std::os::windows::process::CommandExt;
        let root =
            std::env::var_os("SystemRoot").ok_or("Windows system directory is unavailable")?;
        let executable = std::path::PathBuf::from(root)
            .join("System32")
            .join("clip.exe");
        let mut command = Command::new(executable);
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let contents = std::iter::once(0xfeff_u16)
            .chain(text.encode_utf16())
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>();
        (command, contents)
    };

    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Could not open the system clipboard".to_string())?;
    let mut stdin = child.stdin.take().expect("clipboard stdin is piped");
    std::thread::scope(|scope| {
        let write = scope.spawn(move || stdin.write_all(&contents));
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    return if status.success() && write.join().is_ok_and(|result| result.is_ok()) {
                        Ok(())
                    } else {
                        Err("Could not write to the system clipboard".into())
                    };
                }
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(25))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Could not complete the clipboard write".into());
                }
            }
        }
    })
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn write(_text: String) -> Result<(), String> {
    Err("Clipboard integration is unavailable on this platform".into())
}

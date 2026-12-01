use tauri::WebviewWindow;

pub async fn write(window: WebviewWindow, text: String) -> Result<(), String> {
    if text.contains('\0') {
        return Err("The clipboard text contains an unsupported null character".into());
    }
    write_text(window, text).await
}

#[cfg(target_os = "macos")]
async fn write_text(window: WebviewWindow, text: String) -> Result<(), String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let pasteboard = objc2_app_kit::NSPasteboard::generalPasteboard();
            let _ = send.send(write_to_pasteboard(&pasteboard, &text));
        })
        .map_err(|_| "Could not open the system clipboard".to_string())?;
    receive
        .await
        .map_err(|_| "Could not complete the clipboard write".to_string())?
}

#[cfg(target_os = "macos")]
fn write_to_pasteboard(pasteboard: &objc2_app_kit::NSPasteboard, text: &str) -> Result<(), String> {
    use objc2_app_kit::NSPasteboardTypeString;
    use objc2_foundation::NSString;

    let text = NSString::from_str(text);
    pasteboard.clearContents();
    if pasteboard.setString_forType(&text, unsafe { NSPasteboardTypeString }) {
        Ok(())
    } else {
        Err("Could not write to the system clipboard".into())
    }
}

#[cfg(windows)]
async fn write_text(_window: WebviewWindow, text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_windows_clipboard(text))
        .await
        .map_err(|_| "Could not complete the clipboard write".to_string())?
}

#[cfg(windows)]
fn write_windows_clipboard(text: String) -> Result<(), String> {
    use std::io::Write;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    // Pass UTF-16LE text over stdin so clipboard contents stay out of process arguments.
    let root = std::env::var_os("SystemRoot").ok_or("Windows system directory is unavailable")?;
    let executable = std::path::PathBuf::from(root)
        .join("System32")
        .join("clip.exe");
    let mut command = Command::new(executable);
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let contents = std::iter::once(0xfeff_u16)
        .chain(text.encode_utf16())
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>();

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
async fn write_text(_window: WebviewWindow, _text: String) -> Result<(), String> {
    Err("Clipboard integration is unavailable on this platform".into())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn copies_unicode_text_to_a_private_pasteboard() {
        use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};

        let text = "/tmp/Стек/資料 🚀\nsecond line";
        let pasteboard = NSPasteboard::pasteboardWithUniqueName();
        super::write_to_pasteboard(&pasteboard, text).unwrap();
        let copied = pasteboard
            .stringForType(unsafe { NSPasteboardTypeString })
            .map(|value| value.to_string());
        pasteboard.clearContents();
        assert_eq!(copied.as_deref(), Some(text));
    }
}

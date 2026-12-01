use tauri::WebviewWindow;

#[tauri::command]
pub async fn pick_project_parent(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::ProjectParent).await
}

#[tauri::command]
pub async fn pick_component_file(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::Component).await
}

#[tauri::command]
pub async fn pick_sqlite_file(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::Sqlite).await
}

#[derive(Clone, Copy)]
enum Selection {
    ProjectParent,
    Component,
    Sqlite,
}

async fn pick_path(window: WebviewWindow, selection: Selection) -> Result<Option<String>, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let parent = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = send.send(pick(&parent, selection));
        })
        .map_err(|error| error.to_string())?;
    receive.await.map_err(|error| error.to_string())?
}

#[cfg(windows)]
fn pick(window: &WebviewWindow, selection: Selection) -> Result<Option<String>, String> {
    use windows::core::{w, HRESULT};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR,
        FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    };
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // Balance initialization on this same thread.
            unsafe { CoUninitialize() };
        }
    }
    let owner = window.hwnd().map_err(|error| error.to_string())?;
    let result = (|| -> windows::core::Result<Option<String>> {
        // The callback runs on the UI thread, which owns the window and dialog.
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let _apartment = Apartment;
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(
                dialog.GetOptions()?
                    | if matches!(selection, Selection::ProjectParent) {
                        FOS_PICKFOLDERS
                    } else {
                        FOS_FILEMUSTEXIST
                    }
                    | FOS_FORCEFILESYSTEM
                    | FOS_PATHMUSTEXIST
                    | FOS_NOCHANGEDIR,
            )?;
            dialog.SetTitle(match selection {
                Selection::ProjectParent => w!("Choose a parent folder for the project"),
                Selection::Component => w!("Choose an executable or composer.phar"),
                Selection::Sqlite => w!("Choose an existing SQLite file"),
            })?;
            match dialog.Show(Some(owner)) {
                Err(error) if error.code() == HRESULT::from_win32(1223) => return Ok(None),
                result => result?,
            }
            let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let value = path.to_string();
            CoTaskMemFree(Some(path.0.cast()));
            value.map(Some).map_err(Into::into)
        }
    })();
    result.map_err(|error| format!("Path picker: {error}"))
}

#[cfg(target_os = "macos")]
fn pick(_window: &WebviewWindow, selection: Selection) -> Result<Option<String>, String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};

    let main = MainThreadMarker::new().ok_or("Folder picker requires the main thread")?;
    let directory = matches!(selection, Selection::ProjectParent);
    // AppKit owns the panel and returns a retained file URL for the selection.
    let panel = NSOpenPanel::openPanel(main);
    panel.setCanChooseFiles(!directory);
    panel.setCanChooseDirectories(directory);
    panel.setAllowsMultipleSelection(false);
    if panel.runModal() != NSModalResponseOK {
        return Ok(None);
    }
    let path = panel
        .URL()
        .and_then(|url| url.path())
        .ok_or("Folder picker did not return a filesystem path")?;
    Ok(Some(path.to_string()))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn pick(_window: &WebviewWindow, _selection: Selection) -> Result<Option<String>, String> {
    Err("The native path picker is unavailable on this target. Enter an absolute path.".into())
}

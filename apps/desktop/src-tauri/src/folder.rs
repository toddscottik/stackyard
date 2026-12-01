use tauri::WebviewWindow;

#[tauri::command]
pub async fn pick_project_parent(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::ProjectParent).await
}

#[tauri::command]
pub async fn pick_project_folder(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::ProjectFolder).await
}

#[tauri::command]
pub async fn pick_component_file(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::Component).await
}

#[tauri::command]
pub async fn pick_sqlite_file(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::Sqlite).await
}

#[tauri::command]
pub async fn pick_database_backup(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::Backup).await
}

#[tauri::command]
pub async fn pick_hosts_file(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::Hosts).await
}

#[tauri::command]
pub async fn pick_certificate_directory(window: WebviewWindow) -> Result<Option<String>, String> {
    pick_path(window, Selection::CertificateDirectory).await
}

#[tauri::command]
pub async fn save_database_file(
    window: WebviewWindow,
    name: String,
) -> Result<Option<String>, String> {
    pick_path(window, Selection::SaveDatabase(name)).await
}

pub(crate) async fn pick_diagnostics_destination(
    window: WebviewWindow,
) -> Result<Option<String>, String> {
    pick_path(window, Selection::SaveDiagnostics).await
}

enum Selection {
    ProjectParent,
    ProjectFolder,
    Component,
    Sqlite,
    Backup,
    Hosts,
    CertificateDirectory,
    SaveDatabase(String),
    SaveDiagnostics,
}

impl Selection {
    fn save_name(&self) -> Option<&str> {
        match self {
            Self::SaveDatabase(name) => Some(name),
            Self::SaveDiagnostics => Some("stackyard-diagnostics.txt"),
            _ => None,
        }
    }

    #[cfg(any(windows, target_os = "macos"))]
    fn title(&self) -> &'static str {
        match self {
            Self::ProjectFolder => "Choose an existing project folder",
            Self::ProjectParent => "Choose a parent folder for the project",
            Self::Component => "Choose an executable or composer.phar",
            Self::Sqlite => "Choose an existing SQLite file",
            Self::Backup => "Choose a database backup",
            Self::Hosts => "Choose a hosts file copy",
            Self::CertificateDirectory => "Choose a folder for the certificate copy",
            Self::SaveDatabase(_) => "Choose a new database file",
            Self::SaveDiagnostics => "Save diagnostics report",
        }
    }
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
    use windows::core::{Interface, HRESULT, HSTRING, PCWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        FileOpenDialog, FileSaveDialog, IFileDialog, IFileOpenDialog, IFileSaveDialog,
        FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PATHMUSTEXIST,
        FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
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
            let dialog: IFileDialog = if let Some(name) = selection.save_name() {
                let save: IFileSaveDialog =
                    CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
                save.SetFileName(PCWSTR(HSTRING::from(name).as_ptr()))?;
                save.cast()?
            } else {
                let open: IFileOpenDialog =
                    CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
                open.cast()?
            };
            dialog.SetOptions(
                dialog.GetOptions()?
                    | match &selection {
                        Selection::ProjectParent
                        | Selection::ProjectFolder
                        | Selection::CertificateDirectory => FOS_PICKFOLDERS,
                        Selection::SaveDatabase(_) | Selection::SaveDiagnostics => {
                            FOS_PATHMUSTEXIST
                        }
                        _ => FOS_FILEMUSTEXIST,
                    }
                    | FOS_FORCEFILESYSTEM
                    | FOS_PATHMUSTEXIST
                    | FOS_NOCHANGEDIR,
            )?;
            dialog.SetTitle(PCWSTR(HSTRING::from(selection.title()).as_ptr()))?;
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
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel, NSSavePanel};
    use objc2_foundation::NSString;

    let main = MainThreadMarker::new().ok_or("Folder picker requires the main thread")?;
    if let Some(name) = selection.save_name() {
        let panel = NSSavePanel::savePanel(main);
        panel.setTitle(Some(&NSString::from_str(selection.title())));
        panel.setNameFieldStringValue(&NSString::from_str(name));
        if panel.runModal() != NSModalResponseOK {
            return Ok(None);
        }
        let path = panel
            .URL()
            .and_then(|url| url.path())
            .ok_or("Save dialog did not return a filesystem path")?;
        return Ok(Some(path.to_string()));
    }
    let directory = matches!(
        selection,
        Selection::ProjectParent | Selection::ProjectFolder | Selection::CertificateDirectory
    );
    // AppKit owns the panel and returns a retained file URL for the selection.
    let panel = NSOpenPanel::openPanel(main);
    panel.setTitle(Some(&NSString::from_str(selection.title())));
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
fn pick(_window: &WebviewWindow, selection: Selection) -> Result<Option<String>, String> {
    if let Some(name) = selection.save_name() {
        return Err(format!("Enter an absolute path for {name}. The native path picker is unavailable on this target."));
    }
    Err("The native path picker is unavailable on this target. Enter an absolute path.".into())
}

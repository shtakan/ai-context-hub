//! Native WebView2 downloads (ported from ai-desktop-app):
//! ask the user where to save an exported chat with the native Save As dialog
//! (starting in the Downloads folder with the exporter's filename), keep
//! WebView2's own download UI visible, and let the dialog handle overwrite
//! confirmation. Cancelling the dialog cancels the download.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

#[cfg(windows)]
pub fn install(webview: &tauri::Webview<tauri::Wry>, app: &AppHandle) {
    let owner = app.clone();
    let attached = webview.with_webview(move |platform| {
        let result = unsafe {
            (|| -> windows_core::Result<()> {
                use webview2_com::{
                    take_pwstr, DownloadStartingEventHandler,
                    Microsoft::Web::WebView2::Win32::{
                        ICoreWebView2_4, COREWEBVIEW2_PERMISSION_KIND,
                        COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS,
                        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
                    },
                    PermissionRequestedEventHandler,
                };
                use windows::Win32::Foundation::HWND;
                use windows_core::{Interface, HSTRING, PWSTR};

                let core = platform.controller().CoreWebView2()?;
                // Exporting several chats in a row makes the site request the
                // "multiple automatic downloads" permission. Every download
                // already opens a native Save As dialog, so allow it silently
                // instead of showing WebView2's extra permission prompt.
                let mut permission_token = 0;
                core.add_PermissionRequested(
                    &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                        let Some(args) = args else { return Ok(()) };
                        let mut kind = COREWEBVIEW2_PERMISSION_KIND(0);
                        args.PermissionKind(&mut kind)?;
                        if kind == COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS {
                            args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                        }
                        Ok(())
                    })),
                    &mut permission_token,
                )?;
                let downloads = core.cast::<ICoreWebView2_4>()?;
                let mut owner_hwnd = HWND::default();
                let _ = platform.controller().ParentWindow(&mut owner_hwnd);
                let target_app = owner.clone();
                let mut token = 0;
                downloads.add_DownloadStarting(
                    &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                        let Some(args) = args else { return Ok(()) };
                        // Fail closed: never fall back to WebView2's default
                        // location or to overwriting an existing file.
                        args.SetCancel(true)?;
                        let suggested = (|| -> Result<String, String> {
                            let mut path = PWSTR::null();
                            args.ResultFilePath(&mut path).map_err(|e| e.to_string())?;
                            let path = PathBuf::from(take_pwstr(path));
                            let name = path
                                .file_name()
                                .and_then(|name| name.to_str())
                                .filter(|name| !name.trim().is_empty())
                                .unwrap_or("download");
                            Ok(name.to_string())
                        })();
                        let destination = suggested.and_then(|filename| {
                            let directory = target_app
                                .path()
                                .download_dir()
                                .map_err(|e| e.to_string())?;
                            ask_save_path(&filename, &directory, Some(owner_hwnd))
                        });
                        match destination {
                            Ok(Some(path)) => {
                                args.SetResultFilePath(&HSTRING::from(path.as_os_str()))?;
                                // Keep the browser UI; the download is visible
                                // in the same way as in a normal browser.
                                args.SetHandled(false)?;
                                args.SetCancel(false)?;
                            }
                            Ok(None) => {
                                // The user dismissed the Save As dialog.
                                args.SetCancel(true)?;
                            }
                            Err(error) => {
                                args.SetCancel(true)?;
                                eprintln!("[download] could not resolve destination: {error}");
                            }
                        }
                        Ok(())
                    })),
                    &mut token,
                )?;
                Ok(())
            })()
        };
        if let Err(error) = result {
            eprintln!("[download] WebView2 download handler failed: {error}");
        }
    });
    if let Err(error) = attached {
        eprintln!("[download] could not attach to WebView2: {error}");
    }
}

#[cfg(windows)]
fn file_type_filter(extension: &str) -> Option<(&'static str, &'static str)> {
    match extension {
        "txt" => Some(("Text files (*.txt)", "*.txt")),
        "md" => Some(("Markdown files (*.md)", "*.md")),
        "json" => Some(("JSON files (*.json)", "*.json")),
        _ => None,
    }
}

/// Show the native Save As dialog and return the chosen path, or `None` when
/// the user cancels. The dialog starts in `default_dir` with the exporter's
/// filename and handles overwrite confirmation itself.
#[cfg(windows)]
fn ask_save_path(
    suggested_name: &str,
    default_dir: &Path,
    owner: Option<windows::Win32::Foundation::HWND>,
) -> Result<Option<PathBuf>, String> {
    use webview2_com::take_pwstr;
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IBindCtx, CLSCTX_INPROC_SERVER, COINIT,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{
        FileSaveDialog, IFileSaveDialog, IShellItem, SHCreateItemFromParsingName,
        FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST,
        SIGDN_FILESYSPATH,
    };

    const HRESULT_CANCELLED: i32 = 0x8007_04C7u32 as i32;

    let filename = sanitize_filename(suggested_name);
    let hr = unsafe {
        CoInitializeEx(
            None,
            COINIT(COINIT_APARTMENTTHREADED.0 | COINIT_DISABLE_OLE1DDE.0),
        )
    };
    if hr.is_err() && hr != RPC_E_CHANGED_MODE {
        return Err(format!("COM init failed: {hr:?}"));
    }
    let should_uninit = hr.is_ok();

    let result = (|| -> Result<Option<PathBuf>, String> {
        let dialog: IFileSaveDialog =
            unsafe { CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER) }
                .map_err(|e| e.to_string())?;

        let mut options = unsafe { dialog.GetOptions() }.unwrap_or_default();
        options |= FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_OVERWRITEPROMPT | FOS_NOCHANGEDIR;
        unsafe { dialog.SetOptions(options) }.map_err(|e| e.to_string())?;

        let extension = Path::new(&filename)
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase());
        let title = match extension.as_deref() {
            Some("txt" | "md" | "json") => "Save exported chat",
            _ => "Save file",
        };
        unsafe { dialog.SetTitle(&HSTRING::from(title)) }.map_err(|e| e.to_string())?;

        if let Ok(folder) = unsafe {
            SHCreateItemFromParsingName::<_, _, IShellItem>(
                &HSTRING::from(default_dir.as_os_str()),
                None::<&IBindCtx>,
            )
        } {
            let _ = unsafe { dialog.SetDefaultFolder(&folder) };
            let _ = unsafe { dialog.SetFolder(&folder) };
        }

        unsafe { dialog.SetFileName(&HSTRING::from(filename.as_str())) }
            .map_err(|e| e.to_string())?;

        if let Some(extension) = extension.as_deref() {
            if let Some((label, pattern)) = file_type_filter(extension) {
                let name_h = HSTRING::from(label);
                let spec_h = HSTRING::from(pattern);
                let all_name_h = HSTRING::from("All files (*.*)");
                let all_spec_h = HSTRING::from("*.*");
                let filters = [
                    COMDLG_FILTERSPEC {
                        pszName: PCWSTR(name_h.as_ptr()),
                        pszSpec: PCWSTR(spec_h.as_ptr()),
                    },
                    COMDLG_FILTERSPEC {
                        pszName: PCWSTR(all_name_h.as_ptr()),
                        pszSpec: PCWSTR(all_spec_h.as_ptr()),
                    },
                ];
                let _ = unsafe { dialog.SetFileTypes(&filters) };
                let _ = unsafe { dialog.SetFileTypeIndex(1) };
            }
            let _ = unsafe { dialog.SetDefaultExtension(&HSTRING::from(extension)) };
        }

        match unsafe { dialog.Show(owner) } {
            Ok(()) => {}
            Err(error) if error.code().0 == HRESULT_CANCELLED => return Ok(None),
            Err(error) => return Err(error.to_string()),
        }

        let item = unsafe { dialog.GetResult() }.map_err(|e| e.to_string())?;
        let raw = unsafe { item.GetDisplayName(SIGDN_FILESYSPATH) }.map_err(|e| e.to_string())?;
        let path = PathBuf::from(take_pwstr(raw));
        if path.as_os_str().is_empty() {
            return Err("save dialog returned an empty path".to_string());
        }
        Ok(Some(path))
    })();

    if should_uninit {
        unsafe { CoUninitialize() };
    }
    result
}

#[cfg(not(windows))]
pub fn install(_webview: &tauri::Webview<tauri::Wry>, _app: &AppHandle) {}

fn sanitize_filename(name: &str) -> String {
    let mut cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if (c as u32) < 0x20 => '_',
            c => c,
        })
        .collect();
    cleaned = cleaned.trim_matches(['.', ' ']).to_string();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        cleaned = "download".to_string();
    }
    cleaned
}

#[cfg(test)]
mod tests {
    use super::sanitize_filename;

    #[test]
    fn strips_path_and_reserved_characters() {
        assert_eq!(sanitize_filename("a:b?c*.txt"), "a_b_c_.txt");
        assert_eq!(sanitize_filename(".."), "download");
        assert_eq!(sanitize_filename("  report.md  "), "report.md");
    }

    #[cfg(windows)]
    #[test]
    fn known_export_extensions_get_a_file_type_filter() {
        assert!(super::file_type_filter("md").is_some());
        assert!(super::file_type_filter("json").is_some());
        assert!(super::file_type_filter("txt").is_some());
        assert!(super::file_type_filter("bin").is_none());
    }
}

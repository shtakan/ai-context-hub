//! Native WebView2 downloads (ported from ai-desktop-app):
//! send exported chat files to the user's Downloads folder, keep WebView2's
//! own download UI visible, and never overwrite an existing file.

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
                    Microsoft::Web::WebView2::Win32::ICoreWebView2_4,
                };
                use windows_core::{Interface, HSTRING, PWSTR};

                let core = platform.controller().CoreWebView2()?;
                let downloads = core.cast::<ICoreWebView2_4>()?;
                let target_app = owner.clone();
                let mut token = 0;
                downloads.add_DownloadStarting(
                    &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                        let Some(args) = args else { return Ok(()) };
                        // Fail closed: never fall back to WebView2's default
                        // location or to overwriting an existing file.
                        args.SetCancel(true)?;
                        let destination = (|| -> Result<PathBuf, String> {
                            let mut path = PWSTR::null();
                            args.ResultFilePath(&mut path).map_err(|e| e.to_string())?;
                            let suggested = PathBuf::from(take_pwstr(path));
                            let filename = suggested
                                .file_name()
                                .and_then(|name| name.to_str())
                                .filter(|name| !name.trim().is_empty())
                                .unwrap_or("download");
                            let directory = target_app
                                .path()
                                .download_dir()
                                .map_err(|e| e.to_string())?;
                            Ok(unique_path(&directory.join(sanitize_filename(filename))))
                        })();
                        match destination {
                            Ok(path) => {
                                args.SetResultFilePath(&HSTRING::from(path.as_os_str()))?;
                                // Keep the browser UI; the download is visible
                                // in the same way as in a normal browser.
                                args.SetHandled(false)?;
                                args.SetCancel(false)?;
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

fn unique_path(path: &Path) -> PathBuf {
    if !path.exists() {
        return path.to_path_buf();
    }
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("download");
    let extension = path.extension().and_then(|value| value.to_str());
    for index in 1..10_000 {
        let candidate = match extension {
            Some(extension) if !extension.is_empty() => {
                parent.join(format!("{stem} ({index}).{extension}"))
            }
            _ => parent.join(format!("{stem} ({index})")),
        };
        if !candidate.exists() {
            return candidate;
        }
    }
    path.to_path_buf()
}

#[cfg(test)]
mod tests {
    use super::{sanitize_filename, unique_path};
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn strips_path_and_reserved_characters() {
        assert_eq!(sanitize_filename("a:b?c*.txt"), "a_b_c_.txt");
        assert_eq!(sanitize_filename(".."), "download");
        assert_eq!(sanitize_filename("  report.md  "), "report.md");
    }

    #[test]
    fn unique_path_never_overwrites_existing_file() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("ai-context-hub-dl-{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        let first = dir.join("chat.txt");
        fs::write(&first, "x").expect("write first");
        let second = unique_path(&first);
        assert_eq!(
            second.file_name().and_then(|v| v.to_str()),
            Some("chat (1).txt")
        );
        fs::write(&second, "y").expect("write second");
        let third = unique_path(&first);
        assert_eq!(
            third.file_name().and_then(|v| v.to_str()),
            Some("chat (2).txt")
        );
        let _ = fs::remove_dir_all(&dir);
    }
}

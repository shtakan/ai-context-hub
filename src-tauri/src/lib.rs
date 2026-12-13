//! AI Context Hub — spike shell.
//!
//! One WebView2 window, tabs injected into the page, shared badge via a local
//! hub bar. Not a release shell: no updater, no code signing, no capability
//! hardening. The goal is to validate the tab + badge experience.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const APP_NAME: &str = "AI Context Hub";
const PROFILE_DIR: &str = "AI-Context-Hub";
const HOME_URL: &str = "https://chatgpt.com/";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
    (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";
const PAKE_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --disable-blink-features=AutomationControlled";

const HUB_BUNDLE: &str = include_str!("../../ai-context-monitor/pake-bundle.hub.js");

static POPUP_COUNTER: AtomicU32 = AtomicU32::new(0);

fn profile_dir(app: &AppHandle) -> std::io::Result<PathBuf> {
    if let Ok(value) = std::env::var("AI_CM_HUB_PROFILE_DIR") {
        let path = PathBuf::from(value);
        std::fs::create_dir_all(&path)?;
        return Ok(path);
    }
    let path = app
        .path()
        .config_dir()
        .map_err(|error| std::io::Error::other(error.to_string()))?
        .join(PROFILE_DIR);
    std::fs::create_dir_all(&path)?;
    Ok(path)
}

fn nav_allowed(url: &Url) -> bool {
    matches!(
        url.scheme(),
        "https" | "http" | "about" | "data" | "blob"
    )
}

fn create_main_window(app: &AppHandle, visible: bool) -> tauri::Result<WebviewWindow> {
    let profile = profile_dir(app)?;
    let app_for_popup = app.clone();
    let home = std::env::var("AI_CM_HUB_HOME").unwrap_or_else(|_| HOME_URL.to_string());
    let window = WebviewWindowBuilder::new(
        app,
        "hub",
        WebviewUrl::External(home.parse().expect("home URL must parse")),
    )
    .title(APP_NAME)
    .inner_size(1280.0, 860.0)
    .min_inner_size(900.0, 600.0)
    .center()
    .visible(visible)
    .data_directory(profile)
    .user_agent(USER_AGENT)
    .additional_browser_args(PAKE_BROWSER_ARGS)
    .initialization_script(HUB_BUNDLE)
    .on_navigation(nav_allowed)
    .on_new_window(move |url, features| open_popup(&app_for_popup, url, features))
    .build()?;

    let app_for_close = app.clone();
    let _ = window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { .. } = event {
            app_for_close.exit(0);
        }
    });

    let fallback = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(3000));
        let _ = fallback.show();
    });

    Ok(window)
}

fn open_popup(
    app: &AppHandle,
    target: Url,
    features: NewWindowFeatures,
) -> NewWindowResponse<tauri::Wry> {
    let label = format!(
        "popup-{}",
        POPUP_COUNTER.fetch_add(1, Ordering::Relaxed) + 1
    );
    let Ok(profile) = profile_dir(app) else {
        return NewWindowResponse::Deny;
    };
    let title = target.host_str().unwrap_or(APP_NAME);
    let build = WebviewWindowBuilder::new(
        app,
        &label,
        // Let WebView2 load the popup URL itself so window.opener survives
        // sign-in flows.
        WebviewUrl::External("about:blank".parse().expect("about:blank must parse")),
    )
    .title(title)
    .window_features(features)
    .focused(true)
    .data_directory(profile)
    .user_agent(USER_AGENT)
    .additional_browser_args(PAKE_BROWSER_ARGS)
    .on_navigation(nav_allowed)
    .on_document_title_changed(|window, title| {
        if !title.trim().is_empty() {
            let _ = window.set_title(&title);
        }
    })
    .build();

    match build {
        Ok(window) => {
            let _ = window.set_focus();
            NewWindowResponse::Create { window }
        }
        Err(error) => {
            eprintln!("[popup] could not open window: {error}");
            NewWindowResponse::Deny
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let startup_revealed = Arc::new(AtomicBool::new(false));

    tauri::Builder::default()
        .setup(|app| {
            let _ = create_main_window(app.handle(), false)?;
            Ok(())
        })
        .on_page_load(move |webview, payload| {
            if webview.label() != "hub" || !matches!(payload.event(), PageLoadEvent::Finished) {
                return;
            }
            if startup_revealed.swap(true, Ordering::AcqRel) {
                return;
            }
            if let Some(window) = webview.app_handle().get_webview_window("hub") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building AI Context Hub")
        .run(|_app, _event| {});
}

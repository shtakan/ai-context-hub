//! AI Context Hub — spike shell with child webviews.
//!
//! One base window, a local top bar webview and one child webview per AI chat
//! site. Switching tabs only shows/hides webviews, so the SPA state survives.
//! The shared badge is read from each page by the Rust shell; remote pages get
//! no Tauri IPC capability.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, PhysicalSize, Url,
    WebviewBuilder, WebviewUrl, WebviewWindowBuilder, Window, WindowBuilder, WindowEvent,
};

const APP_NAME: &str = "AI Context Hub";
const PROFILE_DIR: &str = "AI-Context-Hub";
const WINDOW_LABEL: &str = "hub";
const BAR_LABEL: &str = "hubbar";
const BAR_HEIGHT: f64 = 48.0;
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
    (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";
const PAKE_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --disable-blink-features=AutomationControlled";

const HUB_BUNDLE: &str = include_str!("../../ai-context-monitor/pake-bundle.hub.js");

/// Read the extension widget text from a content page. The result is a JSON
/// string, so the Rust callback can parse `"42 %"` instead of raw JS output.
const BADGE_SCRIPT: &str = r#"(function () {
  try {
    var host = String(location.hostname || '');
    var path = String(location.pathname || '');
    if ((host.indexOf('chatgpt.com') !== -1 || host.indexOf('chat.openai.com') !== -1) && path === '/') {
      return '';
    }
    var el = document.querySelector('#ai-context-widget .ai-widget-text');
    var text = el ? String(el.textContent || '').trim() : '';
    if (text && text !== '—') return text;
    var state = window.AiCmState || {};
    var pct = typeof state.lastPercentage === 'number' ? state.lastPercentage : null;
    if (pct === null || !isFinite(pct) || pct < 0) return '';
    return (Math.round(pct * 10) / 10) + '%';
  } catch (e) {
    return '';
  }
})()"#;

/// Opt-in diagnostics (`AI_CM_HUB_DIAG=1`): metadata only, no conversation text.
const DIAG_SCRIPT: &str = r#"(function () {
  try {
    var s = window.AiCmState || {};
    var w = document.getElementById('ai-context-widget');
    var t = w && w.querySelector('.ai-widget-text');
    var rect = w && w.getBoundingClientRect ? w.getBoundingClientRect() : null;
    return {
      path: String(location.pathname || ''),
      ready: document.readyState,
      widget: !!w,
      widgetText: t ? String(t.textContent || '').trim() : '',
      widgetW: rect ? Math.round(rect.width) : 0,
      desired: s.widgetDesired === true,
      body: !!document.body,
      adapter: s.currentAdapter && s.currentAdapter.siteName ? s.currentAdapter.siteName : '',
      init: s.isInitialized === true,
      lastPct: typeof s.lastPercentage === 'number' ? s.lastPercentage : null,
      safePct: typeof s.safePct === 'number' ? s.safePct : null,
      baseSeen: s.baseSeen === true,
      baseComplete: s.baseComplete === true,
      baseCount: typeof s.baseCount === 'number' ? s.baseCount : null,
      baseTextLen: typeof s.baseText === 'string' ? s.baseText.length : null,
      suppressed: s.badgeSuppressed === true,
      stale: s.stale === true,
      model: typeof s.detectedModelSlug === 'string' ? s.detectedModelSlug : '',
      msgs: Array.isArray(s.lastDetailMessages) ? s.lastDetailMessages.length : null,
      drawSig: typeof s.lastDrawSig === 'string' ? s.lastDrawSig : '',
      emitSig: typeof s.lastEmitSig === 'string' ? s.lastEmitSig : ''
    };
  } catch (e) {
    return { error: String(e) };
  }
})()"#;

static POPUP_COUNTER: AtomicU32 = AtomicU32::new(0);

struct SiteDef {
    id: &'static str,
    label: &'static str,
    url: &'static str,
    webview: &'static str,
}

const SITES: &[SiteDef] = &[
    SiteDef {
        id: "chatgpt",
        label: "ChatGPT",
        url: "https://chatgpt.com/",
        webview: "site-chatgpt",
    },
    SiteDef {
        id: "claude",
        label: "Claude",
        url: "https://claude.ai/",
        webview: "site-claude",
    },
    SiteDef {
        id: "gemini",
        label: "Gemini",
        url: "https://gemini.google.com/",
        webview: "site-gemini",
    },
    SiteDef {
        id: "deepseek",
        label: "DeepSeek",
        url: "https://chat.deepseek.com/",
        webview: "site-deepseek",
    },
];

#[derive(Default)]
struct SiteState {
    pct: String,
    loaded: bool,
}

struct HubInner {
    active: &'static str,
    sites: HashMap<&'static str, SiteState>,
}

struct HubState {
    inner: Mutex<HubInner>,
    /// Serializes on-demand webview creation.
    creation: Mutex<()>,
}

impl HubState {
    fn new() -> Self {
        let requested = std::env::var("AI_CM_HUB_ACTIVE").ok();
        let active = requested
            .as_deref()
            .and_then(site_by_id)
            .unwrap_or(&SITES[0])
            .id;
        let sites = SITES
            .iter()
            .map(|site| (site.id, SiteState::default()))
            .collect();
        Self {
            inner: Mutex::new(HubInner { active, sites }),
            creation: Mutex::new(()),
        }
    }
}

#[derive(Clone, Serialize)]
struct SiteView {
    id: &'static str,
    label: &'static str,
    pct: String,
    loaded: bool,
    active: bool,
}

#[derive(Clone, Serialize)]
struct HubView {
    active: &'static str,
    sites: Vec<SiteView>,
}

fn site_by_id(id: &str) -> Option<&'static SiteDef> {
    SITES.iter().find(|site| site.id == id)
}

fn hub_view(app: &AppHandle) -> HubView {
    let state = app.state::<HubState>();
    let inner = state.inner.lock().expect("hub state poisoned");
    HubView {
        active: inner.active,
        sites: SITES
            .iter()
            .map(|site| {
                let site_state = inner.sites.get(site.id);
                SiteView {
                    id: site.id,
                    label: site.label,
                    pct: site_state.map(|s| s.pct.clone()).unwrap_or_default(),
                    loaded: site_state.map(|s| s.loaded).unwrap_or(false),
                    active: site.id == inner.active,
                }
            })
            .collect(),
    }
}

fn emit_state(app: &AppHandle) {
    let view = hub_view(app);
    let _ = app.emit_to(EventTarget::webview(BAR_LABEL), "hub-state", view);
}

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

fn site_url(site: &SiteDef) -> String {
    let key = format!("AI_CM_HUB_URL_{}", site.id.to_uppercase());
    std::env::var(key).unwrap_or_else(|_| site.url.to_string())
}

fn nav_allowed(url: &Url) -> bool {
    matches!(url.scheme(), "https" | "http" | "about" | "data" | "blob")
}

fn layout_webviews(window: &Window) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let Ok(physical) = window.inner_size() else {
        return;
    };
    let logical = physical.to_logical::<f64>(scale);
    let width = logical.width.max(1.0);
    let height = logical.height.max(1.0);
    let bar_height = BAR_HEIGHT.min(height);
    let app = window.app_handle();

    if let Some(bar) = app.get_webview(BAR_LABEL) {
        let _ = bar.set_position(LogicalPosition::new(0.0, 0.0));
        let _ = bar.set_size(LogicalSize::new(width, bar_height));
    }

    for site in SITES {
        if let Some(webview) = app.get_webview(site.webview) {
            let _ = webview.set_position(LogicalPosition::new(0.0, bar_height));
            let _ = webview.set_size(LogicalSize::new(width, (height - bar_height).max(1.0)));
        }
    }
}

/// Ask WebView2 to lower the memory target of inactive tabs. Unlike closing a
/// webview this keeps the SPA state (typed drafts, scroll position) intact; the
/// active tab is restored to `Normal` on every switch.
fn set_memory_level(app: &AppHandle, webview_label: &str, low: bool) {
    #[cfg(windows)]
    if let Some(webview) = app.get_webview(webview_label) {
        let _ = webview.with_webview(move |platform| {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;
            unsafe {
                let Ok(core) = platform.controller().CoreWebView2() else {
                    return;
                };
                let Ok(core) = core.cast::<ICoreWebView2_19>() else {
                    return;
                };
                let level = if low {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                };
                let _ = core.SetMemoryUsageTargetLevel(level);
            }
        });
    }
    #[cfg(not(windows))]
    let _ = (app, webview_label, low);
}

fn set_loaded(app: &AppHandle, site_id: &'static str, loaded: bool) {
    let changed = {
        let state = app.state::<HubState>();
        let mut inner = state.inner.lock().expect("hub state poisoned");
        match inner.sites.get_mut(site_id) {
            Some(site) if site.loaded != loaded => {
                site.loaded = loaded;
                true
            }
            _ => false,
        }
    };
    if changed {
        emit_state(app);
    }
}

fn update_pct(app: &AppHandle, site_id: &'static str, pct: String) {
    let changed = {
        let state = app.state::<HubState>();
        let mut inner = state.inner.lock().expect("hub state poisoned");
        match inner.sites.get_mut(site_id) {
            Some(site) if site.pct != pct => {
                site.pct = pct;
                true
            }
            _ => false,
        }
    };
    if changed {
        emit_state(app);
    }
}

fn append_diag(site: &str, value: &str) {
    use std::io::Write;
    let path = std::env::var("AI_CM_HUB_DIAG_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir().join("ai-context-hub-diag.jsonl"));
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(file, "{site}\t{value}");
    }
}

fn spawn_badge_poller(app: AppHandle) {
    let diag = std::env::var("AI_CM_HUB_DIAG").ok().as_deref() == Some("1");
    let last_diag = Arc::new(Mutex::new(HashMap::<&'static str, String>::new()));
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(800));
        for site in SITES {
            let Some(webview) = app.get_webview(site.webview) else {
                continue;
            };
            let app_for_callback = app.clone();
            let site_id = site.id;
            let last_diag = last_diag.clone();
            let script = if diag { DIAG_SCRIPT } else { BADGE_SCRIPT };
            let _ = webview.eval_with_callback(script, move |raw| {
                let parsed = serde_json::from_str::<serde_json::Value>(&raw).ok();
                if diag {
                    if let Some(value) = parsed {
                        let path = value
                            .get("path")
                            .and_then(|item| item.as_str())
                            .unwrap_or_default();
                        let is_chatgpt_home = site_id == "chatgpt" && path == "/";
                        let widget_text = value
                            .get("widgetText")
                            .and_then(|item| item.as_str())
                            .unwrap_or_default();
                        let text = if is_chatgpt_home {
                            String::new()
                        } else if !widget_text.is_empty() && widget_text != "—" {
                            widget_text.to_string()
                        } else {
                            value
                                .get("lastPct")
                                .and_then(|item| item.as_f64())
                                .filter(|pct| *pct >= 0.0 && pct.is_finite())
                                .map(|pct| format!("{:.1}%", pct))
                                .unwrap_or_default()
                        };
                        update_pct(&app_for_callback, site_id, text);
                        let serialized = value.to_string();
                        let changed = {
                            let mut guard = last_diag.lock().expect("diag state poisoned");
                            match guard.get(site_id) {
                                Some(previous) if previous == &serialized => false,
                                _ => {
                                    guard.insert(site_id, serialized.clone());
                                    true
                                }
                            }
                        };
                        if changed {
                            append_diag(site_id, &serialized);
                        }
                    }
                } else {
                    let text = parsed
                        .and_then(|value| value.as_str().map(str::to_owned))
                        .unwrap_or_default();
                    update_pct(&app_for_callback, site_id, text);
                }
            });
        }
    });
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

fn add_site_webview(
    app: &AppHandle,
    window: &Window,
    site: &'static SiteDef,
) -> tauri::Result<tauri::Webview<tauri::Wry>> {
    let profile = profile_dir(app)?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let physical = window.inner_size()?;
    let logical = physical.to_logical::<f64>(scale);
    let width = logical.width.max(1.0);
    let height = logical.height.max(1.0);
    let bar_height = BAR_HEIGHT.min(height);
    let app_for_popup = app.clone();
    let app_for_load = app.clone();
    let site_id = site.id;
    let url: Url = site_url(site).parse().expect("site URL must parse");
    eprintln!("[hub] create webview {}", site.webview);

    let builder = WebviewBuilder::new(site.webview, WebviewUrl::External(url))
        .data_directory(profile)
        .user_agent(USER_AGENT)
        .additional_browser_args(PAKE_BROWSER_ARGS)
        .initialization_script(HUB_BUNDLE)
        .disable_drag_drop_handler()
        .focused(false)
        .on_navigation(nav_allowed)
        .on_new_window(move |url, features| open_popup(&app_for_popup, url, features))
        .on_page_load(move |_webview, payload| match payload.event() {
            PageLoadEvent::Started => set_loaded(&app_for_load, site_id, false),
            PageLoadEvent::Finished => set_loaded(&app_for_load, site_id, true),
        });

    window.add_child(
        builder,
        LogicalPosition::new(0.0, bar_height),
        LogicalSize::new(width, (height - bar_height).max(1.0)),
    )
}

fn create_main_window(app: &AppHandle) -> tauri::Result<Window> {
    let profile = profile_dir(app)?;
    eprintln!("[hub] profile={}", profile.display());
    let window = WindowBuilder::new(app, WINDOW_LABEL)
        .title(APP_NAME)
        .inner_size(1280.0, 860.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .visible(false)
        .build()?;

    let scale = window.scale_factor().unwrap_or(1.0);
    let physical = window
        .inner_size()
        .unwrap_or_else(|_| PhysicalSize::new((1280.0 * scale) as u32, (860.0 * scale) as u32));
    let logical = physical.to_logical::<f64>(scale);
    let width = logical.width.max(1.0);
    let height = logical.height.max(1.0);
    let bar_height = BAR_HEIGHT.min(height);

    let bar = WebviewBuilder::new(BAR_LABEL, WebviewUrl::App("index.html".into()))
        .data_directory(profile.clone())
        .user_agent(USER_AGENT)
        .additional_browser_args(PAKE_BROWSER_ARGS)
        .focused(false);
    window.add_child(
        bar,
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(width, bar_height),
    )?;

    let active = app.state::<HubState>().inner.lock().unwrap().active;
    let active_site = site_by_id(active).unwrap_or(&SITES[0]);
    let _ = window.set_title(&format!("{APP_NAME} — {}", active_site.label));
    add_site_webview(app, &window, active_site)?;

    let window_for_events = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(_) => layout_webviews(&window_for_events),
        WindowEvent::CloseRequested { .. } => {
            window_for_events.app_handle().exit(0);
        }
        _ => {}
    });

    let active_webview = active_site.webview;
    let window_for_show = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(700));
        let _ = window_for_show.show();
        let _ = window_for_show.set_focus();
        if let Some(webview) = window_for_show.app_handle().get_webview(active_webview) {
            let _ = webview.set_focus();
        }
    });

    Ok(window)
}

#[tauri::command]
fn hub_get_state(app: AppHandle) -> HubView {
    hub_view(&app)
}

#[tauri::command]
async fn hub_switch(app: AppHandle, site: String) -> Result<(), String> {
    let Some(def) = site_by_id(&site) else {
        return Err(format!("unknown site: {site}"));
    };

    if app.get_webview(def.webview).is_none() {
        let state = app.state::<HubState>();
        let _creation = state
            .creation
            .lock()
            .map_err(|_| "hub creation lock poisoned".to_string())?;
        if app.get_webview(def.webview).is_none() {
            let window = app
                .get_window(WINDOW_LABEL)
                .ok_or_else(|| "missing hub window".to_string())?;
            add_site_webview(&app, &window, def).map_err(|error| error.to_string())?;
        }
    }

    {
        let state = app.state::<HubState>();
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "hub state poisoned".to_string())?;
        inner.active = def.id;
    }

    for other in SITES {
        if other.id == def.id {
            continue;
        }
        if let Some(webview) = app.get_webview(other.webview) {
            let _ = webview.hide();
            set_memory_level(&app, other.webview, true);
        }
    }
    if let Some(webview) = app.get_webview(def.webview) {
        let _ = webview.show();
        let _ = webview.set_focus();
        set_memory_level(&app, def.webview, false);
    }

    if let Some(window) = app.get_window(WINDOW_LABEL) {
        let _ = window.set_title(&format!("{APP_NAME} — {}", def.label));
    }
    emit_state(&app);
    Ok(())
}

#[tauri::command]
async fn hub_reload(app: AppHandle) -> Result<(), String> {
    let active = {
        let state = app.state::<HubState>();
        let inner = state
            .inner
            .lock()
            .map_err(|_| "hub state poisoned".to_string())?;
        inner.active
    };
    let Some(def) = site_by_id(active) else {
        return Err(format!("unknown active site: {active}"));
    };
    let Some(webview) = app.get_webview(def.webview) else {
        return Err(format!("missing webview: {}", def.webview));
    };
    webview.reload().map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(HubState::new())
        .invoke_handler(tauri::generate_handler![
            hub_get_state,
            hub_switch,
            hub_reload
        ])
        .setup(|app| {
            create_main_window(app.handle())?;
            spawn_badge_poller(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building AI Context Hub")
        .run(|_app, _event| {});
}

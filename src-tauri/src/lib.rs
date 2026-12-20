//! AI Context Hub — spike shell with child webviews.
//!
//! One base window, a local top bar webview and one child webview per AI chat
//! site. Switching tabs only shows/hides webviews, so the SPA state survives.
//! The shared badge is read from each page by the Rust shell; remote pages get
//! no Tauri IPC capability.

mod download;

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, PhysicalSize, Url,
    WebviewBuilder, WebviewUrl, WebviewWindowBuilder, Window, WindowBuilder, WindowEvent,
};
use tauri_plugin_updater::{Update, UpdaterExt};

const APP_NAME: &str = "AI Context Hub";
const PROFILE_DIR: &str = "AI-Context-Hub";
const WINDOW_LABEL: &str = "hub";
const BAR_LABEL: &str = "hubbar";
const SETTINGS_LABEL: &str = "hubsettings";
const SETTINGS_FILE: &str = "settings.json";
const BAR_HEIGHT: f64 = 48.0;
const DEFAULT_WARN_PCT: u16 = 50;
const DEFAULT_CRITICAL_PCT: u16 = 80;
const DEFAULT_EXPORT_PCT: u16 = 90;
const EXPORT_FORMATS: &[&str] = &["txt", "md", "json"];
const UPDATE_CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const UPDATE_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);
const UPDATE_PROGRESS_STEP: u64 = 128 * 1024;
const GEMINI_PLANS: &[&str] = &["auto", "free", "ai-plus", "ai-pro", "ultra"];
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
    var state = window.AiCmState || {};
    var data = state.lastWidgetData || null;
    var tokens = data && typeof data.tokenEstimate === 'number' ? data.tokenEstimate : 0;
    var gemini = host.indexOf('gemini.google.com') !== -1;
    if (gemini && tokens > 0 && tokens < 10000) {
      return '…';
    }
    var partial = gemini && tokens >= 10000 && tokens < 30000;
    var el = document.querySelector('#ai-context-widget .ai-widget-text');
    var text = el ? String(el.textContent || '').trim() : '';
    if (text && text !== '—' && !partial) return text;
    var pct = typeof state.lastPercentage === 'number' ? state.lastPercentage : null;
    if (pct === null || !isFinite(pct) || pct < 0) return '';
    var value = (Math.round(pct * 10) / 10) + '%';
    return partial ? '~' + value : value;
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

/// Local hub preferences. Stored as plain JSON in the hub profile; it contains
/// no cookies, chat text or API keys.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct HubSettings {
    version: u32,
    /// Site id -> model catalog key, or "auto".
    models: HashMap<String, String>,
    /// Percent of the model window used as 100%; `None` = the full window.
    limit_pct: Option<u16>,
    /// Green -> yellow boundary.
    warn_pct: u16,
    /// Yellow -> red boundary.
    critical_pct: u16,
    show_widget: bool,
    gemini_plan: String,
    /// Auto-export the current chat once the context percentage reaches `export_pct`.
    export_enabled: bool,
    /// Auto-export threshold, 1..=100.
    export_pct: u16,
    /// Auto-export format: "txt", "md" or "json".
    export_fmt: String,
}

impl Default for HubSettings {
    fn default() -> Self {
        Self {
            version: 1,
            models: SITES
                .iter()
                .map(|site| (site.id.to_string(), "auto".to_string()))
                .collect(),
            limit_pct: None,
            warn_pct: DEFAULT_WARN_PCT,
            critical_pct: DEFAULT_CRITICAL_PCT,
            show_widget: true,
            gemini_plan: "auto".to_string(),
            export_enabled: false,
            export_pct: DEFAULT_EXPORT_PCT,
            export_fmt: "txt".to_string(),
        }
    }
}

struct SettingsState {
    inner: Mutex<HubSettings>,
}

fn model_value_ok(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, ' ' | '.' | '-' | '_'))
}

/// The extension stores three proactive thresholds as `[low, medium, high]`
/// and paints the in-page ring using `low`/`high`. The hub exposes two fields;
/// the middle value is derived and only matters to extension notifications.
fn medium_pct(warn: u16, critical: u16) -> u16 {
    if critical <= warn + 1 {
        return warn;
    }
    ((warn + critical) / 2).clamp(warn + 1, critical - 1)
}

fn normalize_settings(mut settings: HubSettings) -> HubSettings {
    settings.version = 1;
    for site in SITES {
        let value = settings
            .models
            .get(site.id)
            .map(String::as_str)
            .unwrap_or("auto");
        let normalized = if value == "auto" || model_value_ok(value) {
            value.to_string()
        } else {
            "auto".to_string()
        };
        settings.models.insert(site.id.to_string(), normalized);
    }
    settings
        .models
        .retain(|key, _| SITES.iter().any(|site| site.id == key.as_str()));
    settings.limit_pct = settings.limit_pct.filter(|value| (1..=100).contains(value));
    let thresholds_ok = settings.warn_pct >= 1
        && settings.warn_pct <= 99
        && settings.critical_pct >= 2
        && settings.critical_pct <= 100
        && settings.critical_pct > settings.warn_pct
        && settings.critical_pct - settings.warn_pct >= 2;
    if !thresholds_ok {
        settings.warn_pct = DEFAULT_WARN_PCT;
        settings.critical_pct = DEFAULT_CRITICAL_PCT;
    }
    if !GEMINI_PLANS.contains(&settings.gemini_plan.as_str()) {
        settings.gemini_plan = "auto".to_string();
    }
    if !(1..=100).contains(&settings.export_pct) {
        settings.export_pct = DEFAULT_EXPORT_PCT;
    }
    if !EXPORT_FORMATS.contains(&settings.export_fmt.as_str()) {
        settings.export_fmt = "txt".to_string();
    }
    settings
}

fn current_settings(app: &AppHandle) -> HubSettings {
    app.state::<SettingsState>()
        .inner
        .lock()
        .map(|settings| settings.clone())
        .unwrap_or_default()
}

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
#[serde(rename_all = "camelCase")]
struct HubView {
    active: &'static str,
    sites: Vec<SiteView>,
    warn_pct: u16,
    critical_pct: u16,
}

fn site_by_id(id: &str) -> Option<&'static SiteDef> {
    SITES.iter().find(|site| site.id == id)
}

fn hub_view(app: &AppHandle) -> HubView {
    let settings = current_settings(app);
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
        warn_pct: settings.warn_pct,
        critical_pct: settings.critical_pct,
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

fn settings_path(app: &AppHandle) -> std::io::Result<PathBuf> {
    Ok(profile_dir(app)?.join(SETTINGS_FILE))
}

fn load_settings(app: &AppHandle) -> HubSettings {
    let Ok(path) = settings_path(app) else {
        return HubSettings::default();
    };
    let Ok(text) = fs::read_to_string(&path) else {
        return HubSettings::default();
    };
    match serde_json::from_str::<HubSettings>(&text) {
        Ok(settings) => normalize_settings(settings),
        Err(error) => {
            eprintln!("[settings] cannot parse {}: {error}", path.display());
            HubSettings::default()
        }
    }
}

fn save_settings(app: &AppHandle, settings: &HubSettings) -> Result<(), String> {
    let path = settings_path(app).map_err(|error| error.to_string())?;
    let dir = path
        .parent()
        .ok_or_else(|| "settings path has no parent".to_string())?;
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let temp = dir.join(format!("{SETTINGS_FILE}.tmp"));
    let text = serde_json::to_string_pretty(settings).map_err(|error| error.to_string())?;
    fs::write(&temp, text).map_err(|error| error.to_string())?;
    fs::rename(&temp, &path).map_err(|error| {
        let _ = fs::remove_file(&temp);
        error.to_string()
    })?;
    Ok(())
}

/// Write the extension's storage keys and notify the in-page listeners. The
/// polyfill uses localStorage per origin, so each site gets its own model.
/// `sync` keys update content.js, `local` keys repaint the widget ring.
fn settings_apply_script(settings: &HubSettings, site_id: &str) -> String {
    let model = settings
        .models
        .get(site_id)
        .cloned()
        .unwrap_or_else(|| "auto".to_string());
    let mut sync_changes = Map::new();
    sync_changes.insert("selectedModel".to_string(), json!(model));
    sync_changes.insert("customLimit".to_string(), json!(settings.limit_pct));
    sync_changes.insert("showWidget".to_string(), json!(settings.show_widget));
    sync_changes.insert(
        "aiCmGeminiPlan".to_string(),
        json!(settings.gemini_plan.clone()),
    );
    sync_changes.insert(
        format!("ai_cm_safe_pct_{site_id}"),
        json!(settings.limit_pct),
    );
    let mut local_changes = Map::new();
    local_changes.insert(
        "aiCmProactiveThresholds".to_string(),
        json!([
            settings.warn_pct,
            medium_pct(settings.warn_pct, settings.critical_pct),
            settings.critical_pct
        ]),
    );
    local_changes.insert("aiCmAutoExport".to_string(), json!(settings.export_enabled));
    local_changes.insert("aiCmAutoExportPct".to_string(), json!(settings.export_pct));
    local_changes.insert(
        "aiCmAutoExportFmt".to_string(),
        json!(settings.export_fmt.clone()),
    );
    let sync = Value::Object(sync_changes).to_string();
    let local = Value::Object(local_changes).to_string();

    let mut script = String::from("(function(){try{");
    script.push_str("var s=");
    script.push_str(&sync);
    script.push_str(";var l=");
    script.push_str(&local);
    script.push_str(
        ";var w=function(v){for(var k in v){var x=v[k];try{localStorage.setItem('ai_cm_'+k,typeof x==='object'?JSON.stringify(x):String(x));}catch(eL){}}};var n=function(v){var c={};for(var k in v){c[k]={newValue:v[k]};}return c;};w(s);w(l);if(typeof window.__aiCmHubNotifyStorage==='function'){window.__aiCmHubNotifyStorage(n(s),'sync');window.__aiCmHubNotifyStorage(n(l),'local');}}catch(e){}})()",
    );
    script
}

fn apply_settings_to_webview(app: &AppHandle, site: &SiteDef, settings: &HubSettings) {
    if let Some(webview) = app.get_webview(site.webview) {
        let _ = webview.eval(settings_apply_script(settings, site.id));
    }
}

fn apply_settings_to_sites(app: &AppHandle, settings: &HubSettings) {
    for site in SITES {
        apply_settings_to_webview(app, site, settings);
    }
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

    let mut bundle = String::new();
    // The WebView2 initialization script runs in every frame, including the
    // srcdoc options iframe. The extension content bundle is top-frame only
    // (same as the browser extension); otherwise content.js adds a second
    // placeholder widget inside the options iframe on Google/other sites.
    bundle.push_str("(function () {\nif (window.top !== window) return;\n");
    bundle.push_str(HUB_BUNDLE);
    bundle.push_str("\n})();\n");
    let builder = WebviewBuilder::new(site.webview, WebviewUrl::External(url))
        .data_directory(profile)
        .user_agent(USER_AGENT)
        .additional_browser_args(PAKE_BROWSER_ARGS)
        .initialization_script(bundle)
        .disable_drag_drop_handler()
        .focused(false)
        .on_navigation(nav_allowed)
        .on_new_window(move |url, features| open_popup(&app_for_popup, url, features))
        .on_page_load(move |webview, payload| match payload.event() {
            PageLoadEvent::Started => set_loaded(&app_for_load, site_id, false),
            PageLoadEvent::Finished => {
                set_loaded(&app_for_load, site_id, true);
                let settings = current_settings(&app_for_load);
                let _ = webview.eval(settings_apply_script(&settings, site_id));
            }
        });

    let webview = window.add_child(
        builder,
        LogicalPosition::new(0.0, bar_height),
        LogicalSize::new(width, (height - bar_height).max(1.0)),
    )?;
    download::install(&webview, app);
    Ok(webview)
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

fn open_settings_window(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SETTINGS_LABEL) {
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let profile = profile_dir(app).map_err(|error| error.to_string())?;
    let window =
        WebviewWindowBuilder::new(app, SETTINGS_LABEL, WebviewUrl::App("settings.html".into()))
            .title(format!("{APP_NAME} — Settings"))
            .inner_size(640.0, 860.0)
            .min_inner_size(560.0, 640.0)
            .center()
            .focused(true)
            .data_directory(profile)
            .user_agent(USER_AGENT)
            .additional_browser_args(PAKE_BROWSER_ARGS)
            .build()
            .map_err(|error| error.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

/// Pending update from the last successful check. `tauri-plugin-updater`
/// performs the network request and signature verification; the hub keeps the
/// checked `Update` so the local bar can download/install after confirmation.
#[derive(Default)]
struct UpdateState {
    pending: Mutex<Option<Update>>,
    installing: AtomicBool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateCheckView {
    current_version: String,
    available: bool,
    version: Option<String>,
    notes: Option<String>,
    published_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInstallView {
    version: String,
    bytes: u64,
    signature_verified: bool,
    installed: bool,
    dry_run: bool,
}

fn is_newer_version(current: &str, candidate: &str) -> Result<bool, String> {
    let current_version = Version::parse(current)
        .map_err(|error| format!("invalid current version '{current}': {error}"))?;
    let candidate_version = Version::parse(candidate)
        .map_err(|error| format!("invalid update version '{candidate}': {error}"))?;
    Ok(candidate_version > current_version)
}

fn progress_percent(downloaded: u64, total: Option<u64>) -> Option<u8> {
    let total = total.filter(|total| *total > 0)?;
    Some((downloaded.saturating_mul(100) / total).min(100) as u8)
}

fn update_progress_payload(downloaded: u64, total: Option<u64>) -> Value {
    json!({
        "downloaded": downloaded,
        "total": total,
        "percent": progress_percent(downloaded, total),
    })
}

fn update_caller_allowed(label: &str) -> bool {
    matches!(label, BAR_LABEL | SETTINGS_LABEL)
}

/// The updater commands are registered in the app invoke handler; in addition
/// to Tauri's capability check, only the local bar/settings webviews may call
/// them. Remote AI pages must never trigger a download or installer.
fn ensure_local_update_caller(webview: &tauri::Webview) -> Result<(), String> {
    let label = webview.label();
    if update_caller_allowed(label) {
        Ok(())
    } else {
        Err(format!(
            "update commands are only available to local hub windows, not '{label}'"
        ))
    }
}

async fn check_for_update(app: &AppHandle) -> Result<UpdateCheckView, String> {
    let current_version = app.package_info().version.to_string();
    let updater = app
        .updater_builder()
        .timeout(UPDATE_CHECK_TIMEOUT)
        .build()
        .map_err(|error| format!("update check failed: {error}"))?;
    let update = updater
        .check()
        .await
        .map_err(|error| format!("update check failed: {error}"))?;
    let state = app.state::<UpdateState>();
    let up_to_date = UpdateCheckView {
        current_version: current_version.clone(),
        available: false,
        version: None,
        notes: None,
        published_at: None,
    };
    let Some(update) = update else {
        *state
            .pending
            .lock()
            .map_err(|_| "update state poisoned".to_string())? = None;
        return Ok(up_to_date);
    };
    if !is_newer_version(&current_version, &update.version)? {
        *state
            .pending
            .lock()
            .map_err(|_| "update state poisoned".to_string())? = None;
        return Ok(up_to_date);
    }
    let published_at = update
        .raw_json
        .get("pub_date")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let view = UpdateCheckView {
        current_version,
        available: true,
        version: Some(update.version.clone()),
        notes: update.body.clone(),
        published_at,
    };
    *state
        .pending
        .lock()
        .map_err(|_| "update state poisoned".to_string())? = Some(update);
    Ok(view)
}

async fn download_and_install_update(
    app: &AppHandle,
    dry_run: bool,
) -> Result<UpdateInstallView, String> {
    let state = app.state::<UpdateState>();
    let mut update = {
        let pending = state
            .pending
            .lock()
            .map_err(|_| "update state poisoned".to_string())?;
        pending
            .clone()
            .ok_or_else(|| "no update available; run the update check first".to_string())?
    };
    if state.installing.swap(true, Ordering::SeqCst) {
        return Err("an update is already being downloaded or installed".to_string());
    }
    update.timeout = Some(UPDATE_DOWNLOAD_TIMEOUT);
    let version = update.version.clone();
    let app_for_progress = app.clone();
    let mut downloaded: u64 = 0;
    let mut last_emitted = 0u64;
    let mut last_emitted_at = Instant::now() - Duration::from_secs(1);
    let result = update
        .download(
            move |chunk_len, total| {
                downloaded = downloaded.saturating_add(chunk_len as u64);
                let now = Instant::now();
                if downloaded.saturating_sub(last_emitted) >= UPDATE_PROGRESS_STEP
                    || now.duration_since(last_emitted_at) >= Duration::from_millis(120)
                {
                    last_emitted = downloaded;
                    last_emitted_at = now;
                    let _ = app_for_progress.emit_to(
                        EventTarget::webview(BAR_LABEL),
                        "hub-update-progress",
                        update_progress_payload(downloaded, total),
                    );
                }
            },
            || {},
        )
        .await
        .map_err(|error| format!("update download failed: {error}"));
    let outcome = match result {
        Ok(bytes) => {
            let byte_count = bytes.len() as u64;
            let _ = app.emit_to(
                EventTarget::webview(BAR_LABEL),
                "hub-update-progress",
                json!({
                    "phase": "installing",
                    "version": version,
                    "downloaded": byte_count,
                    "total": byte_count,
                    "percent": 100,
                }),
            );
            if dry_run {
                Ok(UpdateInstallView {
                    version,
                    bytes: byte_count,
                    signature_verified: true,
                    installed: false,
                    dry_run: true,
                })
            } else {
                // `download` already verified the signature; `install` verifies
                // it again, extracts the NSIS installer and launches it. On
                // Windows `install` exits this process right after launching.
                update
                    .install(&bytes)
                    .map_err(|error| format!("update install failed: {error}"))?;
                Ok(UpdateInstallView {
                    version,
                    bytes: byte_count,
                    signature_verified: true,
                    installed: true,
                    dry_run: false,
                })
            }
        }
        Err(error) => Err(error),
    };
    state.installing.store(false, Ordering::SeqCst);
    if outcome.is_ok() && !dry_run {
        if let Ok(mut pending) = state.pending.lock() {
            *pending = None;
        }
    }
    outcome
}

#[tauri::command]
async fn hub_check_update(
    app: AppHandle,
    webview: tauri::Webview,
) -> Result<UpdateCheckView, String> {
    ensure_local_update_caller(&webview)?;
    let result = check_for_update(&app).await;
    if result.is_err() {
        if let Ok(mut pending) = app.state::<UpdateState>().pending.lock() {
            *pending = None;
        }
    }
    result
}

#[tauri::command]
async fn hub_download_install_update(
    app: AppHandle,
    webview: tauri::Webview,
    dry_run: Option<bool>,
) -> Result<UpdateInstallView, String> {
    ensure_local_update_caller(&webview)?;
    download_and_install_update(&app, dry_run.unwrap_or(false)).await
}

#[tauri::command]
fn hub_get_state(app: AppHandle) -> HubView {
    hub_view(&app)
}

#[tauri::command]
fn hub_get_settings(app: AppHandle) -> HubSettings {
    current_settings(&app)
}

#[tauri::command]
async fn hub_save_settings(app: AppHandle, settings: HubSettings) -> Result<HubSettings, String> {
    let normalized = normalize_settings(settings);
    save_settings(&app, &normalized)?;
    {
        let state = app.state::<SettingsState>();
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "settings state poisoned".to_string())?;
        *inner = normalized.clone();
    }
    apply_settings_to_sites(&app, &normalized);
    emit_state(&app);
    Ok(normalized)
}

#[tauri::command]
async fn hub_open_settings(app: AppHandle) -> Result<(), String> {
    open_settings_window(&app)
}

#[tauri::command]
async fn hub_close_settings(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SETTINGS_LABEL) {
        window.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Open the embedded extension options page (manual export, archive,
/// diagnostics, etc.) inside the active site webview. Only local hub windows
/// may call this command.
#[tauri::command]
async fn hub_open_extension_options(
    app: AppHandle,
    webview: tauri::Webview,
    section: Option<String>,
) -> Result<(), String> {
    if !update_caller_allowed(webview.label()) {
        return Err("not allowed for this webview".to_string());
    }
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
    let Some(site_webview) = app.get_webview(def.webview) else {
        return Err(format!("missing webview: {}", def.webview));
    };
    let section_json = serde_json::to_string(section.as_deref().unwrap_or(""))
        .map_err(|error| error.to_string())?;
    let script = format!(
        "(function(){{try{{if(typeof window.__aiCmOpenOptions==='function'){{window.__aiCmOpenOptions({section_json});return 'ok';}}return 'not-ready';}}catch(e){{return 'error';}}}})()"
    );
    site_webview
        .eval(&script)
        .map_err(|error| error.to_string())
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(HubState::new())
        .manage(UpdateState::default())
        .invoke_handler(tauri::generate_handler![
            hub_get_state,
            hub_switch,
            hub_reload,
            hub_get_settings,
            hub_save_settings,
            hub_open_settings,
            hub_close_settings,
            hub_open_extension_options,
            hub_check_update,
            hub_download_install_update
        ])
        .setup(|app| {
            let settings = load_settings(app.handle());
            app.manage(SettingsState {
                inner: Mutex::new(settings),
            });
            create_main_window(app.handle())?;
            spawn_badge_poller(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building AI Context Hub")
        .run(|_app, _event| {});
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_the_ui() {
        let settings = HubSettings::default();
        assert_eq!(settings.version, 1);
        assert_eq!(settings.models.len(), SITES.len());
        assert_eq!(settings.limit_pct, None);
        assert_eq!(settings.warn_pct, 50);
        assert_eq!(settings.critical_pct, 80);
        assert!(settings.show_widget);
        assert_eq!(settings.gemini_plan, "auto");
        assert!(!settings.export_enabled);
        assert_eq!(settings.export_pct, 90);
        assert_eq!(settings.export_fmt, "txt");
    }

    #[test]
    fn normalize_fills_missing_sites_and_drops_unknown_ones() {
        let mut settings = HubSettings::default();
        settings.models.clear();
        settings
            .models
            .insert("unknown".to_string(), "gpt-6".to_string());
        settings.limit_pct = Some(0);
        settings.warn_pct = 80;
        settings.critical_pct = 70;
        settings.gemini_plan = "weird".to_string();
        settings.export_pct = 0;
        settings.export_fmt = "pdf".to_string();
        let normalized = normalize_settings(settings);
        assert_eq!(normalized.models.len(), SITES.len());
        assert_eq!(
            normalized.models.get("chatgpt").map(String::as_str),
            Some("auto")
        );
        assert!(!normalized.models.contains_key("unknown"));
        assert_eq!(normalized.limit_pct, None);
        assert_eq!((normalized.warn_pct, normalized.critical_pct), (50, 80));
        assert_eq!(normalized.gemini_plan, "auto");
        assert_eq!(normalized.export_pct, 90);
        assert_eq!(normalized.export_fmt, "txt");
    }

    #[test]
    fn normalize_keeps_valid_values() {
        let mut settings = HubSettings::default();
        settings
            .models
            .insert("claude".to_string(), "claude-sonnet-5".to_string());
        settings.limit_pct = Some(90);
        settings.warn_pct = 60;
        settings.critical_pct = 90;
        settings.show_widget = false;
        settings.gemini_plan = "ai-pro".to_string();
        settings.export_enabled = true;
        settings.export_pct = 75;
        settings.export_fmt = "md".to_string();
        let normalized = normalize_settings(settings);
        assert_eq!(
            normalized.models.get("claude").map(String::as_str),
            Some("claude-sonnet-5")
        );
        assert_eq!(normalized.limit_pct, Some(90));
        assert_eq!((normalized.warn_pct, normalized.critical_pct), (60, 90));
        assert!(!normalized.show_widget);
        assert_eq!(normalized.gemini_plan, "ai-pro");
        assert!(normalized.export_enabled);
        assert_eq!(normalized.export_pct, 75);
        assert_eq!(normalized.export_fmt, "md");
    }

    #[test]
    fn rejects_script_injection_in_model_name() {
        let mut settings = HubSettings::default();
        settings
            .models
            .insert("chatgpt".to_string(), "x');alert(1)//".to_string());
        let normalized = normalize_settings(settings);
        assert_eq!(
            normalized.models.get("chatgpt").map(String::as_str),
            Some("auto")
        );
    }

    #[test]
    fn apply_script_targets_extension_keys() {
        let mut settings = HubSettings::default();
        settings
            .models
            .insert("claude".to_string(), "claude-sonnet-5".to_string());
        settings.limit_pct = Some(90);
        settings.warn_pct = 60;
        settings.critical_pct = 90;
        settings.gemini_plan = "ai-plus".to_string();
        settings.export_enabled = true;
        settings.export_pct = 80;
        settings.export_fmt = "json".to_string();
        let script = settings_apply_script(&settings, "claude");
        assert!(script.contains("\"selectedModel\":\"claude-sonnet-5\""));
        assert!(script.contains("\"customLimit\":90"));
        assert!(script.contains("\"ai_cm_safe_pct_claude\":90"));
        assert!(script.contains("\"aiCmGeminiPlan\":\"ai-plus\""));
        assert!(script.contains("\"aiCmProactiveThresholds\":[60,75,90]"));
        assert!(script.contains("\"aiCmAutoExport\":true"));
        assert!(script.contains("\"aiCmAutoExportPct\":80"));
        assert!(script.contains("\"aiCmAutoExportFmt\":\"json\""));
        assert!(script.contains("newValue"));
        assert!(script.contains("__aiCmHubNotifyStorage"));
        assert!(script.contains("localStorage.setItem('ai_cm_'+k"));
    }

    #[test]
    fn settings_json_roundtrip() {
        let settings = HubSettings::default();
        let text = serde_json::to_string(&settings).expect("serialize");
        let back: HubSettings = serde_json::from_str(&text).expect("deserialize");
        assert_eq!(back.version, settings.version);
        assert_eq!(back.warn_pct, settings.warn_pct);
        assert_eq!(back.critical_pct, settings.critical_pct);
        assert_eq!(back.models.len(), settings.models.len());
        assert_eq!(back.export_enabled, settings.export_enabled);
        assert_eq!(back.export_pct, settings.export_pct);
        assert_eq!(back.export_fmt, settings.export_fmt);
    }

    #[test]
    fn old_settings_without_export_fields_get_safe_defaults() {
        let old = r#"{"version":1,"models":{"chatgpt":"auto"},"limitPct":null,"warnPct":50,"criticalPct":80,"showWidget":true,"geminiPlan":"auto"}"#;
        let parsed: HubSettings = serde_json::from_str(old).expect("old settings parse");
        let normalized = normalize_settings(parsed);
        assert!(!normalized.export_enabled);
        assert_eq!(normalized.export_pct, 90);
        assert_eq!(normalized.export_fmt, "txt");
    }

    const MAIN_CONFIG: &str = include_str!("../tauri.conf.json");
    const TEST_OVERLAY_CONFIG: &str = include_str!("../tauri.updater-test.conf.json");

    #[test]
    fn update_version_comparison_uses_semver() {
        assert_eq!(is_newer_version("0.1.0", "0.1.1"), Ok(true));
        assert_eq!(is_newer_version("0.1.0", "0.1.0"), Ok(false));
        assert_eq!(is_newer_version("0.1.1", "0.1.0"), Ok(false));
        assert_eq!(is_newer_version("0.1.0", "0.2.0"), Ok(true));
        assert_eq!(is_newer_version("1.0.0", "1.0.0-rc.1"), Ok(false));
        assert_eq!(is_newer_version("1.0.0-rc.1", "1.0.0"), Ok(true));
        assert!(is_newer_version("0.1.0", "not-a-version").is_err());
        assert!(is_newer_version("bad", "0.1.1").is_err());
    }

    #[test]
    fn update_progress_percent_is_clamped() {
        assert_eq!(progress_percent(0, Some(1000)), Some(0));
        assert_eq!(progress_percent(500, Some(1000)), Some(50));
        assert_eq!(progress_percent(1500, Some(1000)), Some(100));
        assert_eq!(progress_percent(10, Some(0)), None);
        assert_eq!(progress_percent(10, None), None);
        let payload = update_progress_payload(256, Some(1024));
        assert_eq!(payload["downloaded"], 256);
        assert_eq!(payload["total"], 1024);
        assert_eq!(payload["percent"], 25);
    }

    #[test]
    fn only_local_windows_may_use_update_commands() {
        assert!(update_caller_allowed("hubbar"));
        assert!(update_caller_allowed("hubsettings"));
        assert!(!update_caller_allowed("site-chatgpt"));
        assert!(!update_caller_allowed("site-claude"));
        assert!(!update_caller_allowed("site-gemini"));
        assert!(!update_caller_allowed("site-deepseek"));
        assert!(!update_caller_allowed("popup-1"));
    }

    #[test]
    fn main_config_builds_nsis_with_safe_updater_channel() {
        let config: Value = serde_json::from_str(MAIN_CONFIG).expect("valid main config");
        assert_eq!(config["version"], "0.1.3");
        assert_eq!(config["bundle"]["active"], true);
        assert_eq!(config["bundle"]["targets"], json!(["nsis"]));
        assert_eq!(config["bundle"]["createUpdaterArtifacts"], true);
        assert_eq!(
            config["bundle"]["windows"]["nsis"]["installMode"],
            "currentUser"
        );

        let updater = &config["plugins"]["updater"];
        let pubkey = updater["pubkey"].as_str().expect("updater pubkey");
        assert!(!pubkey.is_empty());
        assert!(pubkey
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '+' | '/' | '=')));
        let endpoints = updater["endpoints"].as_array().expect("updater endpoints");
        assert!(!endpoints.is_empty());
        for endpoint in endpoints {
            let url = endpoint.as_str().expect("endpoint string");
            assert!(
                url.starts_with("https://"),
                "main endpoint must use https: {url}"
            );
        }
        assert_eq!(updater["requireSignedVersion"], true);
        assert!(updater.get("dangerousInsecureTransportProtocol").is_none());
        assert!(updater.get("dangerousAcceptInvalidCerts").is_none());
        assert!(updater.get("dangerousAcceptInvalidHostnames").is_none());
        assert!(!MAIN_CONFIG.contains("dangerousInsecureTransportProtocol"));
        assert!(!MAIN_CONFIG.contains("127.0.0.1"));
        assert!(!MAIN_CONFIG.contains("http://"));
    }

    #[test]
    fn test_overlay_is_local_http_only_and_uses_the_same_dev_key() {
        let overlay: Value = serde_json::from_str(TEST_OVERLAY_CONFIG).expect("valid test overlay");
        let updater = &overlay["plugins"]["updater"];
        let endpoints = updater["endpoints"].as_array().expect("overlay endpoints");
        assert!(!endpoints.is_empty());
        for endpoint in endpoints {
            let url = endpoint.as_str().expect("endpoint string");
            assert!(
                url.starts_with("http://127.0.0.1:"),
                "test overlay endpoint must be local http: {url}"
            );
        }
        assert_eq!(updater["dangerousInsecureTransportProtocol"], true);
        assert_eq!(updater["requireSignedVersion"], true);
        assert_eq!(updater["windows"]["installerArgs"][0], "/NS");
        assert_eq!(
            updater["windows"]["installerArgs"][1],
            "/D=C:\\Temp\\hub-updater-install-test"
        );
        assert!(overlay.get("version").is_none());

        let main: Value = serde_json::from_str(MAIN_CONFIG).expect("valid main config");
        assert_eq!(
            updater["pubkey"], main["plugins"]["updater"]["pubkey"],
            "test overlay must trust the same key as the main config"
        );
    }
}

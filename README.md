# AI Context Hub — spike

One Tauri window with persistent child webviews for **ChatGPT, Claude, Gemini
and DeepSeek**, plus a shared context badge. This is a prototype, not a release
candidate.

![Hub spike with four tabs and the shared badge](docs/spike-deepseek.png)

## What works

- One base Tauri window, a local top-bar webview and one content webview per
  site.
- Content webviews are created lazily on the first tab switch. Startup opens
  only the active site, which keeps idle memory much lower.
- Switching tabs shows/hides child webviews instead of navigating, so the SPA
  state and the login flow survive.
- The top bar lists all four sites, shows the active tab, the last context
  percentage and a reload button.
- The badge is read from each page by the Rust shell every ~0.8 s. It works for
  inactive tabs too, because their webviews stay alive.
- The extension bundle is injected into every content webview; platform
  interceptors are host-guarded. ChatGPT uses the DOM adapter in `content.js`.
- Sign-in popups open in normal Tauri windows (no hub injection).
- All webviews share one WebView2 profile directory, so cookies and logins are
  shared.
- Verified on 2026-12-13: typed text survived switching ChatGPT → DeepSeek →
  ChatGPT; badge updated from a local test page at 12/55/91%; reload reloaded
  the active tab.

## What it is not

- Not a real multi-tab browser yet: no drag-reorder, no tab close, no session
  restore, no per-tab mute.
- The shared badge is an estimate from the existing extension widget; it is not
  a new tokenizer.
- No updater, no code signing, no MSI, no capability hardening. Remote pages get
  no Tauri IPC capability.
- All four sites are wired, but Claude and Gemini still need a manual login
  check; the current run only reached their verification/login screens.
- No tests yet; this is a UI/architecture spike.

## Run

Requirements: Node.js 22+, Rust 1.85+, WebView2, Tauri CLI.

```bash
npm install
npm run build:bundle
npm run tauri:dev
```

Use a disposable WebView2 profile for experiments:

```powershell
$env:AI_CM_HUB_PROFILE_DIR='C:\Temp\ai-context-hub-test'
$env:AI_CM_HUB_ACTIVE='deepseek'   # chatgpt (default), claude, gemini or deepseek
npm run tauri:dev
```

To test the badge without logging in, point a tab at a local page that contains
`#ai-context-widget .ai-widget-text`:

```powershell
$env:AI_CM_HUB_URL_DEEPSEEK='http://127.0.0.1:8765/'
$env:AI_CM_HUB_ACTIVE='deepseek'
npm run tauri:dev
```

`AI_CM_HUB_URL_<SITE>` overrides any site URL for development; it is not used
in normal runs.

Build a local binary (optional):

```bash
npm run tauri:build
```

## How it works

```
Tauri window "hub"
  ├─ webview "hubbar"      local ui/index.html — tabs, badge, reload
  └─ webview "site-chatgpt"  https://chatgpt.com/
     webview "site-claude"   https://claude.ai/
     webview "site-gemini"   https://gemini.google.com/
     webview "site-deepseek" https://chat.deepseek.com/
          └─ initialization_script: pake-bundle.hub.js
               ├─ polyfill.js              chrome.* shim for the desktop bundle
               ├─ utils/debug.js
               ├─ host-guarded interceptors Claude / DeepSeek / Gemini
               └─ content.js               extension UI + DOM adapters
```

- `tools/build-hub-bundle.mjs` concatenates the extension files into
  `ai-context-monitor/pake-bundle.hub.js`.
- `src-tauri/src/lib.rs` creates the base window with
  `tauri::WindowBuilder`, then adds the top bar and content webviews with
  `window.add_child(...)`. This API requires the Tauri `unstable` feature.
- Switching tabs calls the `hub_switch` command. If the site webview does not
  exist yet, it creates it with `window.add_child`; then it hides every other
  content webview, shows the requested one and gives it focus.
- The Rust shell polls each content webview with `eval_with_callback` and reads
  `#ai-context-widget .ai-widget-text`. The local top bar listens for the
  `hub-state` event and renders the result.
- Remote AI pages have **no Tauri command capability**. Only the local
  `hubbar` webview may listen to `hub-state`, via
  `src-tauri/capabilities/hub-bar.json`.
- `AI_CM_HUB_PROFILE_DIR` overrides the shared WebView2 profile directory;
  `AI_CM_HUB_ACTIVE` selects the initially visible site.

## Known issues

- The top bar is a separate webview. If a site opens a full-screen modal, it can
  cover the bar until the modal is dismissed.
- `eval_with_callback` is a Tauri API behind the `unstable` feature; it may
  change in future Tauri releases.
- The extension bundle is copied from `ai-desktop-app/ai-context-monitor`; it
  must be refreshed after extension releases.
- Claude showed a **Cloudflare CAPTCHA** in a fresh WebView2 profile. It must be
  solved manually; it may recur. Claude is wired, but not verified past that
  challenge.
- Gemini redirects to a normal Google sign-in / 2-step verification flow.
  Complete it manually in a disposable profile; don't share a profile with a
  personal browser session.
- Memory is significant. With a local test page: lazy startup (bar + one
  content webview) used about **353 MB** of WebView2 working set; after opening
  all four tabs (five webviews) it grew to about **574 MB**. Real AI sites are
  much heavier: before lazy creation, four real sites used about **1.33 GB**.
  Measure again with a signed-in profile before calling this a product.
- The DeepSeek login page shows an “unusual environment” warning inside
  WebView2. It can be dismissed and the password form works, but this may change.

## Next steps

1. Verify manual login and a real chat with the extension widget on all four
   sites. Claude's Cloudflare challenge and Gemini's Google 2FA are the two
   likely blockers.
2. Measure memory with four real signed-in sites; if it is still too heavy,
   consider closing inactive webviews or a smaller per-site profile strategy.
3. Add a per-site health check and a "refresh extension bundle" script.
4. Add a unified "all chats" view only after the tab spike is validated.

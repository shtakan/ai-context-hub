# AI Context Hub — spike

One Tauri window with tabs for **ChatGPT, Claude, Gemini and DeepSeek**, plus a
shared context badge. This is a prototype, not a release candidate.

![Hub spike on the DeepSeek login page](docs/spike-deepseek.png)

## What works

- A single WebView2 window opens ChatGPT.
- A hub bar is injected on all four sites: tabs, active site, last-known
  context percentage and a collapse button.
- Verified on ChatGPT, Claude and DeepSeek; Gemini shows the bar after
  accepting the full-screen cookie dialog.
- Clicking a tab navigates the same webview to the site home URL. The WebView2
  profile keeps cookies and logins.
- The extension bundle is injected into every page; platform interceptors are
  host-guarded. ChatGPT uses the DOM adapter in `content.js`.
- The badge reads the extension's existing `#ai-context-widget` value and keeps
  the last known value per site in `window.name`, which survives same-window
  navigation.
- Sign-in popups open in normal Tauri windows (no hub injection).

## What it is not

- Not a real multi-tab browser: switching tabs reloads the page and loses the
  current SPA state.
- The shared badge shows the last seen value, not live background updates from
  inactive tabs.
- No updater, no code signing, no MSI, no capability hardening.
- No tests yet; this is a UI/architecture spike.

## Run

Requirements: Node.js 22+, Rust 1.85+, WebView2, Tauri CLI.

```bash
npm install
npm run build:bundle
npm run tauri:dev
```

For quick navigation checks, set `AI_CM_HUB_HOME` before launch:

```powershell
$env:AI_CM_HUB_HOME='https://gemini.google.com/'
npm run tauri:dev
```

Build a local binary (optional):

```bash
npm run tauri:build
```

## How it works

```
Tauri window
  └─ one WebView2
       ├─ polyfill.js                 chrome.* shim for the desktop bundle
       ├─ utils/debug.js
       ├─ host-guarded interceptors   Claude / DeepSeek / Gemini
       ├─ content.js                  existing extension UI + DOM adapters
       └─ hub/hub-ui.js               tab bar + shared badge (shadow DOM)
```

- `tools/build-hub-bundle.mjs` concatenates the extension files into
  `ai-context-monitor/pake-bundle.hub.js`.
- The Rust shell loads `pake-bundle.hub.js` through
  `initialization_script`, so it runs before page scripts.
- Tabs use `location.assign`; no Rust IPC and no remote page capabilities.
- `window.name` stores `{ pct: { chatgpt, claude, gemini, deepseek }, collapsed }`.
  It is preserved across same-window navigations, which is enough for a spike.

## Known issues

- Some sites use `height: 100vh` layouts; the hub bar adds `padding-top: 46px`
  to `<html>`, which can produce a small scroll offset. Collapse the bar to
  remove it.
- Gemini can show a full-screen cookie-consent dialog in the browser's top
  layer, which sits above the hub bar. Accept the dialog once; the bar is
  visible afterwards (verified 2026-12-13).
- The hub bar is injected into the page; a site with aggressive CSP or DOM
  rewrites could remove it.
- Only four sites; Qwen, Perplexity, Google Search AI and AI Studio are not in
  the tab bar yet.
- The extension bundle is copied from `ai-desktop-app/ai-context-monitor`; it
  must be refreshed after extension releases.

## Next steps

1. Replace URL navigation with Tauri 2 child webviews or a real tab manager so
   each site keeps its SPA state.
2. Move the shared badge state from `window.name` to a small Rust store and IPC
   with a capability limited to the hub window.
3. Add a per-site health check and a "refresh extension bundle" script.
4. Add a unified "all chats" view only after the tab spike is validated.

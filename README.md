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
- A local settings window (⚙ in the bar) stores preferences in the hub
  profile: a per-site model override, the context limit (% of the automatic
  limit), badge warning/critical zones, in-page widget visibility, the
  Gemini plan and auto-export (enabled, threshold % and format `txt`/`md`/`json`
  applied to all four tabs). It contains no API keys. Live webviews are updated
  without a reload; lazy tabs receive the settings on their first load.
  Re-verified 2026-12-14 on four local stub origins without logins: save/restart
  persistence, live update, badge zones and the widget toggle; see
  `docs/VERIFY-SETTINGS-2026-12-14.md`. Steps 3–8 were then passed on a real
  Gemini chat (limit, badge zones and ring, widget toggle, Gemini plan, model
  override, reload/restart, other sites' keys); see
  `docs/USABILITY-SETTINGS-2026-12-14.md`.
- Chat export: the `⇩` button in the top bar (and `⚙ Настройки и экспорт` in the
  in-page widget panel) opens the embedded extension options page (same
  `options.html`/`options.js` UI as the browser extension, in an iframe). It
  provides manual export of the current chat as **MD / JSON / TXT** (the PDF
  print button is hidden in hub), plus the other extension tools (archive,
  diagnostics, settings). Exported files are saved through the native **Save As**
  dialog (starts in Downloads with the exporter's filename and type filter;
  cancel skips the download; overwrite is confirmed by the dialog); consecutive
  exports don't trigger WebView2's extra "multiple downloads" permission prompt;
  auto-export at the configured threshold/format is applied globally by the hub
  Settings window. See [docs/EXPORT-2026-12-20.md](docs/EXPORT-2026-12-20.md).
- DeepSeek reasoning chains are **collapsed by default**, same as
  DeepSeek-Monitor / `ai-desktop-app`: blocks with `.ds-think-content`
  ("Думал N секунд" / "Thought for N seconds") are collapsed by a native click
  on the site header — both when a chat is opened and for new streamed
  responses. A block expanded manually by the user is marked and never
  auto-collapsed again. Reasoning still reaches export through the DeepSeek
  network interceptors; the DOM-only fallback may not see it while collapsed.
  See [docs/DEEPSEEK-THINK-COLLAPSE-2026-12-23.md](docs/DEEPSEEK-THINK-COLLAPSE-2026-12-23.md).
- Automatic updates (Windows/NSIS): the top bar has an update button (`⤓`) and
  status chip. The hub checks the configured channel once shortly after startup
  (silently) and on click; an available update is confirmed with a second click
  (`Install vX?`), downloaded with progress, verified with the Tauri minisign
  signature and signed version, then installed by the NSIS updater, which
  restarts the app. Offline startup is unaffected. The production minisign
  public key (key id `09D0D3145E5E52B3`) and the GitHub Releases endpoint
  (`https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`)
  are configured; a local end-to-end check with a production-key-signed build
  passed on 2026-12-15, and GitHub Release `v0.1.5` (DeepSeek reasoning-chain
  auto-collapse; installer + `latest.json`) is published and verified live
  (2026-12-23). The live dry-run update check 0.1.4 → 0.1.5 also passed. See
  [docs/AUTO-UPDATE-2026-12-14.md](docs/AUTO-UPDATE-2026-12-14.md),
  [docs/VERIFY-AUTO-UPDATE-2026-12-15.md](docs/VERIFY-AUTO-UPDATE-2026-12-15.md),
  [docs/VERIFY-AUTO-UPDATE-2026-12-19.md](docs/VERIFY-AUTO-UPDATE-2026-12-19.md),
  [docs/VERIFY-AUTO-UPDATE-2026-12-20.md](docs/VERIFY-AUTO-UPDATE-2026-12-20.md),
  [docs/EXPORT-2026-12-20.md](docs/EXPORT-2026-12-20.md),
  [docs/FIX-OVERLAY-GEMINI-2026-12-20.md](docs/FIX-OVERLAY-GEMINI-2026-12-20.md)
  and
  [docs/DEEPSEEK-THINK-COLLAPSE-2026-12-23.md](docs/DEEPSEEK-THINK-COLLAPSE-2026-12-23.md).
- Gemini partial bases are marked in the top bar: `…` for a tiny base and
  `~12.0%` for a partial base. A hub-only loader flag forces the overlay
  fallback on short visible chats, so older turns load on the first entry.
  Full history is still not guaranteed; see the Gemini note in Known issues.
- The badge is read from each page by the Rust shell every ~0.8 s. It works for
  inactive tabs too, because their webviews stay alive.
- The extension bundle is injected into every content webview; platform
  interceptors are host-guarded. ChatGPT now includes the MAIN-world
  `page-intercept` (full `/backend-api/conversation` snapshot), with the DOM
  adapter as fallback.
- Sign-in popups open in normal Tauri windows (no hub injection).
- All webviews share one WebView2 profile directory, so cookies and logins are
  shared.
- A hub-only SPA watcher dispatches `ai-cm-conversation-changed` on ChatGPT
  route changes, so the extension resets the previous conversation's
  percentage instead of carrying it into the next chat.
- If the in-page widget is missing, the top bar falls back to
  `AiCmState.lastPercentage`. On a ChatGPT new-chat page the top bar shows
  `—` and the stale in-page widget is hidden.
- Gemini uses Trusted Types: the extension now creates a widget HTML policy
  once and reuses it. A 1.5 s ensure-loop re-creates the widget if Gemini
  replaces `document.body`; it respects `showWidget=false`.
- Inactive tabs get WebView2's **Low** memory target; the active tab is restored
  to **Normal** on every switch. This keeps the SPA state but lets WebView2 page
  out idle renderers.
- ChatGPT SPA navigation retries the init observer after a route change, so a
  chat opened after the initial page load still initializes the badge.
- Gemini validates the network base: if it has no `user` turns at all, or claims
  the same message count as the DOM but more than 1.5× the text, the content
  script replaces it with the DOM adapter before counting tokens. This keeps the
  badge aligned with the browser extension on the same chat.
- Verified on 2026-12-13/14: typed text survived switching ChatGPT → DeepSeek →
  ChatGPT; ChatGPT chat-to-chat reset went `0.9% → — → новое значение`;
  a new ChatGPT chat stayed `—` instead of inheriting the previous chat; a
  real ChatGPT chat opened from recents initialized and showed `0.9%`; Gemini
  shows `0.1%` both in the hub and in the browser extension on the same chat;
  badge updated from a local test page at 12/55/91%; reload reloaded the active
  tab.
- The long ChatGPT chat from the usability check now matches the browser:
  85 messages / 73 149 tokens / 221 238 chars from `page-intercept`, and the
  platform “context full” banner forces `100.0%`. A new chat `/` still stays
  `—`.

## What it is not

- Not a real multi-tab browser yet: no drag-reorder, no tab close, no session
  restore, no per-tab mute.
- The shared badge is an estimate from the existing extension widget; it is not
  a new tokenizer.
- No Authenticode code signing or MSI yet. Updating is Windows/NSIS-only; the
  production pubkey and GitHub Releases channel
  (`https://github.com/shtakan/ai-context-hub`) are live with release `v0.1.5`.
  See [docs/AUTO-UPDATE-2026-12-14.md](docs/AUTO-UPDATE-2026-12-14.md). Remote
  pages get no Tauri IPC capability.
- All four sites are wired and signed in. A session can expire or hit a fresh
  CAPTCHA / 2FA challenge; those must be completed manually.
- Rust unit tests cover settings normalization, the apply script and updater
  helpers/config (11 tests); there are no automated end-to-end tests. This is
  still a UI/architecture spike.

## Run

Requirements: Node.js 22+, Rust 1.90+ (tauri-plugin-updater 2.14 needs 1.90),
WebView2, Tauri CLI.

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

Health check and bundle refresh:

```bash
npm run health                    # bundle, checksums, profile, binary freshness
npm run health:live               # + per-site badge metadata over CDP
npm run refresh:bundle -- --check # compare content.js with the extension build
npm run refresh:bundle            # copy content.js and rebuild the hub bundle
npm run models                    # refresh ui/models.js from utils/model-config.ts
npm run models:check              # fail if the model snapshot is stale
```

`npm run models` reads `../ai-context-monitor-clean/utils/model-config.ts` by
default; pass `--source <file>` or set `AI_CM_EXTENSION_SRC` for another
checkout. The generated `ui/models.js` is checked in, so `npm run health` does
not need the extension source.

`health:live` expects the hub to be started with
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333`
(`AI_CM_HUB_CDP_PORT` overrides the port). It reads only path, badge,
model, token and limit metadata — never conversation text.

After `refresh:bundle`, run `cargo build` in `src-tauri`: the bundle is
embedded into the binary at compile time.

Build the NSIS installer and updater artifacts (Windows):

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = 'C:\secure\ai-context-hub.key'
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '<key password>'
npm run tauri:build
```

`tauri.conf.json` has `bundle.active: true`, `targets: ["nsis"]` and
`createUpdaterArtifacts: true`, so the build produces
`src-tauri/target/release/bundle/nsis/AI Context Hub_<version>_x64-setup.exe`
and its `.sig`. Without a signing key use `npm run tauri:build -- --no-sign`
(not suitable for an update channel). The config trusts the production minisign
pubkey (key id `09D0D3145E5E52B3`) and points at
`https://github.com/shtakan/ai-context-hub/releases/latest/download/latest.json`.
The private key and its password stay outside the repository in the owner's
secure storage and must never be committed. `node tools/make-latest-json.mjs`
builds `latest.json` from the `.sig` file. Full guide and local test recipes:
[docs/AUTO-UPDATE-2026-12-14.md](docs/AUTO-UPDATE-2026-12-14.md) and
[docs/VERIFY-AUTO-UPDATE-2026-12-15.md](docs/VERIFY-AUTO-UPDATE-2026-12-15.md)
(with the v0.1.1 release check in
[docs/VERIFY-AUTO-UPDATE-2026-12-19.md](docs/VERIFY-AUTO-UPDATE-2026-12-19.md)).

App icons: the source image is `src-tauri/icons/icon-source.png`. Regenerate the
desktop set with `npx tauri icon src-tauri/icons/icon-source.png --output <temp-dir>`
and copy `32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.ico` and `icon.png`
into `src-tauri/icons/`. `bundle.windows.nsis.installerIcon` and
`uninstallerIcon` point at `icons/icon.ico`, so the NSIS installer and
uninstaller also carry the new icon.

## How it works

```
Tauri window "hub"
  ├─ webview "hubbar"      local ui/index.html — tabs, badge, settings, reload
  └─ webview "site-chatgpt"  https://chatgpt.com/
     webview "site-claude"   https://claude.ai/
     webview "site-gemini"   https://gemini.google.com/
     webview "site-deepseek" https://chat.deepseek.com/
          └─ initialization_script: pake-bundle.hub.js
               ├─ polyfill.js              chrome.* shim for the desktop bundle
               ├─ utils/debug.js
               ├─ host-guarded interceptors ChatGPT / Claude / DeepSeek / Gemini
               └─ content.js               extension UI + DOM adapters

Tauri window "hubsettings" (on demand)
  └─ local ui/settings.html — model, limit, badge zones, widget, Gemini plan

Updater (Rust: tauri-plugin-updater, local webviews only)
  ├─ hub_check_update             → 15 s timeout, pending Update
  └─ hub_download_install_update  → stream + minisign verify → NSIS installer
```

- `tools/build-hub-bundle.mjs` concatenates the extension files into
  `ai-context-monitor/pake-bundle.hub.js`.
- `src-tauri/src/lib.rs` creates the base window with
  `tauri::WindowBuilder`, then adds the top bar and content webviews with
  `window.add_child(...)`. This API requires the Tauri `unstable` feature.
- Switching tabs calls the `hub_switch` command. If the site webview does not
  exist yet, it creates it with `window.add_child`; then it hides every other
  content webview, shows the requested one and gives it focus.
- `set_memory_level` uses `ICoreWebView2_19::SetMemoryUsageTargetLevel`:
  inactive tabs go to `Low`, the active one returns to `Normal`. This is a
  Windows-only WebView2 API; on other platforms the helper is a no-op.
- The Rust shell polls each content webview with `eval_with_callback` and reads
  `#ai-context-widget .ai-widget-text`. The local top bar listens for the
  `hub-state` event and renders the result.
- Remote AI pages have **no Tauri command capability**. Only the local
  `hubbar` webview may listen to `hub-state`, via
  `src-tauri/capabilities/hub-bar.json`; the local `hubsettings` webview has its
  own capability in `hub-settings.json`. No `updater:*` permission is granted
  to any webview.
- Updating is implemented in Rust with `tauri-plugin-updater` 2.14.1:
  `hub_check_update` checks the configured endpoint (15 s timeout) and
  `hub_download_install_update` downloads, verifies the minisign signature and
  signed version (`requireSignedVersion`), then launches the NSIS installer.
  Both commands accept only `hubbar`/`hubsettings`; remote pages are rejected
  by the ACL. Progress is emitted as `hub-update-progress` to the bar. The bar
  checks once ~2.5 s after startup (silent on failure) and on click; installing
  requires a second confirming click (`Install vX?`, auto-cancels after 10 s),
  so no native dialog can be clipped by the 48 px bar.
- `hub_save_settings` validates the payload, writes `settings.json` into the
  hub profile and evals a small script into every live site webview. The script
  writes the extension's `ai_cm_*` localStorage keys and calls a hub-only
  `__aiCmHubNotifyStorage` bridge, so `content.js` applies the change without a
  reload. The same script runs on every `PageLoad::Finished`, which covers lazy
  tabs and reloads.
- Model overrides are per site because every site has its own localStorage
  origin. The top bar receives `warnPct`/`criticalPct` in `hub-state` and repaints
  its dot and percentage with the same bounds as the in-page ring.
- `AI_CM_HUB_PROFILE_DIR` overrides the shared WebView2 profile directory;
  `AI_CM_HUB_ACTIVE` selects the initially visible site.
- `hub/spa-watch.js` is ChatGPT-only. It watches `location.href`, emits the
  extension's conversation-change event on route changes and hides the
  in-page widget on the new-chat page.
- `BADGE_SCRIPT` first reads the in-page widget, then falls back to
  `AiCmState.lastPercentage`. On ChatGPT `/` it returns an empty value; the
  top bar renders `—`.
- The extension's `createWidget` creates a Trusted Types policy for its static
  markup and retries once per 1.5 s while `showWidget` is enabled. The hub
  bundle therefore matches the desktop extension behavior on Gemini.
- `AI_CM_HUB_DIAG=1` writes metadata-only diagnostics (path, widget state,
  flags, no conversation text) to `AI_CM_HUB_DIAG_FILE`, default
  `%TEMP%\ai-context-hub-diag.jsonl`.

## Token counting

The hub uses the extension's calibrated `Tokenizer v3` heuristic and does
**not** read or store a Gemini API key. Exact token counts are a browser-side
BYOK option; without the same key the hub cannot reproduce them. Badge
percentages usually match after rounding, while raw token numbers may differ
(`98` heuristic vs `186` exact on the 2026-12-14 verification chat).

The top bar also prefixes a known partial Gemini base with `~` and shows `…`
while a reload/initial load is in progress; the in-page widget does not add
these markers yet.

This is intentional: see
[docs/decisions/2026-12-14-gemini-heuristic-tokens.md](docs/decisions/2026-12-14-gemini-heuristic-tokens.md).
`npm run health:live` labels the source (`heuristic` or `exact`).

## Known issues

- The top bar is a separate webview. If a site opens a full-screen modal, it can
  cover the bar until the modal is dismissed.
- PDF export is not available in the hub options overlay (the print page uses
  `chrome.tabs.create` + `chrome.runtime.getURL` and is not shipped in the hub
  shell); MD, JSON and TXT export are available.
- `eval_with_callback` is a Tauri API behind the `unstable` feature; it may
  change in future Tauri releases.
- `ai-context-monitor/content.js` is copied from the main extension repo and
  the rest of the bundle from a desktop build; refresh it after extension
  releases.
- Hub model overrides are per site. The extension's own options page still has
  one global `selectedModel`; the hub writes a different value into each site's
  localStorage origin.
- The hub owns the context limit and badge zones. A manual edit in the in-page
  widget panel is overwritten on the next page load or settings save.
- The model dropdown is a build-time snapshot of `utils/model-config.ts`. Run
  `npm run models` after catalog changes; `npm run models:check` detects drift.
- Claude showed a **Cloudflare CAPTCHA** in a fresh WebView2 profile. It was
  solved manually; it may recur. Automation is not supported.
- Gemini redirects to a normal Google sign-in / 2-step verification flow.
  Complete it manually in a disposable profile; don't share a profile with a
  personal browser session.
- Gemini's widget now survives body replacement via the ensure-loop, but a
  future CSP that disallows every Trusted Types policy name would still block
  the markup parser. The top bar fallback would keep working.
- ChatGPT's DOM adapter ignores hidden/aria-hidden previous-conversation nodes
  and does not use the legacy sidebar fallback on `/`. A real chat reports its
  percentage; an empty new chat stays `—`.
- Raw token numbers can differ from a browser profile with BYOK exact token
  counting: the hub intentionally uses the calibrated heuristic and does not
  store a Gemini API key (see the token-counting decision above). Rounded
  percentages usually match (`0.1%` vs `0.1%` on the verification chat); long
  Cyrillic chats may still diverge.
- A long Gemini chat could stop at a partial base on first entry; the top bar
  marks it `~` (or `…` for a tiny base). Floor repair, parser preserve and tape
  invalidation closed the 2026-12-14 verification chats (37.9% / 29.9% matching
  the extension); see
  [docs/GEMINI-PARTIAL-BASE-2026-12-14.md](docs/GEMINI-PARTIAL-BASE-2026-12-14.md).
- Memory is significant. Measured on 2026-12-14 with the signed-in profile and
  four real chats (ChatGPT active, Claude/Gemini/DeepSeek inactive), WebView2
  158.0.4370.61:
  - without the low-memory target: **~1.71 GB** working set / **~1.27 GB**
    private commit;
  - with inactive tabs at `Low`: **~1.09 GB** working set / **~1.22 GB**
    private commit.

  The low target pages out idle renderers; it lowers physical RAM pressure but
  does not free committed memory. Paths and widget values survived switching
  back. Earlier 353/574 MB figures were not reproduced with the current
  build/runtime; the same descendant-process formula now gives about **0.95 GB**
  for a lazy start with ChatGPT home.
- The DeepSeek login page shows an “unusual environment” warning inside
  WebView2. It can be dismissed and the password form works, but this may change.
- Updating is Windows/NSIS-only. The production pubkey and GitHub Releases
  channel are live: GitHub Release `v0.1.5` provides `latest.json` and the
  installer (published 2026-12-23; `v0.1.4`/`v0.1.3`/`v0.1.2` published
  2026-12-20, `v0.1.1` verified 2026-12-19, `v0.1.0` verified 2026-12-15). The
  installer is not Authenticode-signed.

## Next steps

1. Functional E2E is covered by
   [docs/SELF-TEST-2026-12-14.md](docs/SELF-TEST-2026-12-14.md). The subjective
   "is this more convenient than four browser tabs" question still needs one
   human tester; [docs/TESTER-GUIDE.md](docs/TESTER-GUIDE.md) has the checklist.
2. The usability check (2026-12-14) picked hub over four browser tabs. The local
   settings panel is implemented; see
   [docs/SETTINGS-2026-12-14.md](docs/SETTINGS-2026-12-14.md) and
   [docs/USABILITY-2026-12-14.md](docs/USABILITY-2026-12-14.md). The real
   Gemini settings check passed steps 3–8 (limit, zones, widget, Gemini plan,
   persistence, other sites); the UI hints were clarified and the panel now
   fits 640×860 without scrolling. See
   [docs/USABILITY-SETTINGS-2026-12-14.md](docs/USABILITY-SETTINGS-2026-12-14.md).
3. Gemini full history/parity is closed on the 2026-12-14 verification chats:
   after floor repair, parser preserve and tape invalidation, `e292…` shows
   37.9% / 48 524 tokens and `198…` shows 29.9% / 38 295 in the extension, with
   the hub matching the rounded percentages and reloads completing
   (`data-complete`). Partial bases are still marked `~`/`…`; see
   [docs/GEMINI-PARTIAL-BASE-2026-12-14.md](docs/GEMINI-PARTIAL-BASE-2026-12-14.md)
   and [docs/SELF-TEST-2026-12-14.md](docs/SELF-TEST-2026-12-14.md).
4. The updater is implemented and verified locally and live (2026-12-15); see
   [docs/AUTO-UPDATE-2026-12-14.md](docs/AUTO-UPDATE-2026-12-14.md),
   [docs/VERIFY-AUTO-UPDATE-2026-12-14.md](docs/VERIFY-AUTO-UPDATE-2026-12-14.md)
   and
   [docs/VERIFY-AUTO-UPDATE-2026-12-15.md](docs/VERIFY-AUTO-UPDATE-2026-12-15.md).
   Production pubkey, public repository `shtakan/ai-context-hub`, GitHub Release
   `v0.1.5` (installer + `latest.json`, published 2026-12-23; see
   [docs/DEEPSEEK-THINK-COLLAPSE-2026-12-23.md](docs/DEEPSEEK-THINK-COLLAPSE-2026-12-23.md)
   and
   [docs/VERIFY-AUTO-UPDATE-2026-12-20.md](docs/VERIFY-AUTO-UPDATE-2026-12-20.md))
   and the GitHub Releases endpoint are live. Remaining: optional Authenticode
   signing, PDF export and future releases. Do not publish or start release work
   without a direct owner request.

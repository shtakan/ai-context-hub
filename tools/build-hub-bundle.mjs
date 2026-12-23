#!/usr/bin/env node
/**
 * Build the hub bundle: one MAIN-world script with the extension UI and the
 * Claude / DeepSeek / Gemini interceptors, each guarded by its own host.
 *
 * ChatGPT needs no MAIN-world interceptor: its adapter lives in content.js
 * and reads the DOM.
 *
 * The output is a spike artifact, not a release bundle.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = path.join(ROOT, 'ai-context-monitor');
const OUT = path.join(EXT, 'pake-bundle.hub.js');

const PLATFORMS = [
  {
    id: 'chatgpt',
    guard: "location.hostname === 'chatgpt.com' || location.hostname === 'chat.openai.com'",
    scripts: ['core/page-intercept.js'],
  },
  {
    id: 'claude',
    guard: "location.hostname === 'claude.ai'",
    scripts: ['core/claude/intercept.js'],
  },
  {
    id: 'deepseek',
    guard: "location.hostname === 'chat.deepseek.com'",
    scripts: [
      'core/deepseek/deepseek-diag.js',
      'core/deepseek/deepseek-netsync.js',
      'core/deepseek/deepseek-refetch.js',
      'core/deepseek/deepseek-parse.js',
      'core/deepseek/deepseek-conv.js',
      'core/deepseek/deepseek-emit.js',
      'core/deepseek/deepseek-net.js',
      'core/deepseek/deepseek-ingest.js',
      'core/deepseek/deepseek-files.js',
      'core/deepseek/deepseek-sse.js',
      'core/deepseek/deepseek-intercept.js',
    ],
  },
  {
    id: 'gemini',
    guard: "location.hostname === 'gemini.google.com' || location.hostname === 'aistudio.google.com'",
    scripts: [
      'utils/messages/turns.js',
      'utils/gemini-batchexecute-parser.js',
      'utils/gemini-intercept-logic.js',
      'core/gemini/gemini-hidden-scroll.js',
      'core/gemini/gemini-diag.js',
      'core/gemini/gemini-rpc.js',
      'core/gemini/gemini-parse.js',
      'core/gemini/gemini-sse.js',
      'core/pagination/pagination.js',
      'core/gemini/gemini-loader-scroll.js',
      'core/gemini/gemini-files.js',
      'core/gemini/gemini-payload.js',
      'core/gemini/gemini-ingest.js',
      'core/gemini/gemini-overlay.js',
      'core/gemini/gemini-archive.js',
      'core/gemini/gemini-oracle.js',
      'core/gemini/gemini-diag-dump.js',
      'core/gemini/gemini-spa-lifecycle.js',
      'core/gemini/gemini-active-refresh.js',
      'core/gemini/gemini-state.js',
      'core/gemini/gemini-intercept.js',
    ],
  },
];

function read(rel) {
  const abs = path.join(EXT, rel);
  if (!fs.existsSync(abs)) throw new Error('missing file: ' + rel);
  return fs.readFileSync(abs, 'utf8');
}

function section(rel, code) {
  return '\n\n/* ===== ' + rel + ' ===== */\n\n' + code.replace(/\s+$/, '') + '\n';
}

let bundle = '/* AI Context Hub — spike bundle (generated) */\n';
bundle += '/* Per-site content bundle: extension UI + platform interceptors. */\n';
bundle += section('polyfill.js', read('polyfill.js'));

bundle += section('pake-relay.js', `
(function () {
  var lastSnapshot = null;
  try {
    window.addEventListener('ai-cm-full-history', function (ev) {
      try { lastSnapshot = (ev && ev.detail) ? ev.detail : null; } catch (e) { }
    });
  } catch (e) { }
  window.__aiCmPackReplay = function () {
    if (!lastSnapshot) return false;
    try {
      window.dispatchEvent(new CustomEvent('ai-cm-full-history', { detail: lastSnapshot }));
      return true;
    } catch (e) { return false; }
  };
})();
`);

bundle += section('utils/debug.js', read('utils/debug.js'));

for (const platform of PLATFORMS) {
  bundle += '\n\n/* ===== platform: ' + platform.id + ' ===== */\n';
  bundle += 'try {\n';
  bundle += 'if (' + platform.guard + ') {\n';
  for (const rel of platform.scripts) {
    bundle += section(rel, read(rel));
  }
  bundle += '\n}\n';
  bundle += '} catch (e) { try { console.error("[AI CM Hub] ' + platform.id + ' init failed", e); } catch (_) { } }\n';
}

bundle += section('content.js', read('content.js'));
bundle += section('hub/spa-watch.js', read('../hub/spa-watch.js'));

// Auto-collapse DeepSeek reasoning chains ("Думал N секунд" / "Thought for N
// seconds") by clicking the site's own header, so behavior and animation stay
// native. Existing and newly streamed blocks collapse; a block the user
// expanded manually is marked and never auto-collapsed again. Ported from
// ai-desktop-app / DeepSeek-Monitor.
bundle += section('pake-think-collapse', `
(function () {
  if (String(location.hostname || '').indexOf('deepseek') === -1) return;
  if (window.__aiCmThinkCollapseInstalled) return;
  window.__aiCmThinkCollapseInstalled = true;

  var THINK_RE = /(Думал|Думаю|Размышлял|Размышляю|Thought|Thinking|思考|已思考)/i;
  var autoClicking = false;

  function findHeader(block) {
    if (!block) return null;
    for (var i = 0; i < block.children.length; i++) {
      var c = block.children[i];
      if (c.classList && c.classList.contains('ds-think-content')) continue;
      var txt = (c.textContent || '').trim();
      if (txt && txt.length < 80 && THINK_RE.test(txt)) return c;
    }
    return null;
  }

  function collapseOne(content) {
    var block = content.parentElement;
    if (!block) return false;
    if (block.getAttribute('data-ai-cm-think-auto') === '1') return false;
    if (block.getAttribute('data-ai-cm-think-manual') === '1') return false;
    var msg = block.closest ? block.closest('.ds-message') : null;
    if (msg && msg.getAttribute('data-ai-cm-think-manual') === '1') return false;
    var header = findHeader(block);
    if (!header) return false;
    block.setAttribute('data-ai-cm-think-auto', '1');
    autoClicking = true;
    try { header.click(); } catch (e) {}
    setTimeout(function () { autoClicking = false; }, 0);
    return true;
  }

  function scan() {
    var list = document.querySelectorAll('.ds-think-content');
    for (var i = 0; i < list.length; i++) collapseOne(list[i]);
  }

  // A manual click on the header marks the block/message: never auto-collapse it.
  document.addEventListener('click', function (ev) {
    if (autoClicking) return;
    var n = ev.target;
    for (var i = 0; i < 7 && n; i++, n = n.parentElement) {
      var header = findHeader(n);
      if (header && (header === ev.target || header.contains(ev.target))) {
        n.setAttribute('data-ai-cm-think-manual', '1');
        var msg = n.closest ? n.closest('.ds-message') : null;
        if (msg) msg.setAttribute('data-ai-cm-think-manual', '1');
        return;
      }
    }
  }, true);

  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; scan(); }, 150);
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      if (muts[i].addedNodes && muts[i].addedNodes.length) { schedule(); return; }
    }
  });
  try { mo.observe(document.body || document.documentElement, { childList: true, subtree: true }); } catch (e) {}
  setInterval(schedule, 2000);
  scan();
})();
`);

// Embedded extension options page (manual export MD/JSON/TXT, archive,
// diagnostics, extension settings). Auto-export and the PDF print button are
// hidden here: hub owns auto-export globally in its local Settings window, and
// the extension print page is not available in the hub shell.
function inlineForHtml(code) {
  return code.split('</script').join('<\\/script');
}

let optionsHtml = read('options/options.html');
optionsHtml = optionsHtml.replace(
  '<link rel="stylesheet" href="options.css">',
  function () { return '<style>\n' + read('options/options.css') + '\n</style>'; }
);
optionsHtml = optionsHtml.replace(
  '<script src="../options.js"></script>',
  function () {
    return '<script>\n' + inlineForHtml(read('polyfill.js')) + '\n</script>\n<script>\n' + inlineForHtml(read('options.js')) + '\n</script>';
  }
);
optionsHtml = optionsHtml.replace(
  '<head>',
  '<head>\n<script>window.__AI_CM_OPTIONS_FRAME__=true;</script>\n<style>#auto-export-section{display:none!important}#export-pdf{display:none!important}#export-history-grid{grid-template-columns:repeat(3,minmax(0,1fr))!important}</style>'
);

bundle += section('pake-settings', `
(function () {
  var OPTIONS_HTML = ${JSON.stringify(optionsHtml)};
  var overlay = null;

  function closeOptions() {
    try { document.removeEventListener('keydown', onKeyDown); } catch (e) {}
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
  }

  function onKeyDown(ev) {
    if (ev && ev.key === 'Escape') closeOptions();
  }

  // Some sites (e.g. Google CSP strict-dynamic + nonce) block inline scripts
  // in srcdoc iframes without the page nonce; copy it when present.
  function getCspNonce() {
    try {
      var list = document.querySelectorAll('script[nonce]');
      for (var i = 0; i < list.length; i++) {
        var n = list[i].nonce || list[i].getAttribute('nonce');
        if (n) return String(n);
      }
    } catch (e) {}
    return '';
  }

  function applyCspNonce(html, nonce) {
    if (!nonce) return html;
    var attr = String(nonce).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return html.split('<script>').join('<script nonce="' + attr + '">');
  }

  // Google sites (Gemini, AI Studio) enforce Trusted Types; assigning a plain
  // string to iframe.srcdoc throws there. Create a pass-through policy once;
  // their CSP has no trusted-types allowlist, so the name is accepted.
  var trustedHtmlPolicy = null;
  function toTrustedHtml(html) {
    try {
      if (!window.trustedTypes || typeof window.trustedTypes.createPolicy !== 'function') return html;
      if (!trustedHtmlPolicy) {
        try {
          trustedHtmlPolicy = window.trustedTypes.createPolicy('ai-context-hub-options', {
            createHTML: function (value) { return value; }
          });
        } catch (e) {
          trustedHtmlPolicy = null;
        }
      }
      return trustedHtmlPolicy ? trustedHtmlPolicy.createHTML(html) : html;
    } catch (e) {
      return html;
    }
  }

  function focusExportSection(frame) {
    try {
      var doc = frame.contentDocument;
      if (!doc) return;
      var adv = doc.getElementById('advanced-section');
      if (adv) adv.open = true;
      var target = doc.getElementById('export-history-grid');
      if (target && target.scrollIntoView) target.scrollIntoView({ block: 'center' });
    } catch (e) {}
  }

  function openOptions(section) {
    if (overlay) {
      if (section === 'export' && overlay.__frame) focusExportSection(overlay.__frame);
      return;
    }
    if (!document.body) { document.addEventListener('DOMContentLoaded', function () { openOptions(section); }); return; }
    overlay = document.createElement('div');
    overlay.id = 'ai-cm-options-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(17,24,39,.55);display:flex;align-items:center;justify-content:center;padding:24px;';

    var frame = document.createElement('iframe');
    frame.setAttribute('title', 'AI Context Monitor - options');
    frame.style.cssText = 'width:440px;max-width:96vw;height:min(800px,92vh);border:0;border-radius:14px;background:#fff;box-shadow:0 20px 60px rgba(0,0,0,.35);';
    frame.addEventListener('load', function () { bindFrame(frame); if (section === 'export') focusExportSection(frame); });
    frame.srcdoc = toTrustedHtml(applyCspNonce(OPTIONS_HTML, getCspNonce()));
    overlay.__frame = frame;

    var close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close settings');
    close.textContent = '✕';
    close.style.cssText = 'position:absolute;top:14px;right:14px;width:36px;height:36px;border-radius:50%;border:0;background:#fff;color:#111827;font-size:18px;line-height:1;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.2);';
    close.addEventListener('click', closeOptions);

    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) closeOptions(); });
    overlay.appendChild(frame);
    overlay.appendChild(close);
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKeyDown);
  }

  window.__aiCmOpenOptions = openOptions;
  window.__aiCmCloseOptions = closeOptions;

  function bindFrame(frame) {
    try {
      var doc = frame.contentDocument;
      if (!doc) return;
      if (!frame.__aiCmKeysBound) {
        frame.__aiCmKeysBound = true;
        doc.addEventListener('keydown', function (ev) {
          if (ev.key === 'Escape') { ev.preventDefault(); closeOptions(); }
        }, true);
      }
    } catch (e) {}
  }

  function addSettingsButton() {
    var panel = document.getElementById('ai-widget-panel');
    if (!panel) return;
    if (!panel.querySelector('.ai-cm-settings-btn')) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-cm-btn ai-cm-settings-btn';
      btn.textContent = '⚙ Настройки и экспорт';
      btn.style.cssText = 'margin-top:8px;width:100%;';
      btn.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        openOptions('export');
      });
      panel.appendChild(btn);
    }
  }

  function start() { setInterval(addSettingsButton, 1000); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
`);

fs.writeFileSync(OUT, bundle, 'utf8');
const size = fs.statSync(OUT).size;
console.log('built', path.relative(ROOT, OUT), (size / 1024 / 1024).toFixed(2) + ' MB');

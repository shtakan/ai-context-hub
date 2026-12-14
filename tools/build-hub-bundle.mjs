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

fs.writeFileSync(OUT, bundle, 'utf8');
const size = fs.statSync(OUT).size;
console.log('built', path.relative(ROOT, OUT), (size / 1024 / 1024).toFixed(2) + ' MB');

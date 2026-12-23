#!/usr/bin/env node
/**
 * Per-site health check for the hub spike.
 *
 * Static mode (default): bundle/profile/checksum sanity.
 * Live mode (--live): talks to the hub's local CDP port and reads only badge
 * metadata (path, percentage, model, token/limit numbers). Conversation text is
 * never read or printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = path.join(ROOT, 'ai-context-monitor', 'pake-bundle.hub.js');
const CONTENT = path.join(ROOT, 'ai-context-monitor', 'content.js');
const live = process.argv.includes('--live');
const port = process.env.AI_CM_HUB_CDP_PORT || '9333';

const SITES = [
  { id: 'chatgpt', host: 'chatgpt.com' },
  { id: 'claude', host: 'claude.ai' },
  { id: 'gemini', host: 'gemini.google.com' },
  { id: 'deepseek', host: 'chat.deepseek.com' }
];

let failures = 0;
let warnings = 0;
function pass(label, detail) { console.log('PASS  ' + label + (detail ? '  ' + detail : '')); }
function warn(label, detail) { warnings++; console.log('WARN  ' + label + (detail ? '  ' + detail : '')); }
function fail(label, detail) { failures++; console.log('FAIL  ' + label + (detail ? '  ' + detail : '')); }

function mb(bytes) { return (bytes / 1024 / 1024).toFixed(2) + ' MB'; }
function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

function checkStatic() {
  if (!fs.existsSync(BUNDLE)) {
    fail('bundle', 'missing ' + path.relative(ROOT, BUNDLE));
    return;
  }
  const bundle = fs.readFileSync(BUNDLE, 'utf8');
  pass('bundle', path.relative(ROOT, BUNDLE) + ' ' + mb(Buffer.byteLength(bundle)));
  const markers = ['platform: claude', 'platform: gemini', 'platform: deepseek', 'content.js', 'hub/spa-watch.js', 'pake-think-collapse', 'pake-settings'];
  const missing = markers.filter((marker) => bundle.indexOf(marker) === -1);
  if (missing.length) fail('bundle markers', missing.join(', '));
  else pass('bundle markers', markers.length + ' present');

  if (!fs.existsSync(CONTENT)) {
    fail('content.js', 'missing');
  } else {
    const size = fs.statSync(CONTENT).size;
    pass('content.js', mb(size) + ' sha256=' + sha256(CONTENT).slice(0, 12));
    if (size < 100_000) warn('content.js', 'unexpectedly small');
  }

  const exe = path.join(ROOT, 'src-tauri', 'target', 'debug', 'ai-context-hub.exe');
  if (fs.existsSync(exe) && fs.statSync(exe).mtimeMs < fs.statSync(BUNDLE).mtimeMs) {
    warn('binary', 'bundle is newer than the debug binary — run cargo build');
  } else if (fs.existsSync(exe)) {
    pass('binary', 'debug build is up to date');
  }

  const profile = process.env.AI_CM_HUB_PROFILE_DIR ||
    path.join(process.env.APPDATA || '', 'AI-Context-Hub');
  if (fs.existsSync(profile)) {
    const hasCookies = fs.existsSync(path.join(profile, 'Cookies')) ||
      fs.existsSync(path.join(profile, 'Network', 'Cookies'));
    pass('profile', profile + (hasCookies ? ' (cookies present)' : ' (no cookies yet)'));
    if (!hasCookies) warn('profile login', 'cookies not found; sites may ask to sign in');
  } else {
    warn('profile', 'not found: ' + profile);
  }
}

async function cdpEval(wsUrl, expression) {
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('timeout')); }, 8000);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true }
      }));
    });
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id !== 1) return;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (msg.result && msg.result.exceptionDetails) {
        reject(new Error(msg.result.exceptionDetails.text || 'evaluate failed'));
      } else {
        resolve(msg.result && msg.result.result ? msg.result.result.value : null);
      }
    });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('websocket error')); });
  });
}

const STATE_EXPR = `(function () {
  var s = window.AiCmState || {};
  var d = s.lastWidgetData || null;
  var w = document.getElementById('ai-context-widget');
  var t = w && w.querySelector('.ai-widget-text');
  return {
    path: String(location.pathname || ''),
    widget: t ? String(t.textContent || '').trim() : '',
    pct: typeof s.lastPercentage === 'number' ? s.lastPercentage : null,
    init: s.isInitialized === true,
    baseSeen: s.baseSeen === true,
    model: s.lastResolvedModelId || '',
    tokens: d ? d.tokenEstimate : null,
    tokensSrc: s.lastTokensSnapshot ? String(s.lastTokensSnapshot.src || '') : '',
    tokenSource: (s.lastTokensSnapshot && s.lastTokensSnapshot.src === 'server') ? 'exact' : 'heuristic',
    limit: d ? d.displayLimit : null,
    warnings: d && Array.isArray(d.limitWarnings) ? d.limitWarnings : []
  };
})()`;

async function checkLive() {
  let targets;
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/json/list');
    targets = await response.json();
  } catch (error) {
    fail('live CDP', 'cannot reach 127.0.0.1:' + port + ' — start the hub with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=' + port);
    return;
  }
  const pages = Array.isArray(targets) ? targets.filter((t) => t.type === 'page') : [];
  pass('live CDP', pages.length + ' page target(s)');

  for (const site of SITES) {
    const target = pages.find((t) => String(t.url || '').indexOf(site.host) !== -1);
    if (!target) {
      warn(site.id, 'webview not created yet (lazy)');
      continue;
    }
    try {
      const state = await cdpEval(target.webSocketDebuggerUrl, STATE_EXPR);
      if (!state) {
        warn(site.id, 'no state returned');
        continue;
      }
      const bits = [
        'path=' + (state.path || '/'),
        'badge=' + (state.widget || '—'),
        'init=' + (state.init ? 'yes' : 'no'),
        'model=' + (state.model || '-')
      ];
      if (state.tokens !== null) {
        bits.push('tokens=' + state.tokens +
          ' (src=' + (state.tokensSrc || '-') + ', ' + state.tokenSource + ')');
      }
      if (state.limit !== null) bits.push('limit=' + state.limit);
      if (state.warnings.length) bits.push('warnings=' + state.warnings.join(','));
      if (!state.init && state.path && state.path !== '/' && state.path !== '/app' && state.path !== '/new') {
        warn(site.id, bits.join(' '));
      } else {
        pass(site.id, bits.join(' '));
      }
    } catch (error) {
      fail(site.id, String(error.message || error));
    }
  }
}

console.log('AI Context Hub health' + (live ? ' (live)' : ' (static)'));
checkStatic();
if (live) await checkLive();
console.log('\nsummary: failures=' + failures + ' warnings=' + warnings);
process.exitCode = failures ? 1 : 0;

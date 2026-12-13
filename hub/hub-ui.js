/* AI Context Hub — injected hub bar.
 * Spike only: one webview, tab navigation by URL, shared last-known badge
 * values via window.name (preserved across same-window navigations).
 */
(function () {
  'use strict';
  if (window.__aiCmHubInstalled) return;
  window.__aiCmHubInstalled = true;

  var SITES = [
    { id: 'chatgpt', label: 'ChatGPT', hosts: ['chatgpt.com', 'chat.openai.com'], url: 'https://chatgpt.com/' },
    { id: 'claude', label: 'Claude', hosts: ['claude.ai'], url: 'https://claude.ai/' },
    { id: 'gemini', label: 'Gemini', hosts: ['gemini.google.com'], url: 'https://gemini.google.com/' },
    { id: 'deepseek', label: 'DeepSeek', hosts: ['chat.deepseek.com'], url: 'https://chat.deepseek.com/' }
  ];
  var NAME_PREFIX = '__aiCmHub:';
  var current = null;

  function siteForHost(host) {
    for (var i = 0; i < SITES.length; i++) {
      if (SITES[i].hosts.indexOf(host) !== -1) return SITES[i];
    }
    return null;
  }

  function readState() {
    try {
      var raw = String(window.name || '');
      if (raw.indexOf(NAME_PREFIX) !== 0) return { pct: {}, collapsed: false };
      var parsed = JSON.parse(raw.slice(NAME_PREFIX.length));
      return {
        pct: parsed && parsed.pct && typeof parsed.pct === 'object' ? parsed.pct : {},
        collapsed: !!(parsed && parsed.collapsed)
      };
    } catch (e) {
      return { pct: {}, collapsed: false };
    }
  }

  function writeState(state) {
    try {
      window.name = NAME_PREFIX + JSON.stringify({
        pct: state.pct || {},
        collapsed: !!state.collapsed
      });
    } catch (e) { }
  }

  function pctNumber(text) {
    var m = String(text || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*%/);
    return m ? parseFloat(m[1]) : null;
  }

  function zoneClass(pct) {
    if (pct === null) return '';
    if (pct >= 80) return 'danger';
    if (pct >= 50) return 'warn';
    return 'ok';
  }

  function build() {
    if (!/^https?:$/.test(location.protocol)) return;
    current = siteForHost(location.hostname);
    if (!current) return;
    if (!document.documentElement) {
      setTimeout(build, 50);
      return;
    }

    var state = readState();
    var host = document.createElement('div');
    host.id = 'ai-cm-hub-host';
    host.style.cssText = 'position:fixed;top:0;left:0;right:0;height:46px;z-index:2147483647;';
    var shadow = host.attachShadow({ mode: 'open' });

    shadow.innerHTML = [
      '<style>',
      ':host{all:initial}',
      '*{box-sizing:border-box}',
      '.bar{height:46px;display:flex;align-items:center;gap:8px;padding:0 10px;background:rgba(11,13,19,.94);border-bottom:1px solid #252b3b;color:#e8eaf1;font:13px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;backdrop-filter:blur(12px);}',
      '.brand{display:flex;align-items:center;gap:7px;font-weight:700;color:#e8eaf1;white-space:nowrap;padding-right:4px}',
      '.mark{width:20px;height:20px;border-radius:6px;background:conic-gradient(#7c9cff 0 72%,#2a2f45 72% 100%);display:grid;place-items:center}',
      '.mark:after{content:"";width:10px;height:10px;border-radius:50%;background:#0b0d13}',
      '.tabs{display:flex;align-items:center;gap:4px;min-width:0;overflow:hidden}',
      'button{font:inherit;color:inherit;border:0;background:transparent;cursor:pointer}',
      '.tab{position:relative;display:flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:8px;color:#a2a9bd;white-space:nowrap}',
      '.tab:hover{background:#1a1f2e;color:#e8eaf1}',
      '.tab.active{background:#1a1f2e;color:#e8eaf1}',
      '.dot{width:6px;height:6px;border-radius:50%;background:#3a4155;display:block}',
      '.dot.ok{background:#5eead4}.dot.warn{background:#f5b35c}.dot.danger{background:#ff6b6b}',
      '.spacer{flex:1}',
      '.badge{display:flex;align-items:center;gap:6px;height:30px;padding:0 10px;border:1px solid #252b3b;border-radius:999px;background:#151925;white-space:nowrap}',
      '.badge .pct{font-weight:700;color:#a2a9bd}.badge .pct.ok{color:#5eead4}.badge .pct.warn{color:#f5b35c}.badge .pct.danger{color:#ff6b6b}',
      '.badge .label{color:#a2a9bd;font-size:11px}',
      '.collapse{width:30px;height:30px;border-radius:8px;color:#a2a9bd;font-size:16px}',
      '.collapse:hover{background:#1a1f2e;color:#e8eaf1}',
      ':host(.collapsed) .bar{display:none}',
      ':host(.collapsed)::after{content:"AI";position:fixed;top:8px;left:50%;transform:translateX(-50%);padding:6px 10px;border:1px solid #252b3b;border-radius:999px;background:rgba(11,13,19,.92);color:#e8eaf1;font:700 11px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;cursor:pointer;backdrop-filter:blur(10px)}',
      '@media(max-width:720px){.brand span{display:none}.tab{padding:0 7px}.badge .label{display:none}}',
      '</style>',
      '<div class="bar">',
      '  <div class="brand"><span class="mark"></span><span>AI Context Hub</span></div>',
      '  <div class="tabs">',
      SITES.map(function (s) {
        return '<button class="tab" data-site="' + s.id + '" type="button">' +
          '<span class="dot" data-dot="' + s.id + '"></span>' + s.label + '</button>';
      }).join(''),
      '  </div>',
      '  <span class="spacer"></span>',
      '  <div class="badge"><span class="pct" data-pct>—</span><span class="label">context</span></div>',
      '  <button class="collapse" type="button" title="Hide hub bar" aria-label="Hide hub bar">—</button>',
      '</div>'
    ].join('');

    document.documentElement.appendChild(host);
    document.documentElement.style.setProperty('padding-top', '46px', 'important');

    var pctEl = shadow.querySelector('[data-pct]');
    var tabs = Array.prototype.slice.call(shadow.querySelectorAll('.tab'));
    var dots = {};
    Array.prototype.forEach.call(shadow.querySelectorAll('[data-dot]'), function (d) {
      dots[d.getAttribute('data-dot')] = d;
    });

    function setCollapsed(collapsed) {
      state.collapsed = !!collapsed;
      writeState(state);
      if (collapsed) {
        host.classList.add('collapsed');
        host.style.height = '0';
        document.documentElement.style.removeProperty('padding-top');
      } else {
        host.classList.remove('collapsed');
        host.style.height = '46px';
        document.documentElement.style.setProperty('padding-top', '46px', 'important');
      }
    }

    function renderDots() {
      SITES.forEach(function (s) {
        var pct = pctNumber(state.pct[s.id]);
        var dot = dots[s.id];
        if (!dot) return;
        dot.className = 'dot ' + zoneClass(pct);
      });
    }

    tabs.forEach(function (tab) {
      var id = tab.getAttribute('data-site');
      tab.classList.toggle('active', !!current && id === current.id);
      tab.addEventListener('click', function () {
        var site = SITES.filter(function (s) { return s.id === id; })[0];
        if (!site || (current && site.id === current.id)) return;
        location.assign(site.url);
      });
    });

    shadow.querySelector('.collapse').addEventListener('click', function () {
      setCollapsed(true);
    });
    host.addEventListener('click', function () {
      if (host.classList.contains('collapsed')) setCollapsed(false);
    });

    function updateBadge() {
      var el = document.querySelector('#ai-context-widget .ai-widget-text');
      var text = el ? String(el.textContent || '').trim() : '';
      var pct = pctNumber(text);
      if (pct !== null) {
        state.pct[current.id] = text;
        writeState(state);
      }
      pctEl.textContent = text || '—';
      pctEl.className = 'pct ' + zoneClass(pct);
      renderDots();
    }

    updateBadge();
    setInterval(updateBadge, 800);
    if (typeof MutationObserver === 'function') {
      try {
        new MutationObserver(updateBadge).observe(document.body || document.documentElement, {
          childList: true,
          subtree: true,
          characterData: true
        });
      } catch (e) { }
    }

    if (state.collapsed) setCollapsed(true);
    renderDots();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build, { once: true });
  } else {
    build();
  }
})();

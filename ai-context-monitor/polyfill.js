// Р—Р°РіР»СѓС€РєРё РґР»СЏ Р»РѕРіРіРµСЂР° Рё РѕС‚Р»Р°РґРѕС‡РЅС‹С… С„СѓРЅРєС†РёР№ СЂР°СЃС€РёСЂРµРЅРёСЏ
if (typeof window.debugLog === 'undefined') {
  window.debugLog = function(...args) {
    console.log('[AI CM DEBUG]', ...args);
  };
}
if (typeof window.__aiCmSetDebugLogs === 'undefined') {
  window.__aiCmSetDebugLogs = function() {};
}

// Р­РјСѓР»СЏС‚РѕСЂ Chrome API РґР»СЏ Pake / Tauri
(function() {
  window.chrome = window.chrome || {};

  var messageListeners = [];
  var storageListeners = [];

  var onMessageStub = {
    addListener: function(fn) {
      if (typeof fn === 'function' && !messageListeners.includes(fn)) {
        messageListeners.push(fn);
      }
    },
    removeListener: function(fn) {
      messageListeners = messageListeners.filter(function(l) { return l !== fn; });
    },
    hasListener: function(fn) { return messageListeners.includes(fn); }
  };

  var onChangedStub = {
    addListener: function(fn) {
      if (typeof fn === 'function' && !storageListeners.includes(fn)) {
        storageListeners.push(fn);
      }
    },
    removeListener: function(fn) {
      storageListeners = storageListeners.filter(function(l) { return l !== fn; });
    }
  };

  function createEventStub() {
    return {
      addListener: function() {},
      removeListener: function() {},
      hasListener: function() { return false; },
      dispatch: function() {}
    };
  }

  // Runtime API
  window.chrome.runtime = window.chrome.runtime || {};
  window.chrome.runtime.id = 'pake-ai-context-monitor';
  window.chrome.runtime.getURL = window.chrome.runtime.getURL || function(path) { return path; };
  window.chrome.runtime.getManifest = window.chrome.runtime.getManifest || function() {
    return { version: '2.5.1', manifest_version: 3, name: 'AI Context Monitor' };
  };
  window.chrome.runtime.onMessage = onMessageStub;
  window.chrome.runtime.onInstalled = createEventStub();
  window.chrome.runtime.onStartup = createEventStub();
  window.chrome.runtime.lastError = null;

  // РћС‚РїСЂР°РІРєР° СЃРѕРѕР±С‰РµРЅРёР№ РјРµР¶РґСѓ С„РѕРЅРѕРІС‹Рј СЃРµСЂРІРёСЃРѕРј Рё СЃС‚СЂР°РЅРёС†РµР№
  // Options iframe bridge: srcdoc iframe has its own JS realm/polyfill, so
  // forward runtime messages to the parent content script (manual export,
  // diagnostics, stats in the embedded options page).
  if (typeof window !== 'undefined' && window.__AI_CM_OPTIONS_FRAME__ !== true) {
    try {
      window.addEventListener('message', function(ev) {
        var d = ev && ev.data;
        if (!d || d.__aiCmMsgRequest !== 1) return;
        try {
          window.chrome.runtime.sendMessage(d.message, function(response) {
            try { ev.source.postMessage({ __aiCmMsgResponse: 1, id: d.id, response: response }, '*'); } catch (e) {}
          });
        } catch (e) {
          try { ev.source.postMessage({ __aiCmMsgResponse: 1, id: d.id }, '*'); } catch (e2) {}
        }
      });
    } catch (e) {}
  }

  window.chrome.runtime.sendMessage = function(message, callback) {
    if (window.__AI_CM_OPTIONS_FRAME__ === true && window.parent && window.parent !== window) {
      return new Promise(function(resolve) {
        var id = 'm' + Date.now() + '_' + Math.random().toString(36).slice(2);
        var done = false;
        var onMsg = function(ev) {
          var d = ev && ev.data;
          if (!d || d.__aiCmMsgResponse !== 1 || d.id !== id) return;
          finish(d.response);
        };
        var finish = function(response) {
          if (done) return;
          done = true;
          try { window.removeEventListener('message', onMsg); } catch (e) {}
          if (callback) callback(response);
          resolve(response);
        };
        window.addEventListener('message', onMsg);
        try {
          window.parent.postMessage({ __aiCmMsgRequest: 1, id: id, message: message }, '*');
        } catch (e) {
          finish(undefined);
        }
        setTimeout(function() { finish(undefined); }, 30000);
      });
    }
    return new Promise(function(resolve) {
      var responded = false;
      var sender = { id: 'pake-ai-context-monitor', tab: { id: 1 } };

      var sendResponse = function(response) {
        if (!responded) {
          responded = true;
          if (callback) callback(response);
          resolve(response);
        }
      };

      var asyncResponse = false;
      var listeners = messageListeners.slice();
      listeners.forEach(function(listener) {
        try {
          if (listener(message, sender, sendResponse) === true) asyncResponse = true;
        } catch (e) {
          console.error('[AI CM Polyfill] РћС€РёР±РєР° РѕР±СЂР°Р±РѕС‚С‡РёРєР°:', e);
        }
      });

      if (!responded) {
        setTimeout(function() {
          if (!responded) {
            responded = true;
            if (callback) callback();
            resolve();
          }
        }, asyncResponse ? 30000 : 10);
      }
    });
  };

  // Storage API
  window.chrome.storage = window.chrome.storage || {};
  window.chrome.storage.onChanged = onChangedStub;

  // РќР°СЃС‚СЂРѕР№РєРё РѕС‚РєСЂС‹РІР°СЋС‚СЃСЏ РІ iframe РїРѕРІРµСЂС… СЃС‚СЂР°РЅРёС†С‹ (Р°РЅР°Р»РѕРі РёРєРѕРЅРєРё СЂР°СЃС€РёСЂРµРЅРёСЏ).
  // Р—Р°РїРёСЃСЊ РёР· iframe РґРѕР»Р¶РЅР° СЃСЂР°Р·Сѓ РґРѕС…РѕРґРёС‚СЊ РґРѕ content.js РІ СЂРѕРґРёС‚РµР»СЊСЃРєРѕРј РѕРєРЅРµ.
  var IS_OPTIONS_FRAME = (typeof window !== 'undefined') && window.__AI_CM_OPTIONS_FRAME__ === true;

  function notifyStorage(changes, area) {
    storageListeners.forEach(function(listener) {
      try { listener(changes, area); } catch (e) {}
    });
    if (IS_OPTIONS_FRAME) {
      try { parent.postMessage({ __aiCmStorage: 1, changes: changes, area: area }, '*'); } catch (e) {}
    }
  }

  // Hub-only bridge: the Rust shell applies settings without reloading the page.
  // It is not part of the extension/desktop bundle.
  window.__aiCmHubNotifyStorage = function(changes, area) {
    try { notifyStorage(changes || {}, area === 'sync' ? 'sync' : 'local'); } catch (e) {}
  };

  function readStored(store, key) {
    var raw = store.getItem('ai_cm_' + key);
    if (raw === null) return undefined;
    try { return JSON.parse(raw); } catch (e) { return raw; }
  }

  if (!window.chrome.storage.local) {
    window.chrome.storage.local = {
      get: function(keys, callback) {
        var res = {};
        var defaults = {
          showWidget: true,
          showBadge: true,
          enabled: true,
          aiCmAutoExport: false,
          aiCmAutoExportPct: 90,
          aiCmAutoExportFmt: 'txt',
          aiCmIncludeHiddenInExport: false
          // ai_cm_safe_pct_<site> РќР• Р·Р°РґР°С‘Рј: РєР°Рє Рё РІ Chrome, РїРѕСЂРѕРі РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ
          // РЅРµ Р·Р°РґР°РЅ (100% РѕРєРЅР°), РїРѕРєР° РїРѕР»СЊР·РѕРІР°С‚РµР»СЊ СЃР°Рј РЅРµ РІС‹СЃС‚Р°РІРёС‚ РµРіРѕ РІ РїР°РЅРµР»Рё.
        };

        var keysArr = Array.isArray(keys) ? keys : (typeof keys === 'object' && keys !== null ? Object.keys(keys) : [keys]);

        keysArr.forEach(function(k) {
          var val = readStored(localStorage, k);
          if (val !== undefined) {
            res[k] = val;
          } else {
            res[k] = defaults[k] !== undefined ? defaults[k] : true;
          }
        });

        if (typeof keys === 'object' && !Array.isArray(keys) && keys !== null) {
          Object.keys(keys).forEach(function(k) {
            if (res[k] === undefined) res[k] = keys[k];
          });
        }

        if (callback) callback(res);
        return Promise.resolve(res);
      },
      set: function(obj, callback) {
        var changes = {};
        if (obj && typeof obj === 'object') {
          Object.keys(obj).forEach(function(k) {
            var oldVal = readStored(localStorage, k);
            var newVal = obj[k];
            localStorage.setItem('ai_cm_' + k, typeof newVal === 'object' ? JSON.stringify(newVal) : newVal);
            changes[k] = { oldValue: oldVal, newValue: newVal };
          });
        }
        notifyStorage(changes, 'local');
        if (callback) callback();
        return Promise.resolve();
      },
      remove: function(keys, callback) {
        var arr = Array.isArray(keys) ? keys : [keys];
        var changes = {};
        arr.forEach(function(k) {
          var oldVal = readStored(localStorage, k);
          if (oldVal !== undefined) {
            localStorage.removeItem('ai_cm_' + k);
            changes[k] = { oldValue: oldVal, newValue: undefined };
          }
        });
        if (Object.keys(changes).length) notifyStorage(changes, 'local');
        if (callback) callback();
        return Promise.resolve();
      },
      getKeys: function(callback) {
        var keys = [];
        try {
          for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && k.indexOf('ai_cm_') === 0) keys.push(k.slice(6));
          }
        } catch (e) {}
        if (callback) callback(keys);
        return Promise.resolve(keys);
      }
    };
  }

  // session: РєР°Рє РІ Chrome вЂ” РѕС‚РґРµР»СЊРЅРѕРµ С…СЂР°РЅРёР»РёС‰Рµ (BYOK-РєР»СЋС‡Рё РЅРµ РґРѕР»Р¶РЅС‹ РїРѕРїР°РґР°С‚СЊ РІ local)
  if (!window.chrome.storage.session) {
    window.chrome.storage.session = {
      get: function(keys, callback) {
        var res = {};
        var keysArr = Array.isArray(keys) ? keys : (typeof keys === 'object' && keys !== null ? Object.keys(keys) : [keys]);
        keysArr.forEach(function(k) {
          var val = readStored(sessionStorage, 'sess_' + k);
          if (val !== undefined) res[k] = val;
        });
        if (callback) callback(res);
        return Promise.resolve(res);
      },
      set: function(obj, callback) {
        var changes = {};
        if (obj && typeof obj === 'object') {
          Object.keys(obj).forEach(function(k) {
            var oldVal = readStored(sessionStorage, 'sess_' + k);
            var newVal = obj[k];
            sessionStorage.setItem('ai_cm_sess_' + k, typeof newVal === 'object' ? JSON.stringify(newVal) : newVal);
            changes[k] = { oldValue: oldVal, newValue: newVal };
          });
        }
        notifyStorage(changes, 'session');
        if (callback) callback();
        return Promise.resolve();
      },
      remove: function(keys, callback) {
        var arr = Array.isArray(keys) ? keys : [keys];
        var changes = {};
        arr.forEach(function(k) {
          var oldVal = readStored(sessionStorage, 'sess_' + k);
          if (oldVal !== undefined) {
            sessionStorage.removeItem('ai_cm_sess_' + k);
            changes[k] = { oldValue: oldVal, newValue: undefined };
          }
        });
        if (Object.keys(changes).length) notifyStorage(changes, 'session');
        if (callback) callback();
        return Promise.resolve();
      }
    };
  }

  window.chrome.storage.sync = window.chrome.storage.local;

  if (!IS_OPTIONS_FRAME) {
    try {
      window.addEventListener('message', function(ev) {
        var d = ev && ev.data;
        if (!d || d.__aiCmStorage !== 1 || !d.changes) return;
        storageListeners.forEach(function(listener) {
          try { listener(d.changes, d.area || 'local'); } catch (e) {}
        });
      });
    } catch (e) {}
  }

  // Tabs API
  window.chrome.tabs = window.chrome.tabs || {};
  window.chrome.tabs.query = function(q, cb) {
    var href = (typeof location !== 'undefined' ? location.href : '');
    var title = (typeof document !== 'undefined' ? document.title : '');
    // РќР°СЃС‚СЂРѕР№РєРё Р¶РёРІСѓС‚ РІ srcdoc-iframe: Р°РєС‚РёРІРЅР°СЏ "РІРєР»Р°РґРєР°" вЂ” СЌС‚Рѕ СЂРѕРґРёС‚РµР»СЊСЃРєР°СЏ СЃС‚СЂР°РЅРёС†Р°.
    if (IS_OPTIONS_FRAME) {
      try { if (parent && parent.location) href = parent.location.href; } catch (e) {}
      try { if (parent && parent.document) title = parent.document.title; } catch (e) {}
    }
    var tab = { id: 1, active: true, currentWindow: true, url: href, title: title };
    if (cb) cb([tab]);
    return Promise.resolve([tab]);
  };
  window.chrome.tabs.sendMessage = function(tabId, message, callback) {
    return window.chrome.runtime.sendMessage(message, callback);
  };
  window.chrome.tabs.create = function(opts, cb) {
    try { if (opts && opts.url) window.open(opts.url, '_blank'); } catch (e) {}
    if (cb) cb();
  };
  window.chrome.tabs.onUpdated = createEventStub();
  window.chrome.tabs.onActivated = createEventStub();

  window.chrome.action = window.chrome.action || {
    setIcon: function() {}, setBadgeText: function() {}, setBadgeBackgroundColor: function() {}
  };
})();


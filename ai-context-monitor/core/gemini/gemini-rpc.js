(function() {
  if (typeof window !== "undefined" && window.AiCmGeminiRpc) return;
  var D = null;
  function __bind(d) {
    D = d;
  }
  var STREAM_USER_RPCIDS = { I4z33b: 1, aPya6c: 1 };
  var STREAM_MODEL_RPCIDS = { Bsxleb: 1, TUa2Cd: 1 };
  function isBatchexecuteRpc(url) {
    return !!url && url.indexOf("batchexecute") !== -1;
  }
  function isHistoryRpc(url) {
    return isBatchexecuteRpc(url) && url.indexOf("hNvQHb") !== -1;
  }
  function isConversationFeedRpc(url) {
    if (!url || url.indexOf("batchexecute") === -1) return false;
    if (url.indexOf("hNvQHb") !== -1) return false;
    var u = url;
    try {
      u = decodeURIComponent(url);
    } catch (e) {
    }
    return u.indexOf("/app/") !== -1;
  }
  function isIngestRpc(url) {
    return isHistoryRpc(url) || isConversationFeedRpc(url);
  }
  function extractRpcIdsFromUrl(url) {
    try {
      var m = url.match(/[?&]rpcids=([^&]+)/);
      if (m) {
        try {
          return decodeURIComponent(m[1]);
        } catch (e) {
          return m[1];
        }
      }
    } catch (e) {
    }
    return "";
  }
  function streamRpcidOf(url) {
    var ids = extractRpcIdsFromUrl(url);
    if (!ids) return "";
    var parts = ids.split(",");
    for (var i = 0; i < parts.length; i++) {
      var p = String(parts[i]).trim();
      if (STREAM_USER_RPCIDS[p] || STREAM_MODEL_RPCIDS[p]) return p;
    }
    return "";
  }
  function isStreamIngestRpc(url) {
    return !!streamRpcidOf(url);
  }
  function streamGetLogic() {
    try {
      if (typeof window !== "undefined" && window.GeminiInterceptLogic && window.GeminiInterceptLogic.extractStreamUserTurn) return window.GeminiInterceptLogic;
      if (typeof self !== "undefined" && self.GeminiInterceptLogic && self.GeminiInterceptLogic.extractStreamUserTurn) return self.GeminiInterceptLogic;
    } catch (e) {
    }
    return null;
  }
  function provisionalStreamIngest(raw, rpcid) {
    try {
      if (!STREAM_USER_RPCIDS[rpcid] && !STREAM_MODEL_RPCIDS[rpcid]) return 0;
      var P = streamGetLogic();
      if (!P) return 0;
      var t = null;
      if (STREAM_USER_RPCIDS[rpcid]) t = P.extractStreamUserTurn(raw);
      else t = P.extractStreamModelTurn(raw);
      if (!t || !t.id || !t.text) return 0;
      debugLog("log", "[AI CM][stream-ingest] rpcid=" + rpcid + " role=" + t.role + " id=" + t.id + " textLen=" + t.text.length);
      var netRole = t.role === "me" || t.role === "user" ? "user" : "assistant";
      return D.ingest("", {
        turns: [{
          id: String(t.id) + "_" + netRole,
          text: t.text,
          modelName: "",
          ts: Date.now(),
          role: netRole,
          turnId: t.turnId || null,
          r1: null
        }],
        srcOverride: "stream",
        preservePagination: true,
        emitOnlyIfAdded: true
      });
    } catch (e) {
      return 0;
    }
  }
  function captureHeadersFromInit(input, init) {
    var h = {};
    try {
      if (typeof Request !== "undefined" && input instanceof Request && input.headers && typeof input.headers.forEach === "function") {
        input.headers.forEach(function(v, k2) {
          h[k2] = v;
        });
      }
    } catch (e) {
    }
    try {
      if (init && init.headers) {
        var hh = init.headers;
        if (hh && typeof hh.forEach === "function") {
          hh.forEach(function(v, k2) {
            h[k2] = v;
          });
        } else if (Array.isArray(hh)) {
          for (var i = 0; i < hh.length; i++) if (hh[i] && hh[i][0]) h[hh[i][0]] = hh[i][1];
        } else if (typeof hh === "object") {
          for (var k in hh) h[k] = hh[k];
        }
      }
    } catch (e) {
    }
    return h;
  }
  function parseAtFromBody(bodyStr) {
    if (typeof bodyStr !== "string") return "";
    var m = bodyStr.match(/(?:^|&)at=([^&]*)/);
    return m ? m[1] : "";
  }
  function parseReqIdFromUrl(url) {
    var m = url.match(/[?&]_reqid=(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }
  function wizStr(field) {
    try {
      var w = typeof window !== "undefined" ? window.WIZ_global_data : null;
      return w && typeof w[field] === "string" ? w[field] : "";
    } catch (e) {
      return "";
    }
  }
  function convIdFromBody(bodyStr) {
    try {
      if (typeof bodyStr !== "string") return "";
      var m = bodyStr.match(/(?:^|&)f\.req=([^&]*)/);
      if (!m) return "";
      var decoded = decodeURIComponent(m[1]);
      var outer = JSON.parse(decoded);
      var innerStr = outer[0][0][1];
      var slots = JSON.parse(innerStr);
      var raw = slots[0];
      if (typeof raw === "string" && raw.indexOf("c_") === 0) return raw.slice(2);
      return "";
    } catch (e) {
      return "";
    }
  }
  function diagCursorFromBody(bodyStr) {
    try {
      if (typeof bodyStr !== "string" || !bodyStr) return;
      var params = new URLSearchParams(bodyStr);
      var freq = params.get("f.req");
      if (!freq) return;
      var diagOuter = JSON.parse(freq);
      var diagInner = diagOuter[0][0][1];
      if (typeof diagInner !== "string") return;
      var diagSlots = JSON.parse(diagInner);
      var diagCur = diagSlots[2];
      if (typeof diagCur === "string" && diagCur.length) {
        debugLog("log", "[AI CM][cursor-diag] req-cursor len=" + diagCur.length + " head=" + JSON.stringify(diagCur.slice(0, 12)) + " tail=" + JSON.stringify(diagCur.slice(-12)) + " b64=" + (/^[A-Za-z0-9+/=]+$/.test(diagCur) ? "yes" : "no") + " convId=" + (D.getConvId() || "(none)"));
      }
    } catch (e) {
    }
  }
  function shadowCursorFromRest(outer) {
    try {
      if (!Array.isArray(outer) || !Array.isArray(outer[0])) return null;
      var shRest = outer[0].slice(3);
      var found = null;
      (function walk(n) {
        if (found) return;
        if (typeof n === "string") {
          if (n.length >= 40 && /^[A-Za-z0-9+/=]+$/.test(n)) found = n;
          return;
        }
        if (Array.isArray(n)) for (var i = 0; i < n.length; i++) walk(n[i]);
      })(shRest);
      return found;
    } catch (e) {
      return null;
    }
  }
  var MODEL_SLUG_RE = /(?<![\w-])(gemini-\d+(?:\.\d+)*-(?:flash|pro|ultra)(?:-lite)?)(?![\w-])/gi;
  var MODEL_FAMILY_RANK = { pro: 3, ultra: 2, flash: 1 };
  function modelVersionParts(slug) {
    var m = /^gemini-([\d.]+)-/.exec(slug);
    if (!m) return [0];
    var raw = m[1].split(".");
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var n = parseInt(raw[i], 10);
      out.push(isNaN(n) ? 0 : n);
    }
    return out;
  }
  function compareModelVersions(a, b) {
    var len = a.length > b.length ? a.length : b.length;
    for (var i = 0; i < len; i++) {
      var d = (i < a.length ? a[i] : 0) - (i < b.length ? b[i] : 0);
      if (d) return d;
    }
    return 0;
  }
  function modelSlugRank(slug) {
    var fam = /^gemini-[\d.]+-(flash|pro|ultra)/.exec(slug);
    var rank = fam && MODEL_FAMILY_RANK[fam[1]] || 0;
    return rank * 2 + (/-lite$/.test(slug) ? 0 : 1);
  }
  function captureModelSlugFromBody(str) {
    if (typeof str !== "string" || !str) return "";
    var all = str.match(MODEL_SLUG_RE);
    if (!all || !all.length) return "";
    var best = all[0].toLowerCase();
    var bestVer = modelVersionParts(best);
    var bestRank = modelSlugRank(best);
    for (var i = 1; i < all.length; i++) {
      var slug = all[i].toLowerCase();
      var ver = modelVersionParts(slug);
      var rank = modelSlugRank(slug);
      var cmp = compareModelVersions(ver, bestVer);
      if (cmp > 0 || cmp === 0 && rank > bestRank) {
        best = slug;
        bestVer = ver;
        bestRank = rank;
      }
    }
    return best;
  }
  function buildWizBaseUrl(convId) {
    try {
      var origin = typeof location !== "undefined" && location.origin ? location.origin : "https://gemini.google.com";
      var path = typeof location !== "undefined" && location.pathname ? location.pathname : "/u/1/app/" + convId;
      var bl = wizStr("cfb2h");
      var sid = wizStr("FdrFJe");
      var hl = "en";
      try {
        hl = String(document.documentElement.lang || navigator.language || "en").split("-")[0] || "en";
      } catch (eHl) {
        hl = "en";
      }
      var u = origin + "/_/BardChatUi/data/batchexecute?rpcids=hNvQHb&source-path=" + encodeURIComponent(path);
      if (bl) u += "&bl=" + encodeURIComponent(bl);
      if (sid) u += "&f.sid=" + encodeURIComponent(sid);
      u += "&hl=" + encodeURIComponent(hl) + "&rt=c";
      return u;
    } catch (eWizUrl) {
      return "";
    }
  }
  function ensureActiveMeta() {
    try {
      if (!D) return false;
      var cid = typeof D.getConvId === "function" ? D.getConvId() || "" : "";
      if (!D.lastAtEncoded) D.lastAtEncoded = wizStr("SNlM0e");
      var hOk = { ct: false, sd: false };
      for (var hk in D.lastHeaders) {
        var hl = String(hk).toLowerCase();
        if (hl === "content-type") hOk.ct = true;
        else if (hl === "x-same-domain") hOk.sd = true;
      }
      if (!hOk.ct || !hOk.sd) {
        var hf = {};
        for (var fk in D.lastHeaders) hf[fk] = D.lastHeaders[fk];
        if (!hOk.ct) hf["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8";
        if (!hOk.sd) hf["x-same-domain"] = "1";
        D.lastHeaders = hf;
      }
      if (!D.lastBaseUrl && cid) D.lastBaseUrl = buildWizBaseUrl(cid);
      return !!(D.lastAtEncoded && D.lastBaseUrl && D.lastHeaders);
    } catch (eEnsure) {
      return false;
    }
  }
  function rememberSiteMeta(url, headers, bodyStr) {
    if (!isBatchexecuteRpc(url)) return;
    if (isHistoryRpc(url)) diagCursorFromBody(bodyStr);
    if (headers) {
      var keys = Object.keys(headers);
      if (keys.length) {
        var merged = {};
        for (var mk in D.lastHeaders) merged[mk] = D.lastHeaders[mk];
        for (var i = 0; i < keys.length; i++) merged[keys[i]] = headers[keys[i]];
        D.lastHeaders = merged;
      }
    }
    var at = parseAtFromBody(bodyStr);
    if (at) D.lastAtEncoded = at;
    if (!D.lastBaseUrl || isHistoryRpc(url)) D.lastBaseUrl = url;
    var rid = parseReqIdFromUrl(url);
    if (rid) D.lastReqId = rid;
  }
  function buildActiveBodyWith(token) {
    var convId = D.getConvId();
    var at = D.lastAtEncoded || wizStr("SNlM0e");
    if (!convId || !at) return "";
    var slots = ["c_" + convId, 10, token, 1, [0], [4], null, 1];
    var inner = JSON.stringify(slots);
    var outer = [[["hNvQHb", inner, null, "generic"]]];
    return "f.req=" + encodeURIComponent(JSON.stringify(outer)) + "&at=" + at + "&";
  }
  function buildActiveBody() {
    return buildActiveBodyWith(null);
  }
  function buildActiveUrl() {
    D.activeSeq++;
    var base = D.lastBaseUrl;
    if (!base) return "";
    if (/[?&]rpcids=/.test(base)) base = base.replace(/([?&])rpcids=[^&]*/, "$1rpcids=hNvQHb");
    else base += (base.indexOf("?") === -1 ? "?" : "&") + "rpcids=hNvQHb";
    try {
      var path = typeof location !== "undefined" && location.pathname ? location.pathname : "";
      if (path) {
        var encPath = encodeURIComponent(path);
        if (/[?&]source-path=/.test(base)) base = base.replace(/([?&])source-path=[^&]*/, "$1source-path=" + encPath);
        else base += (base.indexOf("?") === -1 ? "?" : "&") + "source-path=" + encPath;
      }
    } catch (ePath) {
    }
    var next = (D.lastReqId || 1e6) + D.activeSeq * 7;
    if (/_reqid=\d+/.test(base)) return base.replace(/_reqid=\d+/, "_reqid=" + next);
    return base + (base.indexOf("?") === -1 ? "?" : "&") + "_reqid=" + next;
  }
  var Api = {
    __bind,
    isBatchexecuteRpc,
    isHistoryRpc,
    isConversationFeedRpc,
    isIngestRpc,
    extractRpcIdsFromUrl,
    streamRpcidOf,
    isStreamIngestRpc,
    streamGetLogic,
    provisionalStreamIngest,
    captureHeadersFromInit,
    parseAtFromBody,
    parseReqIdFromUrl,
    convIdFromBody,
    diagCursorFromBody,
    shadowCursorFromRest,
    captureModelSlugFromBody,
    rememberSiteMeta,
    ensureActiveMeta,
    buildActiveBodyWith,
    buildActiveBody,
    buildActiveUrl
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Api;
  if (typeof window !== "undefined") window.AiCmGeminiRpc = Api;
})();

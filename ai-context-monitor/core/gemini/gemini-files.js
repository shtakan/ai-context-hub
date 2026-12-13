(function() {
  if (typeof window !== "undefined" && window.AiCmGeminiFiles) return;
  var D = null;
  var Fn = {};
  var GF_CONCURRENCY = 2;
  var GF_TEXT_CAP = 2e5;
  var GF_TOTAL_CAP = 2e6;
  var GF_SECTION_TEXT_CAP = 2e3;
  var GF_TIMEOUT_MS = 15e3;
  var GF_EMIT_DEBOUNCE_MS = 250;
  var GF_DRAIN_TIMEOUT_MS = 6e3;
  var GF_SITE = "gemini";
  var GF_BODY_MAX = 16 * 1024 * 1024;
  var GF_PDF_MAX = 10 * 1024 * 1024;
  var GF_PDF_TIMEOUT_MS = 15e3;
  var gfMsgs = {};
  var gfCharsByChat = {};
  var gfQueue = [];
  var gfQueueByKey = {};
  var gfActive = 0;
  var gfActiveByChat = {};
  var gfRecsByKey = {};
  var gfEpoch = 0;
  var gfEmitTimer = null;
  var gfEmitChatId = "";
  var gfDrainWaiters = [];
  function gfStr(v) {
    return typeof v === "string" ? v : "";
  }
  function gfNum(v) {
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string" && /^\d+$/.test(v)) return Number(v);
    return 0;
  }
  function gfMsgKey(convId, msgId) {
    return gfStr(convId) + "\0" + gfStr(msgId);
  }
  function gfDedupeKey(convId, ref) {
    var pos = ref && typeof ref.pos === "number" && isFinite(ref.pos) && ref.pos >= 0 ? Math.floor(ref.pos) : -1;
    return gfStr(convId) + "|" + gfStr(ref && ref.name) + "|" + (gfNum(ref && ref.size) || 0) + "|" + pos;
  }
  function gfCurrentConvId() {
    try {
      if (D && typeof D.getConvId === "function") return gfStr(D.getConvId());
      if (D && typeof D.currentChatId === "string") return D.currentChatId;
    } catch (eConv) {
    }
    return "";
  }
  function gfBridgeDetail(ev) {
    var raw = ev && ev.detail !== void 0 ? ev.detail : null;
    if (typeof raw !== "string") return raw || null;
    try {
      return JSON.parse(raw);
    } catch (eBd) {
      return null;
    }
  }
  function gfDiag(tag, fields) {
    try {
      if (typeof aiCmDiagLine === "function") {
        aiCmDiagLine("gemini-files-" + tag, fields);
        return;
      }
      if (D && typeof D.diagLine === "function") D.diagLine("files-" + tag, fields);
    } catch (eDiag) {
    }
  }
  function gfWarn(tag, msg, e) {
    if (typeof aiCmDiagWarn === "function") aiCmDiagWarn(tag, msg, e);
  }
  function gfBytes(n) {
    var v = gfNum(n);
    return v > 0 ? String(v) + " \u0411" : "\u0440\u0430\u0437\u043C\u0435\u0440 \u043D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u0435\u043D";
  }
  function gfUtf8Bytes(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 128) {
        n += 1;
        continue;
      }
      if (c < 2048) {
        n += 2;
        continue;
      }
      if (c >= 55296 && c <= 56319 && i + 1 < s.length) {
        var c2 = s.charCodeAt(i + 1);
        if (c2 >= 56320 && c2 <= 57343) {
          n += 4;
          i++;
          continue;
        }
      }
      n += 3;
    }
    return n;
  }
  function gfFileSizeLabel(size, body) {
    var bytes = gfNum(size);
    if (!(bytes > 0)) bytes = gfUtf8Bytes(gfStr(body));
    if (!(bytes > 0)) return "\u0440\u0430\u0437\u043C\u0435\u0440 \u043D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u0435\u043D";
    if (bytes >= 1024 * 1024) return Math.round(bytes / (1024 * 1024) * 10) / 10 + " MB";
    if (bytes >= 1024) return Math.round(bytes / 1024 * 10) / 10 + " KB";
    return String(bytes) + " \u0411";
  }
  function gfRefFromNode(n) {
    try {
      if (!Array.isArray(n)) return null;
      var name = typeof n[2] === "string" ? n[2].trim() : "";
      if (!name) return null;
      var mime = typeof n[11] === "string" ? n[11] : "";
      var type = typeof n[1] === "number" ? n[1] : 0;
      var token = typeof n[5] === "string" ? n[5] : "";
      var img = typeof n[3] === "string" ? n[3] : "";
      var tail = n ? n[15] : null;
      var size = Array.isArray(tail) && typeof tail[2] === "number" && isFinite(tail[2]) && tail[2] > 0 ? tail[2] : 0;
      var dl = "";
      var urls = [];
      (function walk(v) {
        if (typeof v === "string") {
          if (v) urls.push(v);
          if (!dl && v.indexOf("contribution.usercontent.google.com/download") !== -1) dl = v;
        } else if (Array.isArray(v)) {
          for (var i = 0; i < v.length; i++) walk(v[i]);
        }
      })(n[7]);
      return {
        name,
        mime,
        type,
        token,
        size,
        img,
        dl,
        urls,
        // pos проставляет gfCollectTurnFiles: индекс узла в кумулятивном списке.
        pos: -1,
        isImage: type === 1 || /^image\//i.test(mime)
      };
    } catch (e) {
      return null;
    }
  }
  function gfCollectTurnFiles(turn) {
    var out = [];
    try {
      var arr = turn[2][0][4][0][4];
      if (!Array.isArray(arr)) return out;
      for (var i = 0; i < arr.length; i++) {
        var ref = gfRefFromNode(arr[i]);
        if (ref) {
          ref.pos = i;
          out.push(ref);
        }
      }
    } catch (e) {
    }
    return out;
  }
  function gfNormalizeRef(o) {
    if (Array.isArray(o)) return gfRefFromNode(o);
    if (!o || typeof o !== "object") return null;
    var name = gfStr(o.name).trim();
    if (!name) return null;
    var mime = gfStr(o.mime);
    var type = gfNum(o.type);
    return {
      name,
      mime,
      type,
      token: gfStr(o.token),
      size: gfNum(o.size),
      img: gfStr(o.img),
      dl: gfStr(o.dl),
      urls: Array.isArray(o.urls) ? o.urls.slice() : [],
      // Позиция в кумулятивном пуле — часть идентичности загрузки (см. gfDedupeKey).
      pos: typeof o.pos === "number" && isFinite(o.pos) && o.pos >= 0 ? Math.floor(o.pos) : -1,
      isImage: o.isImage === true || type === 1 || /^image\//i.test(mime)
    };
  }
  function gfIsPdf(ref) {
    return /application\/pdf/i.test(gfStr(ref && ref.mime)) || /\.pdf$/i.test(gfStr(ref && ref.name));
  }
  function gfIsDocx(ref) {
    return /wordprocessingml\.document/i.test(gfStr(ref && ref.mime)) || /\.docx$/i.test(gfStr(ref && ref.name));
  }
  var GF_TEXT_MIME_RE = /^text\/[a-z0-9.+-]*$/i;
  var GF_TEXT_APP_RE = /^application\/(json|xml|xhtml\+xml|javascript|ecmascript|x-yaml|yaml|csv)\b/i;
  var GF_TEXT_EXT_RE = /\.(txt|text|md|markdown|json|jsonl|csv|tsv|log|xml|html?|css|yml|yaml|ini|cfg|conf|sql|srt|vtt)$/i;
  function gfIsText(ref) {
    var mime = gfStr(ref && ref.mime);
    if (GF_TEXT_MIME_RE.test(mime) || GF_TEXT_APP_RE.test(mime)) return true;
    return GF_TEXT_EXT_RE.test(gfStr(ref && ref.name));
  }
  function gfNote(ref, size) {
    var mime = gfStr(ref && ref.mime) || "application/octet-stream";
    return mime + ", " + gfBytes(size) + ", \u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D";
  }
  function gfSection(rec) {
    var name = gfStr(rec && rec.name) || "attachment";
    if (rec && rec.isImage) {
      var url = gfStr(rec.url);
      return "\n\n[IMAGE: " + name + "]" + (url ? " " + url : "");
    }
    if (rec && rec.ok === true && gfStr(rec.text)) {
      var body = gfStr(rec.text);
      if (body.length > GF_SECTION_TEXT_CAP) {
        return "\n\n[FILE: " + name + " (" + gfFileSizeLabel(rec.size, body) + ")]";
      }
      return "\n\n[FILE: " + name + "]\n" + body;
    }
    if (rec && gfStr(rec.note)) {
      var noteReason = gfStr(rec.reason);
      return "\n\n[FILE: " + name + " \u2014 " + rec.note + (noteReason ? ": " + noteReason : "") + "]";
    }
    var reason = gfStr(rec && rec.reason);
    return "\n\n[FILE: " + name + " \u2014 \u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D" + (reason ? ": " + reason : "") + "]";
  }
  function gfMsgEntry(convId, msgId) {
    var key = gfMsgKey(convId, msgId);
    var m = gfMsgs[key];
    if (!m) {
      m = { convId: gfStr(convId), msgId: gfStr(msgId), refs: [], recs: {} };
      gfMsgs[key] = m;
    }
    return m;
  }
  function gfApplyRec(msgKey, ref, rec) {
    var m = gfMsgs[msgKey];
    if (!m) return false;
    m.recs[ref.dk] = rec;
    return true;
  }
  function gfSectionsFor(convId, msgId) {
    var m = gfMsgs[gfMsgKey(convId, msgId)];
    if (!m || !m.refs.length) return "";
    var out = "";
    for (var i = 0; i < m.refs.length; i++) {
      var rec = m.recs[m.refs[i].dk];
      if (rec) out += gfSection(rec);
    }
    return out;
  }
  function gfSectionLength(convId, msgId) {
    var m = gfMsgs[gfMsgKey(convId, msgId)];
    if (!m || !m.refs.length) return 0;
    var n = 0;
    for (var i = 0; i < m.refs.length; i++) {
      var rec = m.recs[m.refs[i].dk];
      if (rec) n += gfSection(rec).length;
    }
    return n;
  }
  function gfTextsCount() {
    var keys = Object.keys(gfMsgs);
    var n = 0;
    for (var i = 0; i < keys.length; i++) {
      var m = gfMsgs[keys[i]];
      if (!m) continue;
      var rk = Object.keys(m.recs);
      for (var j = 0; j < rk.length; j++) {
        if (m.recs[rk[j]] && gfStr(m.recs[rk[j]].text)) {
          n++;
          break;
        }
      }
    }
    return n;
  }
  function gfPendingCount(convId) {
    var cid = gfStr(convId);
    var n = 0;
    for (var i = 0; i < gfQueue.length; i++) {
      if (!cid || gfQueue[i].chatId === cid) n++;
    }
    n += cid ? gfActiveByChat[cid] || 0 : gfActive;
    if (gfEmitTimer !== null && (!cid || gfEmitChatId === cid)) n++;
    return n;
  }
  function gfStateRespond() {
    try {
      if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
      window.dispatchEvent(new CustomEvent("ai-cm-deepseek-files-state-response", {
        detail: {
          pending: gfPendingCount(),
          active: gfActive,
          queued: gfQueue.length,
          texts: gfTextsCount(),
          site: GF_SITE
        }
      }));
    } catch (eState) {
      gfWarn("gemini:files:state", "[gemini-files] \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435 \u043E\u0447\u0435\u0440\u0435\u0434\u0438 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u0439:", eState);
    }
  }
  function gfDrainRespond(requestId, detail) {
    try {
      var payload = { requestId, site: GF_SITE };
      var keys = Object.keys(detail || {});
      for (var i = 0; i < keys.length; i++) payload[keys[i]] = detail[keys[i]];
      if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
      window.dispatchEvent(new CustomEvent("ai-cm-deepseek-files-drain-done", { detail: payload }));
    } catch (eDone) {
      gfWarn("gemini:files:drain", "[gemini-files] \u043E\u0442\u0432\u0435\u0442 \u043D\u0430 \u043E\u0436\u0438\u0434\u0430\u043D\u0438\u0435 \u043E\u0447\u0435\u0440\u0435\u0434\u0438:", eDone);
    }
  }
  function gfDrainSettle(w, reason) {
    var idx = gfDrainWaiters.indexOf(w);
    if (idx === -1) return;
    gfDrainWaiters.splice(idx, 1);
    if (w.timer !== null) {
      clearTimeout(w.timer);
      w.timer = null;
    }
    gfDrainRespond(w.requestId, {
      ok: reason === "drained",
      drained: reason === "drained",
      reason,
      pending: gfPendingCount(),
      waitedMs: Date.now() - w.at
    });
  }
  function gfDrainKick(reason) {
    if (!gfDrainWaiters.length || gfPendingCount() > 0) return;
    var waiters = gfDrainWaiters.slice();
    for (var i = 0; i < waiters.length; i++) gfDrainSettle(waiters[i], reason || "drained");
  }
  function gfDrainHandle(detail) {
    var reqId = detail && detail.requestId;
    if (!reqId) return;
    var cap = detail && typeof detail.timeoutMs === "number" && detail.timeoutMs > 0 ? detail.timeoutMs : GF_DRAIN_TIMEOUT_MS;
    if (gfPendingCount() === 0) {
      gfDrainRespond(reqId, { ok: true, drained: true, reason: "idle", pending: 0, waitedMs: 0 });
      return;
    }
    var w = { requestId: String(reqId), at: Date.now(), timer: null };
    w.timer = setTimeout(function() {
      gfDrainSettle(w, "file-queue-timeout");
    }, cap);
    gfDrainWaiters.push(w);
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("ai-cm-deepseek-files-state-request", function(ev) {
      var d = gfBridgeDetail(ev);
      if (d && d.site && d.site !== GF_SITE) return;
      gfStateRespond();
    });
    window.addEventListener("ai-cm-deepseek-files-drain", function(ev) {
      var d = gfBridgeDetail(ev);
      if (d && d.site && d.site !== GF_SITE) return;
      gfDrainHandle(d);
    });
  }
  function gfAuthUserIndex() {
    try {
      if (typeof location === "undefined" || !location) return "";
      var m = /\/u\/(\d+)\//.exec(gfStr(location.pathname));
      return m ? m[1] : "";
    } catch (eAu) {
      return "";
    }
  }
  function gfWithAuthUser(url) {
    var u = gfStr(url);
    if (!u) return u;
    var idx = gfAuthUserIndex();
    if (!idx) return u;
    if (/([?&])authuser=/.test(u)) return u;
    return u + (u.indexOf("?") === -1 ? "?" : "&") + "authuser=" + idx;
  }
  function gfFetchImpl() {
    var f = null;
    try {
      f = D ? D.originalFetch : null;
    } catch (eF) {
      f = null;
    }
    if (typeof f === "function") return f;
    if (typeof window !== "undefined" && typeof window.fetch === "function") return window.fetch;
    return null;
  }
  function gfHeader(res, name) {
    try {
      if (res && res.headers && typeof res.headers.get === "function") return gfStr(res.headers.get(name));
    } catch (eH) {
    }
    return "";
  }
  function gfSizeFromContentRange(v) {
    var s = gfStr(v);
    if (!s) return 0;
    var m = /(?:^|\s)(?:\d+-\d+|\*)\/(\d+)\s*$/.exec(s);
    if (!m) return 0;
    var n = gfNum(m[1]);
    return n > 0 ? n : 0;
  }
  function gfCancelBody(res, ctrl) {
    try {
      if (res && res.body && typeof res.body.cancel === "function") {
        var p = res.body.cancel();
        if (p && typeof p.catch === "function") p.catch(function() {
        });
      }
    } catch (eCancel) {
    }
    try {
      if (ctrl) ctrl.abort();
    } catch (eAbort) {
    }
  }
  function gfCapText(text) {
    var s = gfStr(text);
    if (s.length <= GF_TEXT_CAP) return { text: s, truncated: false };
    var cut = s.length - GF_TEXT_CAP;
    var suffix = "\n\u2026[\u043E\u0431\u0440\u0435\u0437\u0430\u043D\u043E " + cut + "]";
    var keep = GF_TEXT_CAP - suffix.length;
    if (keep < 0) keep = 0;
    return { text: s.slice(0, keep) + suffix, truncated: true };
  }
  function gfReadTextCapped(res) {
    return new Promise(function(resolve) {
      var body = res && res.body;
      var reader = body && typeof body.getReader === "function" ? body.getReader() : null;
      var dec = typeof TextDecoder === "function" ? new TextDecoder("utf-8") : null;
      if (!reader || !dec) {
        if (!res || typeof res.text !== "function") {
          resolve({ text: "", truncated: false, error: true });
          return;
        }
        try {
          Promise.resolve(res.text()).then(function(raw) {
            var capped = gfCapText(raw);
            resolve({ text: capped.text, truncated: capped.truncated === true });
          }, function() {
            resolve({ text: "", truncated: false, error: true });
          });
        } catch (eRead) {
          resolve({ text: "", truncated: false, error: true });
        }
        return;
      }
      var out = "";
      var truncated = false;
      var stopped = false;
      function finish(error) {
        if (stopped) return;
        stopped = true;
        resolve({ text: out, truncated, error: error === true });
      }
      function pump() {
        reader.read().then(function(step) {
          if (stopped) return;
          if (!step || step.done) {
            finish(false);
            return;
          }
          try {
            out += dec.decode(step.value, { stream: true });
          } catch (eDec) {
            gfDiag("text-decode-error", {});
          }
          if (out.length >= GF_TEXT_CAP) {
            truncated = true;
            out = out.slice(0, GF_TEXT_CAP);
            try {
              if (typeof reader.cancel === "function") reader.cancel();
            } catch (eCancel) {
              gfDiag("reader-cancel-error", {});
            }
            finish(false);
            return;
          }
          pump();
        }, function() {
          finish(out === "");
        });
      }
      pump();
    });
  }
  function gfPdfAvailable() {
    return typeof window !== "undefined" && !!window.AiCmPdf && typeof window.AiCmPdf.fromUrl === "function";
  }
  function gfAdoptPdf(p) {
    return new Promise(function(resolve, reject) {
      try {
        p.then(resolve, reject);
      } catch (eThen) {
        reject(eThen);
      }
    });
  }
  var GF_PDF_BAD_MAX = 0.02;
  var GF_PDF_SPACES_MIN = 5e-3;
  function gfSanitizePdfText(text) {
    var src = gfStr(text);
    if (!src) return { text: "", garbage: false };
    var out = "";
    var total = 0;
    var bad = 0;
    var spaces = 0;
    var longestRun = 0;
    var run = 0;
    for (var i = 0; i < src.length; i++) {
      var code = src.charCodeAt(i);
      total++;
      var isBlank = code === 32 || code === 9 || code === 10 || code === 13;
      if (isBlank) {
        spaces++;
        run = 0;
      } else {
        run++;
        if (run > longestRun) longestRun = run;
      }
      if (code === 65533 || code === 65534 || code === 65535 || code >= 55296 && code <= 57343 || code >= 57344 && code <= 63743 || code < 32 && !isBlank || code >= 127 && code <= 159) {
        bad++;
        continue;
      }
      out += src.charAt(i);
    }
    var garbage = total > 0 && bad / total > GF_PDF_BAD_MAX || out.length >= 400 && spaces / total < GF_PDF_SPACES_MIN || longestRun > 2e3;
    if (!garbage && out.length >= 400 && !gfPdfLooksLikeLanguage(out)) garbage = true;
    if (garbage) return { text: "", garbage: true };
    return { text: out, garbage: false };
  }
  function gfPdfLooksLikeLanguage(text) {
    var sample = text.length > 2e4 ? text.slice(0, 2e4) : text;
    var words = sample.split(/\s+/);
    var count = 0;
    var plausible = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!w) continue;
      count++;
      if (/[a-zA-Zа-яА-ЯёЁ0-9]/.test(w)) plausible++;
    }
    if (count < 10) return true;
    return plausible / count >= 0.5;
  }
  function gfFetchPdfText(item, size) {
    var pdf = typeof window !== "undefined" ? window.AiCmPdf : null;
    var ref = item && item.ref || {};
    return gfAdoptPdf(pdf.fromUrl(gfStr(item && item.url), {
      credentials: "include",
      name: gfStr(ref.name),
      maxBytes: GF_PDF_MAX,
      maxChars: GF_TEXT_CAP,
      timeoutMs: GF_PDF_TIMEOUT_MS
    })).then(function(r) {
      var res = r || {};
      var clean = gfSanitizePdfText(gfStr(res.text));
      var text = res.ok === true ? clean.text : "";
      return {
        ok: res.ok === true && text !== "",
        pdf: true,
        size: gfNum(size) || gfNum(res.size),
        text,
        pages: gfNum(res.pages),
        truncated: res.truncated === true,
        reason: clean.garbage ? "pdf-no-text" : gfStr(res.reason) || (res.ok === true && text !== "" ? "" : "pdf-no-text")
      };
    }, function(ePdf) {
      gfWarn("gemini:files:pdf", "[gemini-files] pdf.js \u043D\u0435 \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u043B \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u0435:", ePdf);
      return { ok: false, pdf: true, size: gfNum(size), reason: "pdf-host-error", text: "" };
    });
  }
  function gfFetchFile(item) {
    var fetchImpl = gfFetchImpl();
    if (!fetchImpl) return Promise.resolve({ ok: false, reason: "no-fetch", text: "" });
    var url = gfStr(item && item.url);
    if (!url) return Promise.resolve({ ok: false, reason: "no-url", text: "" });
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var isPdf = gfIsPdf(item && item.ref);
    var opts = { method: "GET", credentials: "include" };
    if (isPdf) opts.headers = { "Range": "bytes=0-0" };
    if (ctrl && ctrl.signal) opts.signal = ctrl.signal;
    return new Promise(function(resolve) {
      var settled = false;
      var timer = null;
      function done(res) {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(res || { ok: false, reason: "empty", text: "" });
      }
      timer = setTimeout(function() {
        if (ctrl) {
          try {
            ctrl.abort();
          } catch (eAbort) {
            gfWarn("gemini:files:abort", "[gemini-files] abort \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F:", eAbort);
          }
        }
        done({ ok: false, reason: "timeout", text: "" });
      }, GF_TIMEOUT_MS);
      var p;
      try {
        p = fetchImpl(url, opts);
      } catch (eFetch) {
        gfWarn("gemini:files:fetch", "[gemini-files] fetch \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u0443\u043F\u0430\u043B:", eFetch);
        done({ ok: false, reason: "fetch-throw", text: "" });
        return;
      }
      Promise.resolve(p).then(function(res) {
        if (!res || res.ok !== true) {
          gfCancelBody(res, ctrl);
          done({ ok: false, reason: "http-" + (res && res.status || "?"), text: "" });
          return;
        }
        if (isPdf) {
          var pdfSize = gfSizeFromContentRange(gfHeader(res, "content-range"));
          if (!pdfSize && (!res || res.status !== 206)) pdfSize = gfNum(gfHeader(res, "content-length"));
          gfCancelBody(res, ctrl);
          if (gfPdfAvailable() && (!pdfSize || pdfSize <= GF_PDF_MAX)) {
            if (timer !== null) {
              clearTimeout(timer);
            }
            timer = setTimeout(function() {
              done({ ok: false, pdf: true, size: pdfSize, reason: "pdf-timeout", text: "" });
            }, GF_PDF_TIMEOUT_MS + 1e3);
            return gfFetchPdfText(item, pdfSize).then(done, function(ePdf) {
              gfWarn("gemini:files:pdf", "[gemini-files] pdf.js \u043D\u0435 \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u043B PDF:", ePdf);
              done({ ok: false, pdf: true, size: pdfSize, reason: "pdf-host-error", text: "" });
            });
          }
          done({ ok: false, pdf: true, size: pdfSize, reason: "pdf-no-text", text: "" });
          return;
        }
        if (gfIsDocx(item.ref)) {
          if (typeof res.arrayBuffer !== "function") {
            done({ ok: false, reason: "body-error", text: "" });
            return;
          }
          var ab;
          try {
            ab = res.arrayBuffer();
          } catch (eAb) {
            gfWarn("gemini:files:body", "[gemini-files] arrayBuffer DOCX \u0443\u043F\u0430\u043B:", eAb);
            done({ ok: false, reason: "body-error", text: "" });
            return;
          }
          return Promise.resolve(ab).then(function(buf) {
            var u8 = new Uint8Array(buf || new ArrayBuffer(0));
            if (u8.length > GF_BODY_MAX) {
              done({ ok: false, reason: "too-large", text: "" });
              return;
            }
            gfDocxText(u8).then(function(parsed) {
              var p2 = parsed || {};
              if (!gfNum(p2.size)) p2.size = gfNum(gfHeader(res, "content-length"));
              done(p2);
            }, function(eDocx) {
              gfWarn("gemini:files:docx", "[gemini-files] DOCX \u043D\u0435 \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u043D:", eDocx);
              done({ ok: false, reason: "docx-error", text: "" });
            });
          }, function(eBody) {
            gfWarn("gemini:files:body", "[gemini-files] \u0442\u0435\u043B\u043E DOCX \u043D\u0435 \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u043D\u043E:", eBody);
            done({ ok: false, reason: "body-error", text: "" });
          });
        }
        return gfReadTextCapped(res).then(function(rr) {
          var text = gfStr(rr && rr.text);
          if (!text) {
            done({ ok: false, reason: rr && rr.error ? "body-error" : "empty-body", text: "" });
            return;
          }
          done({ ok: true, text, truncated: (rr && rr.truncated) === true, size: gfNum(gfHeader(res, "content-length")) || 0 });
        }, function(eBody) {
          gfWarn("gemini:files:body", "[gemini-files] \u0442\u0435\u043B\u043E \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u043D\u0435 \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u043D\u043E:", eBody);
          done({ ok: false, reason: "body-error", text: "" });
        });
      }, function(eNet) {
        gfWarn("gemini:files:net", "[gemini-files] \u0441\u0435\u0442\u044C \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F:", eNet);
        done({ ok: false, reason: "network", text: "" });
      });
    });
  }
  function gfU16(b, o) {
    return (b[o] | b[o + 1] << 8) & 65535;
  }
  function gfU32(b, o) {
    return (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
  }
  function gfUtf8(b) {
    try {
      if (typeof TextDecoder === "function") return new TextDecoder("utf-8").decode(b);
    } catch (eTd) {
    }
    var s = "";
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return s;
  }
  function gfFindEocd(b) {
    var start = Math.max(0, b.length - 65557);
    for (var i = b.length - 22; i >= start; i--) {
      if (b[i] === 80 && b[i + 1] === 75 && b[i + 2] === 5 && b[i + 3] === 6) return i;
    }
    return -1;
  }
  function gfZipEntry(b) {
    var e = gfFindEocd(b);
    if (e >= 0) {
      var count = gfU16(b, e + 10);
      var p = gfU32(b, e + 16);
      for (var i = 0; i < count && p + 46 <= b.length; i++) {
        if (gfU32(b, p) !== 33639248) break;
        var method = gfU16(b, p + 10);
        var csize = gfU32(b, p + 20);
        var nlen = gfU16(b, p + 28);
        var elen = gfU16(b, p + 30);
        var clen = gfU16(b, p + 32);
        var lho = gfU32(b, p + 42);
        var name = gfUtf8(b.subarray(p + 46, p + 46 + nlen));
        if (name === "word/document.xml") {
          if (lho + 30 > b.length || gfU32(b, lho) !== 67324752) return null;
          var dataOff = lho + 30 + gfU16(b, lho + 26) + gfU16(b, lho + 28);
          if (dataOff + csize > b.length) return null;
          return { method, data: b.subarray(dataOff, dataOff + csize) };
        }
        p += 46 + nlen + elen + clen;
      }
    }
    for (var q = 0; q + 30 <= b.length; q++) {
      if (gfU32(b, q) !== 67324752) continue;
      var ln = gfU16(b, q + 26);
      var le = gfU16(b, q + 28);
      var lname = gfUtf8(b.subarray(q + 30, q + 30 + ln));
      if (lname !== "word/document.xml") continue;
      var m2 = gfU16(b, q + 8);
      var cs = gfU32(b, q + 18);
      var off = q + 30 + ln + le;
      if (!cs) {
        var next = b.length;
        for (var r = off; r + 4 <= b.length; r++) {
          if (gfU32(b, r) === 67324752) {
            next = r;
            break;
          }
        }
        cs = next - off;
      }
      if (off + cs > b.length) continue;
      return { method: m2, data: b.subarray(off, off + cs) };
    }
    return null;
  }
  function gfInflateRaw(data) {
    if (typeof DecompressionStream !== "function") {
      return Promise.resolve({ ok: false, reason: "no-decompression-stream", text: "" });
    }
    return new Promise(function(resolve) {
      try {
        let pump2 = function() {
          return reader.read().then(function(r) {
            if (r && r.done) {
              var out = new Uint8Array(total);
              var at = 0;
              for (var i = 0; i < chunks.length; i++) {
                out.set(chunks[i], at);
                at += chunks[i].length;
              }
              resolve({ ok: true, bytes: out });
              return;
            }
            if (r && r.value && r.value.length) {
              chunks.push(r.value);
              total += r.value.length;
            }
            return pump2();
          }, function() {
            resolve({ ok: false, reason: "inflate-fail", text: "" });
          });
        };
        var pump = pump2;
        var ds = new DecompressionStream("deflate-raw");
        var writer = ds.writable.getWriter();
        var reader = ds.readable.getReader();
        var chunks = [];
        var total = 0;
        writer.write(data).then(function() {
          return writer.close();
        }).catch(function() {
        });
        pump2();
      } catch (eDs) {
        resolve({ ok: false, reason: "inflate-throw", text: "" });
      }
    });
  }
  function gfXmlDecode(s) {
    return s.replace(/&#x([0-9a-f]+);/gi, function(m, h) {
      return String.fromCodePoint(parseInt(h, 16));
    }).replace(/&#(\d+);/g, function(m, d) {
      return String.fromCodePoint(parseInt(d, 10));
    }).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }
  function gfDocxTextFromXml(xml) {
    var s = gfStr(xml).replace(/<w:tab\/>/g, "	").replace(/<w:br\/>/g, "\n").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "");
    s = gfXmlDecode(s);
    s = s.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
    return s.trim();
  }
  function gfDocxText(u8) {
    var entry = gfZipEntry(u8);
    if (!entry || !entry.data || !entry.data.length) {
      return Promise.resolve({ ok: false, reason: "no-document-xml", text: "" });
    }
    function fromXml(xml) {
      var txt = gfDocxTextFromXml(xml);
      if (!txt) return { ok: false, reason: "empty-docx", text: "" };
      return { ok: true, text: txt, truncated: false };
    }
    if (entry.method === 0) return Promise.resolve(fromXml(gfUtf8(entry.data)));
    if (entry.method !== 8) return Promise.resolve({ ok: false, reason: "zip-method-" + entry.method, text: "" });
    return gfInflateRaw(entry.data).then(function(inf) {
      if (!inf || inf.ok !== true) return { ok: false, reason: inf && inf.reason || "inflate-fail", text: "" };
      return fromXml(gfUtf8(inf.bytes));
    }, function() {
      return { ok: false, reason: "inflate-fail", text: "" };
    });
  }
  function gfRecFromResult(item, res) {
    var r = res || {};
    if (r.pdf === true) {
      var pdfText = gfStr(r.text);
      if (r.ok === true && pdfText !== "") {
        var pdfCap = gfCapText(pdfText);
        return {
          name: item.ref.name,
          isImage: false,
          ok: true,
          text: pdfCap.text,
          note: "",
          reason: "",
          size: gfNum(r.size) || gfNum(item.ref && item.ref.size),
          truncated: pdfCap.truncated === true || r.truncated === true,
          chars: pdfCap.text.length,
          at: item.doneAt || 0
        };
      }
      return {
        name: item.ref.name,
        isImage: false,
        ok: false,
        text: "",
        note: gfNote(item.ref, r.size),
        reason: gfStr(r.reason) || "pdf-no-text",
        size: gfNum(r.size) || gfNum(item.ref && item.ref.size),
        truncated: false,
        chars: 0,
        at: item.doneAt || 0
      };
    }
    var ok = r.ok === true && gfStr(r.text) !== "";
    return {
      name: item.ref.name,
      isImage: false,
      ok,
      text: ok ? gfStr(r.text) : "",
      note: "",
      reason: ok ? "" : gfStr(r.reason) || "empty",
      size: gfNum(r.size) || gfNum(item.ref && item.ref.size),
      truncated: ok ? r.truncated === true : false,
      chars: ok ? gfStr(r.text).length : 0,
      at: item.doneAt || 0
    };
  }
  function gfOnFetched(item, res) {
    item.doneAt = Date.now();
    item.result = res && typeof res === "object" ? res : { ok: false, reason: "empty", text: "" };
    var rec = gfRecFromResult(item, item.result);
    if (rec.ok) {
      var cid = gfStr(item.chatId);
      var used = gfCharsByChat[cid] || 0;
      var room = GF_TOTAL_CAP - used;
      if (room <= 0) {
        rec.ok = false;
        rec.text = "";
        rec.reason = "chat-cap";
      } else {
        var capped = gfCapText(rec.text);
        var text = capped.text;
        var truncated = capped.truncated === true;
        if (text.length > room) {
          text = text.slice(0, room);
          truncated = true;
        }
        rec.text = text;
        rec.truncated = truncated;
        rec.chars = text.length;
        gfCharsByChat[cid] = used + text.length;
      }
    }
    item.state = rec.ok ? "done" : "failed";
    gfRecsByKey[item.dk] = rec;
    if (gfQueueByKey[item.dk] === item) delete gfQueueByKey[item.dk];
    var keys = Object.keys(item.targets || {});
    var applied = 0;
    for (var i = 0; i < keys.length; i++) {
      if (gfApplyRec(keys[i], item.ref, rec)) applied++;
    }
    if (rec.ok) {
      gfDiag("fetch-done", {
        file: item.ref.name,
        chars: rec.chars,
        truncated: rec.truncated === true,
        turns: keys.length,
        applied
      });
    } else {
      gfDiag("fetch-fail", {
        file: item.ref.name,
        mime: item.ref.mime,
        reason: rec.reason || "empty",
        applied
      });
      gfWarn("gemini:files:fetch", "[gemini-files] \u0442\u0435\u043A\u0441\u0442 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D: " + item.ref.name + " reason=" + (rec.reason || "-"));
    }
    gfScheduleEmit(item.chatId);
  }
  function gfStartFetch(item) {
    item.startedAt = Date.now();
    item.state = "active";
    gfActive++;
    gfActiveByChat[item.chatId] = (gfActiveByChat[item.chatId] || 0) + 1;
    gfFetchFile(item).then(function(res) {
      gfActive--;
      if (gfActive < 0) gfActive = 0;
      gfActiveByChat[item.chatId] = Math.max(0, (gfActiveByChat[item.chatId] || 0) - 1);
      if (item.epoch !== gfEpoch) {
        pumpQueue();
        return;
      }
      gfOnFetched(item, res);
      gfDrainKick("drained");
      pumpQueue();
    }, function() {
      gfActive--;
      if (gfActive < 0) gfActive = 0;
      gfActiveByChat[item.chatId] = Math.max(0, (gfActiveByChat[item.chatId] || 0) - 1);
      if (item.epoch !== gfEpoch) {
        pumpQueue();
        return;
      }
      gfOnFetched(item, { ok: false, reason: "reject", text: "" });
      gfDrainKick("drained");
      pumpQueue();
    });
  }
  function pumpQueue() {
    while (gfActive < GF_CONCURRENCY && gfQueue.length > 0) {
      var item = gfQueue.shift();
      if (!item || item.state !== "queued") continue;
      gfStartFetch(item);
    }
  }
  function gfQueueFile(chatId, msgKey, ref) {
    var cid = gfStr(chatId);
    var known = gfQueueByKey[ref.dk];
    if (known) {
      known.targets[msgKey] = 1;
      if (known.result) gfApplyRec(msgKey, ref, gfRecsByKey[ref.dk] || gfRecFromResult(known, known.result));
      return false;
    }
    if (gfRecsByKey[ref.dk]) {
      gfApplyRec(msgKey, ref, gfRecsByKey[ref.dk]);
      return false;
    }
    var item = {
      dk: ref.dk,
      chatId: cid,
      ref,
      url: gfWithAuthUser(ref.dl || ref.img),
      targets: {},
      result: null,
      state: "queued",
      epoch: gfEpoch,
      startedAt: 0,
      doneAt: 0
    };
    item.targets[msgKey] = 1;
    gfQueueByKey[ref.dk] = item;
    gfQueue.push(item);
    pumpQueue();
    return true;
  }
  function gfEnqueueTurnFiles(convId, msgId, files) {
    try {
      var mid = gfStr(msgId);
      if (!mid) return 0;
      var cid = gfStr(convId) || gfCurrentConvId();
      var cur = gfCurrentConvId();
      if (cur && cid && cur !== cid) {
        gfDiag("enqueue-skip", { reason: "other-chat" });
        return 0;
      }
      var list = Array.isArray(files) ? files : [];
      var m = gfMsgEntry(cid, mid);
      var oldRecs = m.recs || {};
      var refs = [];
      var seen = {};
      for (var i = 0; i < list.length; i++) {
        var ref = gfNormalizeRef(list[i]);
        if (!ref) continue;
        ref.dk = gfDedupeKey(cid, ref);
        if (seen[ref.dk]) continue;
        seen[ref.dk] = 1;
        refs.push(ref);
      }
      if (!refs.length) {
        if (m.refs && m.refs.length) {
          m.refs = [];
          m.recs = {};
        }
        return 0;
      }
      m.refs = refs;
      m.recs = {};
      var msgKey = gfMsgKey(cid, mid);
      var queued = 0;
      for (var j = 0; j < refs.length; j++) {
        var r = refs[j];
        if (oldRecs[r.dk]) {
          m.recs[r.dk] = oldRecs[r.dk];
          continue;
        }
        if (gfRecsByKey[r.dk]) {
          m.recs[r.dk] = gfRecsByKey[r.dk];
          continue;
        }
        if (r.isImage) {
          var imgRec = {
            name: r.name,
            isImage: true,
            ok: false,
            text: "",
            url: r.img,
            note: "",
            reason: "",
            truncated: false,
            chars: 0,
            at: 0
          };
          gfRecsByKey[r.dk] = imgRec;
          m.recs[r.dk] = imgRec;
          continue;
        }
        if (gfIsPdf(r) && !r.dl) {
          var pdfRec = {
            name: r.name,
            isImage: false,
            ok: false,
            text: "",
            note: gfNote(r, 0),
            reason: "pdf-no-url",
            size: gfNum(r.size),
            truncated: false,
            chars: 0,
            at: 0
          };
          gfRecsByKey[r.dk] = pdfRec;
          m.recs[r.dk] = pdfRec;
          continue;
        }
        if (!r.dl) {
          m.recs[r.dk] = {
            name: r.name,
            isImage: false,
            ok: false,
            text: "",
            note: "",
            reason: "no-url",
            truncated: false,
            chars: 0,
            at: 0
          };
          continue;
        }
        if (!gfIsPdf(r) && !gfIsDocx(r) && !gfIsText(r)) {
          var noteRec = {
            name: r.name,
            isImage: false,
            ok: false,
            text: "",
            note: gfNote(r, 0),
            reason: "unsupported-mime",
            size: gfNum(r.size),
            truncated: false,
            chars: 0,
            at: 0
          };
          gfRecsByKey[r.dk] = noteRec;
          m.recs[r.dk] = noteRec;
          continue;
        }
        gfQueueFile(cid, msgKey, r);
        queued++;
      }
      if (queued) {
        gfDiag("enqueue", {
          chat: cid.slice(0, 8),
          files: refs.length,
          queued,
          pending: gfPendingCount(cid)
        });
      }
      return queued;
    } catch (eEnq) {
      gfWarn("gemini:files:enqueue", "[gemini-files] \u043F\u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u0432 \u043E\u0447\u0435\u0440\u0435\u0434\u044C:", eEnq);
      return 0;
    }
  }
  function gfScheduleEmit(chatId) {
    if (typeof setTimeout !== "function") return;
    gfEmitChatId = gfStr(chatId);
    if (gfEmitTimer !== null) {
      clearTimeout(gfEmitTimer);
      gfEmitTimer = null;
    }
    gfEmitTimer = setTimeout(gfEmitNow, GF_EMIT_DEBOUNCE_MS);
  }
  function gfEmitNow() {
    if (gfEmitTimer !== null) {
      clearTimeout(gfEmitTimer);
      gfEmitTimer = null;
    }
    gfEmitChatId = "";
    if (D && typeof D.emitSnapshot === "function") {
      try {
        D.emitSnapshot();
      } catch (eEmit) {
        gfWarn("gemini:files:emit", "[gemini-files] \u0440\u0435-\u044D\u043C\u0438\u0442 \u043F\u043E\u0441\u043B\u0435 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F:", eEmit);
      }
    }
    gfDrainKick("drained");
  }
  function gfReset(convId) {
    gfEpoch++;
    gfMsgs = {};
    try {
      if (typeof window !== "undefined" && window.GeminiBatchexecuteParser && typeof window.GeminiBatchexecuteParser.__resetFileOwners === "function") {
        window.GeminiBatchexecuteParser.__resetFileOwners(convId);
      }
    } catch (eOwn) {
      gfWarn("reset", "owner-registry", eOwn);
    }
    gfCharsByChat = {};
    gfQueue = [];
    gfQueueByKey = {};
    gfRecsByKey = {};
    gfActive = 0;
    gfActiveByChat = {};
    gfDrainWaiters.length = 0;
    if (gfEmitTimer !== null) {
      clearTimeout(gfEmitTimer);
      gfEmitTimer = null;
    }
    gfEmitChatId = "";
    gfDiag("reset", { chat: gfStr(convId).slice(0, 8) });
    return true;
  }
  function gfStats() {
    return {
      queued: gfQueue.length,
      active: gfActive,
      pending: gfPendingCount(),
      texts: gfTextsCount(),
      messages: Object.keys(gfMsgs),
      chats: Object.keys(gfCharsByChat)
    };
  }
  function __bind(d) {
    D = d || null;
    return Fn;
  }
  Fn.gfEnqueueTurnFiles = gfEnqueueTurnFiles;
  Fn.gfSectionsFor = gfSectionsFor;
  Fn.gfSectionLength = gfSectionLength;
  Fn.gfPendingCount = gfPendingCount;
  Fn.gfReset = gfReset;
  Fn.gfStats = gfStats;
  Fn.enqueueTurnFiles = gfEnqueueTurnFiles;
  Fn.sectionsFor = gfSectionsFor;
  Fn.sectionLength = gfSectionLength;
  Fn.pendingCount = gfPendingCount;
  Fn.reset = gfReset;
  Fn.stats = gfStats;
  Fn.refFromNode = gfRefFromNode;
  Fn.collectTurnFiles = gfCollectTurnFiles;
  Fn.sectionOf = gfSection;
  Fn.fetchFile = gfFetchFile;
  Fn.stateRespond = gfStateRespond;
  Fn.messages = function() {
    return gfMsgs;
  };
  Fn.constants = {
    concurrency: GF_CONCURRENCY,
    textCap: GF_TEXT_CAP,
    sectionTextCap: GF_SECTION_TEXT_CAP,
    totalCap: GF_TOTAL_CAP,
    timeoutMs: GF_TIMEOUT_MS,
    emitDebounceMs: GF_EMIT_DEBOUNCE_MS,
    drainTimeoutMs: GF_DRAIN_TIMEOUT_MS,
    bodyMax: GF_BODY_MAX
  };
  Fn.__bind = __bind;
  if (typeof window !== "undefined") window.AiCmGeminiFiles = Fn;
  if (typeof module !== "undefined" && module.exports) module.exports = Fn;
})();

(function() {
  if (typeof window !== "undefined" && window.AiCmQwenFiles) return;
  var D = null;
  var Fn = {};
  var QF_CONCURRENCY = 2;
  var QF_TEXT_CAP = 2e5;
  var QF_TOTAL_CAP = 2e6;
  var QF_TIMEOUT_MS = 1e4;
  var QF_EMIT_DEBOUNCE_MS = 250;
  var QF_DRAIN_TIMEOUT_MS = 6e3;
  var QF_SITE = "qwen";
  var QF_BODY_MAX = 8 * 1024 * 1024;
  var QF_PDF_MAX = 10 * 1024 * 1024;
  var QF_PDF_TIMEOUT_MS = 15e3;
  var qfMsgs = {};
  var qfCharsByChat = {};
  var qfQueue = [];
  var qfQueueByKey = {};
  var qfActive = 0;
  var qfEpoch = 0;
  var qfEmitTimer = null;
  var qfDrainWaiters = [];
  function qfStr(v) {
    return typeof v === "string" ? v : "";
  }
  function qfNum(v) {
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string" && /^\d+$/.test(v)) return Number(v);
    return 0;
  }
  function qfKey(chatId, userKey) {
    return qfStr(chatId) + "\0" + qfStr(userKey);
  }
  function qfCurrentChatId() {
    try {
      return D && typeof D.currentChatId === "string" ? D.currentChatId : "";
    } catch (eChat) {
      return "";
    }
  }
  function qfBridgeDetail(ev) {
    var raw = ev && ev.detail !== void 0 ? ev.detail : null;
    if (typeof raw !== "string") return raw || null;
    try {
      return JSON.parse(raw);
    } catch (eBd) {
      return null;
    }
  }
  function qfDiag(tag, fields) {
    try {
      if (typeof aiCmDiagLine === "function") {
        aiCmDiagLine("qwen-files-" + tag, fields);
        return;
      }
      if (D && typeof D.diagLine === "function") D.diagLine("files-" + tag, fields);
    } catch (eDiag) {
    }
  }
  function qfWarn(tag, msg, e) {
    if (typeof aiCmDiagWarn === "function") aiCmDiagWarn(tag, msg, e);
  }
  function qfRefFromEntry(o) {
    if (!o || typeof o !== "object") return null;
    var fileObj = o.file && typeof o.file === "object" ? o.file : null;
    var meta = fileObj && fileObj.meta && typeof fileObj.meta === "object" ? fileObj.meta : null;
    var id = o.id || fileObj && fileObj.id || o.file_id || "";
    if (typeof id === "number") id = String(id);
    id = qfStr(id);
    var url = qfStr(o.url) || qfStr(o.download_url) || fileObj && qfStr(fileObj.url) || "";
    var name = qfStr(o.name) || fileObj && (qfStr(fileObj.filename) || qfStr(fileObj.name)) || id;
    var mime = qfStr(o.file_type) || fileObj && qfStr(fileObj.file_type) || meta && qfStr(meta.content_type) || "";
    var size = qfNum(o.size);
    if (!size && fileObj) size = qfNum(fileObj.size);
    if (!size && meta) size = qfNum(meta.size);
    var isImg = o.type === "image" || o.file_class === "vision" || /^image\//i.test(mime);
    var status = qfStr(o.status);
    if (!name && !id && !url) return null;
    return {
      url,
      id,
      name: name || "attachment",
      mime,
      size,
      isImage: isImg,
      status,
      // Ключ дедупа внутри чата: id, а при его отсутствии — имя+размер.
      fileKey: id || name + "|" + size
    };
  }
  var QF_TEXT_MIME_RE = /^text\/[a-z0-9.+-]*$/i;
  var QF_TEXT_APP_RE = /^application\/(json|jsonl|xml|xhtml\+xml|javascript|ecmascript|x-yaml|yaml|rtf|graphql|sql|x-sh|x-httpd-php|x-python|x-typescript|x-csh)$/i;
  var QF_TEXT_EXT_RE = /\.(txt|text|md|markdown|json|jsonl|csv|tsv|log|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|c|h|hpp|cpp|cc|cs|php|sh|bash|zsh|ps1|bat|cmd|html|htm|css|scss|less|yml|yaml|toml|ini|cfg|conf|env|sql|xml|xsd|diff|patch|srt|vtt)$/i;
  function qfIsTextual(ref) {
    var mime = qfStr(ref && ref.mime);
    if (mime && QF_TEXT_MIME_RE.test(mime)) return true;
    if (mime && QF_TEXT_APP_RE.test(mime)) return true;
    return QF_TEXT_EXT_RE.test(qfStr(ref && ref.name));
  }
  function qfIsPdf(ref) {
    if (/application\/pdf/i.test(qfStr(ref && ref.mime))) return true;
    return /\.pdf$/i.test(qfStr(ref && ref.name));
  }
  function qfPdfAvailable() {
    return typeof window !== "undefined" && !!window.AiCmPdf && typeof window.AiCmPdf.fromUrl === "function";
  }
  function qfBytes(n) {
    var v = qfNum(n);
    return v > 0 ? String(v) + " \u0411" : "\u0440\u0430\u0437\u043C\u0435\u0440 \u043D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u0435\u043D";
  }
  function qfNote(ref) {
    var mime = qfStr(ref && ref.mime) || "binary/octet-stream";
    if (ref && ref.isImage) return mime + ", " + qfBytes(ref.size) + "; \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u0435 \u043D\u0435 \u0432\u044B\u0433\u0440\u0443\u0436\u0430\u0435\u0442\u0441\u044F";
    return mime + ", " + qfBytes(ref.size) + "; \u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u0438\u0437\u0432\u043B\u0435\u043A\u0430\u0435\u0442\u0441\u044F";
  }
  function qfCountTokens(text) {
    var t = qfStr(text);
    if (!t) return 0;
    try {
      if (typeof window !== "undefined" && window.Tokenizer && typeof window.Tokenizer.countTokens === "function") {
        return window.Tokenizer.countTokens(t);
      }
    } catch (eTk) {
      qfWarn("qwen:files:tokens", "[qwen-files] tokenizer:", eTk);
    }
    var cyr = 0, latin = 0, digit = 0, cjk = 0, punct = 0, other = 0;
    for (var i = 0; i < t.length; i++) {
      var ch = t[i];
      if (/[\u0400-\u04FF]/.test(ch)) cyr++;
      else if (/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(ch)) cjk++;
      else if (/[A-Za-z]/.test(ch)) latin++;
      else if (/[0-9]/.test(ch)) digit++;
      else if (/\s/.test(ch)) continue;
      else if (/[.,!?;:()\[\]{}"'«»\-—]/.test(ch)) punct++;
      else other++;
    }
    var raw = cyr / 3.58 + latin / 4.611 + digit / 0.8045 + punct * 0.78665 + cjk / 1.8 + other * 1.07511;
    return Math.max(0, Math.ceil(raw));
  }
  function qfMarkerSection(rec) {
    var name = qfStr(rec && rec.name) || "attachment";
    if (rec && rec.ok === true) {
      return "\n\n[FILE: " + name + " \u2014 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u0435; \u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u0432\u043A\u043B\u044E\u0447\u0451\u043D \u0432 \u044D\u043A\u0441\u043F\u043E\u0440\u0442]";
    }
    return qfSection(rec);
  }
  function qfMarkerSectionsFor(chatId, userKey) {
    var m = qfMsgs[qfKey(chatId, userKey)];
    if (!m || !m.refs.length) return "";
    var out = "";
    for (var i = 0; i < m.refs.length; i++) {
      var rec = m.recs[m.refs[i].fileKey];
      if (rec) out += qfMarkerSection(rec);
    }
    return out;
  }
  function qfAttachTokensFor(chatId, userKey) {
    var m = qfMsgs[qfKey(chatId, userKey)];
    if (!m || !m.refs.length) return 0;
    var n = 0;
    for (var i = 0; i < m.refs.length; i++) {
      var rec = m.recs[m.refs[i].fileKey];
      if (rec && qfNum(rec.tokens) > 0) n += qfNum(rec.tokens);
    }
    return n;
  }
  function qfSection(rec) {
    var name = qfStr(rec && rec.name) || "attachment";
    if (rec && rec.ok === true && qfStr(rec.text)) {
      return "\n\n[FILE: " + name + "]\n" + rec.text;
    }
    if (rec && qfStr(rec.note)) {
      var noteReason = qfStr(rec.reason);
      return "\n\n[FILE: " + name + " \u2014 " + rec.note + (noteReason ? ": " + noteReason : "") + "]";
    }
    var reason = qfStr(rec && rec.reason);
    return "\n\n[FILE: " + name + " \u2014 \u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D" + (reason ? ": " + reason : "") + (rec && rec.estimated === true ? "; \u0442\u043E\u043A\u0435\u043D\u044B \u043E\u0446\u0435\u043D\u0435\u043D\u044B \u043F\u043E \u0440\u0430\u0437\u043C\u0435\u0440\u0443" : "") + "]";
  }
  function qfMsgEntry(chatId, userKey) {
    var key = qfKey(chatId, userKey);
    var m = qfMsgs[key];
    if (!m) {
      m = { chatId: qfStr(chatId), userKey: qfStr(userKey), refs: [], recs: {} };
      qfMsgs[key] = m;
    }
    return m;
  }
  function qfSectionsFor(chatId, userKey) {
    var m = qfMsgs[qfKey(chatId, userKey)];
    if (!m || !m.refs.length) return "";
    var out = "";
    for (var i = 0; i < m.refs.length; i++) {
      var rec = m.recs[m.refs[i].fileKey];
      if (rec) out += qfSection(rec);
    }
    return out;
  }
  function qfSectionLength(chatId, userKey) {
    var m = qfMsgs[qfKey(chatId, userKey)];
    if (!m || !m.refs.length) return 0;
    var n = 0;
    for (var i = 0; i < m.refs.length; i++) {
      var rec = m.recs[m.refs[i].fileKey];
      if (rec) n += qfSection(rec).length;
    }
    return n;
  }
  function qfTextsCount() {
    var keys = Object.keys(qfMsgs);
    var n = 0;
    for (var i = 0; i < keys.length; i++) {
      var m = qfMsgs[keys[i]];
      if (!m) continue;
      var fk = Object.keys(m.recs);
      for (var j = 0; j < fk.length; j++) {
        if (m.recs[fk[j]] && qfStr(m.recs[fk[j]].text)) {
          n++;
          break;
        }
      }
    }
    return n;
  }
  function qfPendingCount() {
    return qfQueue.length + qfActive + (qfEmitTimer !== null ? 1 : 0);
  }
  function qfStateRespond() {
    try {
      if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
      window.dispatchEvent(new CustomEvent("ai-cm-deepseek-files-state-response", {
        detail: {
          pending: qfPendingCount(),
          active: qfActive,
          queued: qfQueue.length,
          texts: qfTextsCount(),
          site: QF_SITE
        }
      }));
    } catch (eState) {
      qfWarn("qwen:files:state", "[qwen-files] \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435 \u043E\u0447\u0435\u0440\u0435\u0434\u0438 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u0439:", eState);
    }
  }
  function qfDrainRespond(requestId, detail) {
    try {
      var payload = { requestId, site: QF_SITE };
      var keys = Object.keys(detail || {});
      for (var i = 0; i < keys.length; i++) payload[keys[i]] = detail[keys[i]];
      if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
      window.dispatchEvent(new CustomEvent("ai-cm-deepseek-files-drain-done", { detail: payload }));
    } catch (eDone) {
      qfWarn("qwen:files:drain", "[qwen-files] \u043E\u0442\u0432\u0435\u0442 \u043D\u0430 \u043E\u0436\u0438\u0434\u0430\u043D\u0438\u0435 \u043E\u0447\u0435\u0440\u0435\u0434\u0438:", eDone);
    }
  }
  function qfDrainSettle(w, reason) {
    var idx = qfDrainWaiters.indexOf(w);
    if (idx === -1) return;
    qfDrainWaiters.splice(idx, 1);
    if (w.timer !== null) {
      clearTimeout(w.timer);
      w.timer = null;
    }
    qfDrainRespond(w.requestId, {
      ok: reason === "drained",
      drained: reason === "drained",
      reason,
      pending: qfPendingCount(),
      waitedMs: Date.now() - w.at
    });
  }
  function qfDrainKick(reason) {
    if (!qfDrainWaiters.length || qfPendingCount() > 0) return;
    var waiters = qfDrainWaiters.slice();
    for (var i = 0; i < waiters.length; i++) qfDrainSettle(waiters[i], reason || "drained");
  }
  function qfDrainHandle(detail) {
    var reqId = detail && detail.requestId;
    if (!reqId) return;
    var cap = detail && typeof detail.timeoutMs === "number" && detail.timeoutMs > 0 ? detail.timeoutMs : QF_DRAIN_TIMEOUT_MS;
    if (qfPendingCount() === 0) {
      qfDrainRespond(reqId, { ok: true, drained: true, reason: "idle", pending: 0, waitedMs: 0 });
      return;
    }
    var w = { requestId: String(reqId), at: Date.now(), timer: null };
    w.timer = setTimeout(function() {
      qfDrainSettle(w, "file-queue-timeout");
    }, cap);
    qfDrainWaiters.push(w);
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("ai-cm-deepseek-files-state-request", function(ev) {
      var d = qfBridgeDetail(ev);
      if (d && d.site && d.site !== QF_SITE) return;
      qfStateRespond();
    });
    window.addEventListener("ai-cm-deepseek-files-drain", function(ev) {
      var d = qfBridgeDetail(ev);
      if (d && d.site && d.site !== QF_SITE) return;
      qfDrainHandle(d);
    });
  }
  function qfFetchImpl() {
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
  function qfHeader(res, name) {
    try {
      if (res && res.headers && typeof res.headers.get === "function") return qfStr(res.headers.get(name));
    } catch (eH) {
    }
    return "";
  }
  function qfLooksLoginHtml(text, ctype, ref) {
    var mime = qfStr(ref && ref.mime).toLowerCase();
    var name = qfStr(ref && ref.name).toLowerCase();
    if (mime === "text/html" || mime === "application/xhtml+xml" || /\.(html?|xhtml)$/.test(name)) return false;
    if (/text\/html/i.test(qfStr(ctype))) return true;
    return /^\s*<(!doctype\s+html|html|head|body|meta)/i.test(text.slice(0, 400));
  }
  function qfPayloadText(p, depth) {
    if (!p || typeof p !== "object" || depth > 3) return "";
    var keys = ["content", "text", "body", "data"];
    for (var i = 0; i < keys.length; i++) {
      var v = p[keys[i]];
      if (typeof v === "string" && v) return v;
      if (v && typeof v === "object") {
        var nested = qfPayloadText(v, depth + 1);
        if (nested) return nested;
      }
    }
    return "";
  }
  function qfTextFromBody(raw, ctype, ref) {
    var text = qfStr(raw);
    if (!text) return { ok: false, reason: "empty-body", text: "" };
    if (qfLooksLoginHtml(text, ctype, ref)) {
      return { ok: false, reason: "html-instead-of-file", text: "" };
    }
    var c0 = text.charAt(0);
    if (c0 === "{" || c0 === "[") {
      var payload = null;
      try {
        payload = JSON.parse(text);
      } catch (eJson) {
        payload = null;
      }
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        if (typeof payload.code === "number" && payload.code !== 0) {
          return { ok: false, reason: "api-" + payload.code, text: "" };
        }
        var inner = qfPayloadText(payload, 0);
        if (inner) return { ok: true, text: inner, truncated: false };
      }
    }
    return { ok: true, text, truncated: false };
  }
  function qfCapText(text) {
    var s = qfStr(text);
    if (s.length <= QF_TEXT_CAP) return { text: s, truncated: false, cut: 0 };
    var cut = s.length - QF_TEXT_CAP;
    var suffix = "\n\u2026[\u043E\u0431\u0440\u0435\u0437\u0430\u043D\u043E " + cut + "]";
    var keep = QF_TEXT_CAP - suffix.length;
    if (keep < 0) keep = 0;
    return { text: s.slice(0, keep) + suffix, truncated: true, cut };
  }
  function qfFetchPdf(item, ref) {
    var pdf = typeof window !== "undefined" ? window.AiCmPdf : null;
    if (!pdf || typeof pdf.fromUrl !== "function") {
      return Promise.resolve({ ok: false, reason: "pdf-unavailable", text: "" });
    }
    return Promise.resolve(pdf.fromUrl(qfStr(item && item.url), {
      fetch: qfFetchImpl(),
      credentials: "omit",
      name: qfStr(ref && ref.name) || qfStr(item && item.name),
      maxBytes: QF_PDF_MAX,
      maxChars: QF_TEXT_CAP,
      timeoutMs: QF_PDF_TIMEOUT_MS
    })).then(function(r) {
      var res = r || {};
      var text = qfStr(res.text);
      return {
        ok: res.ok === true && text !== "",
        pdf: true,
        text,
        truncated: res.truncated === true,
        reason: qfStr(res.reason) || (res.ok === true ? "" : "pdf-no-text")
      };
    }, function(ePdf) {
      qfWarn("qwen:files:pdf", "[qwen-files] pdf.js \u043D\u0435 \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u043B PDF:", ePdf);
      return { ok: false, reason: "pdf-host-error", text: "" };
    });
  }
  function qfEstimateTokensFromSize(size) {
    var bytes = qfNum(size);
    return bytes > 0 ? Math.max(1, Math.round(bytes / 4)) : 0;
  }
  function qfFetchWithFallback(fetchImpl, url, opts) {
    function once(o) {
      try {
        return Promise.resolve(fetchImpl(url, o));
      } catch (eOnce) {
        return Promise.reject(eOnce);
      }
    }
    return once(opts).then(function(res) {
      if (res && res.ok === true) return res;
      var status = res && res.status;
      if (status !== 404 && status !== 403) return res;
      var retry = { method: "GET", credentials: "include", cache: "reload" };
      if (opts && opts.signal) retry.signal = opts.signal;
      return once(retry).then(function(res2) {
        return res2 && res2.ok === true ? res2 : res2 || res;
      }, function() {
        return res;
      });
    });
  }
  function qfFetchText(item) {
    var fetchImpl = qfFetchImpl();
    if (!fetchImpl) return Promise.resolve({ ok: false, reason: "no-fetch", text: "" });
    var url = qfStr(item && item.url);
    if (!url) return Promise.resolve({ ok: false, reason: "no-url", text: "" });
    var ref = { name: qfStr(item.name), mime: qfStr(item.mime) };
    if (qfIsPdf(ref)) {
      if (qfPdfAvailable()) return qfFetchPdf(item, ref);
      return Promise.resolve({ ok: false, reason: "pdf-unavailable", text: "" });
    }
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var opts = { method: "GET", credentials: "omit" };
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
            qfWarn("qwen:files:abort", "[qwen-files] abort \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F:", eAbort);
          }
        }
        done({ ok: false, reason: "timeout", text: "" });
      }, QF_TIMEOUT_MS);
      var p;
      try {
        p = qfFetchWithFallback(fetchImpl, url, opts);
      } catch (eFetch) {
        qfWarn("qwen:files:fetch", "[qwen-files] fetch \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u0443\u043F\u0430\u043B:", eFetch);
        done({ ok: false, reason: "fetch-throw", text: "" });
        return;
      }
      Promise.resolve(p).then(function(res) {
        if (!res || res.ok !== true) {
          done({ ok: false, reason: "http-" + (res && res.status || "?"), text: "" });
          return;
        }
        var clen = qfNum(qfHeader(res, "content-length"));
        if (clen > QF_BODY_MAX) {
          done({ ok: false, reason: "too-large", text: "" });
          return;
        }
        var ctype = qfHeader(res, "content-type").toLowerCase();
        return Promise.resolve(res.text()).then(function(raw) {
          done(qfTextFromBody(raw, ctype, ref));
        }, function(eBody) {
          qfWarn("qwen:files:body", "[qwen-files] \u0442\u0435\u043B\u043E \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u043D\u0435 \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u043D\u043E:", eBody);
          done({ ok: false, reason: "body-error", text: "" });
        });
      }, function(eNet) {
        qfWarn("qwen:files:net", "[qwen-files] \u0441\u0435\u0442\u044C \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F:", eNet);
        done({ ok: false, reason: "network", text: "" });
      });
    });
  }
  function qfRecFromResult(item, ref) {
    var res = item.result || {};
    var ok = res.ok === true && qfStr(res.text) !== "";
    return {
      fileKey: ref.fileKey,
      name: ref.name || qfStr(item.name) || "attachment",
      ok,
      text: ok ? qfStr(res.text) : "",
      note: "",
      reason: ok ? "" : qfStr(res.reason) || "empty",
      truncated: ok ? res.truncated === true : false,
      chars: ok ? qfStr(res.text).length : 0,
      tokens: ok ? qfNum(res.tokens) || qfCountTokens(res.text) : qfNum(res.tokens),
      estimated: ok ? false : res.estimated === true,
      at: item.doneAt || 0
    };
  }
  function qfApplyByKey(msgKey, item) {
    var m = qfMsgs[msgKey];
    if (!m) return false;
    var ref = null;
    for (var i = 0; i < m.refs.length; i++) {
      if (m.refs[i].fileKey === item.fileKey) {
        ref = m.refs[i];
        break;
      }
    }
    if (!ref) return false;
    m.recs[item.fileKey] = qfRecFromResult(item, ref);
    return true;
  }
  function qfOnFetched(item, res) {
    item.doneAt = Date.now();
    item.result = res && typeof res === "object" ? res : { ok: false, reason: "empty", text: "" };
    var ok = item.result.ok === true && qfStr(item.result.text) !== "";
    if (ok) {
      item.result.tokens = qfCountTokens(item.result.text);
      var cid = qfStr(item.chatId);
      var used = qfCharsByChat[cid] || 0;
      var room = QF_TOTAL_CAP - used;
      if (room <= 0) {
        item.result = { ok: false, reason: "chat-cap", text: "", tokens: item.result.tokens };
        ok = false;
      } else {
        var capped = qfCapText(item.result.text);
        var text = capped.text;
        var truncated = capped.truncated === true;
        if (text.length > room) {
          text = text.slice(0, room);
          truncated = true;
        }
        qfCharsByChat[cid] = used + text.length;
        item.result.text = text;
        item.result.truncated = truncated;
        item.result.ok = true;
      }
    }
    if (!ok) {
      var failReason = qfStr(item.result.reason);
      if (qfNum(item.size) > 0 && /^(http-|timeout|network|reject|body-error)/.test(failReason)) {
        item.result.tokens = qfEstimateTokensFromSize(item.size);
        item.result.estimated = true;
      }
      item.state = "failed";
      if (qfQueueByKey[item.dedupeKey] === item) delete qfQueueByKey[item.dedupeKey];
    } else {
      item.state = "done";
    }
    var keys = Object.keys(item.targets || {});
    var applied = 0;
    for (var i = 0; i < keys.length; i++) {
      if (qfApplyByKey(keys[i], item)) applied++;
    }
    if (!ok) {
      qfDiag("fetch-fail", {
        file: qfStr(item.name),
        mime: qfStr(item.mime),
        reason: qfStr(item.result.reason) || "empty",
        ms: item.doneAt - item.startedAt,
        applied
      });
      qfWarn("qwen:files:fetch", "[qwen-files] \u0442\u0435\u043A\u0441\u0442 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D: " + qfStr(item.name) + " reason=" + (qfStr(item.result.reason) || "-"));
    } else {
      qfDiag("fetch-done", {
        file: qfStr(item.name),
        chars: qfStr(item.result.text).length,
        truncated: item.result.truncated === true,
        ms: item.doneAt - item.startedAt,
        turns: keys.length,
        applied
      });
    }
    scheduleEmit();
  }
  function qfStartFetch(item) {
    item.startedAt = Date.now();
    item.state = "active";
    qfFetchText(item).then(function(res) {
      qfActive--;
      if (qfActive < 0) qfActive = 0;
      if (item.epoch !== qfEpoch) {
        pumpQueue();
        return;
      }
      qfOnFetched(item, res);
      qfDrainKick("drained");
      pumpQueue();
    }, function(eFetch) {
      qfActive--;
      if (qfActive < 0) qfActive = 0;
      if (item.epoch !== qfEpoch) {
        pumpQueue();
        return;
      }
      qfOnFetched(item, { ok: false, reason: "reject", text: "" });
      qfDrainKick("drained");
      pumpQueue();
    });
  }
  function pumpQueue() {
    while (qfActive < QF_CONCURRENCY && qfQueue.length > 0) {
      var item = qfQueue.shift();
      if (!item || item.state !== "queued") continue;
      qfActive++;
      qfStartFetch(item);
    }
  }
  function qfQueueFile(chatId, msgKey, ref) {
    var cid = qfStr(chatId);
    var dk = cid + "|" + ref.fileKey;
    var known = qfQueueByKey[dk];
    if (known) {
      known.targets[msgKey] = 1;
      if (known.result) qfApplyByKey(msgKey, known);
      return;
    }
    var item = {
      dedupeKey: dk,
      chatId: cid,
      fileKey: ref.fileKey,
      url: ref.url,
      name: ref.name,
      mime: ref.mime,
      size: ref.size,
      targets: {},
      result: null,
      state: "queued",
      epoch: qfEpoch,
      startedAt: 0,
      doneAt: 0
    };
    item.targets[msgKey] = 1;
    qfQueueByKey[dk] = item;
    qfQueue.push(item);
    pumpQueue();
  }
  function qfEnqueueUserFiles(chatId, userKey, files) {
    try {
      if (!Array.isArray(files) || !files.length) return 0;
      var uk = qfStr(userKey);
      if (!uk) return 0;
      var cid = qfStr(chatId) || qfCurrentChatId();
      var cur = qfCurrentChatId();
      if (cur && cid && cur !== cid) {
        qfDiag("enqueue-skip", { reason: "other-chat" });
        return 0;
      }
      var m = qfMsgEntry(cid, uk);
      var oldRecs = m.recs || {};
      var refs = [];
      var seen = {};
      for (var i = 0; i < files.length; i++) {
        var ref = qfRefFromEntry(files[i]);
        if (!ref) continue;
        if (seen[ref.fileKey]) continue;
        seen[ref.fileKey] = 1;
        refs.push(ref);
      }
      if (!refs.length) return 0;
      m.refs = refs;
      m.recs = {};
      var msgKey = qfKey(cid, uk);
      var queued = 0;
      for (var j = 0; j < refs.length; j++) {
        var r = refs[j];
        if (oldRecs[r.fileKey]) {
          m.recs[r.fileKey] = oldRecs[r.fileKey];
          continue;
        }
        var isPdfRef = qfIsPdf(r);
        if (r.isImage || !qfIsTextual(r) && !(isPdfRef && qfPdfAvailable())) {
          var skipReason = isPdfRef && !qfPdfAvailable() ? "pdf-unavailable" : "";
          m.recs[r.fileKey] = { fileKey: r.fileKey, name: r.name, ok: false, text: "", note: qfNote(r), reason: skipReason, truncated: false, chars: 0, at: 0 };
          if (skipReason) {
            qfDiag("pdf-unavailable", { file: qfStr(r.name), mime: qfStr(r.mime) });
            qfWarn("qwen:files:pdf-unavailable", "[qwen-files] pdf.js-\u0445\u0435\u043B\u043F\u0435\u0440 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D, PDF \u043D\u0435 \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u043D: " + qfStr(r.name));
          }
          continue;
        }
        if (!r.url) {
          m.recs[r.fileKey] = { fileKey: r.fileKey, name: r.name, ok: false, text: "", note: "", reason: "no-url", truncated: false, chars: 0, at: 0 };
          continue;
        }
        if (r.status && r.status !== "uploaded") {
          m.recs[r.fileKey] = { fileKey: r.fileKey, name: r.name, ok: false, text: "", note: "", reason: "status-" + r.status, truncated: false, chars: 0, at: 0 };
          continue;
        }
        qfQueueFile(cid, msgKey, r);
        queued++;
      }
      if (queued) {
        qfDiag("enqueue", {
          chat: cid.slice(0, 8),
          files: refs.length,
          queued,
          pending: qfPendingCount()
        });
      }
      return queued;
    } catch (eEnq) {
      qfWarn("qwen:files:enqueue", "[qwen-files] \u043F\u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u0432 \u043E\u0447\u0435\u0440\u0435\u0434\u044C:", eEnq);
      return 0;
    }
  }
  function scheduleEmit() {
    if (typeof setTimeout !== "function") return;
    if (qfEmitTimer !== null) {
      clearTimeout(qfEmitTimer);
      qfEmitTimer = null;
    }
    qfEmitTimer = setTimeout(qfEmitNow, QF_EMIT_DEBOUNCE_MS);
  }
  function qfEmitNow() {
    if (qfEmitTimer !== null) {
      clearTimeout(qfEmitTimer);
      qfEmitTimer = null;
    }
    if (D && typeof D.emitSnapshot === "function") {
      var meta = null;
      try {
        meta = D.lastEmitMeta || null;
      } catch (eMeta) {
        meta = null;
      }
      var tokens = meta && typeof meta.tokens === "number" ? meta.tokens : 0;
      var complete = !(meta && meta.complete === false);
      var s = {
        usage: { input: tokens },
        complete,
        chatId: meta && qfStr(meta.chatId) || "",
        responseId: meta && qfStr(meta.responseId) || ""
      };
      if (!complete) s.partial = { pages: 0, reason: "files-in-progress" };
      try {
        D.emitSnapshot(s);
      } catch (eEmit) {
        qfWarn("qwen:files:emit", "[qwen-files] \u0440\u0435-\u044D\u043C\u0438\u0442 \u043F\u043E\u0441\u043B\u0435 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F:", eEmit);
      }
    }
    qfDrainKick("drained");
  }
  function qfReset(chatId) {
    qfEpoch++;
    qfMsgs = {};
    qfCharsByChat = {};
    qfQueue = [];
    qfQueueByKey = {};
    qfActive = 0;
    qfDrainWaiters.length = 0;
    if (qfEmitTimer !== null) {
      clearTimeout(qfEmitTimer);
      qfEmitTimer = null;
    }
    qfDiag("reset", { chat: qfStr(chatId).slice(0, 8) });
    return true;
  }
  function qfStats() {
    return {
      queued: qfQueue.length,
      active: qfActive,
      pending: qfPendingCount(),
      texts: qfTextsCount(),
      messages: Object.keys(qfMsgs),
      chats: Object.keys(qfCharsByChat)
    };
  }
  function __bind(d) {
    D = d || null;
    return Fn;
  }
  Fn.qfEnqueueUserFiles = qfEnqueueUserFiles;
  Fn.qfSectionsFor = qfSectionsFor;
  Fn.qfMarkerSectionsFor = qfMarkerSectionsFor;
  Fn.qfAttachTokensFor = qfAttachTokensFor;
  Fn.qfSectionLength = qfSectionLength;
  Fn.qfPendingCount = qfPendingCount;
  Fn.qfReset = qfReset;
  Fn.qfStats = qfStats;
  Fn.enqueueUserFiles = qfEnqueueUserFiles;
  Fn.sectionsFor = qfSectionsFor;
  Fn.markerSectionsFor = qfMarkerSectionsFor;
  Fn.attachTokensFor = qfAttachTokensFor;
  Fn.sectionLength = qfSectionLength;
  Fn.countTokens = qfCountTokens;
  Fn.pendingCount = qfPendingCount;
  Fn.reset = qfReset;
  Fn.stats = qfStats;
  Fn.refFromEntry = qfRefFromEntry;
  Fn.isTextual = qfIsTextual;
  Fn.sectionOf = qfSection;
  Fn.fetchText = qfFetchText;
  Fn.stateRespond = qfStateRespond;
  Fn.messages = function() {
    return qfMsgs;
  };
  Fn.constants = {
    concurrency: QF_CONCURRENCY,
    textCap: QF_TEXT_CAP,
    totalCap: QF_TOTAL_CAP,
    timeoutMs: QF_TIMEOUT_MS,
    emitDebounceMs: QF_EMIT_DEBOUNCE_MS,
    drainTimeoutMs: QF_DRAIN_TIMEOUT_MS,
    bodyMax: QF_BODY_MAX
  };
  Fn.__bind = __bind;
  if (typeof window !== "undefined") window.AiCmQwenFiles = Fn;
  if (typeof module !== "undefined" && module.exports) module.exports = Fn;
})();

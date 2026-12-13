(function() {
  "use strict";
  if (typeof window !== "undefined" && window.AiCmAistudioFiles) return;
  var D = null;
  var Fn = {};
  var AF_CONCURRENCY = 2;
  var AF_TEXT_CAP = 2e5;
  var AF_TOTAL_CAP = 2e6;
  var AF_TIMEOUT_MS = 15e3;
  var AF_EMIT_DEBOUNCE_MS = 250;
  var AF_DRAIN_TIMEOUT_MS = 5e3;
  var AF_SITE = "aistudio";
  var AF_BODY_MAX = 8 * 1024 * 1024;
  var AF_DRIVE_BASE = "https://www.googleapis.com/drive/v3/files/";
  var AF_META_FIELDS = "id,name,mimeType,size";
  var AF_PDF_MAX = 10 * 1024 * 1024;
  var AF_PDF_TIMEOUT_MS = 15e3;
  var AF_TEXT_MIME_RE = /^text\/[a-z0-9.+-]*$/i;
  var AF_TEXT_APP_RE = /^application\/(json|xml|x-yaml)$/i;
  var afToken = "";
  var afText = {};
  var afQueue = [];
  var afQueueByKey = {};
  var afKnown = {};
  var afActive = 0;
  var afCharsByChat = {};
  var afEmitTimer = null;
  var afEmitChat = "";
  var afEpoch = 0;
  var afDrainWaiters = [];
  var afStatsObj = { queued: 0, done: 0, failed: 0, chars: 0 };
  function afStr(v) {
    return typeof v === "string" ? v : "";
  }
  function afNum(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
  }
  function afKey(chatId, fileId) {
    return afStr(chatId) + "|" + afStr(fileId);
  }
  function afCurrentChatId() {
    try {
      if (D) {
        if (typeof D.currentChatId === "function") return afStr(D.currentChatId());
        if (typeof D.currentChatId === "string") return D.currentChatId;
      }
      if (typeof window === "undefined" || !window.location) return "";
      var m = /\/prompts\/([A-Za-z0-9_-]+)/.exec(afStr(window.location.pathname));
      return m ? m[1] : "";
    } catch (eCh) {
      return "";
    }
  }
  function afChatIdFrom(chatId) {
    var cid = afStr(chatId);
    return cid || afCurrentChatId();
  }
  function afBridgeDetail(ev) {
    try {
      var d = ev && ev.detail;
      if (typeof d === "string") return JSON.parse(d);
      if (d && typeof d === "object") return d;
    } catch (eBd) {
      afWarn("bridge", "[aistudio-files] detail \u043D\u0435 \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u043B\u0441\u044F", eBd);
    }
    return null;
  }
  function afDiag(tag, fields) {
    try {
      if (typeof aiCmDiagLine === "function") {
        aiCmDiagLine("aistudio-files-" + tag, fields);
        return;
      }
      if (D && typeof D.diagLine === "function") D.diagLine("files-" + tag, fields);
    } catch (eD) {
    }
  }
  function afWarn(tag, msg, e) {
    if (typeof aiCmDiagWarn === "function") aiCmDiagWarn("aistudio-files:" + tag, msg, e);
  }
  function afDispatch(name, detail) {
    try {
      if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
      if (typeof CustomEvent !== "function") return;
      window.dispatchEvent(new CustomEvent(name, { detail }));
    } catch (eDs) {
      afWarn("dispatch", "[aistudio-files] \u0441\u043E\u0431\u044B\u0442\u0438\u0435 " + name, eDs);
    }
  }
  function afIsTextual(mime) {
    var m = afStr(mime).toLowerCase();
    if (!m) return false;
    if (AF_TEXT_MIME_RE.test(m)) return true;
    if (AF_TEXT_APP_RE.test(m)) return true;
    return /(\+json|\+xml)$/.test(m);
  }
  function afBytes(n) {
    var v = afNum(n);
    return v > 0 ? String(v) + " \u0411" : "\u0440\u0430\u0437\u043C\u0435\u0440 \u043D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u0435\u043D";
  }
  function afIsPdf(mime, name) {
    var m = afStr(mime).toLowerCase();
    if (/application\/pdf/.test(m)) return true;
    return /\.pdf$/i.test(afStr(name));
  }
  function afPdfAvailable() {
    return typeof window !== "undefined" && !!window.AiCmPdf && typeof window.AiCmPdf.fromUrl === "function";
  }
  function afNoteText(rec) {
    if (!rec) return "";
    var mime = afStr(rec.mime);
    if (mime && !afIsTextual(mime)) {
      return mime + ", " + afBytes(rec.size) + "; \u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u0438\u0437\u0432\u043B\u0435\u043A\u0430\u0435\u0442\u0441\u044F";
    }
    return "";
  }
  function afFallbackName(rec) {
    return afStr(rec && rec.name) || "\u0444\u0430\u0439\u043B " + afStr(rec && rec.fileId);
  }
  function afSection(rec) {
    if (!rec) return "";
    var name = afFallbackName(rec);
    if (afStr(rec.text) !== "") return "\n\n[FILE: " + name + "]\n" + rec.text;
    var note = afNoteText(rec);
    if (note) return "\n\n[FILE: " + name + " \u2014 " + note + "]";
    if (rec.reason) return "\n\n[FILE: " + name + " \u2014 \u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D: " + rec.reason + "]";
    return "";
  }
  function afSectionsFor(ids, chatId) {
    var list = Array.isArray(ids) ? ids : [];
    if (!list.length) return "";
    var cid = afChatIdFrom(chatId);
    var out = "";
    for (var i = 0; i < list.length; i++) {
      var fid = afStr(list[i]);
      if (!fid) continue;
      var rec = afEnsureEntry(cid, fid);
      if (rec) out += afSection(rec);
    }
    return out;
  }
  function afSetToken(tok) {
    var t = afStr(tok).trim();
    if (!t || t.length < 20) return false;
    if (t === afToken) return false;
    afToken = t;
    var dropped = 0;
    for (var k in afText) {
      if (!Object.prototype.hasOwnProperty.call(afText, k)) continue;
      if (afText[k] && afText[k].noToken) {
        delete afText[k];
        delete afKnown[k];
        dropped++;
      }
    }
    afDiag("auth-token", { len: t.length, retry: dropped });
    if (dropped) afScheduleEmit();
    return true;
  }
  function afEnsureEntry(cid, fid) {
    var key = afKey(cid, fid);
    var rec = afText[key];
    if (rec) {
      if (rec.noToken && afToken) {
        delete afText[key];
        delete afKnown[key];
        rec = null;
      } else {
        return rec;
      }
    }
    if (!afToken) {
      rec = {
        chatId: cid,
        fileId: fid,
        name: afFallbackName({ fileId: fid }),
        mime: "",
        size: 0,
        reason: "no-token",
        noToken: true
      };
      afText[key] = rec;
      afDiag("no-token", { file: fid });
      return rec;
    }
    afQueueFile(cid, fid);
    return null;
  }
  function afNote(chatId, ids) {
    var cid = afChatIdFrom(chatId);
    var list = Array.isArray(ids) ? ids : [];
    if (!cid) return 0;
    var n = 0;
    for (var i = 0; i < list.length; i++) {
      var fid = afStr(list[i]);
      if (!fid) continue;
      var key = afKey(cid, fid);
      if (afText[key] || afKnown[key]) continue;
      if (!afToken) {
        afDiag("note-no-token", { file: fid });
        continue;
      }
      afQueueFile(cid, fid);
      n++;
    }
    return n;
  }
  function afQueueFile(cid, fid) {
    var key = afKey(cid, fid);
    if (afKnown[key] || afText[key]) return;
    afKnown[key] = true;
    var item = { chatId: cid, fileId: fid, key, epoch: afEpoch, state: "queued", startedAt: 0 };
    afQueue.push(item);
    afQueueByKey[key] = item;
    afStatsObj.queued++;
    afPumpQueue();
  }
  function afPumpQueue() {
    while (afActive < AF_CONCURRENCY) {
      var item = null;
      for (var i = 0; i < afQueue.length; i++) {
        if (afQueue[i].state === "queued") {
          item = afQueue[i];
          break;
        }
      }
      if (!item) return;
      item.state = "active";
      item.startedAt = Date.now();
      afActive++;
      afStartFetch(item);
    }
  }
  function afFinishItem(item) {
    var idx = afQueue.indexOf(item);
    if (idx !== -1) afQueue.splice(idx, 1);
    if (afQueueByKey[item.key] === item) delete afQueueByKey[item.key];
    if (afActive > 0) afActive--;
  }
  function afFetchImpl() {
    if (D && typeof D.originalFetch === "function") return D.originalFetch;
    if (typeof window !== "undefined" && typeof window.fetch === "function") return window.fetch;
    return null;
  }
  function afAuthHeaders() {
    return { "Authorization": "Bearer " + afToken };
  }
  function afFetchRaw(url, headers) {
    var impl = afFetchImpl();
    if (typeof impl !== "function") return Promise.resolve({ ok: false, reason: "no-fetch" });
    var opts = { method: "GET", credentials: "omit", headers: headers || {} };
    var ctrl = null;
    var timer = null;
    var done = false;
    return new Promise(function(resolve) {
      function finish(res) {
        if (done) return;
        done = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(res);
      }
      try {
        if (typeof AbortController === "function") {
          ctrl = new AbortController();
          opts.signal = ctrl.signal;
        }
      } catch (eAc) {
        ctrl = null;
      }
      timer = setTimeout(function() {
        if (ctrl) ctrl.abort();
        finish({ ok: false, reason: "timeout" });
      }, AF_TIMEOUT_MS);
      var p;
      try {
        p = impl(url, opts);
      } catch (eCall) {
        finish({ ok: false, reason: "fetch-throw" });
        return;
      }
      Promise.resolve(p).then(function(res) {
        if (!res || typeof res !== "object") {
          finish({ ok: false, reason: "empty-response" });
          return;
        }
        if (!res.ok) {
          finish({ ok: false, reason: "http-" + afNum(res.status) });
          return;
        }
        var len = 0;
        try {
          if (res.headers && typeof res.headers.get === "function") len = afNum(res.headers.get("content-length"));
        } catch (eCl) {
          len = 0;
        }
        if (len > AF_BODY_MAX) {
          finish({ ok: false, reason: "too-large" });
          return;
        }
        var tp;
        try {
          tp = res.text();
        } catch (eTx) {
          finish({ ok: false, reason: "body-error" });
          return;
        }
        Promise.resolve(tp).then(function(body) {
          finish({ ok: true, body: typeof body === "string" ? body : "" });
        }, function() {
          finish({ ok: false, reason: "body-error" });
        });
      }, function() {
        finish({ ok: false, reason: "network" });
      });
    });
  }
  function afParseJson(text) {
    var s = afStr(text);
    if (s.charCodeAt(0) === 65279) s = s.slice(1);
    s = s.replace(/^\s*\)\]\}'\s*/, "");
    try {
      return JSON.parse(s);
    } catch (ePj) {
      return null;
    }
  }
  function afFetchMeta(item) {
    var url = AF_DRIVE_BASE + encodeURIComponent(item.fileId) + "?fields=" + AF_META_FIELDS + "&supportsAllDrives=true";
    return afFetchRaw(url, afAuthHeaders()).then(function(r) {
      if (!r.ok) return { ok: false, reason: r.reason, name: afFallbackName({ fileId: item.fileId }) };
      var o = afParseJson(r.body);
      if (!o || typeof o !== "object") {
        return { ok: false, reason: "meta-json", name: afFallbackName({ fileId: item.fileId }) };
      }
      return {
        ok: true,
        name: afStr(o.name) || afFallbackName({ fileId: item.fileId }),
        mime: afStr(o.mimeType),
        size: afNum(o.size)
      };
    });
  }
  function afFetchText(item, meta) {
    var url = AF_DRIVE_BASE + encodeURIComponent(item.fileId) + "?alt=media&supportsAllDrives=true";
    return afFetchRaw(url, afAuthHeaders()).then(function(r) {
      var base = {
        ok: false,
        reason: r.reason || "fetch-fail",
        meta
      };
      if (!r.ok) return base;
      if (!r.body) {
        base.reason = "empty-body";
        return base;
      }
      return { ok: true, text: r.body, meta };
    });
  }
  function afFetchPdf(item, meta) {
    var pdf = typeof window !== "undefined" ? window.AiCmPdf : null;
    var url = AF_DRIVE_BASE + encodeURIComponent(item.fileId) + "?alt=media&supportsAllDrives=true";
    return Promise.resolve(pdf.fromUrl(url, {
      fetch: afFetchImpl(),
      credentials: "omit",
      headers: afAuthHeaders(),
      name: afStr(meta && meta.name),
      maxBytes: AF_PDF_MAX,
      maxChars: AF_TEXT_CAP,
      timeoutMs: AF_PDF_TIMEOUT_MS
    })).then(function(r) {
      var res = r || {};
      var text = afStr(res.text);
      return {
        ok: res.ok === true && text !== "",
        pdf: true,
        text,
        truncated: res.truncated === true,
        reason: afStr(res.reason) || (res.ok === true ? "" : "pdf-no-text"),
        meta
      };
    }, function(ePdf) {
      afWarn("pdf", "[aistudio-files] pdf.js \u043D\u0435 \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u043B PDF", ePdf);
      return { ok: false, note: true, pdf: true, reason: "pdf-host-error", meta };
    });
  }
  function afCapText(text, limitChars) {
    var limit = afNum(limitChars) || AF_TEXT_CAP;
    var s = afStr(text);
    if (s.length <= limit) return { text: s, truncated: false };
    var marker = "\n\u2026[\u043E\u0431\u0440\u0435\u0437\u0430\u043D\u043E " + (s.length - limit) + "]";
    var keep = limit - marker.length;
    if (keep < 0) keep = 0;
    return { text: s.slice(0, keep) + marker, truncated: true };
  }
  function afStartFetch(item) {
    var epoch = item.epoch;
    afFetchMeta(item).then(function(meta) {
      if (epoch !== afEpoch) return null;
      if (!meta || !meta.ok) {
        return { ok: false, reason: meta && meta.reason || "meta-fail", meta: meta || {} };
      }
      if (!afIsTextual(meta.mime)) {
        if (afIsPdf(meta.mime, meta.name) && afPdfAvailable()) return afFetchPdf(item, meta);
        return { ok: false, note: true, meta };
      }
      return afFetchText(item, meta);
    }).then(function(res) {
      if (res && epoch === afEpoch) afOnFetched(item, res);
    }, function(eFetch) {
      if (epoch === afEpoch) afOnFetched(item, { ok: false, reason: "fetch-throw" });
      afWarn("fetch", "[aistudio-files] \u043E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0432\u043B\u043E\u0436\u0435\u043D\u0438\u044F", eFetch);
    }).then(function() {
      var stale = epoch !== afEpoch;
      afFinishItem(item);
      if (!stale) {
        afPumpQueue();
        afDrainKick("drained");
      }
    });
  }
  function afOnFetched(item, res) {
    var cid = item.chatId;
    var meta = res && res.meta || {};
    var rec = {
      chatId: cid,
      fileId: item.fileId,
      name: afStr(meta.name) || afFallbackName({ fileId: item.fileId }),
      mime: afStr(meta.mime),
      size: afNum(meta.size)
    };
    if (res && res.ok && typeof res.text === "string") {
      var used = afCharsByChat[cid] || 0;
      var room = AF_TOTAL_CAP - used;
      if (room <= 0) {
        rec.reason = "chat-cap";
      } else {
        var capped = afCapText(res.text, Math.min(AF_TEXT_CAP, room));
        if (!capped.text) {
          rec.reason = "chat-cap";
        } else {
          rec.text = capped.text;
          rec.truncated = capped.truncated;
          afCharsByChat[cid] = used + capped.text.length;
        }
      }
    } else if (res && res.note) {
    } else {
      rec.reason = res && res.reason || "fetch-fail";
    }
    afText[item.key] = rec;
    if (afStr(rec.text) !== "") {
      afStatsObj.done++;
      afStatsObj.chars += rec.text.length;
    } else {
      afStatsObj.failed++;
    }
    afDiag(afStr(rec.text) !== "" ? "fetch-done" : "fetch-fail", {
      file: item.fileId,
      len: afStr(rec.text).length,
      reason: rec.reason || ""
    });
    afScheduleEmit();
  }
  function afEmitNow() {
    if (afEmitTimer !== null) {
      clearTimeout(afEmitTimer);
      afEmitTimer = null;
    }
    afEmitChat = "";
    try {
      if (D && typeof D.emitSnapshot === "function") D.emitSnapshot();
    } catch (eEm) {
      afWarn("emit", "[aistudio-files] \u0440\u0435-\u044D\u043C\u0438\u0442 \u0441\u043D\u0438\u043C\u043A\u0430", eEm);
    }
  }
  function afScheduleEmit() {
    if (afEmitTimer !== null) return;
    afEmitChat = afCurrentChatId();
    afEmitTimer = setTimeout(function() {
      afEmitNow();
      afDrainKick("drained");
    }, AF_EMIT_DEBOUNCE_MS);
  }
  function afPendingCount(chatId) {
    var cid = afStr(chatId);
    var n = 0;
    for (var i = 0; i < afQueue.length; i++) {
      if (!cid || afQueue[i].chatId === cid) n++;
    }
    if (afEmitTimer !== null && (!cid || !afEmitChat || afEmitChat === cid)) n++;
    return n;
  }
  function afPending(chatId) {
    return afPendingCount(chatId);
  }
  function afStateRespond() {
    afDispatch("ai-cm-deepseek-files-state-response", {
      pending: afPendingCount(""),
      active: afActive,
      queued: afQueue.length,
      texts: Object.keys(afText).length,
      site: AF_SITE
    });
  }
  function afDrainRespond(requestId, detail) {
    var payload = { requestId, site: AF_SITE };
    var keys = Object.keys(detail || {});
    for (var i = 0; i < keys.length; i++) payload[keys[i]] = detail[keys[i]];
    afDispatch("ai-cm-deepseek-files-drain-done", payload);
  }
  function afDrainSettle(w, reason) {
    var idx = afDrainWaiters.indexOf(w);
    if (idx === -1) return;
    afDrainWaiters.splice(idx, 1);
    if (w.timer !== null) {
      clearTimeout(w.timer);
      w.timer = null;
    }
    afDrainRespond(w.requestId, {
      ok: reason === "drained",
      drained: reason === "drained",
      reason,
      pending: afPendingCount(""),
      waitedMs: Date.now() - w.at
    });
  }
  function afDrainKick(reason) {
    if (!afDrainWaiters.length || afPendingCount("") > 0) return;
    var waiters = afDrainWaiters.slice();
    for (var i = 0; i < waiters.length; i++) afDrainSettle(waiters[i], reason || "drained");
  }
  function afMarkTimeout(chatId) {
    var cid = afStr(chatId);
    for (var i = 0; i < afQueue.length; i++) {
      var item = afQueue[i];
      if (cid && item.chatId !== cid) continue;
      var rec = afText[item.key];
      if (rec && (afStr(rec.text) !== "" || rec.reason || afNoteText(rec))) continue;
      if (!rec) {
        rec = {
          chatId: item.chatId,
          fileId: item.fileId,
          name: afFallbackName({ fileId: item.fileId }),
          mime: "",
          size: 0
        };
        afText[item.key] = rec;
      }
      rec.reason = "timeout";
    }
  }
  function afDrainHandle(detail) {
    var d = detail || {};
    var reqId = d.requestId;
    if (!reqId) return;
    var cap = afNum(d.timeoutMs) || AF_DRAIN_TIMEOUT_MS;
    if (afPendingCount("") === 0) {
      afDrainRespond(reqId, { ok: true, drained: true, reason: "idle", pending: 0, waitedMs: 0 });
      return;
    }
    var w = { requestId: String(reqId), at: Date.now(), timer: null };
    w.timer = setTimeout(function() {
      afMarkTimeout("");
      afEmitNow();
      afDrainSettle(w, "timeout");
    }, cap);
    afDrainWaiters.push(w);
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("ai-cm-deepseek-files-state-request", function(ev) {
      var d = afBridgeDetail(ev);
      if (d && d.site && d.site !== AF_SITE) return;
      afStateRespond();
    });
    window.addEventListener("ai-cm-deepseek-files-drain", function(ev) {
      var d = afBridgeDetail(ev);
      if (d && d.site && d.site !== AF_SITE) return;
      afDrainHandle(d);
    });
  }
  function afReset(chatId) {
    var cid = afStr(chatId);
    afEpoch++;
    afQueue = [];
    afQueueByKey = {};
    afKnown = {};
    afText = {};
    afCharsByChat = {};
    afActive = 0;
    if (afEmitTimer !== null) {
      clearTimeout(afEmitTimer);
      afEmitTimer = null;
    }
    afEmitChat = "";
    var waiters = afDrainWaiters.slice();
    afDrainWaiters = [];
    for (var i = 0; i < waiters.length; i++) {
      var w = waiters[i];
      if (w.timer !== null) {
        clearTimeout(w.timer);
        w.timer = null;
      }
      afDrainRespond(w.requestId, {
        ok: false,
        drained: false,
        reason: "reset",
        pending: 0,
        waitedMs: Date.now() - w.at
      });
    }
    afDiag("reset", { chat: cid || "(\u0432\u0441\u0435)", epoch: afEpoch });
  }
  function afStats() {
    return {
      token: afToken ? "set" : "absent",
      queued: afQueue.length,
      active: afActive,
      texts: Object.keys(afText).length,
      known: Object.keys(afKnown).length,
      charsByChat: afCharsByChat,
      stats: { queued: afStatsObj.queued, done: afStatsObj.done, failed: afStatsObj.failed, chars: afStatsObj.chars }
    };
  }
  function __bind(d) {
    D = d || null;
    return Fn;
  }
  Fn.afSetToken = afSetToken;
  Fn.afNote = afNote;
  Fn.afSectionsFor = afSectionsFor;
  Fn.afPending = afPending;
  Fn.afReset = afReset;
  Fn.setToken = afSetToken;
  Fn.note = afNote;
  Fn.sectionsFor = afSectionsFor;
  Fn.pending = afPending;
  Fn.reset = afReset;
  Fn.stats = afStats;
  Fn.sectionOf = afSection;
  Fn.isTextual = afIsTextual;
  Fn.isPdf = afIsPdf;
  Fn.fetchPdf = afFetchPdf;
  Fn.constants = {
    concurrency: AF_CONCURRENCY,
    textCap: AF_TEXT_CAP,
    totalCap: AF_TOTAL_CAP,
    timeoutMs: AF_TIMEOUT_MS,
    emitDebounceMs: AF_EMIT_DEBOUNCE_MS,
    drainTimeoutMs: AF_DRAIN_TIMEOUT_MS,
    bodyMax: AF_BODY_MAX
  };
  Fn.__bind = __bind;
  if (typeof window !== "undefined") window.AiCmAistudioFiles = Fn;
  if (typeof module !== "undefined" && module.exports) module.exports = Fn;
})();

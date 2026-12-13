(function() {
  "use strict";
  if (typeof window === "undefined") return;
  if (window.AiCmPdf) return;
  var SRC = "ai-cm-pdf";
  var CHUNK = 512 * 1024;
  var MAX_BYTES = 10 * 1024 * 1024;
  var MAX_CHUNKS = 64;
  var DEFAULT_TIMEOUT = 15e3;
  var READY_TIMEOUT = 1500;
  var counter = 0;
  var pending = {};
  var readyFlag = false;
  function aiCmPdfWarn(tag, e) {
    if (typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn("[ai-cm-pdf] " + tag + ":", e);
    }
  }
  function num(v) {
    var n = typeof v === "number" ? v : parseInt(String(v), 10);
    return isFinite(n) && n > 0 ? n : 0;
  }
  function nowMs() {
    return typeof Date !== "undefined" && Date.now ? Date.now() : 0;
  }
  function fail(reason, size) {
    return { ok: false, text: "", pages: 0, truncated: false, reason, size: num(size) };
  }
  function newId() {
    counter = (counter + 1) % 1e6;
    return "pdf-" + nowMs().toString(36) + "-" + counter.toString(36) + "-" + Math.floor(Math.random() * 1296).toString(36);
  }
  function emit(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(detail || {}) }));
      return true;
    } catch (eEmit) {
      aiCmPdfWarn("emit:" + name, eEmit);
      return false;
    }
  }
  function parseDetail(ev) {
    var raw = ev && ev.detail !== void 0 ? ev.detail : null;
    if (typeof raw !== "string") return raw && typeof raw === "object" ? raw : null;
    try {
      return JSON.parse(raw);
    } catch (eParse) {
      aiCmPdfWarn("parse-result", eParse);
      return null;
    }
  }
  window.addEventListener("ai-cm-pdf-ready", function() {
    readyFlag = true;
    emit("ai-cm-pdf-local-ready", { version: LOCAL_VERSION });
  });
  function ensureReady(requestId) {
    if (readyFlag) return Promise.resolve(true);
    return new Promise(function(resolve) {
      var settled = false;
      var timer = null;
      function finish(ok) {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        window.removeEventListener("ai-cm-pdf-ready", onReady);
        resolve(ok === true);
      }
      function onReady() {
        readyFlag = true;
        finish(true);
      }
      timer = setTimeout(function() {
        finish(false);
      }, READY_TIMEOUT);
      window.addEventListener("ai-cm-pdf-ready", onReady);
      emit("ai-cm-pdf-hello", { id: requestId });
    });
  }
  window.addEventListener("ai-cm-pdf-result", function(ev) {
    var res = parseDetail(ev);
    if (!res || typeof res.id !== "string") return;
    var entry = pending[res.id];
    if (!entry) return;
    delete pending[res.id];
    entry.finish(res);
  });
  window.addEventListener("pagehide", function() {
    var ids = Object.keys(pending);
    for (var i = 0; i < ids.length; i++) {
      var entry = pending[ids[i]];
      delete pending[ids[i]];
      emit("ai-cm-pdf-cancel", { id: ids[i] });
      if (entry && typeof entry.finish === "function") entry.finish(fail("pdf-aborted", 0));
    }
  });
  function isArrayBufferLike(buf) {
    if (buf == null) return false;
    try {
      return Object.prototype.toString.call(buf) === "[object ArrayBuffer]";
    } catch (eClass) {
      aiCmPdfWarn("array-buffer-class", eClass);
      return false;
    }
  }
  function copyBytes(src, len) {
    var out = new Uint8Array(len);
    try {
      out.set(src);
    } catch (eSet) {
      aiCmPdfWarn("bytes-copy", eSet);
      for (var i = 0; i < len; i++) out[i] = src[i];
    }
    return out;
  }
  function toBytes(buf) {
    try {
      if (!buf) return null;
      if (isArrayBufferLike(buf)) return copyBytes(new Uint8Array(buf), buf.byteLength);
      if (buf && typeof buf.byteLength === "number" && typeof buf.length === "number") {
        return copyBytes(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), buf.byteLength);
      }
      return null;
    } catch (eBytes) {
      aiCmPdfWarn("to-bytes", eBytes);
      return null;
    }
  }
  function postChunks(id, u8, maxChars, done) {
    var total = Math.max(1, Math.ceil(u8.length / CHUNK));
    if (total > MAX_CHUNKS) {
      done(0);
      return;
    }
    var seq = 0;
    function next() {
      try {
        if (seq >= total) {
          done(total);
          return;
        }
        var start = seq * CHUNK;
        var end = Math.min(start + CHUNK, u8.length);
        var copy = copyBytes(u8.subarray(start, end), end - start);
        var buf = copy.buffer;
        var msg = { source: SRC, id, seq, total, bytes: buf };
        if (maxChars > 0) msg.maxChars = maxChars;
        seq++;
        window.postMessage(msg, "*", [buf]);
        setTimeout(next, 0);
      } catch (eChunk) {
        aiCmPdfWarn("chunk", eChunk);
        done(-1);
      }
    }
    next();
  }
  function isFirefoxRealm() {
    try {
      if (typeof navigator === "undefined" || !navigator) return false;
      var ua = typeof navigator.userAgent === "string" ? navigator.userAgent : "";
      return ua.indexOf("Firefox/") !== -1;
    } catch (eUa) {
      aiCmPdfWarn("firefox-ua", eUa);
      return false;
    }
  }
  function runLocalOnly(buf, opts) {
    var o = opts || {};
    var u8 = toBytes(buf);
    var started = nowMs();
    var timeoutMs = num(o.timeoutMs) || DEFAULT_TIMEOUT;
    var size = u8 ? u8.length : 0;
    return new Promise(function(resolve) {
      var settled = false;
      var timer = setTimeout(function() {
        if (settled) return;
        settled = true;
        resolve(fail("pdf-timeout", size));
      }, timeoutMs);
      function finish(res) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        var out = res && typeof res === "object" ? res : fail("pdf-host-error", size);
        if (!num(out.size)) out.size = size;
        if (typeof out.ms !== "number") out.ms = nowMs() - started;
        resolve(out);
      }
      parseLocal(u8, { maxChars: num(o.maxChars) }).then(finish, function(eLocal) {
        aiCmPdfWarn("local-run", eLocal);
        finish(fail("pdf-host-error", size));
      });
    });
  }
  function run(buf, opts) {
    var o = opts || {};
    var maxBytes = num(o.maxBytes) || MAX_BYTES;
    var maxChars = num(o.maxChars);
    var timeoutMs = num(o.timeoutMs) || DEFAULT_TIMEOUT;
    var u8 = toBytes(buf);
    if (!u8 || u8.length === 0) return Promise.resolve(fail("pdf-invalid", 0));
    if (u8.length > maxBytes || u8.length > MAX_BYTES) {
      return Promise.resolve(fail("pdf-too-large", u8.length));
    }
    if (isFirefoxRealm()) return runLocalOnly(u8, o);
    var id = newId();
    var started = nowMs();
    return ensureReady(id).then(function(ready) {
      if (!ready) return fail("pdf-unavailable", u8.length);
      return new Promise(function(resolve) {
        var settled = false;
        var timer = null;
        function finish(res) {
          if (settled) return;
          settled = true;
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          if (o.signal && typeof o.signal.removeEventListener === "function") {
            o.signal.removeEventListener("abort", onAbort);
          }
          delete pending[id];
          var out = res && typeof res === "object" ? res : fail("pdf-host-error", u8.length);
          if (!num(out.size)) out.size = u8.length;
          if (typeof out.ms !== "number") out.ms = nowMs() - started;
          resolve(out);
        }
        function onAbort() {
          emit("ai-cm-pdf-cancel", { id });
          finish(fail("pdf-aborted", u8.length));
        }
        pending[id] = { finish };
        timer = setTimeout(function() {
          emit("ai-cm-pdf-cancel", { id });
          finish(fail("pdf-timeout", u8.length));
        }, timeoutMs);
        if (o.signal && o.signal.aborted === true) {
          onAbort();
          return;
        }
        if (o.signal && typeof o.signal.addEventListener === "function") {
          o.signal.addEventListener("abort", onAbort);
        }
        postChunks(id, u8, maxChars, function(total) {
          if (total > 0) return;
          emit("ai-cm-pdf-cancel", { id });
          finish(fail(total < 0 ? "pdf-host-error" : "pdf-too-large", u8.length));
        });
      });
    });
  }
  function abortBody(res) {
    try {
      if (res && res.body && typeof res.body.cancel === "function") {
        var p = res.body.cancel();
        if (p && typeof p.catch === "function") p.catch(function(eCancel) {
          aiCmPdfWarn("cancel-body", eCancel);
        });
      }
    } catch (eAbort) {
      aiCmPdfWarn("cancel-body", eAbort);
    }
  }
  function adopt(thenable) {
    return new Promise(function(resolve, reject) {
      try {
        thenable.then(resolve, reject);
      } catch (eThen) {
        reject(eThen);
      }
    });
  }
  function fromUrl(url, opts) {
    var o = opts || {};
    var impl = typeof o.fetch === "function" ? o.fetch : typeof window.fetch === "function" ? window.fetch : null;
    if (!impl) return Promise.resolve(fail("pdf-unavailable", 0));
    if (typeof url !== "string" || url === "") return Promise.resolve(fail("pdf-invalid", 0));
    var maxBytes = num(o.maxBytes) || MAX_BYTES;
    var init = { method: "GET", credentials: o.credentials || "omit" };
    if (o.headers) init.headers = o.headers;
    var p;
    try {
      p = impl(url, init);
    } catch (eFetch) {
      aiCmPdfWarn("fetch", eFetch);
      return Promise.resolve(fail("pdf-host-error", 0));
    }
    return adopt(p).then(function(res) {
      if (!res || res.ok !== true) {
        abortBody(res);
        return fail("pdf-host-error", 0);
      }
      var clen = 0;
      try {
        if (res.headers && typeof res.headers.get === "function") clen = num(res.headers.get("content-length"));
      } catch (eLen) {
        aiCmPdfWarn("content-length", eLen);
        clen = 0;
      }
      if (clen > maxBytes || clen > MAX_BYTES) {
        abortBody(res);
        return fail("pdf-too-large", clen);
      }
      if (typeof res.arrayBuffer !== "function") {
        abortBody(res);
        return fail("pdf-invalid", 0);
      }
      return adopt(res.arrayBuffer()).then(function(buf) {
        if (!buf || !buf.byteLength) return fail("pdf-invalid", 0);
        return run(buf, o);
      }, function(eRead) {
        aiCmPdfWarn("arrayBuffer", eRead);
        return fail("pdf-invalid", 0);
      });
    }, function(eNet) {
      aiCmPdfWarn("network", eNet);
      return fail("pdf-host-error", 0);
    });
  }
  var LOCAL_VERSION = "1.2.0";
  var LOCAL_SRC = "ai-cm-pdf-local";
  var LOCAL_MAX_CHARS = 2e5;
  var LOCAL_MAX_SEGMENTS = 4096;
  function latin1(u8, from, to) {
    var s = "";
    var step = 32768;
    var end = to === void 0 ? u8.length : to;
    for (var i = from; i < end; i += step) {
      s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + step, end)));
    }
    return s;
  }
  function inflate(u8) {
    if (typeof DecompressionStream !== "function") return Promise.resolve(null);
    var stream = null;
    try {
      stream = new DecompressionStream("deflate");
    } catch (eOpen) {
      aiCmPdfWarn("local-inflate-open", eOpen);
      return Promise.resolve(null);
    }
    var writer = stream.writable.getWriter();
    var reader = stream.readable.getReader();
    try {
      writer.write(u8).then(function() {
        return writer.close();
      }, function(eWrite) {
        aiCmPdfWarn("local-inflate-write", eWrite);
      }).then(null, function(eClose) {
        aiCmPdfWarn("local-inflate-close", eClose);
      });
    } catch (ePost) {
      aiCmPdfWarn("local-inflate-write", ePost);
    }
    var parts = [];
    var total = 0;
    function pump() {
      return reader.read().then(function(step) {
        if (!step || step.done) {
          var out = new Uint8Array(total);
          var at = 0;
          for (var i = 0; i < parts.length; i++) {
            out.set(parts[i], at);
            at += parts[i].length;
          }
          return out;
        }
        var chunk = step.value && typeof step.value.length === "number" ? step.value : null;
        if (!chunk) return null;
        parts.push(chunk);
        total += chunk.length;
        return pump();
      });
    }
    return pump().then(null, function(eRead) {
      aiCmPdfWarn("local-inflate-read", eRead);
      return null;
    });
  }
  function segmentBytes(s) {
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
    return out;
  }
  function decodeTextString(raw) {
    if (raw.length >= 2 && raw.charCodeAt(0) === 254 && raw.charCodeAt(1) === 255) {
      var out = "";
      for (var i = 2; i + 1 < raw.length; i += 2) {
        out += String.fromCharCode(raw.charCodeAt(i) << 8 | raw.charCodeAt(i + 1));
      }
      return out;
    }
    return raw;
  }
  function decodeLiteral(s, start) {
    var out = "";
    var depth = 1;
    var i = start + 1;
    var n = s.length;
    while (i < n && depth > 0) {
      var ch = s.charAt(i);
      if (ch === "\\") {
        var next = s.charAt(i + 1);
        i += 2;
        if (next === "n") out += "\n";
        else if (next === "r") out += "\r";
        else if (next === "t") out += "	";
        else if (next === "b") out += "\b";
        else if (next === "f") out += "\f";
        else if (next === "\n") {
        } else if (next === "\r") {
          if (s.charAt(i) === "\n") i++;
        } else if (next >= "0" && next <= "7") {
          var oct = next;
          for (var k = 0; k < 2; k++) {
            var c2 = s.charAt(i);
            if (c2 >= "0" && c2 <= "7") {
              oct += c2;
              i++;
            } else break;
          }
          out += String.fromCharCode(parseInt(oct, 8) & 255);
        } else out += next;
        continue;
      }
      if (ch === "(") {
        depth++;
        out += ch;
        i++;
        continue;
      }
      if (ch === ")") {
        depth--;
        i++;
        if (depth === 0) break;
        out += ch;
        continue;
      }
      out += ch;
      i++;
    }
    return { text: out, next: i };
  }
  function decodeHex(s, start) {
    var end = s.indexOf(">", start);
    if (end < 0) return { text: "", next: s.length };
    var hex = s.slice(start + 1, end).replace(/[^0-9A-Fa-f]/g, "");
    if (hex.length % 2 === 1) hex += "0";
    var out = "";
    for (var i = 0; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
    return { text: out, next: end + 1 };
  }
  function isPrintableCode(code) {
    if (code === 9 || code === 10 || code === 13) return true;
    if (code < 32) return false;
    if (code >= 127 && code <= 159) return false;
    if (code === 65533 || code === 65534 || code === 65535) return false;
    if (code >= 55296 && code <= 57343) return false;
    if (code >= 57344 && code <= 63743) return false;
    if (code >= 1024 && code <= 1279) return true;
    if (code >= 128 && code <= 255) return code >= 192;
    return true;
  }
  function filterPrintable(raw) {
    var out = "";
    for (var i = 0; i < raw.length; i++) {
      var code = raw.charCodeAt(i);
      if (isPrintableCode(code)) out += raw.charAt(i);
    }
    return out;
  }
  function looksBinary(content) {
    var cap = Math.min(content.length, 8192);
    var run2 = 0;
    for (var i = 0; i < cap; i++) {
      var code = content.charCodeAt(i);
      if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
        run2++;
        if (run2 >= 8) return true;
      } else {
        run2 = 0;
      }
    }
    return false;
  }
  var SHOW_OPS = { Tj: true, TJ: true, "'": true, '"': true };
  var BREAK_OPS = { BT: true, ET: true, Tm: true, Td: true, TD: true, "T*": true };
  function isOpChar(ch) {
    return ch >= "A" && ch <= "Z" || ch >= "a" && ch <= "z" || ch === '"' || ch === "'";
  }
  function extractText(content, limit) {
    var cap = typeof limit === "number" && limit > 0 ? limit : LOCAL_MAX_CHARS;
    var out = "";
    var pending2 = "";
    var shown = 0;
    var i = 0;
    var n = content.length;
    function flushOp(op) {
      if (pending2) {
        if (SHOW_OPS[op] === true) {
          out += pending2;
          shown++;
        }
        pending2 = "";
      }
      if (SHOW_OPS[op] === true) {
        if (out && out.charAt(out.length - 1) !== "\n") out += " ";
        return;
      }
      if (BREAK_OPS[op] === true && out && out.charAt(out.length - 1) !== "\n") out += "\n";
    }
    while (i < n && out.length < cap) {
      var ch = content.charAt(i);
      if (ch === "(") {
        var lit = decodeLiteral(content, i);
        pending2 += filterPrintable(decodeTextString(lit.text));
        i = lit.next;
        continue;
      }
      if (ch === "<") {
        if (content.charAt(i + 1) === "<") {
          i += 2;
          continue;
        }
        var hx = decodeHex(content, i);
        pending2 += filterPrintable(decodeTextString(hx.text));
        i = hx.next;
        continue;
      }
      if (ch === ">" && content.charAt(i + 1) === ">") {
        i += 2;
        continue;
      }
      if (isOpChar(ch)) {
        var start = i;
        while (i < n && isOpChar(content.charAt(i))) i++;
        flushOp(content.slice(start, i));
        continue;
      }
      i++;
    }
    return shown > 0 ? out : "";
  }
  function countPages(all) {
    var m = all.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
    return m ? m.length : 0;
  }
  function localTextIsGarbage(text) {
    if (!text) return true;
    var total = text.length;
    var bad = 0;
    var spaces = 0;
    var longestRun = 0;
    var run2 = 0;
    for (var i = 0; i < total; i++) {
      var code = text.charCodeAt(i);
      var isBlank = code === 32 || code === 9 || code === 10 || code === 13;
      if (isBlank) {
        spaces++;
        run2 = 0;
      } else {
        run2++;
        if (run2 > longestRun) longestRun = run2;
      }
      if (code === 65533 || code === 65534 || code === 65535 || code >= 55296 && code <= 57343 || code >= 57344 && code <= 63743 || code < 32 && !isBlank || code >= 127 && code <= 159) bad++;
    }
    if (bad / total > 0.02) return true;
    if (total >= 400 && spaces / total < 5e-3) return true;
    if (longestRun > 2e3) return true;
    return !localTextLooksLikeLanguage(text);
  }
  function localTextLooksLikeLanguage(text) {
    var sample = text.length > 2e4 ? text.slice(0, 2e4) : text;
    var words = sample.split(/\s+/);
    var words_n = 0;
    var plausible = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!w) continue;
      words_n++;
      if (/[a-zA-Zа-яА-ЯёЁ0-9]/.test(w)) plausible++;
    }
    if (words_n < 10) return true;
    return plausible / words_n >= 0.5;
  }
  function trimStreamEol(s) {
    var end = s.length;
    if (end > 0 && s.charAt(end - 1) === "\n") end--;
    if (end > 0 && s.charAt(end - 1) === "\r") end--;
    return end === s.length ? s : s.slice(0, end);
  }
  function collectSegments(all) {
    var out = [];
    var from = 0;
    while (out.length < LOCAL_MAX_SEGMENTS) {
      var start = all.indexOf("stream", from);
      if (start < 0) break;
      if (start >= 3 && all.slice(start - 3, start) === "end") {
        from = start + 6;
        continue;
      }
      var dict = all.slice(Math.max(0, start - 4096), start);
      var body = start + 6;
      if (all.charAt(body) === "\r") body++;
      if (all.charAt(body) === "\n") body++;
      var end = all.indexOf("endstream", body);
      if (end < 0) break;
      out.push({ dict, body: all.slice(body, end) });
      from = end + 9;
    }
    return out;
  }
  function parseLocal(buf, opts) {
    var o = opts || {};
    var maxChars = num(o.maxChars) || LOCAL_MAX_CHARS;
    var u8 = toBytes(buf);
    if (!u8 || u8.length === 0) return Promise.resolve(fail("pdf-invalid", 0));
    if (u8.length > MAX_BYTES) return Promise.resolve(fail("pdf-too-large", u8.length));
    var all = latin1(u8, 0);
    if (all.indexOf("%PDF-") === -1) return Promise.resolve(fail("pdf-invalid", u8.length));
    var pages = countPages(all);
    var segments = collectSegments(all);
    var text = "";
    var index = 0;
    var truncated = false;
    function finish() {
      var out = text.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
      out = out.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
      out = out.replace(/^\s+|\s+$/g, "");
      if (out.length > maxChars) {
        out = out.slice(0, maxChars);
        truncated = true;
      }
      if (!out || localTextIsGarbage(out)) return fail("pdf-no-text", u8.length);
      return { ok: true, text: out, pages, truncated, reason: "", size: u8.length };
    }
    function step() {
      if (index >= segments.length || text.length >= maxChars) return Promise.resolve(finish());
      var seg = segments[index];
      index++;
      var dict = seg.dict;
      var own = dict;
      var objRe = /(?:^|[\s>])\d+\s+\d+\s+obj\b/g;
      var lastObj = -1;
      var objHit;
      while ((objHit = objRe.exec(dict)) !== null) lastObj = objHit.index;
      if (lastObj >= 0) own = dict.slice(lastObj);
      var isImage = own.indexOf("/Image") !== -1 || own.indexOf("/DCTDecode") !== -1 || own.indexOf("/JPXDecode") !== -1;
      var isBinaryDict = own.indexOf("/FontFile") !== -1 || own.indexOf("/Length1") !== -1 || own.indexOf("/ObjStm") !== -1 || own.indexOf("/ICCBased") !== -1 || own.indexOf("/Metadata") !== -1;
      if (isImage || isBinaryDict || !seg.body) return step();
      var bodyText = dict.indexOf("/FlateDecode") !== -1 ? inflate(segmentBytes(trimStreamEol(seg.body))).then(function(bytes) {
        return bytes ? latin1(bytes, 0) : null;
      }) : Promise.resolve(seg.body);
      return bodyText.then(function(content) {
        if (content && !looksBinary(content)) {
          var piece = extractText(content, maxChars);
          if (piece) {
            if (text) text += "\n";
            text += piece;
          }
        }
        return step();
      }, function(eStream) {
        aiCmPdfWarn("local-stream", eStream);
        return step();
      });
    }
    return step();
  }
  window.addEventListener("message", function(ev) {
    if (!ev || ev.source !== window) return;
    var data = ev.data;
    if (!data || data.source !== LOCAL_SRC) return;
    var id = typeof data.id === "string" ? data.id : "";
    if (!id) return;
    var started = nowMs();
    Promise.resolve(parseLocal(data.bytes, { maxChars: num(data.maxChars) })).then(function(res) {
      var out = res && typeof res === "object" ? res : fail("pdf-host-error", 0);
      out.id = id;
      out.ms = nowMs() - started;
      emit("ai-cm-pdf-local-result", out);
    }, function(eLocal) {
      aiCmPdfWarn("local-parse", eLocal);
      emit("ai-cm-pdf-local-result", {
        id,
        ok: false,
        text: "",
        pages: 0,
        truncated: false,
        reason: "pdf-host-error",
        ms: nowMs() - started
      });
    });
  });
  emit("ai-cm-pdf-local-ready", { version: LOCAL_VERSION });
  window.AiCmPdf = {
    version: "1.2.0",
    MAX_BYTES,
    CHUNK,
    isReady: function() {
      return readyFlag;
    },
    fromUrl,
    fromBytes: function(buf, opts) {
      return run(buf, opts);
    },
    parseLocal: function(buf, opts) {
      return parseLocal(buf, opts);
    },
    cancel: function(id) {
      emit("ai-cm-pdf-cancel", { id: String(id || "") });
    }
  };
})();

(function() {
  "use strict";
  if (window.AiCmAistudioIntercept) return;
  var LOG_TAG = "[aistudio-intercept]";
  var RPC_MARK = "$rpc";
  var ROLE_USER = "user";
  var ROLE_AI = "assistant";
  var verbose = false;
  var lastTokens = 0;
  var lastHistorySig = "";
  var lastHistoryReason = "";
  var lastSnapshotWarnSig = "";
  var lastHistoryMsgs = null;
  var lastHistoryUrl = "";
  var nativeFetch = null;
  var filesBound = false;
  var pendingFileToken = "";
  function aiCmBridgeDetail(ev) {
    var raw = ev && ev.detail !== void 0 ? ev.detail : null;
    if (typeof raw !== "string") return raw || null;
    try {
      return JSON.parse(raw);
    } catch (eBd) {
      return null;
    }
  }
  function soft(e, tag) {
    if (typeof swallowSoft === "function") {
      swallowSoft(e, tag);
      return;
    }
    if (typeof aiCmDiagWarn !== "function") return;
    aiCmDiagWarn("aistudio-intercept", tag + ": " + (e && e.message ? e.message : String(e)));
  }
  window.addEventListener("ai-cm-aistudio-net-settings", function(ev) {
    var d = aiCmBridgeDetail(ev);
    if (d && typeof d.verbose === "boolean") verbose = d.verbose;
  });
  function isGenerateRpc(url) {
    if (!url) return false;
    var u = String(url);
    if (!/generatecontent/i.test(u)) return false;
    if (u.indexOf(RPC_MARK) !== -1) return true;
    if (/streamgeneratecontent/i.test(u)) return true;
    return u.indexOf("generativelanguage.googleapis.com") !== -1;
  }
  function isHistoryRpc(url) {
    if (!url || url.indexOf(RPC_MARK) === -1) return false;
    return /updateprompt|createprompt|resolvedriveresource/i.test(url);
  }
  function diagLine(tag, fields) {
    try {
      if (typeof aiCmDiagLine === "function") {
        aiCmDiagLine(tag, fields);
        return;
      }
    } catch (eDg) {
      soft(eDg, "aistudio-intercept:diag");
    }
    var gateOn = false;
    try {
      gateOn = typeof sessionStorage !== "undefined" && !!sessionStorage && sessionStorage.getItem("aiCmDebug") === "1";
    } catch (eDs) {
      soft(eDs, "aistudio-intercept:diag-gate");
    }
    if (!gateOn) return;
    try {
      var parts = [];
      for (var k in fields) {
        if (!Object.prototype.hasOwnProperty.call(fields, k)) continue;
        var v = fields[k];
        parts.push(k + "=" + (v === void 0 || v === null ? "(\u043D\u0435\u0442)" : String(v)));
      }
      console.log(LOG_TAG + " " + tag + " " + parts.join(" "));
    } catch (eDp) {
      soft(eDp, "aistudio-intercept:diag-print");
    }
  }
  function debugGateOn() {
    try {
      return typeof sessionStorage !== "undefined" && !!sessionStorage && sessionStorage.getItem("aiCmDebug") === "1";
    } catch (eG) {
      return false;
    }
  }
  function shapeOfArray(v) {
    if (!Array.isArray(v)) return v === null || v === void 0 ? "null" : typeof v;
    var idx = [];
    for (var i = 0; i < v.length && idx.length < 12; i++) {
      if (v[i] !== null && v[i] !== void 0) idx.push(i);
    }
    return "len" + v.length + "[" + idx.join(",") + "]";
  }
  function diagEmptyHistory(url, text, root) {
    try {
      var r13 = Array.isArray(root) && Array.isArray(root[13]) ? root[13] : null;
      diagLine("aistudio-history-empty", {
        rpc: String(url || "").replace(/^.*\//, ""),
        rootKind: Array.isArray(root) ? "array" : root === null ? "not-json" : typeof root,
        rootLen: Array.isArray(root) ? root.length : "N/A",
        root13Len: r13 ? r13.length : "N/A",
        firstItemKeys: r13 && r13.length > 0 ? shapeOfArray(r13[0]) : "N/A",
        bodyLen: typeof text === "string" ? text.length : 0,
        bodyHead: typeof text === "string" ? text.slice(0, 160).replace(/\s+/g, " ") : ""
      });
    } catch (eDh) {
      soft(eDh, "aistudio-intercept:diag-history");
    }
  }
  function parseJsonText(text) {
    if (typeof text !== "string" || text.length === 0) return null;
    var s = text.replace(/^\uFEFF/, "").replace(/^\)\]\}'[^\n]*\n?/, "").trim();
    if (!s) return null;
    var c = s.charAt(0);
    if (c !== "[" && c !== "{") return null;
    try {
      return JSON.parse(s);
    } catch (ePj) {
      return null;
    }
  }
  function isRoleName(role) {
    return role === "user" || role === "model" || role === "assistant" || role === "human";
  }
  function normRole(role) {
    if (role === "user" || role === "human") return ROLE_USER;
    return ROLE_AI;
  }
  function looksLikeMessageRow(m) {
    return Array.isArray(m) && typeof m[0] === "string" && isRoleName(m[8]);
  }
  function isRowsArray(v) {
    if (!Array.isArray(v) || v.length === 0) return false;
    var hits = 0;
    for (var i = 0; i < v.length; i++) {
      if (v[i] === null || v[i] === void 0) continue;
      if (!Array.isArray(v[i])) return false;
      if (looksLikeMessageRow(v[i])) hits++;
    }
    return hits > 0;
  }
  function fileIdsOfRow(m) {
    var out = [];
    var field = Array.isArray(m) && Array.isArray(m[3]) ? m[3] : null;
    if (!field) return out;
    for (var i = 0; i < field.length; i++) {
      var v = field[i];
      if (typeof v === "string" && v) {
        out.push(v);
        continue;
      }
      if (Array.isArray(v) && typeof v[0] === "string" && v[0]) out.push(v[0]);
    }
    return out;
  }
  function mergeFileRows(msgs) {
    var out = [];
    var carry = null;
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i];
      var files = m && Array.isArray(m.files) && m.files.length ? m.files : null;
      if (files) {
        carry = carry ? carry.concat(files) : files.slice();
        if (!m.text) continue;
      }
      if (carry) {
        if (m.role === ROLE_USER) {
          out.push({ role: ROLE_USER, text: m.text || "", files: carry });
          carry = null;
          continue;
        }
        out.push({ role: ROLE_USER, text: "", files: carry });
        carry = null;
      }
      out.push(m);
    }
    if (carry) out.push({ role: ROLE_USER, text: "", files: carry });
    return out;
  }
  function msgsFromRows(rows) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var i = 0; i < rows.length; i++) {
      var m = rows[i];
      if (!Array.isArray(m)) continue;
      if (m[19] === 1) continue;
      if (!isRoleName(m[8])) continue;
      var text = typeof m[0] === "string" ? m[0].replace(/\r\n?/g, "\n").trim() : "";
      var ids = fileIdsOfRow(m);
      if (ids.length === 0 && !text) continue;
      var rec = { role: normRole(m[8]), text };
      if (ids.length > 0) rec.files = ids;
      out.push(rec);
    }
    return mergeFileRows(out);
  }
  function findRowsArray(root) {
    var best = [];
    var bestPath = "";
    var bestCount = 0;
    var candidates = 0;
    var queue = [{ v: root, path: "", depth: 0 }];
    var head = 0;
    var visited = 0;
    while (head < queue.length && visited < 4e3) {
      var cur = queue[head++];
      visited++;
      var v = cur.v;
      if (cur.path !== "" && isRowsArray(v)) {
        candidates++;
        var msgs = msgsFromRows(v);
        if (msgs.length > bestCount) {
          best = msgs;
          bestPath = cur.path;
          bestCount = msgs.length;
        }
        continue;
      }
      if (cur.depth >= 10) continue;
      for (var i = 0; i < v.length; i++) {
        if (!Array.isArray(v[i])) continue;
        queue.push({
          v: v[i],
          path: cur.path === "" ? String(i) : cur.path + "[" + i + "]",
          depth: cur.depth + 1
        });
      }
    }
    return { msgs: best, path: bestPath, candidates };
  }
  function findSnapshotMessages(root) {
    if (!Array.isArray(root)) return { msgs: [], path: "", candidates: 0 };
    if (Array.isArray(root[13]) && Array.isArray(root[13][0])) {
      var known = msgsFromRows(root[13][0]);
      if (known.length > 0) return { msgs: known, path: "13[0]", candidates: 1 };
    }
    if (isRowsArray(root)) {
      var self = msgsFromRows(root);
      if (self.length > 0) return { msgs: self, path: "root", candidates: 1 };
    }
    var found = findRowsArray(root);
    return { msgs: found.msgs, path: found.path, candidates: found.candidates };
  }
  function msgsFromSnapshot(root) {
    return findSnapshotMessages(root).msgs;
  }
  function isReasoningPart(part) {
    return part.length > 2 && part[part.length - 1] === 1;
  }
  function msgsFromRequest(root) {
    var out = [];
    if (!Array.isArray(root) || !Array.isArray(root[1])) return out;
    var turns = root[1];
    for (var i = 0; i < turns.length; i++) {
      var turn = turns[i];
      if (!Array.isArray(turn) || !Array.isArray(turn[0]) || !isRoleName(turn[1])) continue;
      var parts = turn[0];
      var buf = [];
      for (var j = 0; j < parts.length; j++) {
        var part = parts[j];
        if (!Array.isArray(part) || isReasoningPart(part)) continue;
        if (typeof part[1] !== "string" || part[1].length === 0) continue;
        buf.push(part[1]);
      }
      var text = buf.join("").replace(/\r\n?/g, "\n").trim();
      if (!text) continue;
      out.push({ role: normRole(turn[1]), text });
    }
    return out;
  }
  function findMessageArray(root, url) {
    var snap = findSnapshotMessages(root);
    if (snap.msgs.length > 0) return { msgs: snap.msgs, path: snap.path, reason: "" };
    var req = msgsFromRequest(root);
    if (req.length > 0) return { msgs: req, path: "1", reason: "" };
    var reason = snapshotMissReason(root, snap);
    if (typeof url === "string" && isHistoryRpc(url)) warnSnapshotMiss(root, reason);
    return { msgs: [], path: "", reason };
  }
  function countArrays(root, cap) {
    if (!Array.isArray(root)) return 0;
    var n = 1;
    var stack = [root];
    while (stack.length > 0 && n < cap) {
      var v = stack.pop();
      for (var i = 0; i < v.length && n < cap; i++) {
        if (Array.isArray(v[i])) {
          n++;
          stack.push(v[i]);
        }
      }
    }
    return n;
  }
  function snapshotMissReason(root, snap) {
    if (!Array.isArray(root)) return "no-array";
    if (snap.candidates > 0) return "shape-miss";
    return countArrays(root, 64) > 1 ? "shape-miss" : "no-array";
  }
  function warnSnapshotMiss(root, reason) {
    try {
      var loc = typeof window !== "undefined" && window.location ? window.location : null;
      var path = loc && typeof loc.pathname === "string" ? loc.pathname : "";
      if (path && path.indexOf("/prompts/") === -1) return;
      var r13 = Array.isArray(root) ? root[13] : void 0;
      var rootLen = Array.isArray(root) ? root.length : "N/A";
      var r13Desc = Array.isArray(r13) ? "len" + r13.length : r13 === null || r13 === void 0 ? "null" : typeof r13;
      var arrays = countArrays(root, 2e3);
      var sig = rootLen + "|" + r13Desc + "|" + arrays;
      if (sig === lastSnapshotWarnSig) return;
      lastSnapshotWarnSig = sig;
      console.warn(LOG_TAG + " snapshot miss reason=" + reason + " rootLen=" + rootLen + " root13=" + r13Desc + " arrays=" + arrays + " rootShape=" + shapeOfArray(root));
    } catch (eW) {
      soft(eW, "aistudio-intercept:warn-miss");
    }
  }
  function parseHistory(text, url) {
    var root = parseJsonText(text);
    var isHistoryUrl = typeof url === "string" && isHistoryRpc(url);
    if (root === null) {
      lastHistoryReason = typeof text === "string" && text.length > 0 ? "not-json" : "empty";
      if (isHistoryUrl) diagEmptyHistory(url, text, null);
      return [];
    }
    var found = findMessageArray(root, url);
    if (found.msgs.length > 0) {
      lastHistoryReason = "";
      return found.msgs;
    }
    lastHistoryReason = found.reason || "shape-miss";
    if (isHistoryUrl) diagEmptyHistory(url, text, root);
    return found.msgs;
  }
  function tokensFromChunk(chunk) {
    if (!Array.isArray(chunk) || !Array.isArray(chunk[2])) return 0;
    var n = chunk[2][0];
    if (typeof n !== "number" || !isFinite(n) || n <= 0 || n >= 1e9) return 0;
    return Math.floor(n);
  }
  function tokensFromUsageMetadata(node) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return 0;
    var um = node.usageMetadata;
    if (!um || typeof um !== "object") return 0;
    var n = um.promptTokenCount;
    if (typeof n === "string") n = parseInt(n, 10);
    if (typeof n !== "number" || !isFinite(n) || n <= 0 || n >= 1e9) return 0;
    return Math.floor(n);
  }
  function jsonRoots(text) {
    var root = parseJsonText(text);
    if (root !== null) return [root];
    if (typeof text !== "string" || text.length === 0) return [];
    var out = [];
    var lines = text.split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf("data:") !== 0) continue;
      var payload = parseJsonText(line.slice(5).trim());
      if (payload !== null) out.push(payload);
    }
    return out;
  }
  function parseUsageTokens(text) {
    var roots = jsonRoots(text);
    if (roots.length === 0) return 0;
    var best = 0;
    var queue = roots.slice();
    var guard = 0;
    while (queue.length > 0 && guard < 200) {
      var node = queue.shift();
      guard++;
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) {
        var n = tokensFromChunk(node);
        if (n > best) best = n;
        for (var i = 0; i < node.length; i++) {
          var child = node[i];
          if (child && typeof child === "object" && queue.length < 200) queue.push(child);
        }
        continue;
      }
      var um = tokensFromUsageMetadata(node);
      if (um > best) best = um;
      for (var key in node) {
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        var val = node[key];
        if (val && typeof val === "object" && queue.length < 200) queue.push(val);
      }
    }
    return best;
  }
  function decodeBinaryBody(raw) {
    if (!raw) return "";
    try {
      if (typeof raw === "string") return raw;
      var bytes = null;
      if (typeof ArrayBuffer !== "undefined" && raw instanceof ArrayBuffer) {
        bytes = new Uint8Array(raw);
      } else if (raw && typeof raw.byteLength === "number" && typeof ArrayBuffer !== "undefined" && raw.buffer instanceof ArrayBuffer) {
        bytes = new Uint8Array(raw.buffer, raw.byteOffset || 0, raw.byteLength);
      }
      if (!bytes || bytes.length === 0) return "";
      if (typeof TextDecoder === "function") return new TextDecoder("utf-8").decode(bytes);
      return "";
    } catch (eDec) {
      soft(eDec, "aistudio-intercept:decode-body");
      return "";
    }
  }
  function decodeBlobBody(blob, cb) {
    if (!blob || typeof cb !== "function") return;
    try {
      if (typeof blob.text === "function") {
        blob.text().then(cb, function() {
        });
        return;
      }
    } catch (eBt) {
      soft(eBt, "aistudio-intercept:blob-text");
      return;
    }
    if (typeof FileReader !== "function") return;
    try {
      var fr = new FileReader();
      fr.onload = function() {
        cb(typeof fr.result === "string" ? fr.result : "");
      };
      fr.readAsText(blob);
    } catch (eFr) {
      soft(eFr, "aistudio-intercept:blob-reader");
    }
  }
  var MODEL_RESOURCE_RE = /"models\/(gemini-[\d.]+-(?:flash|pro|ultra)(?:-lite)?)"/i;
  var MODEL_ANY_RE = /\bgemini-[\d.]+-(?:flash|pro|ultra)(?:-lite)?\b/i;
  function modelFromBody(text) {
    if (typeof text !== "string" || text.length === 0) return "";
    try {
      var m = MODEL_RESOURCE_RE.exec(text);
      if (m && m[1]) return m[1];
      var any = MODEL_ANY_RE.exec(text);
      if (any && any[0]) return String(any[0]);
      return "";
    } catch (eModel) {
      soft(eModel, "aistudio-intercept:model-slug");
      return "";
    }
  }
  var lastModelSlug = "";
  function announceModel(text) {
    var slug = modelFromBody(text);
    if (!slug || slug === lastModelSlug) return;
    lastModelSlug = slug;
    if (verbose) console.log(LOG_TAG + " model=" + slug);
    try {
      window.dispatchEvent(new CustomEvent("ai-cm-model-slug", { detail: { slug } }));
    } catch (eAnn) {
      soft(eAnn, "aistudio-intercept:model-emit");
    }
  }
  function emit(payload) {
    try {
      payload.site = "aistudio";
      payload.ts = Date.now();
      window.dispatchEvent(new CustomEvent("ai-cm-aistudio-net", {
        detail: JSON.stringify(payload)
      }));
    } catch (eEm) {
      soft(eEm, "aistudio-intercept:emit");
    }
  }
  function hashText(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  function historySig(msgs) {
    var parts = [];
    for (var i = 0; i < msgs.length; i++) {
      var text = typeof msgs[i].text === "string" ? msgs[i].text : "";
      var sections = typeof msgs[i].sections === "string" ? msgs[i].sections : "";
      var part = (msgs[i].role === ROLE_AI ? "a" : "u") + text.length + ":" + hashText(text);
      if (sections) part += "|s" + sections.length + ":" + hashText(sections);
      parts.push(part);
    }
    return parts.join("|");
  }
  function currentChatId() {
    try {
      var loc = typeof window !== "undefined" && window.location ? window.location : null;
      var hit = /\/prompts\/([A-Za-z0-9_-]+)/.exec(String(loc && loc.pathname || ""));
      return hit ? hit[1] : "";
    } catch (eCc) {
      return "";
    }
  }
  function filesApi() {
    var api = typeof window !== "undefined" ? window.AiCmAistudioFiles : null;
    if (!api) return null;
    if (!filesBound) {
      try {
        if (typeof api.__bind === "function") {
          api.__bind({
            emitSnapshot: reemitHistory,
            diagLine,
            currentChatId,
            originalFetch: nativeFetch
          });
          filesBound = true;
        }
      } catch (eFb) {
        soft(eFb, "aistudio-intercept:files-bind");
      }
    }
    if (filesBound && pendingFileToken) {
      var tok = pendingFileToken;
      pendingFileToken = "";
      try {
        if (typeof api.afSetToken === "function") api.afSetToken(tok);
      } catch (eFt) {
        soft(eFt, "aistudio-intercept:files-token");
      }
    }
    return api;
  }
  function annotateFileSections(msgs) {
    var api = filesApi();
    if (!api || typeof api.afSectionsFor !== "function") return;
    var cid = currentChatId();
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i];
      if (!m || !Array.isArray(m.files) || m.files.length === 0) continue;
      var sec = "";
      try {
        sec = api.afSectionsFor(m.files, cid) || "";
      } catch (eSec) {
        soft(eSec, "aistudio-intercept:files-sections");
      }
      if (sec) m.sections = sec;
      else if (m.sections) delete m.sections;
    }
  }
  function reemitHistory() {
    if (!lastHistoryMsgs || lastHistoryMsgs.length === 0) return;
    try {
      emitHistory(lastHistoryMsgs, lastHistoryUrl);
    } catch (eRe) {
      soft(eRe, "aistudio-intercept:files-reemit");
    }
  }
  function emitHistory(msgs, url) {
    if (!msgs || msgs.length === 0) {
      diagLine("aistudio-history-skip", {
        reason: lastHistoryReason || "empty",
        rpc: String(url || "").replace(/^.*\//, ""),
        msgs: 0
      });
      return;
    }
    annotateFileSections(msgs);
    lastHistoryMsgs = msgs;
    lastHistoryUrl = String(url || "");
    var sig = String(url || "") + "|" + historySig(msgs);
    if (sig === lastHistorySig) return;
    lastHistorySig = sig;
    aiCmAsLog(LOG_TAG + " history loaded msgs=" + msgs.length);
    emit({ kind: "history", msgs, count: msgs.length, url });
  }
  function handleRequest(url, text) {
    if (!isGenerateRpc(url)) return;
    announceModel(text);
    try {
      emitHistory(parseHistory(text, url), url);
    } catch (eHQ) {
      soft(eHQ, "aistudio-intercept:request-parse");
    }
  }
  function isTokenRpc(url) {
    return /generatetoken|GenerateAccessToken/i.test(String(url || ""));
  }
  function tokenFromBody(text) {
    var root = parseJsonText(text);
    var pick = function(v) {
      return typeof v === "string" && /^ya29\./.test(v) ? v : "";
    };
    if (typeof root === "string") return pick(root);
    if (Array.isArray(root)) {
      for (var i = 0; i < root.length; i++) {
        var got = pick(root[i]);
        if (got) return got;
      }
    }
    if (root && typeof root === "object" && pick(root.token)) return root.token;
    return "";
  }
  function handleResponse(url, text) {
    try {
      if (isTokenRpc(url)) {
        var tok = tokenFromBody(text);
        if (tok) {
          var api = filesApi();
          if (api && typeof api.afSetToken === "function") {
            try {
              api.afSetToken(tok);
            } catch (eTk) {
              soft(eTk, "aistudio-intercept:files-token");
            }
          } else {
            pendingFileToken = tok;
          }
          diagLine("aistudio-auth-token", { len: tok.length });
        }
        return;
      }
      if (isGenerateRpc(url) || isHistoryRpc(url)) announceModel(text);
      if (isGenerateRpc(url)) {
        var tokens = parseUsageTokens(text);
        if (tokens <= 0 || tokens === lastTokens) return;
        lastTokens = tokens;
        if (verbose) console.log(LOG_TAG + " serverTokens=" + tokens);
        emit({ kind: "count", serverTokens: tokens, url });
        return;
      }
      if (!isHistoryRpc(url)) return;
      var historyMsgs = parseHistory(text, url);
      if (/resolvedriveresource/i.test(url)) {
        diagLine("aistudio-drive-resource", {
          msgs: historyMsgs.length,
          reason: historyMsgs.length > 0 ? "parsed" : lastHistoryReason || "shape-miss"
        });
      }
      emitHistory(historyMsgs, url);
    } catch (eHR) {
      soft(eHR, "aistudio-intercept:response-parse");
    }
  }
  function urlOfFetchInput(input) {
    try {
      if (typeof input === "string") return input;
      if (input && typeof input.url === "string") return input.url;
      return String(input == null ? "" : input);
    } catch (eU) {
      return "";
    }
  }
  function installFetchHook() {
    if (typeof window.fetch !== "function") return;
    var prevFetch = window.fetch;
    if (nativeFetch === null) nativeFetch = prevFetch;
    if (!prevFetch || prevFetch.__aiCmAistudioWrapped) return;
    var wrapped = function fetch(input, init) {
      var url = urlOfFetchInput(input);
      var interesting = !!url && (isGenerateRpc(url) || isHistoryRpc(url) || isTokenRpc(url));
      var p = prevFetch.apply(this, arguments);
      if (!interesting) return p;
      try {
        if (init && typeof init.body === "string" && init.body) handleRequest(url, init.body);
      } catch (eQ) {
        soft(eQ, "aistudio-intercept:fetch-request");
      }
      return p.then(function(resp) {
        try {
          var ct = "";
          try {
            ct = String(resp.headers && resp.headers.get("content-type") || "");
          } catch (eH) {
            ct = "";
          }
          var sse = ct.indexOf("event-stream") !== -1;
          if ((!sse || isGenerateRpc(url)) && typeof resp.clone === "function") {
            resp.clone().text().then(function(txt) {
              handleResponse(url, txt);
            }, function() {
            });
          }
        } catch (eR) {
          soft(eR, "aistudio-intercept:fetch-clone");
        }
        return resp;
      });
    };
    wrapped.__aiCmAistudioWrapped = true;
    window.fetch = wrapped;
  }
  function installXhrHook() {
    var Xhr = window.XMLHttpRequest;
    if (!Xhr || !Xhr.prototype) return;
    var proto = Xhr.prototype;
    var prevOpen = proto.open;
    var prevSend = proto.send;
    if (typeof prevOpen !== "function" || typeof prevSend !== "function") return;
    if (prevSend.__aiCmAistudioWrapped) return;
    proto.open = function(method, url) {
      try {
        this.__aiCmAistudioUrl = url === void 0 || url === null ? "" : String(url);
      } catch (eO) {
        this.__aiCmAistudioUrl = "";
      }
      return prevOpen.apply(this, arguments);
    };
    var send = function(body) {
      try {
        var urlNow = this.__aiCmAistudioUrl || "";
        if (typeof body === "string" && body && urlNow && isGenerateRpc(urlNow)) {
          handleRequest(urlNow, body);
        }
      } catch (eQ) {
        soft(eQ, "aistudio-intercept:xhr-request");
      }
      try {
        var self = this;
        self.addEventListener("load", function() {
          try {
            var url = self.__aiCmAistudioUrl || "";
            if (!url || !isGenerateRpc(url) && !isHistoryRpc(url) && !isTokenRpc(url)) return;
            var ct = "";
            try {
              ct = String(self.getResponseHeader("content-type") || "");
            } catch (eH) {
              ct = "";
            }
            if (ct.indexOf("event-stream") !== -1 && !isGenerateRpc(url)) return;
            var rt = self.responseType || "";
            if (rt === "arraybuffer") {
              var fromBuffer = decodeBinaryBody(self.response);
              if (fromBuffer) handleResponse(url, fromBuffer);
              return;
            }
            if (rt === "blob") {
              decodeBlobBody(self.response, function(fromBlob) {
                if (fromBlob) handleResponse(url, fromBlob);
              });
              return;
            }
            if (rt === "document") return;
            if (rt === "json") handleResponse(url, JSON.stringify(self.response));
            else handleResponse(url, self.responseText);
          } catch (eL) {
            soft(eL, "aistudio-intercept:xhr-load");
          }
        });
      } catch (eS) {
        soft(eS, "aistudio-intercept:xhr-send");
      }
      return prevSend.apply(this, arguments);
    };
    send.__aiCmAistudioWrapped = true;
    proto.send = send;
  }
  installFetchHook();
  installXhrHook();
  var lastRoutePath = window.location && window.location.pathname ? String(window.location.pathname) : "";
  function aiCmEmitRouteChange() {
    try {
      var p = window.location && window.location.pathname ? String(window.location.pathname) : "";
      if (p === lastRoutePath) return;
      lastRoutePath = p;
      window.dispatchEvent(new CustomEvent("ai-cm-conversation-changed"));
    } catch (eRoute) {
      soft(eRoute, "aistudio-intercept:route-change");
    }
  }
  try {
    var routeHistory = window && window.history ? window.history : null;
    if (routeHistory) {
      var aiCmOrigPush = routeHistory.pushState;
      if (typeof aiCmOrigPush === "function") {
        routeHistory.pushState = function() {
          var r = aiCmOrigPush.apply(this, arguments);
          aiCmEmitRouteChange();
          return r;
        };
      }
      var aiCmOrigReplace = routeHistory.replaceState;
      if (typeof aiCmOrigReplace === "function") {
        routeHistory.replaceState = function() {
          var r = aiCmOrigReplace.apply(this, arguments);
          aiCmEmitRouteChange();
          return r;
        };
      }
    }
    window.addEventListener("popstate", aiCmEmitRouteChange);
  } catch (eRouteInstall) {
    soft(eRouteInstall, "aistudio-intercept:route-install");
  }
  if (debugGateOn()) {
    aiCmAsLog(LOG_TAG + " hooks installed fetch=" + (typeof window.fetch === "function" ? "wrapped" : "absent") + " xhr=" + (typeof window.XMLHttpRequest === "function" ? "wrapped" : "absent"));
  }
  window.AiCmAistudioIntercept = {
    version: 5,
    __handlers: {
      parseJsonText,
      jsonRoots,
      decodeBinaryBody,
      msgsFromSnapshot,
      msgsFromRequest,
      findMessageArray,
      parseHistory,
      parseUsageTokens,
      tokensFromChunk,
      tokensFromUsageMetadata,
      shapeOfArray,
      modelFromBody,
      isGenerateRpc,
      isHistoryRpc,
      isTokenRpc,
      tokenFromBody,
      fileIdsOfRow,
      mergeFileRows,
      currentChatId,
      handleRequest,
      handleResponse
    },
    reset: function() {
      lastTokens = 0;
      lastHistorySig = "";
      lastModelSlug = "";
      lastHistoryMsgs = null;
      lastHistoryUrl = "";
      try {
        var api = typeof window !== "undefined" ? window.AiCmAistudioFiles : null;
        if (api && typeof api.afReset === "function") api.afReset("");
      } catch (eRf) {
        soft(eRf, "aistudio-intercept:reset-files");
      }
    },
    stats: function() {
      return { lastTokens, lastHistorySig, verbose };
    }
  };
})();
function aiCmAsLog(...args) {
  if (typeof aiCmPageLog === "function") aiCmPageLog(...args);
  else console.log(...args);
}

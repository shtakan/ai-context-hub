(function() {
  if (typeof window !== "undefined" && window.AiCmGeminiPayload) return;
  var Fn = {};
  function isIdLike(s) {
    return typeof s === "string" && /^(c_|r_|rc_|fbb[0-9a-f]|[0-9a-f]{16})/.test(s);
  }
  function isFileLike(s) {
    return typeof s === "string" && /\.(pdf|png|jpe?g|gif|docx?|txt|webp|csv|xlsx?)(\b|$)/i.test(s);
  }
  function isUrlLike(s) {
    return typeof s === "string" && /^https?:\/\//i.test(s);
  }
  function isTokenLike(s) {
    return typeof s === "string" && /^\$?AVuib/.test(s);
  }
  function isMimeLike(s) {
    return typeof s === "string" && /^(image|application|video|audio)\//i.test(s);
  }
  var UI_BLACKLIST = {
    "DE": 1,
    "ru": 1,
    "mk": 1,
    "generic": 1,
    "personal_context": 1,
    "google": 1,
    "\u0418\u0449\u0443 \u0432 \u0438\u043D\u0442\u0435\u0440\u043D\u0435\u0442\u0435": 1,
    "\u041F\u0435\u0440\u0441\u043E\u043D\u0430\u043B\u044C\u043D\u044B\u0439 \u043A\u043E\u043D\u0442\u0435\u043A\u0441\u0442": 1,
    "Google Search": 1,
    "true": 1,
    "false": 1
  };
  function isJunk(s) {
    if (typeof s !== "string") return true;
    if (s.length === 0) return true;
    if (UI_BLACKLIST[s]) return true;
    return isIdLike(s) || isFileLike(s) || isUrlLike(s) || isTokenLike(s) || isMimeLike(s);
  }
  function isThinking(s) {
    if (typeof s !== "string" || s.length < 30) return false;
    var cyr = 0, lat = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 1024 && c <= 1279) cyr++;
      else if (c >= 65 && c <= 90 || c >= 97 && c <= 122) lat++;
    }
    if (cyr > 0) return false;
    if (lat < 30) return false;
    return s.indexOf("**") !== -1;
  }
  function collectAttachmentUrls(v, out) {
    if (typeof v === "string") {
      if (v) out.push(v);
      return;
    }
    if (!Array.isArray(v)) return;
    for (var i = 0; i < v.length; i++) collectAttachmentUrls(v[i], out);
  }
  function collectAttachments(node, localSeen, items) {
    if (!Array.isArray(node)) return;
    var name = typeof node[2] === "string" ? node[2] : "";
    var mime = typeof node[11] === "string" ? node[11] : "";
    var type = typeof node[1] === "number" ? node[1] : 0;
    var token = typeof node[5] === "string" ? node[5] : "";
    var img = typeof node[3] === "string" ? node[3] : "";
    if (name && mime && /^(image|application|video|audio)\//.test(mime) && (type === 1 || type === 10 || type === 11) && (!token || /^\$?A[Vf]/.test(token))) {
      var urls = [];
      collectAttachmentUrls(node[7], urls);
      var dl = "";
      for (var u = 0; u < urls.length; u++) {
        if (urls[u].indexOf("contribution.usercontent.google.com/download") !== -1) {
          dl = urls[u];
          break;
        }
      }
      var seenKey = token || name;
      if (!localSeen.has(seenKey)) {
        localSeen.add(seenKey);
        items.push({ name, mime, type, token, img, dl, urls });
      }
      return;
    }
    for (var i = 0; i < node.length; i++) {
      if (Array.isArray(node[i])) collectAttachments(node[i], localSeen, items);
    }
  }
  function collectContent(node, out) {
    if (typeof node === "string") {
      if (!isJunk(node) && !isThinking(node) && !isMimeLike(node)) out.push(node);
      return;
    }
    if (!Array.isArray(node)) return;
    for (var k = 0; k < node.length; k++) collectContent(node[k], out);
  }
  function structureMap(node, depth, out, counter) {
    if (counter.n >= 40) return;
    if (typeof node === "string") {
      var kind = isJunk(node) ? "junk" : isThinking(node) ? "think" : "TEXT";
      out.push(depth + ":" + node.length + ":" + kind);
      counter.n++;
      return;
    }
    if (!Array.isArray(node)) return;
    for (var i = 0; i < node.length; i++) structureMap(node[i], depth + 1, out, counter);
  }
  function buildJsonSkeleton(node, depth) {
    if (node === null || node === void 0) return null;
    var t = typeof node;
    if (t === "string") return "s" + node.length + ": " + node.slice(0, 30);
    if (t === "number" || t === "boolean") return node;
    if (Array.isArray(node)) {
      var items = [];
      if (depth < 6) {
        var cap = Math.min(node.length, 8);
        for (var i = 0; i < cap; i++) {
          items.push(buildJsonSkeleton(node[i], depth + 1));
        }
      }
      return { arr: node.length, items };
    }
    return null;
  }
  Fn.isIdLike = isIdLike;
  Fn.isFileLike = isFileLike;
  Fn.isUrlLike = isUrlLike;
  Fn.isTokenLike = isTokenLike;
  Fn.isMimeLike = isMimeLike;
  Fn.isJunk = isJunk;
  Fn.isThinking = isThinking;
  Fn.collectAttachmentUrls = collectAttachmentUrls;
  Fn.collectAttachments = collectAttachments;
  Fn.collectContent = collectContent;
  Fn.structureMap = structureMap;
  Fn.buildJsonSkeleton = buildJsonSkeleton;
  if (typeof window !== "undefined") {
    window.AiCmGeminiPayload = Fn;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = Fn;
})();

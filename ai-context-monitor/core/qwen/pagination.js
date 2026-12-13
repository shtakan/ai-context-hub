(function() {
  if (typeof window !== "undefined" && window.AiCmQwenPagination) return;
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var PAGE_LIMIT = 10;
  var DEFAULT_PAGE_CAP = 10;
  var DEFAULT_TIME_CAP_MS = 3e4;
  var PAGE_DEPTH_CAP = 6;
  var MESSAGE_DEPTH_CAP = 8;
  var CURSOR_NAMES = ["next_cursor", "nextCursor", "cursor", "page_token", "next_page_token"];
  var SOFT_PARTIAL_REASONS = ["time-cap", "page-cap", "no-gain"];
  function isUuid(v) {
    return typeof v === "string" && UUID_RE.test(v);
  }
  function isSoftPartialReason(reason) {
    return SOFT_PARTIAL_REASONS.indexOf(String(reason || "")) !== -1;
  }
  function walkObjects(root, maxDepth, visit) {
    var seen = [];
    var stopped = false;
    function walk(node, depth) {
      if (stopped || !node || typeof node !== "object" || depth > maxDepth) return;
      if (seen.indexOf(node) !== -1) return;
      seen.push(node);
      if (!Array.isArray(node) && visit(node) === false) {
        stopped = true;
        return;
      }
      var keys = Object.keys(node);
      for (var i = 0; i < keys.length && !stopped; i++) {
        var child = node[keys[i]];
        if (child && typeof child === "object") walk(child, depth + 1);
      }
    }
    walk(root, 0);
  }
  function decodePart(raw) {
    var s = String(raw == null ? "" : raw);
    try {
      return decodeURIComponent(s);
    } catch (eDec) {
      return s;
    }
  }
  function isOlderPageUrl(url) {
    var s = String(url == null ? "" : url);
    var q = s.indexOf("?");
    if (q === -1) return false;
    var query = s.slice(q + 1);
    var hash = query.indexOf("#");
    if (hash !== -1) query = query.slice(0, hash);
    var parts = query.split("&");
    var cursor = "";
    var direction = "";
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf("=");
      if (eq === -1) continue;
      var name = decodePart(parts[i].slice(0, eq));
      var value = decodePart(parts[i].slice(eq + 1).replace(/\+/g, " "));
      if (!cursor && (name === "cursor" || CURSOR_NAMES.indexOf(name) !== -1)) cursor = value;
      if (!direction && (name === "direction" || name === "dir")) direction = String(value).toLowerCase();
    }
    if (!cursor) return false;
    if (direction && direction !== "up") return false;
    return true;
  }
  function historyPageUrl(baseUrl, cursor) {
    var base = String(baseUrl == null ? "" : baseUrl);
    var cur = typeof cursor === "string" ? cursor : "";
    if (!cur) return base;
    try {
      var u = new URL(base);
      u.searchParams.set("cursor", cur);
      u.searchParams.set("direction", "up");
      u.searchParams.set("limit", String(PAGE_LIMIT));
      return u.toString();
    } catch (eUrl) {
      var cut = base.indexOf("?");
      var path = cut === -1 ? base : base.slice(0, cut);
      return path + "?direction=up&limit=" + PAGE_LIMIT + "&cursor=" + encodeURIComponent(cur);
    }
  }
  function paginationInfo(payload) {
    var out = { found: false, hasMoreOlder: null, oldest: "" };
    walkObjects(payload, PAGE_DEPTH_CAP, function(obj) {
      var hasFlag = typeof obj.has_more_older === "boolean";
      var hasOldest = typeof obj.oldest_id === "string";
      if (!hasFlag && !hasOldest) return void 0;
      out.found = true;
      if (hasFlag) out.hasMoreOlder = obj.has_more_older;
      if (hasOldest) out.oldest = isUuid(obj.oldest_id) ? obj.oldest_id : "";
      return false;
    });
    return out;
  }
  function nextCursorOf(payload) {
    var info = paginationInfo(payload);
    if (info.found) {
      if (info.hasMoreOlder === false) return "";
      return info.oldest;
    }
    var generic = "";
    var genericHasMore = null;
    walkObjects(payload, PAGE_DEPTH_CAP, function(obj) {
      for (var i = 0; i < CURSOR_NAMES.length; i++) {
        var v = obj[CURSOR_NAMES[i]];
        if (!isUuid(v)) continue;
        generic = v;
        if (typeof obj.has_more === "boolean") genericHasMore = obj.has_more;
        if (typeof obj.hasMore === "boolean") genericHasMore = obj.hasMore;
        return false;
      }
      return void 0;
    });
    if (generic && genericHasMore === false) return "";
    return generic;
  }
  function oldestMessageId(payload) {
    var bestId = "";
    var bestTs = null;
    var firstId = "";
    walkObjects(payload, MESSAGE_DEPTH_CAP, function(obj) {
      var role = obj.role;
      if (role !== "user" && role !== "assistant") return void 0;
      var id = isUuid(obj.id) ? obj.id : "";
      if (!id) return void 0;
      if (!firstId) firstId = id;
      var ts = typeof obj.timestamp === "number" && isFinite(obj.timestamp) ? obj.timestamp : null;
      if (ts === null) return void 0;
      if (bestTs === null || ts < bestTs) {
        bestTs = ts;
        bestId = id;
      }
      return void 0;
    });
    return bestId || firstId;
  }
  function pageStepDecision(state, caps, finishReason) {
    caps = caps || {};
    var pageCap = typeof caps.pageCap === "number" && caps.pageCap > 0 ? caps.pageCap : DEFAULT_PAGE_CAP;
    var timeCapMs = typeof caps.timeCapMs === "number" && caps.timeCapMs > 0 ? caps.timeCapMs : DEFAULT_TIME_CAP_MS;
    var hasCursor = !!(state && state.hasCursor);
    var pages = state && typeof state.pages === "number" ? state.pages : 0;
    var elapsedMs = state && typeof state.elapsedMs === "number" ? state.elapsedMs : 0;
    var added = state && typeof state.added === "number" ? state.added : 0;
    var failedPage = !!(state && state.failedPage);
    var noCursor = typeof finishReason === "string" && finishReason ? finishReason : state && typeof state.finishReason === "string" ? state.finishReason : "";
    if (noCursor === "no-cursor") {
      return {
        action: "incomplete",
        reason: "no-cursor",
        reachedStart: false,
        baseComplete: false,
        complete: false,
        warn: "\u043A\u043E\u043D\u0435\u0446 \u0438\u0441\u0442\u043E\u0440\u0438\u0438 \u043D\u0435 \u0434\u043E\u043A\u0430\u0437\u0430\u043D: \u0441\u0435\u0440\u0432\u0435\u0440 \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B \u043A\u0443\u0440\u0441\u043E\u0440 \u0438 \u043D\u0435 \u0441\u043A\u0430\u0437\u0430\u043B has_more_older=false"
      };
    }
    if (pages >= pageCap) {
      return { action: "cap", reason: "page-cap", reachedStart: false, baseComplete: false, warn: "\u0441\u0442\u0440\u0430\u0445\u043E\u0432\u043E\u0447\u043D\u044B\u0439 \u043F\u043E\u0442\u043E\u043B\u043E\u043A \u0441\u0442\u0440\u0430\u043D\u0438\u0446 \u0434\u043E\u0441\u0442\u0438\u0433\u043D\u0443\u0442 (" + pageCap + ")" };
    }
    if (elapsedMs >= timeCapMs) {
      return { action: "cap", reason: "time-cap", reachedStart: false, baseComplete: false, warn: "\u0441\u0442\u0440\u0430\u0445\u043E\u0432\u043E\u0447\u043D\u044B\u0439 \u043F\u043E\u0442\u043E\u043B\u043E\u043A \u0432\u0440\u0435\u043C\u0435\u043D\u0438 \u0434\u043E\u0441\u0442\u0438\u0433\u043D\u0443\u0442 (" + timeCapMs + "\u043C\u0441)" };
    }
    if (hasCursor) {
      return { action: "continue", reason: "cursor-alive", reachedStart: false, baseComplete: false, warn: "" };
    }
    var rs = !failedPage;
    return { action: "complete", reason: rs ? "end" : "no-start", reachedStart: rs, baseComplete: rs, warn: "" };
  }
  function fullHistoryEnvelope(payload) {
    if (!payload || typeof payload !== "object") return { ok: false, code: "no-json" };
    var d = payload.data;
    if (payload.success === false) {
      return { ok: false, code: d && typeof d.code === "string" && d.code ? d.code : "api" };
    }
    var h = d && d.chat && d.chat.history;
    if (!h || typeof h !== "object") return { ok: false, code: "no-history" };
    return { ok: true, code: "" };
  }
  function assignPageOrders(created, floor) {
    var list = Array.isArray(created) ? created : [];
    var n = list.length;
    var start = typeof floor === "number" && isFinite(floor) ? floor : 0;
    var base = start - n;
    for (var i = 0; i < n; i++) {
      var item = list[i];
      var turn = item && typeof item === "object" && item.turn ? item.turn : item;
      if (turn && typeof turn === "object") turn.order = base + i;
    }
    return base;
  }
  function floorOf(turns, pageTurns) {
    var known = Array.isArray(turns) ? turns : [];
    var page = Array.isArray(pageTurns) ? pageTurns : [];
    var floor = null;
    for (var i = 0; i < known.length; i++) {
      var t = known[i];
      if (!t || typeof t !== "object") continue;
      if (page.indexOf(t) !== -1) continue;
      if (typeof t.order !== "number" || !isFinite(t.order)) continue;
      if (floor === null || t.order < floor) floor = t.order;
    }
    return floor === null ? 0 : floor;
  }
  var Fn = {
    UUID_RE,
    PAGE_LIMIT,
    DEFAULT_PAGE_CAP,
    DEFAULT_TIME_CAP_MS,
    SOFT_PARTIAL_REASONS,
    isUuid,
    isSoftPartialReason,
    isOlderPageUrl,
    historyPageUrl,
    paginationInfo,
    nextCursorOf,
    fullHistoryEnvelope,
    oldestMessageId,
    pageStepDecision,
    assignPageOrders,
    floorOf
  };
  if (typeof window !== "undefined") window.AiCmQwenPagination = Fn;
  if (typeof module !== "undefined" && module.exports) module.exports = Fn;
})();

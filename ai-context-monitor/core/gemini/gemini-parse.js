(function() {
  if (typeof window !== "undefined" && window.AiCmGeminiParse) return;
  var D = null;
  function __bind(d) {
    D = d;
  }
  function parseByBytes(raw, out, src) {
    if (typeof raw !== "string") raw = "";
    var rawLen = raw.length;
    var reEncodedLenMemo = -1;
    var JSON_FRAME_OVERRUN_MAX = 256;
    function utf8Len(s) {
      if (typeof s !== "string" || !s) return 0;
      var total = 0;
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c < 128) total += 1;
        else if (c < 2048) total += 2;
        else if (c >= 55296 && c <= 56319 && i + 1 < s.length) {
          var d = s.charCodeAt(i + 1);
          if (d >= 56320 && d <= 57343) {
            total += 4;
            i++;
          } else total += 3;
        } else total += 3;
      }
      return total;
    }
    function reEncodedLenOfRaw() {
      if (reEncodedLenMemo < 0) reEncodedLenMemo = utf8Len(raw);
      return reEncodedLenMemo;
    }
    function charCodeView(s) {
      var a = new Uint16Array(s.length);
      for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
      return a;
    }
    function framingStrictScore(seq) {
      var res = { score: 0, complete: false };
      if (!seq || !seq.length) return res;
      var p = 0;
      if (seq.length >= 4 && seq[0] === 41 && seq[1] === 93 && seq[2] === 125 && seq[3] === 39) p = 4;
      var g = 0;
      while (p < seq.length && g++ < 200) {
        while (p < seq.length && (seq[p] < 48 || seq[p] > 57)) p++;
        if (p >= seq.length) break;
        var m = 0;
        while (p < seq.length && seq[p] >= 48 && seq[p] <= 57) {
          m = m * 10 + (seq[p] - 48);
          p++;
        }
        if (m <= 0) return res;
        if (p >= seq.length || seq[p] !== 10) return res;
        p++;
        if (p + m > seq.length) return res;
        p += m;
        res.score++;
        if (p < seq.length) {
          if (seq[p] !== 10) return res;
          p++;
        }
      }
      res.complete = p >= seq.length;
      return res;
    }
    var charCodes = charCodeView(raw);
    var charFit = framingStrictScore(charCodes);
    var bytes = charCodes;
    var hasUtf8 = false;
    var dec = null;
    if (!charFit.complete) {
      var utf8Try = null;
      var utf8Dec = null;
      try {
        utf8Try = new TextEncoder().encode(raw);
        utf8Dec = new TextDecoder("utf-8");
      } catch (eLegacy) {
        utf8Try = null;
        utf8Dec = null;
      }
      if (utf8Try && utf8Dec && framingStrictScore(utf8Try).score > charFit.score) {
        bytes = utf8Try;
        hasUtf8 = true;
        dec = utf8Dec;
      }
    }
    function jsonValueEnd(str, from) {
      var i = from;
      while (i < str.length) {
        var w = str.charCodeAt(i);
        if (w !== 32 && w !== 9 && w !== 10 && w !== 13) break;
        i++;
      }
      if (i >= str.length) return -1;
      var open = str.charCodeAt(i);
      if (open !== 91 && open !== 123) return -1;
      var depth = 0;
      var inStr = false;
      var esc = false;
      for (; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (inStr) {
          if (esc) {
            esc = false;
            continue;
          }
          if (c === 92) {
            esc = true;
            continue;
          }
          if (c === 34) inStr = false;
          continue;
        }
        if (c === 34) {
          inStr = true;
          continue;
        }
        if (c === 91 || c === 123) {
          depth++;
          continue;
        }
        if (c === 93 || c === 125) {
          depth--;
          if (depth === 0) return i + 1;
          if (depth < 0) return -1;
        }
      }
      return -1;
    }
    function jsonTailIsBlank(str, from) {
      for (var i = from; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (c !== 32 && c !== 9 && c !== 10 && c !== 13) return false;
      }
      return true;
    }
    function extractJsonPayload(slice, rawStr, start, stop, maxOverrun) {
      var limit = typeof maxOverrun === "number" && maxOverrun >= 0 ? maxOverrun : JSON_FRAME_OVERRUN_MAX;
      var from = start > 0 ? start : 0;
      var to = stop < rawStr.length ? stop : rawStr.length;
      if (to < from) to = from;
      if (typeof slice !== "string") slice = rawStr.slice(from, to);
      var res = { text: slice, end: to };
      var q = jsonValueEnd(slice, 0);
      if (q > 0) {
        if (jsonTailIsBlank(slice, q)) return res;
        var cut = slice.slice(0, q);
        if (cut.indexOf("hNvQHb") !== -1) {
          res.text = cut;
          res.end = from + q;
        }
        return res;
      }
      var hard = to + limit;
      if (hard > rawStr.length) hard = rawStr.length;
      if (hard > to) {
        var wide = rawStr.slice(from, hard);
        var q2 = jsonValueEnd(wide, 0);
        var wideCut = q2 > 0 ? wide.slice(0, q2) : "";
        if (q2 > to - from && wideCut.indexOf("hNvQHb") !== -1) {
          res.text = wideCut;
          res.end = from + q2;
        }
      }
      return res;
    }
    var pos = 0;
    if (bytes.length >= 4 && bytes[0] === 41 && bytes[1] === 93 && bytes[2] === 125 && bytes[3] === 39) pos = 4;
    var guard = 0;
    while (pos < bytes.length && guard++ < 200) {
      while (pos < bytes.length && (bytes[pos] < 48 || bytes[pos] > 57)) pos++;
      if (pos >= bytes.length) break;
      var n = 0;
      while (pos < bytes.length && bytes[pos] >= 48 && bytes[pos] <= 57) {
        n = n * 10 + (bytes[pos] - 48);
        pos++;
      }
      if (n <= 0) {
        pos++;
        continue;
      }
      if (pos < bytes.length && bytes[pos] === 10) pos++;
      var posPayload = pos;
      var clamped = pos + n > bytes.length;
      var end = pos + n;
      if (end > bytes.length) end = bytes.length;
      var payloadStr = hasUtf8 ? dec.decode(bytes.subarray(pos, end)) : raw.slice(pos, end);
      pos = end;
      if (!hasUtf8) {
        var frame = extractJsonPayload(payloadStr, raw, posPayload, pos, JSON_FRAME_OVERRUN_MAX);
        payloadStr = frame.text;
        pos = frame.end;
      }
      if (pos < bytes.length && bytes[pos] === 10) pos++;
      if (payloadStr.indexOf("hNvQHb") !== -1) {
        try {
          D.handleOuter(JSON.parse(payloadStr), out, src);
        } catch (e) {
          var salvaged = 0;
          if (typeof salvagePartialFrame === "function") {
            try {
              salvaged = salvagePartialFrame(payloadStr, out, src);
            } catch (eSv) {
              salvaged = 0;
            }
          }
          var availBytes = hasUtf8 ? bytes.length - posPayload : utf8Len(raw.slice(posPayload));
          D.lastFrameParseFail = {
            where: "parseByBytes",
            msg: e && e.message || String(e),
            declaredN: n,
            availableBytes: availBytes,
            reEncodedLen: reEncodedLenOfRaw(),
            rawLen,
            clamped: clamped === true,
            salvaged
          };
          debugLog("log", "[gemini-intercept] parse-top fail (parseByBytes): " + (e && e.message || e) + " declaredN=" + n + " availableBytes=" + availBytes + " reEncodedLen=" + reEncodedLenOfRaw() + " rawLen=" + rawLen + " clamped=" + (clamped ? 1 : 0) + " salvagedTurns=" + salvaged);
        }
      }
    }
  }
  function parseByLines(raw, out, src) {
    var lines = raw.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (!ln || ln === ")]}'") continue;
      var c0 = ln.charAt(0);
      if (c0 !== "[" && c0 !== "{") continue;
      if (ln.indexOf("hNvQHb") === -1) continue;
      try {
        D.handleOuter(JSON.parse(ln), out, src);
      } catch (e) {
        D.lastFrameParseFail = {
          where: "parseByLines",
          msg: e && e.message || String(e),
          declaredN: ln.length,
          availableBytes: ln.length,
          reEncodedLen: 0,
          rawLen: typeof raw === "string" ? raw.length : 0,
          clamped: false,
          salvaged: 0
        };
        debugLog("log", "[gemini-intercept] parse-top fail (parseByLines): " + (e && e.message || e));
      }
    }
  }
  function parseBatchExecute(raw, src) {
    var out = { turns: [], total: 0 };
    D.lastFrameParseFail = null;
    parseByBytes(raw, out, src);
    if (!out.turns.length) parseByLines(raw, out, src);
    return out.turns;
  }
  function isTurnLikeSpan(span) {
    if (!span || span.kind !== "arr" || span.closed !== true) return false;
    if (!(span.count >= 3)) return false;
    return span.firstIsString !== true;
  }
  function noteJsonChild(stack, endIdx, child) {
    var top = stack[stack.length - 1];
    if (!top) return;
    top.count++;
    top.lastEnd = endIdx;
    if (top.count === 1) top.firstIsString = child.kind === "str";
    if (top.kind === "arr" && isTurnLikeSpan(child)) top.lastTurnEnd = endIdx;
  }
  function closeTruncatedJson(s) {
    if (typeof s !== "string" || s.length < 2) return "";
    var stack = [];
    var inStr = false, esc = false;
    for (var i = 0; i < s.length; i++) {
      var cc = s.charCodeAt(i);
      if (inStr) {
        if (esc) {
          esc = false;
          continue;
        }
        if (cc === 92) {
          esc = true;
          continue;
        }
        if (cc === 34) {
          inStr = false;
          noteJsonChild(stack, i, { kind: "str" });
        }
        continue;
      }
      if (cc === 34) {
        inStr = true;
        continue;
      }
      if (cc === 91 || cc === 123) {
        stack.push({
          kind: cc === 91 ? "arr" : "obj",
          at: i,
          closeCode: cc === 91 ? 93 : 125,
          closed: false,
          count: 0,
          firstIsString: null,
          lastEnd: -1,
          lastTurnEnd: -1
        });
        continue;
      }
      if (cc === 93 || cc === 125) {
        if (!stack.length) return "";
        var doneSpan = stack.pop();
        doneSpan.closed = true;
        doneSpan.end = i;
        noteJsonChild(stack, i, doneSpan);
        continue;
      }
      if (cc === 58 || cc === 44 || cc === 32 || cc === 9 || cc === 10 || cc === 13) continue;
      var j = i;
      while (j + 1 < s.length && /[0-9A-Za-z+\-.]/.test(s.charAt(j + 1))) j++;
      if (j + 1 >= s.length) {
        i = j;
        break;
      }
      noteJsonChild(stack, j, { kind: "lit" });
      i = j;
    }
    var cut = -1, cutDepth = -1;
    for (var f = 0; f < stack.length; f++) {
      if (stack[f].kind === "arr" && stack[f].lastTurnEnd >= 0) {
        cut = stack[f].lastTurnEnd + 1;
        cutDepth = f;
        break;
      }
    }
    if (cut < 0 || cutDepth < 0) return "";
    var repaired = s.slice(0, cut).replace(/[\s,]+$/, "");
    for (var k = cutDepth; k >= 0; k--) repaired += String.fromCharCode(stack[k].closeCode);
    return repaired;
  }
  function unescapeJsonLiteralPrefix(raw) {
    var res = "";
    for (var i = 0; i < raw.length; i++) {
      var c = raw.charAt(i);
      if (c !== "\\") {
        res += c;
        continue;
      }
      if (i + 1 >= raw.length) break;
      var e = raw.charAt(i + 1);
      i++;
      if (e === "n") res += "\n";
      else if (e === "t") res += "	";
      else if (e === "r") res += "\r";
      else if (e === "b") res += "\b";
      else if (e === "f") res += "\f";
      else if (e === "u") {
        if (i + 4 >= raw.length) break;
        var hex = raw.substr(i + 1, 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
        res += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      } else res += e;
    }
    return res;
  }
  function extractTruncatedInner(payloadStr) {
    var marker = payloadStr.indexOf('"hNvQHb"');
    if (marker === -1) return "";
    var q = payloadStr.indexOf('"', marker + 8);
    if (q === -1) return "";
    if (!/^\s*,\s*$/.test(payloadStr.slice(marker + 8, q))) return "";
    var raw = "";
    for (var i = q + 1; i < payloadStr.length; i++) {
      var c = payloadStr.charAt(i);
      if (c === "\\") {
        raw += c;
        if (i + 1 < payloadStr.length) {
          raw += payloadStr.charAt(i + 1);
          i++;
        }
        continue;
      }
      if (c === '"') break;
      raw += c;
    }
    return unescapeJsonLiteralPrefix(raw);
  }
  function handleSalvagedOuter(outer, out, src) {
    var wasFull = D.historyFullByQuiet, wasReached = D.reachedStart;
    var wasQuiet = D.quietDecisionMade, wasNoStart = D.quietIncompleteNoStart;
    try {
      D.handleOuter(outer, out, src);
    } catch (eSalv) {
      swallowSoft(eSalv, "gemini:handleSalvagedOuter");
    }
    D.historyFullByQuiet = wasFull;
    D.reachedStart = wasReached;
    D.quietDecisionMade = wasQuiet;
    D.quietIncompleteNoStart = wasNoStart;
    debugLog("log", "[AI CM][salvage] \u043E\u0431\u0440\u0435\u0437\u0430\u043D\u043D\u044B\u0439 \u043A\u0430\u0434\u0440: handleOuter \u0432\u044B\u0437\u0432\u0430\u043D \u043D\u0430 \u0432\u043E\u0441\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043D\u043E\u043C \u043F\u0440\u0435\u0444\u0438\u043A\u0441\u0435 (\u0445\u043E\u0434\u043E\u0432 \u0432 out=" + out.turns.length + ", src=" + src + ") \u2014 \u043F\u043E\u043B\u043D\u043E\u0442\u0430 \u041D\u0415 \u0432\u0437\u0432\u043E\u0434\u0438\u0442\u0441\u044F");
  }
  function salvagePartialFrame(payloadStr, out, src) {
    if (typeof payloadStr !== "string" || payloadStr.indexOf("hNvQHb") === -1) return 0;
    var before = out.turns.length;
    var outerText = closeTruncatedJson(payloadStr);
    if (outerText) {
      var outerVal = null;
      try {
        outerVal = JSON.parse(outerText);
      } catch (eOuter) {
        outerVal = null;
      }
      if (outerVal) handleSalvagedOuter(outerVal, out, src);
    }
    if (out.turns.length === before) {
      var innerFixed = closeTruncatedJson(extractTruncatedInner(payloadStr));
      if (!innerFixed) return 0;
      handleSalvagedOuter([["wrb.fr", "hNvQHb", innerFixed]], out, src);
    }
    return out.turns.length - before;
  }
  var Api = {
    __bind,
    parseByBytes,
    parseByLines,
    parseBatchExecute,
    isTurnLikeSpan,
    noteJsonChild,
    closeTruncatedJson,
    unescapeJsonLiteralPrefix,
    extractTruncatedInner,
    handleSalvagedOuter,
    salvagePartialFrame
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Api;
  if (typeof window !== "undefined") window.AiCmGeminiParse = Api;
})();

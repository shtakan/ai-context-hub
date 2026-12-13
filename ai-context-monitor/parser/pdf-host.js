(function(root) {
  "use strict";
  var LIB_PATH = "lib/pdf.min.mjs";
  var WORKER_PATH = "pdf.worker.js";
  var DEFAULT_MAX_CHARS = 2e5;
  var DEFAULT_MAX_PAGES = 500;
  var libPromise = null;
  var activeTask = null;
  function warn(tag, e) {
    if (typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn("[ai-cm-pdf-host] " + tag + ":", e);
    }
  }
  function num(v) {
    var n = typeof v === "number" ? v : parseInt(String(v), 10);
    return isFinite(n) && n > 0 ? n : 0;
  }
  function infoDone(res) {
    if (typeof console === "undefined" || typeof console.log !== "function") return;
    var r = res || {};
    var text = typeof r.text === "string" ? r.text : "";
    var line = "[ai-cm-pdf-host] done pages=" + num(r.pages) + " chars=" + text.length + " reason=" + (typeof r.reason === "string" && r.reason ? r.reason : "-");
    if (typeof r.errorName === "string" && r.errorName) line += " error=" + r.errorName;
    try {
      console.log(line);
    } catch (eInfo) {
    }
  }
  function extUrl(relPath) {
    try {
      if (root.chrome && root.chrome.runtime && typeof root.chrome.runtime.getURL === "function") {
        return root.chrome.runtime.getURL(relPath);
      }
    } catch (eUrl) {
      warn("getURL", eUrl);
    }
    return relPath;
  }
  function loadLib() {
    if (libPromise) return libPromise;
    var url = extUrl(LIB_PATH);
    libPromise = import(url).then(function(mod) {
      var pdfjs = mod && (mod.default || mod);
      if (!pdfjs || typeof pdfjs.getDocument !== "function") {
        throw new Error("pdfjs: getDocument missing");
      }
      try {
        pdfjs.GlobalWorkerOptions.workerSrc = extUrl(WORKER_PATH);
      } catch (eWorker) {
        warn("workerSrc", eWorker);
      }
      return pdfjs;
    });
    return libPromise;
  }
  function mapError(err) {
    var name = String(err && err.name || "");
    if (name === "PasswordException") return "pdf-password";
    if (name === "InvalidPDFException" || name === "FormatError") return "pdf-invalid";
    if (name === "MissingPDFException" || name === "UnexpectedResponseException") return "pdf-invalid";
    warn("parse", err);
    return "pdf-host-error";
  }
  function textHelper() {
    var helper = root.AiCmPdfText;
    return helper && typeof helper.collectPages === "function" ? helper : null;
  }
  function readPages(doc, maxPages) {
    var total = num(doc.numPages);
    var limit = Math.min(total, maxPages);
    var pages = [];
    var index = 0;
    function step() {
      if (index >= limit) return Promise.resolve(pages);
      var pageNo = index + 1;
      index++;
      return Promise.resolve(doc.getPage(pageNo)).then(function(page) {
        return Promise.resolve(page.getTextContent({
          includeMarkedContent: false,
          disableNormalization: false
        })).then(function(content) {
          pages.push({ items: content && content.items || [] });
          try {
            page.cleanup();
          } catch (eClean) {
            warn("cleanup", eClean);
          }
          return step();
        });
      });
    }
    return step();
  }
  function fallbackCollect(pages, maxChars, maxPages) {
    var text = "";
    for (var i = 0; i < pages.length; i++) {
      if (text) text += "\n";
      text += pages[i].items.map(function(it) {
        return it && it.str || "";
      }).join("");
    }
    var cut = text.length > maxChars;
    return {
      text: cut ? text.slice(0, maxChars) : text,
      pages: pages.length,
      truncated: cut || pages.length >= maxPages
    };
  }
  function done(result) {
    return result;
  }
  function parsePdf(bytes, opts) {
    var o = opts || {};
    var maxChars = num(o.maxChars) || DEFAULT_MAX_CHARS;
    var maxPages = num(o.maxPages) || DEFAULT_MAX_PAGES;
    var len = bytes && typeof bytes.byteLength === "number" ? bytes.byteLength : 0;
    if (len <= 0) {
      var invalid = { ok: false, text: "", pages: 0, truncated: false, reason: "pdf-invalid" };
      infoDone(invalid);
      return Promise.resolve(done(invalid));
    }
    return loadLib().then(function(pdfjs) {
      var task = pdfjs.getDocument({
        data: bytes,
        isEvalSupported: false,
        disableFontFace: true,
        useSystemFonts: false,
        disableAutoFetch: true,
        disableStream: true
      });
      activeTask = task;
      return task.promise.then(function(doc) {
        return readPages(doc, maxPages).then(function(pages) {
          var helper = textHelper();
          var collected = helper ? helper.collectPages(pages, { maxChars, maxPages }) : fallbackCollect(pages, maxChars, maxPages);
          return {
            ok: true,
            text: collected.text,
            pages: collected.pages,
            truncated: collected.truncated === true,
            reason: ""
          };
        });
      }).then(function(res) {
        activeTask = null;
        destroyTask(task);
        infoDone(res);
        return res;
      }, function(err) {
        activeTask = null;
        destroyTask(task);
        var reason = mapError(err);
        infoDone({ ok: false, text: "", pages: 0, reason, errorName: err && err.name || "Error" });
        return { ok: false, text: "", pages: 0, truncated: false, reason };
      });
    }, function(err) {
      warn("import", err);
      infoDone({ ok: false, text: "", pages: 0, reason: "pdf-host-error", errorName: err && err.name || "Error" });
      return { ok: false, text: "", pages: 0, truncated: false, reason: "pdf-host-error" };
    });
  }
  function destroyTask(task) {
    try {
      if (task && typeof task.destroy === "function") {
        var p = task.destroy();
        if (p && typeof p.catch === "function") p.catch(function(eDestroy) {
          warn("destroy", eDestroy);
        });
      }
    } catch (eDestroy) {
      warn("destroy-throw", eDestroy);
    }
  }
  function stop() {
    var task = activeTask;
    activeTask = null;
    destroyTask(task);
    return true;
  }
  var api = {
    parsePdf,
    loadLib,
    stop
  };
  root.AiCmPdfHost = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);

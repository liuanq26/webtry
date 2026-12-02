/* =========================================================================
 * MDC CHECK DESK — shared.js
 * Settings, dataset plumbing (demo / JSON on disk / IndexedDB), analysis,
 * verdict helpers and the chart registry used by the three pages.
 * ========================================================================= */
(function (global) {
  "use strict";

  var CORE = global.MDCCore;
  var DEMO = global.MDCDemo;
  var CH = global.MDCCharts;
  var STORE = global.MDCStore;

  var LS_KEY = "mdc-check-settings-v3";
  var DB_KEY = "dataset";

  var state = {
    page: "",
    settings: null,
    dataset: null,
    analysis: null,
    config: null,
    charts: {},
    lastTiming: 0
  };

  var FAMILIES = {
    calib: { id: "calib", name: "oldcal_check", sub: "刻度 / 性能", file: "check_pdf.cpp", tone: "teal" },
    noise: { id: "noise", name: "noise_check", sub: "噪声占有率", file: "plot_pdf.cpp", tone: "blue" }
  };

  var CARD_KEY = {
    reso: "reso", rms: "reso", pcms: "pcms", pmean: "pcms", plab: "pcms",
    ppos: "pposneg", pneg: "pposneg",
    effRec: "eff", bbeffRec: "eff", effCal: "eff",
    effDet1: "hiteff", effDet2: "hiteff", effDet3: "hiteff",
    noiseRatio: "noise", z0: "z0", z0sig: "z0",
    occStp: "occ-tq", occOut: "occ-tq", occStp_T: "occ-t", occOut_T: "occ-t"
  };

  /* ---------------------------------------------------------------- utils */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function fmt(v, d, unit) {
    if (v === null || v === undefined || !isFinite(v)) return "—";
    var s = Number(v).toFixed(d == null ? 2 : d);
    return unit ? s + " " + unit : s;
  }
  function fmtSigned(v, d) {
    if (!isFinite(v)) return "—";
    return (v >= 0 ? "+" : "") + v.toFixed(d == null ? 2 : d);
  }
  var toastTimer = null;
  function toast(msg) {
    var el = $("#toast");
    if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast"; document.body.appendChild(el); }
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("on"); }, 3600);
  }
  function debounce(fn, ms) {
    var t;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }
  function setStatus(el, text, cls) {
    if (!el) return;
    el.textContent = text;
    el.className = "badge" + (cls ? " " + cls : "");
  }

  /* ---------------------------------------------------------------- settings */
  /* default date<->run map (later overridable with a JSON) */
  var ANCHOR_RUN = 94200, ANCHOR_YMD = "260101";
  var ALGO_DEFAULT = "mean_nsig";
  var ALGORITHMS = [
    { id: "mean_nsig", name: "中心σ（Mean ± nσ）" }
  ];

  function ymdDays(ymd) {
    var s = String(ymd).trim();
    if (!/^\d{6}$/.test(s)) return NaN;
    var y = 2000 + parseInt(s.slice(0, 2), 10);
    var m = parseInt(s.slice(2, 4), 10);
    var d = parseInt(s.slice(4, 6), 10);
    return Date.UTC(y, m - 1, d) / 86400000;
  }
  function daysYmd(days) {
    var dt = new Date(days * 86400000);
    var y = dt.getUTCFullYear() - 2000;
    return pad2(y) + pad2(dt.getUTCMonth() + 1) + pad2(dt.getUTCDate());
  }
  function dateOfRun(run) { return daysYmd(ymdDays(ANCHOR_YMD) + (parseInt(run, 10) - ANCHOR_RUN)); }
  function runOfDate(ymd) { return ANCHOR_RUN + (ymdDays(ymd) - ymdDays(ANCHOR_YMD)); }

  function defaults() {
    var c = CORE.defaultConfig();
    var s = {
      start: 94180, end: 94208,
      checkStart: 94207, checkEnd: 94208,
      m: c.m, n: c.n, minRuns: c.minRuns, minBand: c.minRelBand,
      packages: { calib: true, noise: true },
      algorithm: ALGO_DEFAULT,
      source: "demo",
      load: "data"
    };
    s.startDate = dateOfRun(s.start);
    s.endDate = dateOfRun(s.end);
    s.checkStartDate = dateOfRun(s.checkStart);
    s.checkEndDate = dateOfRun(s.checkEnd);
    return s;
  }

  function loadStored() {
    var s = defaults();
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) {
        var v = JSON.parse(raw);
        ["start", "end", "checkStart", "checkEnd", "m", "n", "minRuns", "minBand",
         "source", "load", "algorithm", "startDate", "endDate", "checkStartDate", "checkEndDate"].forEach(function (k) {
          if (v[k] !== undefined && v[k] !== null && v[k] !== "") s[k] = v[k];
        });
        if (v.packages) {
          Object.keys(v.packages).forEach(function (k) { s.packages[k] = !!v.packages[k]; });
        }
      }
    } catch (e) { /* ignore */ }
    return s;
  }

  function persist() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state.settings)); } catch (e) { /* ignore */ }
  }

  function parseQuery() {
    var out = { run: null, item: null };
    var q;
    try { q = new URLSearchParams(global.location.search); } catch (e) { return out; }
    var s = state.settings || loadStored();
    ["start", "end", "checkStart", "checkEnd", "m", "n", "minRuns", "minBand", "load"].forEach(function (k) {
      if (q.get(k) !== null && q.get(k) !== "") {
        var isInt = ["start", "end", "checkStart", "checkEnd", "m", "minRuns"].indexOf(k) >= 0;
        s[k] = isInt ? parseInt(q.get(k), 10) : parseFloat(q.get(k));
      }
    });
    if (q.get("algorithm")) s.algorithm = q.get("algorithm");
    if (q.get("pkg")) {
      s.packages = { calib: false, noise: false };
      q.get("pkg").split(",").forEach(function (k) { if (k in s.packages) s.packages[k] = true; });
    }
    if (q.get("load")) s.source = "disk";
    else if (q.get("source") === "local") s.source = "local";
    else if (q.get("source") === "demo") s.source = "demo";
    if (q.get("run")) out.run = parseInt(q.get("run"), 10);
    if (q.get("item")) out.item = q.get("item");
    state.settings = s;
    return out;
  }

  function collect() {
    var s = Object.assign({}, state.settings || defaults());
    s.packages = Object.assign({ calib: true, noise: true }, s.packages || {});
    function num(sel, fallback) {
      var el = $(sel);
      if (!el) return fallback;
      var v = parseFloat(el.value);
      return isFinite(v) ? v : fallback;
    }
    if ($("#startRun")) {
      s.start = Math.round(num("#startRun", s.start));
      s.end = Math.round(num("#endRun", s.end));
      s.checkStart = Math.round(num("#checkStartRun", s.checkStart));
      s.checkEnd = Math.round(num("#checkEndRun", s.checkEnd));
      s.m = Math.max(1, Math.round(num("#cfgM", s.m)));
      s.n = num("#cfgN", s.n);
      s.minRuns = Math.max(1, Math.round(num("#cfgMinRuns", s.minRuns)));
      s.minBand = Math.max(0, num("#cfgBand", s.minBand));
      var algoEl = $("#algoSelect");
      if (algoEl) s.algorithm = algoEl.value || ALGO_DEFAULT;
      $$("#pkgList input[data-pkg]").forEach(function (b) { s.packages[b.getAttribute("data-pkg")] = b.checked; });
    }
    if (s.end < s.start) { var t = s.start; s.start = s.end; s.end = t; }
    if (s.checkEnd < s.checkStart) { t = s.checkStart; s.checkStart = s.checkEnd; s.checkEnd = t; }
    s.startDate = dateOfRun(s.start);
    s.endDate = dateOfRun(s.end);
    s.checkStartDate = dateOfRun(s.checkStart);
    s.checkEndDate = dateOfRun(s.checkEnd);
    state.settings = s;
    persist();
    return s;
  }

  function applyToForm(s, withDetails) {
    if ($("#startRun")) $("#startRun").value = s.start;
    if ($("#endRun")) $("#endRun").value = s.end;
    if ($("#startDate")) $("#startDate").value = s.startDate;
    if ($("#endDate")) $("#endDate").value = s.endDate;
    if ($("#checkStartRun")) $("#checkStartRun").value = s.checkStart;
    if ($("#checkEndRun")) $("#checkEndRun").value = s.checkEnd;
    if ($("#checkStartDate")) $("#checkStartDate").value = s.checkStartDate;
    if ($("#checkEndDate")) $("#checkEndDate").value = s.checkEndDate;
    if ($("#cfgM")) $("#cfgM").value = s.m;
    if ($("#cfgN")) $("#cfgN").value = s.n;
    if ($("#cfgMinRuns")) $("#cfgMinRuns").value = s.minRuns;
    if ($("#cfgBand")) $("#cfgBand").value = s.minBand;
    var algoEl = $("#algoSelect");
    if (algoEl) algoEl.value = s.algorithm || ALGO_DEFAULT;
    $$("#pkgList input[data-pkg]").forEach(function (b) {
      b.checked = !!s.packages[b.getAttribute("data-pkg")];
    });
    setSourceButtons(s.source);
    if (withDetails !== false) updateAlgoParams();
  }

  function bindDateSync() {
    var pairs = [
      ["#startRun", "#startDate"], ["#endRun", "#endDate"],
      ["#checkStartRun", "#checkStartDate"], ["#checkEndRun", "#checkEndDate"]
    ];
    pairs.forEach(function (pair) {
      var runEl = $(pair[0]), dateEl = $(pair[1]);
      if (!runEl || !dateEl) return;
      runEl.addEventListener("input", function () {
        if (runEl.value !== "") dateEl.value = dateOfRun(runEl.value);
      });
      dateEl.addEventListener("input", function () {
        if (dateEl.value !== "") runEl.value = runOfDate(dateEl.value);
      });
    });
  }

  function updateAlgoParams() {
    var el = $("#algoParams");
    if (el) el.style.display = ($("#algoSelect") && $("#algoSelect").value === "mean_nsig") ? "" : "none";
  }

  function algoName(id) {
    for (var i = 0; i < ALGORITHMS.length; i++) if (ALGORITHMS[i].id === id) return ALGORITHMS[i].name;
    return id || "";
  }

  function configFrom(s) {
    var c = CORE.defaultConfig();
    c.m = s.m; c.n = s.n; c.minRuns = s.minRuns; c.minRelBand = s.minBand;
    c.algorithm = s.algorithm || ALGO_DEFAULT;
    c.enabled = {};
    CORE.QUANTITIES.forEach(function (q) { c.enabled[q.id] = !!s.packages[q.family]; });
    return c;
  }

  function pageURL(page, extra, hash) {
    var s = collect();
    var q = new URLSearchParams();
    q.set("start", s.start);
    q.set("end", s.end);
    q.set("checkStart", s.checkStart);
    q.set("checkEnd", s.checkEnd);
    q.set("m", s.m);
    q.set("n", s.n);
    q.set("minruns", s.minRuns);
    q.set("band", s.minBand);
    q.set("algorithm", s.algorithm || ALGO_DEFAULT);
    var pkg = Object.keys(s.packages || {}).filter(function (k) { return s.packages[k]; });
    if (pkg.length && pkg.length < 2) q.set("pkg", pkg.join(","));
    q.set("source", s.source);
    if (s.source === "disk") q.set("load", s.load || "data");
    if (extra) Object.keys(extra).forEach(function (k) {
      if (extra[k] !== null && extra[k] !== undefined && extra[k] !== "") q.set(k, extra[k]);
    });
    return page + "?" + q.toString() + (hash ? "#" + hash : "");
  }

  /* ---------------------------------------------------------------- data */
  function buildDemo(s) {
    return DEMO.buildDataset({
      start: s.start, end: s.end,
      checkStart: s.checkStart, checkEnd: s.checkEnd
    });
  }

  function normalizeRun(obj) {
    if (!obj || typeof obj !== "object") return null;
    var run = parseInt(obj.run, 10);
    if (!isFinite(run)) return null;
    var hists = obj.histograms;
    if (!hists) {
      hists = {};
      Object.keys(obj).forEach(function (k) {
        if (k === "run" || k === "source" || k === "reference" || k === "meta" || k === "generator" || k === "schema") return;
        if (obj[k] && typeof obj[k] === "object" && (obj[k].nbins || obj[k].bins)) hists[k] = obj[k];
      });
    }
    var clean = {};
    Object.keys(hists || {}).forEach(function (name) {
      var h = hists[name];
      if (!h || typeof h !== "object") return;
      if (!h.bins && typeof h.entries !== "number") return;
      if (h.bins && !(h.nbins > 0)) return;
      clean[name] = h;
    });
    return {
      run: run, source: obj.source || "", reference: obj.reference || null,
      meta: obj.meta || null, histograms: clean
    };
  }

  function ingest(objects, label) {
    var manifests = [], runObjs = [];
    objects.forEach(function (obj) {
      if (!obj || typeof obj !== "object") return;
      if (obj.files && obj.runs) manifests.push(obj);
      else if (obj.run) runObjs.push(obj);
    });
    var manifest = manifests[0] || null;
    var byRun = {}, runs = [], missing = 0;
    runObjs.forEach(function (obj) {
      var r = normalizeRun(obj);
      if (!r) return;
      byRun[r.run] = r;
      runs.push(r.run);
    });
    runs.sort(function (a, b) { return a - b; });
    if (!runs.length) return null;
    var checkRuns = manifest && manifest.checkRuns && manifest.checkRuns.length
      ? manifest.checkRuns.filter(function (r) { return byRun[r]; })
      : runs.slice();
    if (manifest && manifest.files) {
      Object.keys(manifest.files).forEach(function (k) { if (!byRun[parseInt(k, 10)]) missing++; });
    }
    return CORE.sortRuns({
      source: manifest ? manifest.source || "json" : "json",
      label: label || "导入数据",
      byRun: byRun, runs: runs, checkRuns: checkRuns,
      manifest: manifest, missing: missing
    });
  }

  function readFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    return Promise.all(files.map(function (f) {
      return new Promise(function (resolve) {
        var fr = new FileReader();
        fr.onload = function () {
          try { resolve(JSON.parse(fr.result)); } catch (e) { resolve(null); }
        };
        fr.onerror = function () { resolve(null); };
        fr.readAsText(f);
      });
    })).then(function (list) { return list.filter(Boolean); });
  }

  function fetchRun(base, name) {
    function once() {
      return fetch(base + name, { cache: "no-store" }).then(function (r) {
        if (!r.ok) throw new Error(name);
        return r.json();
      });
    }
    return once().catch(function () {
      return new Promise(function (res) { setTimeout(res, 120); }).then(once).catch(function () { return null; });
    });
  }

  function loadDisk(base) {
    base = base || "data";
    if (!/\/$/.test(base)) base += "/";
    return fetch(base + "manifest.json", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (manifest) {
        var names = Object.keys(manifest.files || {}).map(function (k) { return manifest.files[k]; });
        var list = [];
        var chain = Promise.resolve();
        names.forEach(function (name) {
          chain = chain.then(function () {
            return fetchRun(base, name).then(function (obj) { list.push(obj); });
          });
        });
        return chain.then(function () {
          var ds = ingest([manifest].concat(list.filter(Boolean)), base + " · JSON");
          if (!ds) throw new Error("no run data");
          if (ds.missing) toast("清单里有 " + ds.missing + " 个 run 的文件没读到");
          return ds;
        });
      });
  }

  function fallbackDemo(s, msg) {
    if (msg) toast(msg);
    s.source = "demo";
    state.settings.source = "demo";
    persist();
    return buildDemo(s);
  }

  function ensureDataset(s) {
    if (s.source === "disk") {
      return loadDisk(s.load || "data").catch(function (err) {
    return fallbackDemo(s, "读取 data/ 失败（" + err.message + "），已切回演示数据");
      });
    }
    if (s.source === "local") {
      if (!STORE) return Promise.resolve(fallbackDemo(s, "浏览器不支持 IndexedDB，已切回演示数据"));
      return STORE.get(DB_KEY).then(function (ds) {
        if (ds && ds.byRun && ds.runs && ds.runs.length) return CORE.sortRuns(ds);
        return fallbackDemo(s, "没有找到上次导入的数据，已切回演示数据");
      }).catch(function () {
        return fallbackDemo(s, "读取浏览器数据失败，已切回演示数据");
      });
    }
    return Promise.resolve(buildDemo(s));
  }

  function filterCheckRuns(ds, start, end) {
    var runs = ds.runs.filter(function (r) { return r >= start && r <= end; });
    if (!runs.length) throw new Error("数据里没有 " + start + "–" + end + " 的 run");
    ds.checkRuns = runs;
    return ds;
  }

  function saveDataset(ds) {
    if (!STORE) return Promise.resolve(false);
    return STORE.put(DB_KEY, ds).then(function () { return true; }).catch(function () { return false; });
  }

  function datasetText() {
    var ds = state.dataset;
    if (!ds) return "未载入";
    var n = ds.runs.length;
    var c = ds.checkRuns;
    return c.length + " 个检查 run · 共 " + n + " runs";
  }

  function importFiles(fileList) {
    return readFiles(fileList).then(function (objs) {
      var ds = ingest(objs, "导入的 JSON");
      if (!ds) throw new Error("没有找到 run 数据（需要 run + histograms）");
      return saveDataset(ds).then(function () { return ds; });
    });
  }

  /* ---------------------------------------------------------------- analysis */
  function analyze(ds, s) {
    var cfg = configFrom(s);
    var t0 = (global.performance && performance.now) ? performance.now() : Date.now();
    var res = CORE.analyzeDataset(ds, cfg);
    state.lastTiming = ((global.performance && performance.now) ? performance.now() : Date.now()) - t0;
    state.dataset = ds;
    state.config = cfg;
    state.analysis = res;
    return res;
  }

  /* ---------------------------------------------------------------- verdicts */
  function qById(id) {
    for (var i = 0; i < CORE.QUANTITIES.length; i++) if (CORE.QUANTITIES[i].id === id) return CORE.QUANTITIES[i];
    return null;
  }
  function itemsOf(family) {
    return CORE.QUANTITIES.filter(function (q) { return q.family === family; });
  }
  function bandOf(run, qid) {
    var t = state.analysis && state.analysis.eval.bands[qid];
    return t ? t[run] : null;
  }
  function resultOf(run) { return state.analysis.results[run]; }

  function itemStatus(run, q) {
    var res = resultOf(run);
    if (!res) return { cls: "na", text: "未计算" };
    if (!state.config.enabled[q.id]) {
      if (q.id === "rms") {
        var hardRms = res.analysis.flags.some(function (f) { return f.level === "bad" && f.code === "rms"; });
        return hardRms ? { cls: "bad", text: "RMS 越界" } : { cls: "ok", text: "硬阈值内" };
      }
      return { cls: "off", text: "未启用" };
    }
    var a = res.analysis;
    if (!isFinite(a.values[q.id])) {
      return { cls: "na", text: q.family === "noise" ? "缺少 noise 产物" : "缺少直方图" };
    }
    var codes = q.id === "reso" ? ["reso", "rms"] : [q.id];
    for (var i = 0; i < a.flags.length; i++) {
      var f = a.flags[i];
      if (f.level === "bad" && codes.indexOf(f.code) >= 0) return { cls: "bad", text: f.text };
    }
    var b = bandOf(run, q.id);
    if (b && b.status === "out") return { cls: "bad", text: fmtSigned(b.dev, 1) + "σ 越界" };
    if (!b || b.status === "insufficient") {
      return { cls: "na", text: "历史 " + (b ? b.n : 0) + "/" + (b ? b.m : state.config.minRuns) };
    }
    return { cls: "ok", text: "正常（" + fmtSigned(b.dev, 1) + "σ）" };
  }

  function packageStatus(run, family) {
    var items = itemsOf(family);
    var res = resultOf(run);
    if (!res) return { cls: "na", text: "未计算" };
    var have = 0, bad = 0, ok = 0, na = 0;
    items.forEach(function (q) {
      var s = itemStatus(run, q);
      if (s.cls !== "off") have++;
      if (s.cls === "bad") bad++;
      else if (s.cls === "ok") ok++;
      else if (s.cls !== "off") na++;
    });
    if (!have) return { cls: "na", text: "未启用" };
    if (!ok && !bad) return { cls: "na", text: "无产物" };
    if (bad) return { cls: "bad", text: "不正确（" + bad + " 项）" };
    if (na) return { cls: "warn", text: "部分无法判断（" + na + " 项）" };
    return { cls: "ok", text: "正确" };
  }

  function runStatus(run) {
    var j = resultOf(run) && resultOf(run).judgment;
    if (!j) return { cls: "na", text: "未计算" };
    return j.status === "bad" ? { cls: "bad", text: "不正确" }
      : j.status === "warn" ? { cls: "warn", text: "需复核" } : { cls: "ok", text: "正确" };
  }

  function statusPill(st) {
    var cls = st.cls === "off" ? "na" : st.cls;
    return '<span class="pill ' + cls + '">' + esc(st.text) + "</span>";
  }

  function itemValueText(q, run) {
    var a = resultOf(run) && resultOf(run).analysis;
    if (!a) return "—";
    var v = a.values[q.id];
    if (!isFinite(v)) return "—";
    return fmt(v, q.digits, q.unit);
  }

  function itemBandText(q, run) {
    if (q.id === "rms") return "[110, 140] µm";
    var b = bandOf(run, q.id);
    if (!b || b.status === "insufficient") return "—";
    return "[" + fmt(b.low, q.digits) + ", " + fmt(b.high, q.digits) + "]";
  }

  function cardKeyOf(qid) { return CARD_KEY[qid] || qid; }

  /* ---------------------------------------------------------------- html bits */
  function row(k, v, cls) {
    return '<div class="row"><span class="k">' + esc(k) + '</span><span class="v ' + (cls || "") + '">' + v + "</span></div>";
  }

  function devRow(run, qid) {
    var q = qById(qid);
    var b = bandOf(run, qid);
    if (!b) return row("历史带", "—", "");
    if (b.status === "insufficient") return row("历史样本", b.n + " / " + b.m + " · 跳过", "warn");
    return row("历史带", "[" + fmt(b.low, q.digits) + ", " + fmt(b.high, q.digits) + "] · " +
      fmtSigned(b.dev, 2) + "σ", b.status === "out" ? "bad" : "ok");
  }

  function refRow(a, key, unit, digits, our) {
    var r = a.reference && a.reference[key];
    if (r === null || r === undefined || !isFinite(r)) return "";
    var d = isFinite(our) ? our - r : NaN;
    return row("ROOT 参考", fmt(r, digits) + (unit || "") + "（Δ " + fmtSigned(d, digits) + "）", "");
  }

  function bandBarHTML(run, qid, opts) {
    opts = opts || {};
    var q = qById(qid);
    var a = resultOf(run) && resultOf(run).analysis;
    if (!a) return "";
    var v = a.values[qid];
    var b = bandOf(run, qid);
    var lo = null, hi = null, bandLo = null, bandHi = null;
    if (b && b.status !== "insufficient" && isFinite(b.low) && isFinite(b.high)) {
      bandLo = b.low; bandHi = b.high;
      var w = b.high - b.low || Math.abs(v) * 0.01 || 1;
      lo = Math.min(b.low, v) - 0.45 * w;
      hi = Math.max(b.high, v) + 0.45 * w;
    } else if (opts.hard) {
      lo = opts.hard[0]; hi = opts.hard[1];
    }
    if (lo === null || !isFinite(v)) {
      return '<div class="bandbar"><div class="labels"><span>无历史带</span><span>' +
        (b ? "n=" + b.n : "n/a") + "</span></div></div>";
    }
    var pct = function (x) { return Math.max(0, Math.min(100, (x - lo) / (hi - lo) * 100)); };
    var bad = (b && b.status === "out") || (opts.hard && (v < opts.hard[0] || v > opts.hard[1]));
    var digits = opts.digits == null ? (q ? q.digits : 3) : opts.digits;
    return '<div class="bandbar"><div class="track">' +
      (bandLo !== null ? '<div class="band" style="left:' + pct(bandLo).toFixed(1) + '%;width:' +
        Math.max(0.6, pct(bandHi) - pct(bandLo)).toFixed(1) + '%"></div>' : "") +
      '<div class="mark ' + (bad ? "bad" : "") + '" style="left:' + pct(v).toFixed(1) + '%"></div>' +
      '</div><div class="labels"><span>' + fmt(lo, digits) + "</span><span>" + fmt(hi, digits) + "</span></div></div>";
  }

  /* ---------------------------------------------------------------- charts */
  function registerChart(id, type, spec) {
    state.charts[id] = { type: type, spec: spec };
  }
  function drawChart(id) {
    var canvas = document.getElementById(id);
    var entry = state.charts[id];
    if (!canvas || !entry) return;
    if (entry.type === "hist") CH.drawHist(canvas, entry.spec);
    else if (entry.type === "trend") CH.drawTrend(canvas, entry.spec);
    else if (entry.type === "cat") CH.drawCat(canvas, entry.spec);
    else if (entry.type === "bars") CH.drawBars(canvas, entry.spec);
  }
  function drawAll() {
    Object.keys(state.charts || {}).forEach(drawChart);
  }
  function resetCharts() { state.charts = {}; }

  function trendSpec(qid) {
    var q = qById(qid);
    var res = state.analysis;
    return {
      series: CORE.trendSeries(res.eval, qid),
      yLabel: q.label + (q.unit ? " (" + q.unit + ")" : ""),
      digits: q.digits,
      unit: q.unit,
      k: state.config.n,
      checkRuns: (function () { var m = {}; state.dataset.checkRuns.forEach(function (r) { m[r] = true; }); return m; })(),
      checkRange: [state.dataset.checkRuns[0], state.dataset.checkRuns[state.dataset.checkRuns.length - 1]],
      hardBand: qid === "rms" ? [110, 140] : null
    };
  }

  /* ---------------------------------------------------------------- chrome */
  function initChrome() {
    state.page = document.body.getAttribute("data-page") || "";
    $$(".site-nav a").forEach(function (a) {
      a.classList.toggle("active", a.getAttribute("data-nav") === state.page);
    });
    var printBtn = $("#printBtn");
    if (printBtn) printBtn.onclick = function () {
      drawAll();
      setTimeout(function () { global.print(); }, 60);
    };
    global.addEventListener("resize", debounce(drawAll, 180));
    global.addEventListener("beforeprint", drawAll);
  }

  function setBadge(text, live) {
    var b = $("#datasetBadge");
    if (!b) return;
    b.textContent = text;
    b.classList.toggle("live", !!live);
  }

  function setSourceButtons(src) {
    $$("#sourceRow button").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-source") === src);
    });
  }

  function quantityListHTML() {
    var s = state.settings || defaults();
    return CORE.QUANTITIES.map(function (q) {
      var on = !!s.enabled[q.id];
      return '<label class="' + (on ? "" : "off") + '" title="' + esc(q.label) + '">' +
        '<input type="checkbox" data-qid="' + q.id + '"' + (on ? " checked" : "") + '>' +
        '<span>' + esc(q.label) + '</span></label>';
    }).join("");
  }

  function bindSourceButtons(onDemo, onFiles) {
    $$("#sourceRow button").forEach(function (b) {
      b.onclick = function () {
        var src = b.getAttribute("data-source");
        setSourceButtons(src);
        state.settings.source = src === "files" ? "local" : "demo";
        persist();
        if (src === "demo" && onDemo) onDemo();
        if (src === "files" && onFiles) onFiles();
      };
    });
  }

  global.MDCApp = {
    state: state,
    FAMILIES: FAMILIES,
    CARD_KEY: CARD_KEY,
    $: $, $$: $$, esc: esc, pad2: pad2, fmt: fmt, fmtSigned: fmtSigned,
    toast: toast, debounce: debounce, setStatus: setStatus,
    defaults: defaults, loadStored: loadStored, persist: persist, parseQuery: parseQuery,
    collect: collect, applyToForm: applyToForm, configFrom: configFrom, pageURL: pageURL,
    bindDateSync: bindDateSync, updateAlgoParams: updateAlgoParams, algoName: algoName,
    dateOfRun: dateOfRun, runOfDate: runOfDate, ALGORITHMS: ALGORITHMS,
    buildDemo: buildDemo, ingest: ingest, readFiles: readFiles, loadDisk: loadDisk,
    ensureDataset: ensureDataset, filterCheckRuns: filterCheckRuns, saveDataset: saveDataset,
    importFiles: importFiles, datasetText: datasetText, analyze: analyze,
    qById: qById, itemsOf: itemsOf, bandOf: bandOf, resultOf: resultOf,
    itemStatus: itemStatus, packageStatus: packageStatus, runStatus: runStatus,
    statusPill: statusPill, itemValueText: itemValueText, itemBandText: itemBandText,
    cardKeyOf: cardKeyOf,
    row: row, devRow: devRow, refRow: refRow, bandBarHTML: bandBarHTML,
    registerChart: registerChart, drawChart: drawChart, drawAll: drawAll,
    resetCharts: resetCharts, trendSpec: trendSpec,
    initChrome: initChrome, setBadge: setBadge, setSourceButtons: setSourceButtons,
    quantityListHTML: quantityListHTML, bindSourceButtons: bindSourceButtons
  };
})(typeof globalThis !== "undefined" ? globalThis : this);

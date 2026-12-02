/* =========================================================================
 * MDC CHECK DESK — core.js
 * Pure-JS analysis engine: histogram helpers, binned fits, metric extraction,
 * statistical band evaluation and verdicts.
 *
 * No DOM, no dependencies. Runs in the browser (window.MDCCore) and in Node
 * (module.exports) so the physics logic can be unit-tested headlessly.
 *
 * The logic mirrors BESIII MDC check packages:
 *   oldcal_check/check/check_pdf.cpp   (fit + hard thresholds)
 *   oldcal_check/lib/oldcal_check/steps/check.py (mean +/- n sigma bands)
 *   oldcal_check/Parameter.txt
 * ========================================================================= */
(function (global, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else global.MDCCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var SCHEMA_VERSION = 1;

  /* ------------------------------------------------------------------ */
  /* deterministic RNG + simple sampling                                 */
  /* ------------------------------------------------------------------ */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gaussRandom(rng, mu, sigma) {
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function poisson(rng, mean) {
    if (!(mean > 0)) return 0;
    if (mean > 40) return Math.max(0, Math.round(gaussRandom(rng, mean, Math.sqrt(mean))));
    var L = Math.exp(-mean), k = 0, p = 1;
    do { k++; p *= rng(); } while (p > L);
    return k - 1;
  }

  /* ------------------------------------------------------------------ */
  /* histogram helpers                                                   */
  /* ------------------------------------------------------------------ */
  function binWidth(h) { return (h.xmax - h.xmin) / h.nbins; }
  function binCenter(h, i) { return h.xmin + (i + 0.5) * binWidth(h); }

  /** ROOT 1-based bin access honouring an optional window offset. */
  function bin1(h, b) {
    if (!h || !h.bins) return 0;
    var i = b - 1 - (h.offset || 0);
    return (i >= 0 && i < h.bins.length) ? h.bins[i] : 0;
  }

  function histEntries(h) {
    if (!h) return 0;
    if (typeof h.entries === "number") return h.entries;
    if (!h.bins) return 0;
    var s = 0;
    for (var i = 0; i < h.bins.length; i++) s += h.bins[i];
    return s;
  }

  function histStats(h, lo, hi) {
    if (!h || !h.bins) return { mean: NaN, rms: NaN, sum: 0 };
    var sum = 0, sumx = 0, sumx2 = 0, bw = binWidth(h);
    for (var i = 0; i < h.bins.length; i++) {
      var x = binCenter(h, i + (h.offset || 0));
      if (lo !== undefined && x < lo) continue;
      if (hi !== undefined && x > hi) continue;
      var n = h.bins[i];
      sum += n; sumx += n * x; sumx2 += n * x * x;
    }
    if (sum <= 0) return { mean: NaN, rms: NaN, sum: 0 };
    var mean = sumx / sum;
    var rms = Math.sqrt(Math.max(sumx2 / sum - mean * mean, 0));
    return { mean: mean, rms: rms, sum: sum, bw: bw };
  }

  /* ------------------------------------------------------------------ */
  /* shape models (peak-normalised: value 1 at the peak)                 */
  /* ------------------------------------------------------------------ */
  function shapeEval(model, p, x) {
    if (model === "gaus") {
      var z = (x - p[1]) / p[2];
      return Math.exp(-0.5 * z * z);
    }
    if (model === "dgaus") {
      var f = p[2], z1 = (x - p[1]) / p[3], z2 = (x - p[1]) / p[4];
      return (1 - f) * Math.exp(-0.5 * z1 * z1) + f * Math.exp(-0.5 * z2 * z2);
    }
    if (model === "cb") {
      var mu = p[1], s = p[2], a = p[3], n = p[4];
      var zc = (x - mu) / s;
      if (zc > -a) return Math.exp(-0.5 * zc * zc);
      var t = n / a - a - zc;
      if (!(t > 0)) return 0;
      return Math.exp(-0.5 * a * a) * Math.pow(n / a, n) / Math.pow(t, n);
    }
    return 0;
  }

  function modelCounts(model, p, x) {
    var A = p[0];
    return A * shapeEval(model, p, x);
  }

  var PARAM_NAMES = {
    gaus: ["A", "mu", "sigma"],
    dgaus: ["A", "mu", "f", "s1", "s2"],
    cb: ["A", "mu", "sigma", "alpha", "n"]
  };

  function defaultBounds(model, range) {
    var span = range[1] - range[0];
    if (model === "gaus") {
      return [[0, 1e12], [range[0] - span, range[1] + span], [span * 1e-5, span * 2]];
    }
    if (model === "dgaus") {
      return [[0, 1e12], [range[0] - span, range[1] + span], [0.001, 0.999],
              [span * 1e-5, span], [span * 1e-5, span * 2]];
    }
    return [[0, 1e12], [range[0] - span, range[1] + span], [span * 1e-5, span],
            [0.05, 12], [0.3, 40]];
  }

  /* ------------------------------------------------------------------ */
  /* Nelder-Mead                                                         */
  /* ------------------------------------------------------------------ */
  function nelderMead(fn, x0, maxIter, tol) {
    var n = x0.length;
    maxIter = maxIter || 800;
    tol = tol || 1e-10;
    var pts = [x0.slice()], i, j;
    for (i = 0; i < n; i++) {
      var p = x0.slice();
      var d = Math.abs(p[i]) > 1e-8 ? p[i] * 0.1 : 0.05;
      p[i] += d;
      pts.push(p);
    }
    var vals = pts.map(fn);
    for (var it = 0; it < maxIter; it++) {
      var order = vals.map(function (v, k) { return k; })
        .sort(function (a, b) { return vals[a] - vals[b]; });
      pts = order.map(function (k) { return pts[k]; });
      vals = order.map(function (k) { return vals[k]; });
      if (!isFinite(vals[0])) break;
      if (Math.abs(vals[n] - vals[0]) <= tol * (Math.abs(vals[0]) + 1)) break;
      var cen = new Array(n).fill(0);
      for (i = 0; i < n; i++) for (j = 0; j < n; j++) cen[j] += pts[i][j] / n;
      var xr = cen.map(function (c, k) { return c + (c - pts[n][k]); });
      var fr = fn(xr);
      if (fr < vals[0]) {
        var xe = cen.map(function (c, k) { return c + 2 * (c - pts[n][k]); });
        var fe = fn(xe);
        if (fe < fr) { pts[n] = xe; vals[n] = fe; }
        else { pts[n] = xr; vals[n] = fr; }
      } else if (fr < vals[n - 1]) {
        pts[n] = xr; vals[n] = fr;
      } else {
        var xc = cen.map(function (c, k) { return c + 0.5 * (pts[n][k] - c); });
        var fc = fn(xc);
        if (fc < vals[n]) { pts[n] = xc; vals[n] = fc; }
        else {
          for (i = 1; i <= n; i++) {
            for (j = 0; j < n; j++) pts[i][j] = pts[0][j] + 0.5 * (pts[i][j] - pts[0][j]);
            vals[i] = fn(pts[i]);
          }
        }
      }
    }
    var best = 0;
    for (i = 1; i <= n; i++) if (vals[i] < vals[best]) best = i;
    return { x: pts[best], f: vals[best] };
  }

  function penalised(fn, bounds) {
    return function (p) {
      var pen = 0;
      for (var i = 0; i < p.length; i++) {
        if (!bounds[i]) continue;
        var lo = bounds[i][0], hi = bounds[i][1];
        if (p[i] < lo) pen += (lo - p[i]) / (Math.abs(lo) + 1);
        if (p[i] > hi) pen += (p[i] - hi) / (Math.abs(hi) + 1);
      }
      var v = fn(p);
      return isFinite(v) ? v + pen * 1e9 : 1e30;
    };
  }

  /* ------------------------------------------------------------------ */
  /* linear algebra                                                      */
  /* ------------------------------------------------------------------ */
  function invert(m) {
    var n = m.length, i, j;
    var a = [];
    for (i = 0; i < n; i++) {
      a.push(m[i].slice());
      for (j = 0; j < n; j++) a[i].push(i === j ? 1 : 0);
    }
    for (var c = 0; c < n; c++) {
      var piv = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[piv][c])) piv = r;
      if (Math.abs(a[piv][c]) < 1e-14) return null;
      var tmp = a[c]; a[c] = a[piv]; a[piv] = tmp;
      var d = a[c][c];
      for (j = 0; j < 2 * n; j++) a[c][j] /= d;
      for (r = 0; r < n; r++) {
        if (r === c) continue;
        var f = a[r][c];
        if (!f) continue;
        for (j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j];
      }
    }
    var out = [];
    for (i = 0; i < n; i++) out.push(a[i].slice(n));
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* binned Poisson fit                                                  */
  /* ------------------------------------------------------------------ */
  function fitHist(hist, opts) {
    var model = opts.model, range = opts.range;
    var inits = opts.inits || [];
    if (!hist || !hist.bins || !inits.length) return null;
    var bw = binWidth(hist), offset = hist.offset || 0;
    var xs = [], ns = [], i;
    for (i = 0; i < hist.bins.length; i++) {
      var x = hist.xmin + (i + offset + 0.5) * bw;
      if (x < range[0] || x > range[1]) continue;
      xs.push(x); ns.push(hist.bins[i]);
    }
    if (xs.length < 8) return null;
    var bounds = opts.bounds || defaultBounds(model, range);
    var npar = PARAM_NAMES[model].length;

    function nll(p) {
      if (p[0] <= 0) return 1e30;
      var s = 0;
      for (var k = 0; k < xs.length; k++) {
        var mu = p[0] * shapeEval(model, p, xs[k]);
        if (!(mu > 0) || !isFinite(mu)) return 1e30;
        var n = ns[k];
        s += mu - n;
        if (n > 0) s += n * Math.log(n / mu);
      }
      return s;
    }

    var wrapped = penalised(nll, bounds), best = null;
    for (i = 0; i < inits.length; i++) {
      var res = nelderMead(wrapped, inits[i], opts.maxIter || 900, 1e-11);
      if (!best || res.f < best.f) best = res;
    }
    if (!best || !isFinite(best.f) || best.f > 1e29) return null;
    var p = best.x.map(function (v, k) {
      var b = bounds[k];
      return Math.min(Math.max(v, b[0]), b[1]);
    });

    /* expected Fisher information -> covariance */
    var I = [];
    for (i = 0; i < npar; i++) I.push(new Array(npar).fill(0));
    var grad = new Array(npar);
    for (var k2 = 0; k2 < xs.length; k2++) {
      var mu0 = p[0] * shapeEval(model, p, xs[k2]);
      if (!(mu0 > 1e-9)) continue;
      for (i = 0; i < npar; i++) {
        var h = Math.max(Math.abs(p[i]) * 1e-4, 1e-4);
        var pp = p.slice(), pm = p.slice();
        pp[i] += h; pm[i] -= h;
        var mup = pp[0] * shapeEval(model, pp, xs[k2]);
        var mum = pm[0] * shapeEval(model, pm, xs[k2]);
        grad[i] = (mup - mum) / (2 * h);
      }
      for (i = 0; i < npar; i++)
        for (var j2 = 0; j2 < npar; j2++) I[i][j2] += grad[i] * grad[j2] / mu0;
    }
    var cov = invert(I);
    var errors = new Array(npar).fill(NaN);
    if (cov) {
      for (i = 0; i < npar; i++) if (cov[i][i] > 0) errors[i] = Math.sqrt(cov[i][i]);
    }

    var chi2 = 0, used = 0;
    for (i = 0; i < xs.length; i++) {
      var m = p[0] * shapeEval(model, p, xs[i]);
      if (m > 0.5) { chi2 += (ns[i] - m) * (ns[i] - m) / m; used++; }
    }
    var ndf = Math.max(used - npar, 1);
    return {
      model: model,
      params: p,
      errors: errors,
      cov: cov,
      nll: best.f,
      chi2: chi2,
      ndf: ndf,
      red: chi2 / ndf,
      ok: true,
      range: range.slice(),
      nbinsUsed: xs.length,
      names: PARAM_NAMES[model].slice(),
      counts: function (x) { return modelCounts(model, p, x); }
    };
  }

  function covSub(fit, idx) {
    if (!fit || !fit.cov) return null;
    return idx.map(function (i) { return idx.map(function (j) { return fit.cov[i][j]; }); });
  }

  /** variance of a scalar function given its gradient and parameter covariance */
  function propVar(fit, indices, grads) {
    var C = covSub(fit, indices);
    if (!C) return NaN;
    var v = 0;
    for (var i = 0; i < grads.length; i++)
      for (var j = 0; j < grads.length; j++) v += grads[i] * grads[j] * C[i][j];
    return v > 0 ? Math.sqrt(v) : NaN;
  }

  /* ------------------------------------------------------------------ */
  /* region definitions copied from check_pdf.cpp                        */
  /* ------------------------------------------------------------------ */
  function momentumWindow(run) {
    if (run <= 85383) return { xmin: 0.885, xmax: 0.96, fitMin: 0.925, fitMax: 0.95, peak: 0.94 };
    if (run <= 90616) return { xmin: 1.75, xmax: 1.9, fitMin: 1.79, fitMax: 1.88, peak: 1.843 };
    return { xmin: 2.22, xmax: 2.44, fitMin: 2.26, fitMax: 2.4, peak: 2.35 };
  }

  function pcmsHardBand(run) {
    if (run >= 47467 && run <= 47493) return [11, 14];
    if (run >= 47494 && run <= 47505) return [11.5, 15];
    if (run >= 47543 && run <= 51498) return [14, 17];
    if (run >= 51499 && run <= 56768) return [10, 14];
    if (run >= 56769 && run <= 59162) return [7, 14];
    if (run >= 59163 && run <= 59896) return [13, 16];
    if (run <= 66224) return [15, 21];
    if (run <= 81810) return [10, 15];
    if (run <= 100000) return [3, 8];
    return [4, 14];
  }

  /* ------------------------------------------------------------------ */
  /* quantity registry — defaults match oldcal_check/Parameter.txt        */
  /* ------------------------------------------------------------------ */
  var QUANTITIES = [
    { id: "reso",      label: "空间分辨率",        unit: "µm",    digits: 1, enabled: true,  page: 1, code: "reso" },
    { id: "rms",       label: "拟合 RMS",          unit: "µm",    digits: 1, enabled: false, page: 1, code: "rms" },
    { id: "pcms",      label: "σP",                unit: "MeV/c", digits: 2, enabled: true,  page: 2, code: "pcms" },
    { id: "pmean",     label: "P 均值",            unit: "GeV/c", digits: 4, enabled: true,  page: 3, code: "pmean" },
    { id: "ppos",      label: "e⁺ 动量",           unit: "GeV/c", digits: 4, enabled: false, page: 4, code: "ppos" },
    { id: "pneg",      label: "e⁻ 动量",           unit: "GeV/c", digits: 4, enabled: false, page: 4, code: "pneg" },
    { id: "plab",      label: "p_lab",             unit: "GeV/c", digits: 4, enabled: false, page: 2, code: "plab" },
    { id: "effRec",    label: "重建效率",          unit: "",      digits: 4, enabled: true,  page: 5, code: "effRec" },
    { id: "bbeffRec",  label: "MDC 重建效率",      unit: "",      digits: 4, enabled: true,  page: 5, code: "bbeffRec" },
    { id: "effCal",    label: "刻度效率",          unit: "",      digits: 4, enabled: false, page: 5, code: "effCal" },
    { id: "effDet1",   label: "击中效率 · 内层",   unit: "",      digits: 4, enabled: false, page: 6, code: "effDet1" },
    { id: "effDet2",   label: "击中效率 · 步长层", unit: "",      digits: 4, enabled: true,  page: 6, code: "effDet2" },
    { id: "effDet3",   label: "击中效率 · 外层",   unit: "",      digits: 4, enabled: true,  page: 6, code: "effDet3" },
    { id: "noiseRatio",label: "噪声比",            unit: "",      digits: 5, enabled: false, page: 6, code: "noiseRatio" },
    { id: "z0",        label: "z0",                unit: "mm",    digits: 3, enabled: true,  page: 7, code: "z0" },
    { id: "z0sig",     label: "σ(z0)",             unit: "mm",    digits: 3, enabled: false, page: 7, code: "z0sig" },
    /* noise_check family: occupancies from the raw-nhit histograms */
    { id: "occStp",    label: "噪声占有率 · step",      unit: "", digits: 6, enabled: true, family: "noise", page: 1, code: "occStp" },
    { id: "occOut",    label: "噪声占有率 · outer",     unit: "", digits: 6, enabled: true, family: "noise", page: 1, code: "occOut" },
    { id: "occStp_T",  label: "噪声占有率 · step (T)",  unit: "", digits: 6, enabled: true, family: "noise", page: 2, code: "occStp_T" },
    { id: "occOut_T",  label: "噪声占有率 · outer (T)", unit: "", digits: 6, enabled: true, family: "noise", page: 2, code: "occOut_T" }
  ];
  QUANTITIES.forEach(function (q) { if (!q.family) q.family = "calib"; });

  function defaultConfig() {
    var enabled = {};
    QUANTITIES.forEach(function (q) { enabled[q.id] = q.enabled; });
    return { m: 200, n: 1.0, minRuns: 5, minRelBand: 0.01, enabled: enabled, t0: Date.now() };
  }

  function fmt(v, digits, unit) {
    if (v === null || v === undefined || !isFinite(v)) return "—";
    var s = Number(v).toFixed(digits);
    return unit ? s + " " + unit : s;
  }

  /* ------------------------------------------------------------------ */
  /* per-run analysis                                                    */
  /* ------------------------------------------------------------------ */
  function analyzeRun(runData) {
    var run = runData.run;
    var H = function (name) { return (runData.histograms || {})[name] || null; };
    var out = {
      run: run, values: {}, errors: {}, fits: {}, flags: [], notes: [],
      nTes: 0, source: runData.source || "", reference: runData.reference || null,
      histograms: runData.histograms || {}
    };
    function put(id, v, e) {
      if (v === null || v === undefined || !isFinite(v)) return;
      out.values[id] = v;
      if (e !== undefined && isFinite(e)) out.errors[id] = e;
    }
    function warn(text, code) { out.flags.push({ level: "warn", text: text, code: code || "" }); }
    function bad(text, code) { out.flags.push({ level: "bad", text: text, code: code || "" }); }

    /* ---- TES multiplicity gate (check_pdf.cpp: nTes < 200 -> skip) ---- */
    var tes = H("TesAll");
    out.nTes = histEntries(tes);
    if (!tes) warn("缺少 TesAll 直方图，无法核对 TES 事例数", "tes");
    else if (out.nTes < 200) bad("TES 事例数 " + out.nTes + " < 200，原始检查在该 run 直接跳过", "tes");

    /* ---- 1. spatial resolution: HResAllAve, double Gaussian ---- */
    var hr = H("HResAllAve");
    if (!hr || !hr.bins) {
      warn("缺少 HResAllAve，无法做分辨率检查", "reso");
    } else {
      var st = histStats(hr, -1, 1);
      var peak = maxBinIn(hr, -0.9, 0.9);
      var fitR = fitHist(hr, {
        model: "dgaus", range: [-0.85, 0.85],
        inits: [
          [peak, 0, 0.30, 0.055, 0.13],
          [peak, 0, 0.55, 0.04, 0.10],
          [peak, 0, 0.18, 0.07, 0.20]
        ]
      });
      if (!fitR) {
        warn("HResAllAve 双高斯拟合未收敛", "reso");
      } else {
        var f = fitR.params[2], s1 = fitR.params[3], s2 = fitR.params[4];
        var sig = Math.sqrt((1 - f) * s1 * s1 + f * s2 * s2);
        var reso = sig * 1000;
        var grad = [
          (s2 * s2 - s1 * s1) / (2 * sig),
          (1 - f) * s1 / sig,
          f * s2 / sig
        ];
        var err = propVar(fitR, [2, 3, 4], grad) * 1000;
        out.fits.reso = fitR;
        put("reso", reso, err);
        if (st.sum > 0) put("rms", st.rms * 1000);
        if (fitR.red > 6) warn("分辨率拟合 χ²/ndf = " + fitR.red.toFixed(2) + "，尾部较重", "reso-fit");
      }
    }

    /* ---- 2. momentum: HPCMS / HP_Pos_cms / HP_Neg_cms / HP ---- */
    var w = momentumWindow(run);
    var mom = [
      ["HPCMS", "pmean", "pcms", true],
      ["HP_Pos_cms", "ppos", null, false],
      ["HP_Neg_cms", "pneg", null, false],
      ["HP", "plab", null, false]
    ];
    mom.forEach(function (spec) {
      var h = H(spec[0]);
      if (!h || !h.bins) return;
      var pk = maxBinIn(h, w.fitMin, w.fitMax);
      var fitM = fitHist(h, {
        model: "cb", range: [w.fitMin, w.fitMax],
        inits: [
          [pk, w.peak, 0.006, 1.2, 1.6],
          [pk, w.peak, 0.010, 2.0, 2.5]
        ]
      });
      if (!fitM) {
        warn(spec[0] + " 拟合未收敛", spec[1] + "-fit");
        return;
      }
      out.fits[spec[1]] = fitM;
      put(spec[1], fitM.params[1], fitM.errors[1]);
      if (spec[2]) put(spec[2], fitM.params[2] * 1000, fitM.errors[2] * 1000);
      if (fitM.red > 6) warn(spec[0] + " 拟合 χ²/ndf = " + fitM.red.toFixed(2), spec[1] + "-fit");
    });

    /* ---- 3. efficiencies ---- */
    var ht = H("HNtrack");
    var ntrack = histEntries(ht);
    if (ht && ht.bins && ntrack > 0) {
      var b3 = bin1(ht, 3);                     /* GetBinContent(3) -> exactly 2 tracks */
      var eff = b3 / ntrack;
      put("effRec", eff, Math.sqrt(Math.max(eff * (1 - eff), 0) / ntrack));
    } else {
      warn("缺少 HNtrack，无法计算重建效率", "effRec");
    }

    var hbb = H("BbTrkFlg");
    if (hbb && hbb.bins && out.nTes > 0) {
      var mx = 0;
      for (var ib = 0; ib < hbb.bins.length; ib++) mx = Math.max(mx, hbb.bins[ib]);
      var bb = mx / out.nTes;
      put("bbeffRec", bb, Math.sqrt(Math.max(bb * (1 - bb), 0) / Math.max(out.nTes, 1)));
    } else if (!hbb) {
      warn("缺少 BbTrkFlg，无法计算 MDC 重建效率", "bbeffRec");
    }

    var hcal = H("HNhitsCal");
    if (hcal && ntrack > 0) {
      var ncal = histEntries(hcal);
      var ec = 0.5 * ncal / ntrack;
      put("effCal", ec, Math.sqrt(Math.max(ec * (1 - ec), 0) / ntrack));
    }

    /* ---- 4. hit efficiency markers (bins 6797/6798/6799) ---- */
    var hall = H("hitEffAll"), hrec = H("hitEffRec");
    if (hall && hrec) {
      [["effDet1", 6797], ["effDet2", 6798], ["effDet3", 6799]].forEach(function (m) {
        var a = bin1(hall, m[1]), r = bin1(hrec, m[1]);
        if (a > 0) {
          var e = r / a;
          put(m[0], e, Math.sqrt(Math.max(e * (1 - e), 0) / a));
        }
      });
    } else {
      warn("缺少 hitEffAll / hitEffRec，无法计算击中效率", "effDet");
    }

    /* ---- 5. noise ratio: nRawHit, sum of bins with centre > 1000 ---- */
    var hn = H("nRawHit");
    if (hn && hn.bins) {
      var tot = histEntries(hn), tail = 0, bwN = binWidth(hn);
      for (var inx = 0; inx < hn.bins.length; inx++) {
        var cxn = hn.xmin + (inx + (hn.offset || 0) + 0.5) * bwN;
        if (cxn > 1000) tail += hn.bins[inx];
      }
      if (tot > 0) put("noiseRatio", tail / tot, Math.sqrt(Math.max(tail / tot * (1 - tail / tot), 0) / tot));
    }

    /* ---- 6. z0: dz, Gaussian ---- */
    var hz = H("dz");
    if (hz && hz.bins && histEntries(hz) > 100) {
      var zs = histStats(hz, -150, 150);
      if (isFinite(zs.mean)) {
        var lo = zs.mean - 4 * zs.rms, hi = zs.mean + 4 * zs.rms;
        var pkz = maxBinIn(hz, lo, hi);
        var fitZ = fitHist(hz, {
          model: "gaus", range: [lo, hi],
          inits: [[pkz, zs.mean, Math.max(zs.rms, 0.01)], [pkz, zs.mean, Math.max(zs.rms * 1.5, 0.01)]]
        });
        if (fitZ) {
          out.fits.z0 = fitZ;
          put("z0", fitZ.params[1], fitZ.errors[1]);
          put("z0sig", Math.abs(fitZ.params[2]), fitZ.errors[2]);
        }
      }
    } else if (!hz) {
      warn("缺少 dz，无法计算 z0", "z0");
    }

    /* ---- 7. noise occupancies (noise_check / plot_pdf.cpp) ------------- */
    var nWireStp = 1288, nWireOut = 5024;
    var noiseSeen = 0;
    function occupancy(name, wires, pedestal) {
      var h = H(name);
      if (!h || !h.bins) return null;
      var st = histStats(h);
      if (!(st.sum > 0)) return null;
      var occ = (st.mean - pedestal) / wires;
      var err = (st.rms / Math.sqrt(st.sum)) / wires;
      return { mean: st.mean, occ: occ, err: err, entries: histEntries(h) };
    }
    var occDefs = [
      ["occStp", "nhitRawStp", nWireStp, 24],
      ["occOut", "nhitRawOut", nWireOut, 46],
      ["occStp_T", "nhitRawStpTch", nWireStp, 24],
      ["occOut_T", "nhitRawOutTch", nWireOut, 46]
    ];
    var noiseEvents = 0;
    occDefs.forEach(function (d) {
      var r = occupancy(d[1], d[2], d[3]);
      if (!r) return;
      noiseSeen++;
      noiseEvents = Math.max(noiseEvents, r.entries);
      put(d[0], r.occ, r.err);
    });
    if (noiseSeen === 0) {
      warn("缺少 noise_check 直方图（nhitRawStp / nhitRawOut 等），噪声判据无法计算", "noise");
    } else if (noiseEvents > 0 && noiseEvents < 50) {
      warn("噪声直方图只有 " + noiseEvents + " 个事例，按 noise_check 会被跳过", "noise-stat");
    }

    /* ---- hard thresholds (check_pdf.cpp) ---- */
    var band = pcmsHardBand(run);
    out.pcmsBand = band;
    if (isFinite(out.values.rms)) {
      if (out.values.rms < 110 || out.values.rms > 140) {
        bad("拟合 RMS = " + out.values.rms.toFixed(1) + " µm，超出 [110, 140] µm", "rms");
      }
    }
    if (isFinite(out.values.pcms)) {
      if (out.values.pcms < band[0] || out.values.pcms > band[1]) {
        bad("σP = " + out.values.pcms.toFixed(2) + " MeV/c，超出硬阈值 [" + band[0] + ", " + band[1] + "]", "pcms");
      }
    }
    return out;
  }

  function maxBinIn(h, lo, hi) {
    var mx = 0, bw = binWidth(h);
    for (var i = 0; i < h.bins.length; i++) {
      var x = h.xmin + (i + (h.offset || 0) + 0.5) * bw;
      if (x < lo || x > hi) continue;
      if (h.bins[i] > mx) mx = h.bins[i];
    }
    return mx || 1;
  }

  /* ------------------------------------------------------------------ */
  /* statistical bands: mean +/- n sigma of the previous m runs          */
  /* ------------------------------------------------------------------ */
  function evaluate(analysisList, dataset, config) {
    var byRun = {};
    analysisList.forEach(function (a) { byRun[a.run] = a; });
    var runs = analysisList.map(function (a) { return a.run; }).sort(function (a, b) { return a - b; });
    var bands = {};   /* bands[quantity][run] = {...} */
    QUANTITIES.forEach(function (q) {
      if (!config.enabled[q.id]) return;
      var series = [];
      runs.forEach(function (r) {
        var v = byRun[r].values[q.id];
        if (isFinite(v)) series.push({ run: r, value: v });
      });
      var table = {};
      for (var i = 0; i < series.length; i++) {
        var cur = series[i];
        var hist = series.slice(Math.max(0, i - config.m), i).map(function (s) { return s.value; });
        if (hist.length < config.minRuns) {
          table[cur.run] = { status: "insufficient", n: hist.length, m: config.m, k: config.n,
                             value: cur.value };
          continue;
        }
        var mean = 0, j;
        for (j = 0; j < hist.length; j++) mean += hist[j];
        mean /= hist.length;
        var varSum = 0;
        for (j = 0; j < hist.length; j++) varSum += (hist[j] - mean) * (hist[j] - mean);
        var sigma = Math.sqrt(varSum / Math.max(hist.length - 1, 1));
        /* min_rel_band widens the band; use the effective sigma for the band
           and for the deviation so "inside the band" always means |dev| < n. */
        var floorSigma = config.n > 0 ? (Math.abs(mean) * config.minRelBand) / config.n : 0;
        var sigmaEff = Math.max(sigma, floorSigma);
        var low = mean - config.n * sigmaEff, high = mean + config.n * sigmaEff;
        var out = cur.value < low || cur.value > high;
        table[cur.run] = {
          status: out ? "out" : "in", n: hist.length, m: config.m, k: config.n,
          mean: mean, sigma: sigmaEff, sigmaRaw: sigma, low: low, high: high, value: cur.value,
          dev: sigmaEff > 0 ? (cur.value - mean) / sigmaEff : 0
        };
      }
      bands[q.id] = table;
    });
    return { bands: bands, byRun: byRun, runs: runs };
  }

  /* ------------------------------------------------------------------ */
  /* verdicts + human-readable advice                                    */
  /* ------------------------------------------------------------------ */
  function judgeRun(run, analysis, evalResult, config) {
    var bad = analysis.flags.filter(function (f) { return f.level === "bad"; });
    var warn = analysis.flags.filter(function (f) { return f.level === "warn"; });
    var outs = [], insufficient = [];
    QUANTITIES.forEach(function (q) {
      if (!config.enabled[q.id]) return;
      var b = evalResult.bands[q.id] && evalResult.bands[q.id][run];
      if (!b) return;
      if (b.status === "out") outs.push({ q: q, b: b });
      if (b.status === "insufficient") insufficient.push({ q: q, b: b });
    });
    var status = bad.length || outs.length ? "bad" : (warn.length ? "warn" : "ok");
    return { status: status, bad: bad, warn: warn, outs: outs, insufficient: insufficient };
  }

  function quantityAdvice(q, analysis, band) {
    var v = analysis.values[q.id];
    if (!isFinite(v)) return null;
    var s = q.label + " = " + fmt(v, q.digits, q.unit);
    if (!band || band.status === "insufficient") {
      return s + "；历史样本仅 " + (band ? band.n : 0) + " 个（需 ≥ " + (band ? band.m : 5) + "，跳过统计判异）";
    }
    var d = band.dev;
    var dir = d > 0 ? "高" : "低";
    if (band.status === "out") {
      return s + "，落在历史带 [" + fmt(band.low, q.digits || 3) + ", " + fmt(band.high, q.digits || 3) +
             "] 之外（" + (d >= 0 ? "+" : "") + d.toFixed(2) + "σ，" + dir + "于 " +
             band.n + " 个 run 的均值）";
    }
    return s + "，在历史带内（" + (d >= 0 ? "+" : "") + d.toFixed(2) + "σ）";
  }

  function buildAdvice(run, analysis, evalResult, judgment, config) {
    var lines = [];
    if (judgment.bad.length) {
      judgment.bad.forEach(function (f) { lines.push("硬阈值：" + f.text); });
    }
    judgment.outs.forEach(function (o) {
      lines.push("统计判异：" + quantityAdvice(o.q, analysis, o.b));
    });
    if (!lines.length) {
      var shown = 0;
      QUANTITIES.forEach(function (q) {
        if (!config.enabled[q.id] || shown >= 3) return;
        var b = evalResult.bands[q.id] && evalResult.bands[q.id][run];
        if (!b || b.status !== "in") return;
        lines.push(quantityAdvice(q, analysis, b));
        shown++;
      });
    }
    var verdict;
    if (judgment.status === "bad") {
      verdict = "不建议直接接受。先核对上面的越界项，确认是统计涨落、数据量不足，还是刻度/噪声真的漂了；必要时重跑该 run 再看。";
    } else if (judgment.status === "warn") {
      verdict = "硬阈值通过，但存在告警项（拟合质量 / 缺失直方图），建议人工复核后再接受。";
    } else if (judgment.insufficient.length) {
      verdict = "硬阈值全部通过；历史样本不足以做 " + config.n + "σ 统计判异，若需要趋势判断，请把更早的 run 一起转换进来。";
    } else {
      verdict = "统计带与硬阈值都没有触发，可以认为该 run 没有明显问题。";
    }
    return { lines: lines, verdict: verdict };
  }

  /* ------------------------------------------------------------------ */
  /* dataset helpers                                                     */
  /* ------------------------------------------------------------------ */
  function sortRuns(dataset) {
    dataset.runs = (dataset.runs || []).slice().sort(function (a, b) { return a - b; });
    if (!dataset.checkRuns || !dataset.checkRuns.length) dataset.checkRuns = dataset.runs.slice();
    dataset.checkRuns = dataset.checkRuns.slice().sort(function (a, b) { return a - b; });
    return dataset;
  }

  function analyzeDataset(dataset, config) {
    var t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    var list = dataset.runs.map(function (r) { return analyzeRun(dataset.byRun[r]); });
    var ev = evaluate(list, dataset, config);
    var results = {};
    list.forEach(function (a) {
      var j = judgeRun(a.run, a, ev, config);
      results[a.run] = {
        analysis: a, judgment: j,
        advice: buildAdvice(a.run, a, ev, j, config)
      };
    });
    var t1 = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    return {
      list: list, eval: ev, results: results, config: config,
      elapsedMs: t1 - t0,
      summary: summarize(dataset, results, ev, config)
    };
  }

  function summarize(dataset, results, ev, config) {
    var counts = { ok: 0, warn: 0, bad: 0 };
    dataset.checkRuns.forEach(function (r) {
      var s = results[r] ? results[r].judgment.status : "warn";
      counts[s] = (counts[s] || 0) + 1;
    });
    var anomalies = [];
    dataset.checkRuns.forEach(function (r) {
      var res = results[r];
      if (!res) return;
      res.judgment.outs.forEach(function (o) {
        anomalies.push({ run: r, q: o.q, band: o.b });
      });
    });
    var insufficient = 0;
    dataset.checkRuns.forEach(function (r) {
      if (results[r]) insufficient += results[r].judgment.insufficient.length;
    });
    return { counts: counts, anomalies: anomalies, insufficient: insufficient };
  }

  /* trend series for a quantity across all runs */
  function trendSeries(evalResult, qid) {
    var out = [];
    evalResult.runs.forEach(function (r) {
      var a = evalResult.byRun[r];
      var v = a.values[qid];
      if (!isFinite(v)) return;
      var b = evalResult.bands[qid] && evalResult.bands[qid][r];
      out.push({
        run: r, value: v, err: a.errors[qid],
        low: b && b.status !== "insufficient" ? b.low : null,
        high: b && b.status !== "insufficient" ? b.high : null,
        status: b ? b.status : "na"
      });
    });
    return out;
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    QUANTITIES: QUANTITIES,
    defaultConfig: defaultConfig,
    mulberry32: mulberry32,
    gaussRandom: gaussRandom,
    poisson: poisson,
    binWidth: binWidth,
    binCenter: binCenter,
    bin1: bin1,
    histEntries: histEntries,
    histStats: histStats,
    shapeEval: shapeEval,
    fitHist: fitHist,
    momentumWindow: momentumWindow,
    pcmsHardBand: pcmsHardBand,
    analyzeRun: analyzeRun,
    analyzeDataset: analyzeDataset,
    evaluate: evaluate,
    judgeRun: judgeRun,
    trendSeries: trendSeries,
    sortRuns: sortRuns,
    fmt: fmt
  };
});

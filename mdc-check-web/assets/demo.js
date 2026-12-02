/* =========================================================================
 * MDC CHECK DESK — demo.js
 * Synthetic but ROOT-shaped MdcPerfData histograms for run 94xxx.
 * Deterministic: the same run always produces the same histograms.
 *
 * Used when the page runs without any data files ("内置演示数据").
 * Run 94208 is deliberately contaminated so both the hard threshold and the
 * statistical band can be seen working; every other run is healthy.
 * ========================================================================= */
(function (global, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./core.js"));
  else global.MDCDemo = factory(global.MDCCore);
})(typeof globalThis !== "undefined" ? globalThis : this, function (CORE) {
  "use strict";

  var ANOMALY_RUN = 94208;

  /* 5-point Gauss-Legendre: integrate the shape over each bin, so a narrow
     peak sampled on a coarse grid keeps its true mean and width. */
  var GL_X = [-0.9061798459, -0.5384693101, 0, 0.5384693101, 0.9061798459];
  var GL_W = [0.2369268851, 0.4786286705, 0.5688888889, 0.4786286705, 0.2369268851];

  function makeHist(name, nbins, xmin, xmax, entries, bins, extra) {
    var h = {
      name: name, nbins: nbins, xmin: xmin, xmax: xmax,
      entries: entries, bins: bins
    };
    if (extra) for (var k in extra) h[k] = extra[k];
    return h;
  }

  /** histogram expectation of a shape, total counts = N (Poisson fluctuated) */
  function fillShape(rng, nbins, xmin, xmax, shapeFn, total, opts) {
    var bw = (xmax - xmin) / nbins;
    var shape = new Array(nbins), sum = 0, i, k;
    for (i = 0; i < nbins; i++) {
      var mid = xmin + (i + 0.5) * bw, acc = 0;
      for (k = 0; k < GL_X.length; k++) {
        acc += GL_W[k] * shapeFn(mid + 0.5 * bw * GL_X[k]);
      }
      shape[i] = Math.max(acc, 0);
      sum += shape[i];
    }
    var bins = new Array(nbins);
    if (!(sum > 0)) { for (i = 0; i < nbins; i++) bins[i] = 0; return bins; }
    var scale = total / sum;
    var bg = (opts && opts.background) || 0;
    for (i = 0; i < nbins; i++) {
      bins[i] = CORE.poisson(rng, shape[i] * scale + bg);
    }
    return bins;
  }

  function cbShape(mu, sigma, alpha, n) {
    return function (x) {
      return CORE.shapeEval("cb", [1, mu, sigma, alpha, n], x);
    };
  }

  function buildRun(run) {
    var rng = CORE.mulberry32(run * 2654435761 + 17);
    var t = (run - 94160) / 100;
    var anomaly = (run === ANOMALY_RUN);

    var drift = {
      reso: 1 + 0.0035 * Math.sin(t * 5.1) + 0.0015 * Math.sin(t * 23.0),
      pcms: 1 + 0.0040 * Math.sin(t * 3.7 + 1.1),
      pmean: 0.00035 * Math.sin(t * 4.3 + 0.4),
      eff: 0.0012 * Math.sin(t * 6.1 + 2.0),
      z0: 0.12 * Math.sin(t * 2.3 + 0.8),
      noise: 1 + 0.004 * Math.sin(t * 2.1) + 0.0015 * Math.sin(t * 9.3)
    };
    if (anomaly) {
      drift.reso *= 1.02;
      drift.pcms *= 1.22;      /* 7.3 MeV/c: still inside the hard [3,8] window */
      drift.pmean += 0.0006;
      drift.eff -= 0.012;
      drift.z0 += 2.4;
      drift.noise *= 1.8;
    }

    var nTes = 470000 + Math.round(900 * Math.sin(t * 2.0)) + (anomaly ? -30000 : 0);
    var nTrack = 16000 + Math.round(240 * Math.cos(t * 1.4));
    var hists = {};

    /* ---- spatial resolution: double Gaussian + (anomaly only) wide tail --
       Each Gaussian is normalised by its sigma, so f2/f3 are the real
       probability weights and the RMS is predictable. */
    var s1 = 0.075, s2 = 0.210, f2 = 0.28, s3 = 0.45, f3 = anomaly ? 0.055 : 0;
    var resTotal = 26000;
    hists.HResAllAve = makeHist("HResAllAve", 200, -1, 1, resTotal,
      fillShape(rng, 200, -1, 1, function (x) {
        var g1 = Math.exp(-0.5 * (x / s1) * (x / s1)) / s1;
        var g2 = Math.exp(-0.5 * (x / s2) * (x / s2)) / s2;
        var g3 = Math.exp(-0.5 * (x / s3) * (x / s3)) / s3;
        return (1 - f2 - f3) * g1 + f2 * g2 + f3 * g3;
      }, resTotal, { background: 0.4 }));

    /* ---- momentum distributions ---------------------------------------- */
    var w = CORE.momentumWindow(run);
    var peak = w.peak + drift.pmean;
    var sig = 0.0060 * drift.pcms;
    var nMom = 16000;
    function momHist(name, mu, sigma) {
      return makeHist(name, 2400, 0, 3, nMom,
        fillShape(rng, 2400, 0, 3, cbShape(mu, sigma, 1.4, 2.2), nMom));
    }
    hists.HPCMS = momHist("HPCMS", peak, sig);
    hists.HP_Pos_cms = momHist("HP_Pos_cms", peak + 0.0008, sig * 1.01);
    hists.HP_Neg_cms = momHist("HP_Neg_cms", peak - 0.0007, sig * 0.99);
    hists.HP = momHist("HP", peak + 0.0012, sig * 1.03);

    /* ---- tracking / efficiency ----------------------------------------- */
    var ntrkBins = new Array(10).fill(0);
    var frac2 = 0.710 * (1 + drift.eff);
    ntrkBins[2] = Math.round(nTrack * Math.min(frac2, 0.97));
    var rest = nTrack - ntrkBins[2];
    ntrkBins[1] = Math.round(rest * 0.55);
    ntrkBins[3] = Math.round(rest * 0.35);
    ntrkBins[4] = rest - ntrkBins[1] - ntrkBins[3];
    hists.HNtrack = makeHist("HNtrack", 10, -0.5, 9.5, nTrack, ntrkBins);

    var bbbins = new Array(100).fill(0);
    bbbins[0] = Math.round(nTes * 0.905 * (1 + drift.eff * 2));
    hists.BbTrkFlg = makeHist("BbTrkFlg", 100, 0, 6, bbbins[0], bbbins);

    var ncal = Math.round(nTrack * 39.2 * (1 + drift.eff));
    hists.HNhitsCal = makeHist("HNhitsCal", 100, -0.5, 99.5, ncal,
      fillShape(rng, 100, -0.5, 99.5, function (x) {
        return Math.exp(-0.5 * Math.pow((x - 39) / 4.5, 2));
      }, ncal));

    /* ---- hit efficiency: per-wire counts + three ROOT marker bins ------ */
    var nWire = 6800;
    var hall = new Array(nWire).fill(0), hrec = new Array(nWire).fill(0);
    var i;
    for (i = 0; i < 6796; i++) {
      hall[i] = Math.max(0, Math.round(2400 + 160 * Math.sin(i / 37) + 20 * Math.sin(i / 3)));
      hrec[i] = Math.round(hall[i] * (0.972 + 0.004 * Math.sin(i / 11)));
    }
    var markers = [
      [6796, 4800000, 0.9705],
      [6797, 5100000, 0.9715],
      [6798, 3900000, 0.9730]
    ];
    var effJitter = anomaly ? -0.006 : 0.0004 * Math.sin(t * 9);
    markers.forEach(function (m) {
      hall[m[0]] = m[1];
      hrec[m[0]] = Math.round(m[1] * (m[2] + effJitter + (rng() - 0.5) * 0.0006));
    });
    hists.hitEffAll = makeHist("hitEffAll", nWire, -0.5, 6799.5, 0, hall);
    hists.hitEffRec = makeHist("hitEffRec", nWire, -0.5, 6799.5, 0, hrec);

    /* ---- raw nhit: bulk + noisy tail ----------------------------------- */
    var nEvt = 900 + Math.round(30 * Math.sin(t * 3));
    var raw = new Array(6797).fill(0), e;
    var noisy = anomaly ? 0.016 : 0.006;
    for (e = 0; e < nEvt; e++) {
      var nh;
      if (rng() < noisy * drift.noise) nh = 1000 + Math.floor(rng() * 2200);
      else nh = Math.max(0, Math.round(CORE.gaussRandom(rng, 122, 11)));
      if (nh > 6796) nh = 6796;
      raw[nh] += 1;
    }
    hists.nRawHit = makeHist("nRawHit", 6797, -0.5, 6796.5, nEvt, raw);

    /* ---- dz (z0): 2000 bins over -500..500 mm --------------------------- */
    var nZ = 15000;
    var zmu = drift.z0, zsig = 10.2 + 0.3 * Math.sin(t * 1.7);
    hists.dz = makeHist("dz", 2000, -500, 500, nZ,
      fillShape(rng, 2000, -500, 500, function (x) {
        return Math.exp(-0.5 * Math.pow((x - zmu) / zsig, 2)) / zsig;
      }, nZ));

    /* ---- noise occupancies (noise_check family) ------------------------ */
    var occStp = 0.0026 * drift.noise * (anomaly ? 1.45 : 1);
    var occOut = 0.0019 * drift.noise;
    var occStp_T = 0.0032 * drift.noise * (anomaly ? 2.6 : 1);
    var occOut_T = 0.0023 * drift.noise;
    function noiseHist(name, mean, sigma, xmax) {
      return makeHist(name, 200, 0, xmax, 2000,
        fillShape(rng, 200, 0, xmax, function (x) {
          return Math.exp(-0.5 * Math.pow((x - mean) / sigma, 2)) / sigma;
        }, 2000));
    }
    hists.nhitRawStp = noiseHist("nhitRawStp", 24 + occStp * 1288, 3.4, 160);
    hists.nhitRawOut = noiseHist("nhitRawOut", 46 + occOut * 5024, 6.0, 300);
    hists.nhitRawStpTch = noiseHist("nhitRawStpTch", 24 + occStp_T * 1288, 3.8, 200);
    hists.nhitRawOutTch = noiseHist("nhitRawOutTch", 46 + occOut_T * 5024, 6.5, 340);

    /* ---- TES multiplicity: only the entry count is used ---------------- */
    hists.TesAll = makeHist("TesAll", 2000, 0, 2000, nTes, null);

    return {
      run: run,
      source: "demo:hist" + run + ".root",
      generator: "MDCDemo v1 (synthetic)",
      meta: { nevents: nEvt, ntracks: nTrack, anomalous: anomaly, noise: true },
      histograms: hists
    };
  }

  function buildDataset(opts) {
    opts = opts || {};
    var start = opts.start || 94180, end = opts.end || 94208;
    if (end < start) { var t = start; start = end; end = t; }
    var checkStart = opts.checkStart != null ? opts.checkStart : start;
    var checkEnd = opts.checkEnd != null ? opts.checkEnd : end;
    var byRun = {}, runs = [];
    for (var r = start; r <= end; r++) {
      byRun[r] = buildRun(r);
      runs.push(r);
    }
    var checkRuns = [];
    for (r = checkStart; r <= checkEnd; r++) checkRuns.push(r);
    return CORE.sortRuns({
      source: "demo",
      label: "内置演示数据",
      byRun: byRun,
      runs: runs,
      checkRuns: checkRuns
    });
  }

  return { buildRun: buildRun, buildDataset: buildDataset, ANOMALY_RUN: ANOMALY_RUN };
});

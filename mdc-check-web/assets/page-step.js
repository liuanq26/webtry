/* =========================================================================
 * MDC CHECK DESK — page-step.js
 * Scroll cards: oldcal_check (7) + noise_check (4), with deep links from the
 * one-pass page (?run=...&item=...).
 * ========================================================================= */
(function () {
  "use strict";
  var APP = window.MDCApp;
  var S = APP.state;
  var CORE = window.MDCCore;
  var $ = APP.$, $$ = APP.$$;

  var DEEP = { run: null, item: null };
  var REVEAL_ALL = false;
  var PKG = null; // "calib" | "noise" | null (all)

  function q(id) { return APP.qById(id); }
  function val(run, id) { return APP.resultOf(run).analysis.values[id]; }
  function err(run, id) { return APP.resultOf(run).analysis.errors[id]; }
  function fit(run, id) { return APP.resultOf(run).analysis.fits[id]; }
  function hist(run, id) { return APP.resultOf(run).analysis.histograms[id]; }
  function flags(run) { return APP.resultOf(run).analysis.flags; }

  function cardStatus(run, qids, extraCodes) {
    var bad = false, ok = false, na = 0;
    qids.forEach(function (id) {
      var st = APP.itemStatus(run, q(id));
      if (st.cls === "bad") bad = true;
      else if (st.cls === "ok") ok = true;
      else if (st.cls !== "off") na++;
    });
    (extraCodes || []).forEach(function (code) {
      if (flags(run).some(function (f) { return f.level === "bad" && f.code === code; })) bad = true;
    });
    if (bad) return "bad";
    if (ok) return "ok";
    return "na";
  }

  function statusText(st) {
    return st === "bad" ? "越界" : st === "ok" ? "未见异常" : "未启用/样本不足";
  }

  function chart(id, type, spec) {
    APP.registerChart(id, type, spec);
    return id;
  }

  function shell(o) {
    return '<article class="step-card" id="item-' + o.key + "-" + o.run + '" data-step="' + o.idx +
      '" data-run="' + o.run + '" data-key="' + o.key + '">' +
      '<div class="step-head"><div class="step-idx">' + APP.pad2(o.idx) + "</div>" +
        '<div class="step-title"><h3>' + APP.esc(o.title) + '</h3><div class="sub">' + APP.esc(o.sub) + "</div></div>" +
        '<span class="pill ' + o.status + '">' + APP.esc(statusText(o.status)) + "</span></div>" +
      '<div class="step-body">' +
        '<div class="plot-box">' + o.plot + '<div class="plot-caption">' + APP.esc(o.caption || "") + "</div></div>" +
        '<div class="readout">' + o.readout + (o.bandbar || "") +
          '<div class="advice">' + o.advice + "</div></div>" +
      "</div>" +
      '<div class="step-foot"><span>run ' + o.run + (o.foot ? " · " + APP.esc(o.foot) : "") + "</span>" +
      "<span>" + APP.esc(o.footRight || "") + "</span></div>" +
    "</article>";
  }

  function histPlot(id, spec) {
    return '<div class="canvas-wrap"><canvas id="' + chart(id, "hist", spec) + '"></canvas></div>';
  }

  /* ---------------------------------------------------------------- cards */
  function buildReso(run, idx) {
    var a = APP.resultOf(run).analysis;
    var v = val(run, "reso"), e = err(run, "reso"), rms = val(run, "rms"), f = fit(run, "reso");
    var b = APP.bandOf(run, "reso");
    var badRms = flags(run).some(function (x) { return x.level === "bad" && x.code === "rms"; });
    var st = badRms || (b && b.status === "out") ? "bad" : (b && b.status === "in" ? "ok" : "na");
    var readout = '<div class="primary"><div class="k">空间分辨率 reso</div>' +
      '<div class="v">' + APP.fmt(v, 1) + "<small>µm</small></div>" +
      '<div class="e">' + (isFinite(e) ? "± " + e.toFixed(1) + " µm (fit)" : "fit error n/a") + "</div></div>" +
      '<div class="kv-list">' +
        APP.row("RMS", APP.fmt(rms, 1) + " µm · 阈值 [110, 140]", badRms ? "bad" : "ok") +
        (f ? APP.row("双高斯", "f=" + f.params[2].toFixed(3) + " · s₁=" + (f.params[3] * 1000).toFixed(1) +
          " · s₂=" + (f.params[4] * 1000).toFixed(1) + " µm", "") : APP.row("双高斯", "拟合失败", "bad")) +
        (f ? APP.row("χ²/ndf", f.red.toFixed(2), f.red > 6 ? "bad" : "") : "") +
        APP.refRow(a, "reso", " µm", 1, v) +
        APP.devRow(run, "reso") +
      "</div>";
    var advice;
    if (badRms) {
      advice = '<b class="bad">RMS ' + APP.fmt(rms, 1) + " µm 超出硬阈值 [110, 140]</b>，按 check_pdf.cpp 该 run 直接标 FAIL。" +
        (b && b.status === "out" ? " reso 同时偏离历史带 " + APP.fmtSigned(b.dev, 1) + "σ。" : "");
    } else if (b && b.status === "out") {
      advice = "RMS 仍在 [110, 140] 内，但 reso <b class=\"bad\">" + APP.fmtSigned(b.dev, 1) + "σ</b> 越出历史带；" +
        "若相邻 run 也同向漂移，更像刻度变化。";
    } else if (!b || b.status === "insufficient") {
      advice = "RMS " + APP.fmt(rms, 1) + " µm 在阈值内；历史样本仅 " + (b ? b.n : 0) + " 个，未做统计判异。";
    } else {
      advice = "RMS " + APP.fmt(rms, 1) + " µm 在 [110, 140] 内；reso 相对历史带 " +
        APP.fmtSigned(b.dev, 2) + 'σ，<span class="good">未见异常</span>。';
    }
    return {
      key: "reso", run: run, idx: idx, status: st,
      title: "空间分辨率", sub: "HResAllAve · double Gaussian",
      caption: "HResAllAve · 拟合区间 [−0.85, 0.85]",
      plot: histPlot("c-" + run + "-reso", {
        series: [{ hist: hist(run, "HResAllAve"), fit: f, color: "#1f4e79", fitColor: "#0b3d91", label: "HResAllAve" }],
        range: [-0.42, 0.42], xLabel: "residual (cm)", yLabel: "tracks / bin"
      }),
      readout: readout, bandbar: APP.bandBarHTML(run, "reso", {}), advice: advice,
      foot: "check_pdf.cpp:385–409", footRight: "reso = √(f·s₁²+(1−f)·s₂²) × 1000"
    };
  }

  function buildPcms(run, idx) {
    var a = APP.resultOf(run).analysis;
    var v = val(run, "pcms"), e = err(run, "pcms"), pm = val(run, "pmean"), f = fit(run, "pcms");
    var b = APP.bandOf(run, "pcms");
    var hb = CORE.pcmsHardBand(run);
    var badHard = isFinite(v) && (v < hb[0] || v > hb[1]);
    var st = badHard || (b && b.status === "out") ? "bad" : (b && b.status === "in" ? "ok" : "na");
    var w = CORE.momentumWindow(run);
    var readout = '<div class="primary"><div class="k">σP · 动量分辨率</div>' +
      '<div class="v">' + APP.fmt(v, 2) + "<small>MeV/c</small></div>" +
      '<div class="e">' + (isFinite(e) ? "± " + e.toFixed(2) + " MeV/c (fit)" : "") + "</div></div>" +
      '<div class="kv-list">' +
        APP.row("P 均值", APP.fmt(pm, 4) + " GeV/c", "") +
        APP.row("硬阈值", "[" + hb[0] + ", " + hb[1] + "] MeV/c", badHard ? "bad" : "ok") +
        (f ? APP.row("CB 参数", "α=" + f.params[3].toFixed(2) + " · n=" + f.params[4].toFixed(2) +
          " · χ²/ndf=" + f.red.toFixed(2), f.red > 6 ? "bad" : "") : "") +
        APP.refRow(a, "pcms", " MeV/c", 2, v) +
        APP.devRow(run, "pcms") +
      "</div>";
    var advice;
    if (badHard) {
      advice = '<b class="bad">σP ' + APP.fmt(v, 2) + " MeV/c 超出硬阈值 [" + hb[0] + ", " + hb[1] + "]</b>，" +
        "按原程序该 run 标 FAIL。先看事例数是否偏少、动量窗是否对齐。";
    } else if (b && b.status === "out") {
      advice = "σP 仍在硬阈值内，但比前 " + b.n + " 个 run 的均值 <b class=\"bad\">" +
        APP.fmtSigned(b.dev, 1) + "σ</b>；单点越界先看相邻 run。";
    } else if (!b || b.status === "insufficient") {
      advice = "σP " + APP.fmt(v, 2) + " MeV/c 在硬阈值内；历史样本不足，统计判异跳过。";
    } else {
      advice = "σP " + APP.fmt(v, 2) + " MeV/c 在 [" + hb[0] + ", " + hb[1] + "] 内，历史带偏差 " +
        '<span class="good">' + APP.fmtSigned(b.dev, 2) + "σ</span>，可以认为正常。";
    }
    return {
      key: "pcms", run: run, idx: idx, status: st,
      title: "动量分辨率 σP", sub: "HPCMS · Crystal Ball",
      caption: "HPCMS · 拟合区间 " + w.fitMin.toFixed(2) + "–" + w.fitMax.toFixed(2) + " GeV/c",
      plot: histPlot("c-" + run + "-pcms", {
        series: [{ hist: hist(run, "HPCMS"), fit: f, color: "#1f4e79", fitColor: "#0b3d91", label: "HPCMS" }],
        range: [w.fitMin - 0.035, w.fitMax + 0.035], fitRange: [w.fitMin, w.fitMax],
        xLabel: "P (GeV/c)", yLabel: "tracks / bin"
      }),
      readout: readout, bandbar: APP.bandBarHTML(run, "pcms", { hard: hb, digits: 2 }), advice: advice,
      foot: "check_pdf.cpp:411–446", footRight: "Crystal Ball · 峰值归一"
    };
  }

  function buildPposNeg(run, idx) {
    var a = APP.resultOf(run).analysis;
    var vp = val(run, "ppos"), vn = val(run, "pneg"), ep = err(run, "ppos"), en = err(run, "pneg");
    var dp = isFinite(vp) && isFinite(vn) ? (vp - vn) * 1000 : NaN;
    var on = !!(S.config.enabled.ppos || S.config.enabled.pneg);
    var st = on ? cardStatus(run, ["ppos", "pneg"]) : "na";
    var w = CORE.momentumWindow(run);
    var readout = '<div class="primary"><div class="k">e⁺ − e⁻ 动量差</div>' +
      '<div class="v">' + APP.fmt(dp, 1) + "<small>MeV/c</small></div>" +
      '<div class="e">' + (isFinite(ep) && isFinite(en) ? "± " + Math.sqrt(ep * ep + en * en).toFixed(2) : "") + "</div></div>" +
      '<div class="kv-list">' +
        APP.row("e⁺ 动量", APP.fmt(vp, 4) + " GeV/c", "") +
        APP.row("e⁻ 动量", APP.fmt(vn, 4) + " GeV/c", "") +
        (on ? APP.devRow(run, "ppos") + APP.devRow(run, "pneg") : APP.row("判异状态", "Parameter.txt 中为 off", "warn")) +
      "</div>";
    var advice = on
      ? (st === "bad" ? "e⁺/e⁻ 动量（之一）越出历史带。先看正负径迹效率是否同时变化。"
        : st === "na" ? "历史样本不足，暂不做统计判异。"
        : 'e⁺/e⁻ 动量都在历史带内，<span class="good">未见异常</span>。')
      : "e⁺/e⁻ 分裂在默认配置里不做统计判异。差值突然变大通常指向刻度、磁场或正负径迹重建的不对称。";
    return {
      key: "pposneg", run: run, idx: idx, status: st,
      title: "e⁺ / e⁻ 动量", sub: "HP_Pos_cms · HP_Neg_cms · Crystal Ball",
      caption: "两个 cms 动量分布，各自独立拟合",
      plot: histPlot("c-" + run + "-pposneg", {
        series: [
          { hist: hist(run, "HP_Pos_cms"), fit: fit(run, "ppos"), color: "#b00000", fitColor: "#b00000", label: "e⁺ cms" },
          { hist: hist(run, "HP_Neg_cms"), fit: fit(run, "pneg"), color: "#1f4e79", fitColor: "#1f4e79", label: "e⁻ cms" }
        ],
        range: [w.fitMin - 0.035, w.fitMax + 0.035], fitRange: [w.fitMin, w.fitMax],
        xLabel: "P (GeV/c)", yLabel: "tracks / bin"
      }),
      readout: readout, bandbar: "", advice: advice,
      foot: "check_pdf.cpp:448–464", footRight: "两套独立 CB 拟合"
    };
  }

  function buildEff(run, idx) {
    var a = APP.resultOf(run).analysis;
    var er = val(run, "effRec"), bb = val(run, "bbeffRec"), ec = val(run, "effCal");
    var st = cardStatus(run, ["effRec", "bbeffRec"]);
    var readout = '<div class="primary"><div class="k">重建效率 effRec</div>' +
      '<div class="v">' + APP.fmt(er, 4) + "</div>" +
      '<div class="e">恰好 2 径迹 / 总事例 · ROOT bin 3</div></div>' +
      '<div class="kv-list">' +
        APP.row("MDC 重建效率", APP.fmt(bb, 4), APP.bandOf(run, "bbeffRec") && APP.bandOf(run, "bbeffRec").status === "out" ? "bad" : "ok") +
        APP.row("刻度效率 effCal", APP.fmt(ec, 3) + "（off）", "") +
        APP.row("事例数", a.nTes.toLocaleString() + " TES", "") +
        APP.refRow(a, "effRec", "", 4, er) +
        APP.devRow(run, "effRec") + APP.devRow(run, "bbeffRec") +
      "</div>";
    var b1 = APP.bandOf(run, "effRec"), b2 = APP.bandOf(run, "bbeffRec");
    var advice;
    if ((b1 && b1.status === "out") || (b2 && b2.status === "out")) {
      advice = '<b class="bad">效率偏离历史带</b>。先确认作业是否正常结束、TES 事例数是否异常。';
    } else if ((b1 && b1.status === "insufficient") || (b2 && b2.status === "insufficient")) {
      advice = "效率数值正常；历史样本不足，统计判异跳过。";
    } else {
      advice = 'effRec 与 bbeffRec 都在历史带内，<span class="good">未见异常</span>。';
    }
    return {
      key: "eff", run: run, idx: idx, status: st,
      title: "重建效率", sub: "HNtrack · BbTrkFlg",
      caption: "HNtrack 径迹多重数 · 深色为恰好 2 径迹",
      plot: '<div class="canvas-wrap"><canvas id="' + chart("c-" + run + "-eff", "bars", {
        hist: hist(run, "HNtrack"), highlight: 2, xLabel: "径迹数", yLabel: "events"
      }) + '"></canvas></div>',
      readout: readout, bandbar: APP.bandBarHTML(run, "effRec", { digits: 4 }), advice: advice,
      foot: "check_pdf.cpp:475–497", footRight: "effRec = N(bin 3) / entries"
    };
  }

  function buildHitEff(run, idx) {
    var a = APP.resultOf(run).analysis;
    var vals = [val(run, "effDet1"), val(run, "effDet2"), val(run, "effDet3")];
    var errs = [err(run, "effDet1"), err(run, "effDet2"), err(run, "effDet3")];
    var b2 = APP.bandOf(run, "effDet2"), b3 = APP.bandOf(run, "effDet3");
    var st = cardStatus(run, ["effDet2", "effDet3"]);
    var bands = [null,
      b2 && b2.status !== "insufficient" ? { low: b2.low, high: b2.high } : null,
      b3 && b3.status !== "insufficient" ? { low: b3.low, high: b3.high } : null];
    var all = vals.filter(isFinite);
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    var pad = Math.max((hi - lo) * 1.4, 0.004);
    var readout = '<div class="primary"><div class="k">击中效率 · 步长层</div>' +
      '<div class="v">' + APP.fmt(vals[1], 4) + "</div>" +
      '<div class="e">hitEffRec / hitEffAll · bin 6798</div></div>' +
      '<div class="kv-list">' +
        APP.row("内层", APP.fmt(vals[0], 4) + "（off）", "") +
        APP.row("步长层", APP.fmt(vals[1], 4), b2 && b2.status === "out" ? "bad" : "ok") +
        APP.row("外层", APP.fmt(vals[2], 4), b3 && b3.status === "out" ? "bad" : "ok") +
        APP.devRow(run, "effDet2") + APP.devRow(run, "effDet3") +
      "</div>";
    var advice = (b2 && b2.status === "out") || (b3 && b3.status === "out")
      ? '<b class="bad">击中效率越出历史带</b>。先确认是整条带都低，还是只有 step/outer。'
      : ((b2 && b2.status === "insufficient") || (b3 && b3.status === "insufficient"))
        ? "击中效率数值正常；历史样本不足，统计判异跳过。"
        : 'step / outer 击中效率都在历史带内，<span class="good">未见异常</span>。';
    return {
      key: "hiteff", run: run, idx: idx, status: st,
      title: "击中效率", sub: "hitEffAll / hitEffRec · marker bins",
      caption: "三个 marker bin 的比值；浅带 = 历史 ±nσ",
      plot: '<div class="canvas-wrap"><canvas id="' + chart("c-" + run + "-hiteff", "cat", {
        labels: ["inner", "step", "outer"], values: vals, errors: errs, bands: bands,
        yMin: lo - pad, yMax: hi + pad, yLabel: "efficiency", digits: 4,
        colors: ["#7a8794", "#0b3d91", "#1f4e79"]
      }) + '"></canvas></div>',
      readout: readout, bandbar: "", advice: advice,
      foot: "check_pdf.cpp:499–526", footRight: "6797 / 6798 / 6799"
    };
  }

  function buildNoiseRatio(run, idx) {
    var a = APP.resultOf(run).analysis;
    var v = val(run, "noiseRatio");
    var b = APP.bandOf(run, "noiseRatio");
    var on = !!S.config.enabled.noiseRatio;
    var st = on ? (b && b.status === "out" ? "bad" : (!b || b.status === "insufficient" ? "na" : "ok")) : "na";
    var readout = '<div class="primary"><div class="k">噪声比 noiseRatio</div>' +
      '<div class="v">' + (isFinite(v) ? (v * 1000).toFixed(2) : "—") + "<small>×10⁻³</small></div>" +
      '<div class="e">nRawHit &gt; 1000 的计数 / 总事例</div></div>' +
      '<div class="kv-list">' +
        (on ? APP.devRow(run, "noiseRatio") : APP.row("判异状态", "Parameter.txt 中为 off", "warn")) +
        APP.row("cut", "bin centre > 1000 hits", "") +
      "</div>";
    var advice = !on
      ? "噪声比在默认配置里只展示、不做统计判异。尾部（&gt; 1000 hits）明显抬升时先查噪声事例数和前端电子学。"
      : st === "bad" ? "噪声比越出历史带。先确认尾部事例是否真实，再对照 noise_check 的 occupancy 图。"
        : st === "na" ? "历史样本不足，暂不做统计判异。"
        : '噪声比在历史带内，<span class="good">未见异常</span>。';
    return {
      key: "noise", run: run, idx: idx, status: st,
      title: "原始击中数 / 噪声", sub: "nRawHit · tail above 1000",
      caption: "nRawHit · 对数纵轴 · 红色区域为 > 1000 hits",
      plot: histPlot("c-" + run + "-noise", {
        series: [{ hist: rebin(hist(run, "nRawHit"), 32), color: "#1f4e79", label: "nRawHit (×32 rebin)" }],
        range: [0, 3000], logY: true, barMode: true,
        highlight: [{ from: 1000, to: 3000, color: "rgba(176,0,0,.06)" }],
        xLabel: "hits / event", yLabel: "events / bin"
      }),
      readout: readout, bandbar: "", advice: advice,
      foot: "check_pdf.cpp:528–547", footRight: "显示时按 32 bin 合并"
    };
  }

  function buildZ0(run, idx) {
    var a = APP.resultOf(run).analysis;
    var v = val(run, "z0"), e = err(run, "z0"), sig = val(run, "z0sig"), f = fit(run, "z0");
    var b = APP.bandOf(run, "z0");
    var st = b && b.status === "out" ? "bad" : (b && b.status === "in" ? "ok" : "na");
    var readout = '<div class="primary"><div class="k">z0</div>' +
      '<div class="v">' + APP.fmt(v, 3) + "<small>mm</small></div>" +
      '<div class="e">' + (isFinite(e) ? "± " + e.toFixed(3) + " mm (fit)" : "") + "</div></div>" +
      '<div class="kv-list">' +
        APP.row("σ(z0)", APP.fmt(sig, 2) + " mm", "") +
        (f ? APP.row("χ²/ndf", f.red.toFixed(2), f.red > 6 ? "bad" : "") : "") +
        APP.refRow(a, "z0", " mm", 3, v) +
        APP.devRow(run, "z0") +
      "</div>";
    var advice = b && b.status === "out"
      ? "z0 比前 " + b.n + " 个 run 的均值 <b class=\"bad\">" + APP.fmtSigned(b.dev, 1) + "σ</b>。整体平移通常来自束流位置或对齐。"
      : (!b || b.status === "insufficient")
        ? "z0 " + APP.fmt(v, 3) + " mm；历史样本不足，统计判异跳过。"
        : "z0 " + APP.fmt(v, 3) + " mm，相对历史带 " + APP.fmtSigned(b.dev, 2) + 'σ，可以认为正常。';
    var range = f ? [f.params[1] - 5 * f.params[2], f.params[1] + 5 * f.params[2]] : [-60, 60];
    return {
      key: "z0", run: run, idx: idx, status: st,
      title: "z0 顶点", sub: "dz · Gaussian",
      caption: "dz · 高斯拟合，显示 ±5σ",
      plot: histPlot("c-" + run + "-z0", {
        series: [{ hist: hist(run, "dz"), fit: f, color: "#1f4e79", fitColor: "#0b3d91", label: "dz" }],
        range: range, xLabel: "z0 (mm)", yLabel: "tracks / bin"
      }),
      readout: readout, bandbar: APP.bandBarHTML(run, "z0", { digits: 2 }), advice: advice,
      foot: "check_pdf.cpp:549–570", footRight: "拟合区间 µ ± 4σ"
    };
  }

  function rebin(h, factor) {
    if (!h || !h.bins) return null;
    var n = Math.floor(h.bins.length / factor);
    if (n < 1) return h;
    var bins = new Array(n).fill(0);
    for (var i = 0; i < n * factor; i++) bins[Math.floor(i / factor)] += h.bins[i];
    var bw = (h.xmax - h.xmin) / h.nbins;
    return { nbins: n, xmin: h.xmin, xmax: h.xmin + n * factor * bw, entries: h.entries, bins: bins, name: h.name };
  }

  function buildOcc(run, idx, key, qids) {
    var st = cardStatus(run, qids);
    var first = qids[0], v0 = val(run, first);
    var plots = qids.map(function (id, i) {
      var qq = q(id);
      var cid = chart("c-" + run + "-" + key + "-" + i, "trend", APP.trendSpec(id));
      return '<div class="mini-plot"><div class="mini-label">' + APP.esc(qq.label) + "</div>" +
        '<div class="canvas-wrap"><canvas id="' + cid + '"></canvas></div></div>';
    }).join("");
    var kv = qids.map(function (id) {
      return APP.row(q(id).label, APP.fmt(val(run, id), 6), "") + APP.devRow(run, id);
    }).join("");
    var primary = key === "occ-tq" ? "step / outer 占有率（T&Q）" : "step / outer 占有率（T 通道）";
    var readout = '<div class="primary"><div class="k">' + primary + "</div>" +
      '<div class="v">' + (isFinite(v0) ? (v0 * 1000).toFixed(3) : "—") + "<small>×10⁻³</small></div>" +
      '<div class="e">(mean nhit − pedestal) / wires</div></div>' +
      '<div class="kv-list">' + kv + "</div>";
    var advice = st === "bad"
      ? '<b class="bad">噪声占有率越出历史带</b>。先确认尾部事例是否真实，再检查该 run 的高压/前端电子学。'
      : st === "na"
        ? "缺少 noise_check 产物或历史样本不足，暂不做统计判异。"
        : 'step / outer 占有率都在历史带内，<span class="good">未见异常</span>。';
    return {
      key: key, run: run, idx: idx, status: st,
      title: key === "occ-tq" ? "噪声占有率 · T&Q" : "噪声占有率 · T 通道",
      sub: key === "occ-tq" ? "nhitRawStp / nhitRawOut" : "nhitRawStpTch / nhitRawOutTch",
      caption: "占有率随 run 的变化；浅带 = 历史 mean ± nσ",
      plot: plots,
      readout: readout,
      bandbar: APP.bandBarHTML(run, first, { digits: 5 }),
      advice: advice,
      foot: "noise_check/plot_pdf.cpp:223–246",
      footRight: "wires 1288 / 5024 · pedestal 24 / 46"
    };
  }

  var CARD_DEFS = [
    { key: "reso", label: "分辨率", build: buildReso },
    { key: "pcms", label: "σP", build: buildPcms },
    { key: "pposneg", label: "e⁺ / e⁻", build: buildPposNeg },
    { key: "eff", label: "重建效率", build: buildEff },
    { key: "hiteff", label: "击中效率", build: buildHitEff },
    { key: "noise", label: "噪声比", build: buildNoiseRatio },
    { key: "z0", label: "z0", build: buildZ0 },
    { key: "occ-tq", label: "噪声 · T&Q", build: function (r, i) { return buildOcc(r, i, "occ-tq", ["occStp", "occOut"]); } },
    { key: "occ-t", label: "噪声 · T", build: function (r, i) { return buildOcc(r, i, "occ-t", ["occStp_T", "occOut_T"]); } }
  ];

  /* ---------------------------------------------------------------- run blocks */
  function activeDefs() {
    if (!PKG) return CARD_DEFS;
    return CARD_DEFS.filter(function (d) { return CARD_FAMILIES[d.key] === PKG; });
  }
  function runPkgStatus(run) { return PKG ? APP.packageStatus(run, PKG) : APP.runStatus(run); }
  function pkgBadCount(run) {
    var c = 0;
    APP.itemsOf(PKG).forEach(function (q) { if (APP.itemStatus(run, q).cls === "bad") c++; });
    return c;
  }

  function runHead(run) {
    var r = APP.resultOf(run);
    var st = runPkgStatus(run);
    var scores;
    if (PKG === "noise") {
      scores = '<div><div class="k">occStp</div><div class="v">' + (isFinite(val(run, "occStp")) ? (val(run, "occStp") * 1000).toFixed(2) : "—") + "</div></div>" +
        '<div><div class="k">occStp_T</div><div class="v">' + (isFinite(val(run, "occStp_T")) ? (val(run, "occStp_T") * 1000).toFixed(2) : "—") + "</div></div>";
    } else {
      scores = '<div><div class="k">reso</div><div class="v">' + APP.fmt(val(run, "reso"), 1) + "</div></div>" +
        '<div><div class="k">σP</div><div class="v">' + APP.fmt(val(run, "pcms"), 2) + "</div></div>" +
        '<div><div class="k">z0</div><div class="v">' + APP.fmt(val(run, "z0"), 2) + "</div></div>";
    }
    var desc = PKG
      ? APP.FAMILIES[PKG].name + " · " + APP.esc(st.text) + (st.cls === "bad" ? "，见下方逐项详情" : "")
      : APP.esc(r.advice.verdict);
    var badCount = PKG ? pkgBadCount(run) : (r.judgment.outs.length + r.judgment.bad.length);
    return '<article class="step-card run-head in" id="run-head-' + run + '" data-run-head="' + run + '">' +
      '<div class="step-head"><div class="step-idx">RUN</div>' +
        '<div class="step-title"><h3>' + run + "</h3><div class=\"sub\">" + APP.esc(humanWindow(run)) + "</div></div>" +
        '<span class="pill info">' + APP.esc(st.text) + "</span></div>" +
      '<div class="run-head-body"><div><div class="big">' + run + "</div>" +
        '<div class="desc">' + desc + "</div></div>" +
        '<div class="scores">' + scores + "</div></div>" +
      '<div class="step-foot"><span>hist' + run + '.root · ' + APP.resultOf(run).analysis.nTes + " TES</span>" +
      "<span>" + badCount + " 项越界</span></div>" +
    "</article>";
  }

  function humanWindow(run) {
    var w = CORE.momentumWindow(run);
    return "P 窗口 " + w.fitMin.toFixed(2) + "–" + w.fitMax.toFixed(2) + " GeV/c · 双高斯 + Crystal Ball";
  }

  function runSummary(run, idx) {
    var r = APP.resultOf(run);
    var st, title, verdict, lines;
    if (PKG) {
      st = APP.packageStatus(run, PKG);
      title = st.cls === "bad" ? "不正确" : st.cls === "ok" ? "正确" : "无法判断";
      verdict = APP.FAMILIES[PKG].name + "：" + st.text;
      lines = APP.itemsOf(PKG).map(function (q) {
        var s = APP.itemStatus(run, q);
        return "<li>" + APP.esc(q.label) + "：" + APP.esc(s.text) + "</li>";
      }).join("");
    } else {
      st = r.judgment;
      title = st.status === "bad" ? "不建议直接接受" : st.status === "warn" ? "复核后接受" : "可以认为没有问题";
      verdict = r.advice.verdict;
      lines = r.advice.lines.map(function (l) { return "<li>" + APP.esc(l) + "</li>"; }).join("");
    }
    var per = (S.lastTiming / S.analysis.list.length);
    var perText = per >= 1 ? per.toFixed(0) + " ms/run" : "—";
    var cls = PKG ? (st.cls === "ok" ? "ok" : st.cls === "bad" ? "bad" : "warn") : st.status;
    return '<article class="step-card" id="item-summary-' + run + '" data-step="' + idx + '" data-run="' + run + '" data-key="summary">' +
      '<div class="step-head"><div class="step-idx">' + APP.pad2(idx) + "</div>" +
        '<div class="step-title"><h3>run ' + run + " · 小结</h3><div class=\"sub\">" +
        (PKG ? APP.FAMILIES[PKG].name : "全部分步图之后的总判断") + "</div></div>" +
        '<span class="pill ' + cls + '">' + APP.esc(title) + "</span></div>" +
      '<div class="step-body" style="grid-template-columns:1fr"><div class="readout">' +
        '<div class="advice" style="border-top:0;padding-top:0">' + APP.esc(verdict) + "</div>" +
        '<ul class="note-list" style="margin-top:2px">' + (lines || "<li>未触发任何判据。</li>") + "</ul>" +
        '<div class="kv-list" style="margin-top:4px">' +
          (PKG ? "" :
            APP.row("硬阈值越界", st.bad.length, st.bad.length ? "bad" : "") +
            APP.row("统计带越界", st.outs.length, st.outs.length ? "bad" : "") +
            APP.row("历史样本", st.insufficient.length ? "部分不足" : "充足", st.insufficient.length ? "warn" : "ok")) +
          APP.row("拟合耗时", perText, "") +
        "</div>" +
        '<a class="jump-inline" href="' + APP.esc(APP.pageURL("onepass.html")) + '">回到一键结论 →</a>' +
      "</div></div>" +
      '<div class="step-foot"><span>下一步：换一个 run，或回到一键结论看总表</span><span>run ' + run + "</span></div>" +
    "</article>";
  }

  /* ---------------------------------------------------------------- summary */
  function summary(res, ds) {
    var runs = ds.checkRuns, ok = 0, bad = 0, na = 0;
    runs.forEach(function (r) {
      var st = runPkgStatus(r);
      if (st.cls === "ok") ok++;
      else if (st.cls === "bad") bad++;
      else na++;
    });
    var cls = bad ? "bad" : ok === runs.length ? "ok" : "warn";
    var pfx = PKG ? APP.FAMILIES[PKG].name + " · " : "";
    var headline = bad ? pfx + bad + " 个 run 不正确"
      : ok === runs.length ? pfx + "未发现异常" : pfx + "未发现越界，但有需复核项";
    var chips = runs.map(function (r) {
      var st = runPkgStatus(r);
      return '<button class="ss-run ' + st.cls + '" data-goto-run="' + r + '">' +
        "<b>" + r + "</b><span>" + APP.esc(st.text) + "</span></button>";
    }).join("");
    return '<section class="step-overview">' +
      '<div class="so-main"><div class="seal ' + cls + '">' + (cls === "bad" ? "异常" : cls === "ok" ? "通过" : "复核") + "</div>" +
        "<div><h2>" + headline + "</h2>" +
        '<p>' + ds.checkRuns.length + " 个检查 run · " + res.list.length + " 个参与拟合 · m=" +
        res.config.m + " · n=" + res.config.n + " · " + res.summary.anomalies.length + " 个越界点</p></div>" +
        '<a class="so-link" href="' + APP.esc(APP.pageURL("onepass.html")) + '">一键结论 →</a></div>' +
      '<div class="so-runs">' + chips + "</div>" +
    "</section>";
  }

  /* ---------------------------------------------------------------- render */
  var stepEls = [], activeStep = 0, autoplay = null, observer = null;

  function buildAll(res, ds) {
    APP.resetCharts();
    var parts = [], idx = 0;
    var defs = activeDefs();
    ds.checkRuns.forEach(function (run) {
      parts.push(runHead(run));
      defs.forEach(function (def) {
        idx++;
        parts.push(shell(def.build(run, idx)));
      });
      idx++;
      parts.push(runSummary(run, idx));
    });
    return { html: parts.join(""), total: idx };
  }

  function toolbar(ds, total) {
    var chips = ds.checkRuns.map(function (run) {
      var st = runPkgStatus(run);
      return '<button class="run-chip" data-run="' + run + '"><span class="s ' + st.cls + '"></span>' + run + "</button>";
    }).join("");
    var opts = activeDefs().map(function (d) { return '<option value="' + d.key + '">' + d.label + "</option>"; }).join("");
    return '<div class="step-toolbar">' +
      '<div class="runs">' + chips + "</div>" +
      '<select class="step-jump" id="jumpSelect" aria-label="跳到检查项">' + opts + "</select>" +
      '<div class="step-progress"><div class="bar"><i id="stepBar"></i></div>' +
      '<div class="txt" id="stepTxt">第 1 / ' + total + ' 张</div></div>' +
      '<div class="step-nav">' +
        '<button class="icon-btn" id="prevBtn" title="上一张">↑</button>' +
        '<button class="icon-btn wide" id="autoBtn" title="自动播放">▶ 自动</button>' +
        '<button class="icon-btn" id="nextBtn" title="下一张">↓</button>' +
      "</div></div>";
  }

  var CARD_FAMILIES = {
    reso: "calib", pcms: "calib", pposneg: "calib", eff: "calib",
    hiteff: "calib", noise: "calib", z0: "calib",
    "occ-tq": "noise", "occ-t": "noise"
  };

  function checklistHTML(ds) {
    var out = '<section class="checklist">' +
      '<div class="section-head"><h3>' + (PKG ? APP.FAMILIES[PKG].name + " 检查项" : "检查列表") + '</h3>' +
      '<span class="hint">点击跳转到对应详情</span></div>';
    var families = PKG ? [PKG] : ["calib", "noise"];
    ds.checkRuns.forEach(function (run) {
      out += '<div class="cl-run"><div class="cl-run-title">run ' + run +
        ' <span>' + APP.dateOfRun(run) + '</span></div>';
      families.forEach(function (family) {
        var items = activeDefs().filter(function (d) { return CARD_FAMILIES[d.key] === family; });
        out += '<div class="cl-pkg"><div class="cl-pkg-title">' + APP.FAMILIES[family].name + "</div><ul>";
        items.forEach(function (d) {
          out += '<li><a href="#item-' + d.key + "-" + run + '">' + d.label + "</a></li>";
        });
        out += "</ul></div>";
      });
      out += "</div>";
    });
    return out + "</section>";
  }

  function render(res, ds) {
    var built = buildAll(res, ds);
    var html = summary(res, ds) + checklistHTML(ds) +
      '<div class="step-shell">' + toolbar(ds, built.total) +
      '<div class="steps" id="steps">' + built.html + "</div>" +
      '<div class="next-hint"><span>↓</span> 继续滚动，逐张检查</div></div>';
    $("#resultArea").innerHTML = html;
    requestAnimationFrame(function () {
      APP.drawAll();
      setupStepUI();
      if (DEEP.run) {
        setTimeout(function () {
          var card = DEEP.item ? document.getElementById("item-" + DEEP.item + "-" + DEEP.run) : null;
          var target = card || document.getElementById("run-head-" + DEEP.run);
          if (target) {
            target.classList.remove("pre");
            var y = target.getBoundingClientRect().top + window.scrollY - 72;
            var root = document.documentElement;
            var oldBehavior = root.style.scrollBehavior;
            root.style.scrollBehavior = "auto";
            window.scrollTo(0, Math.max(0, y));
            root.style.scrollBehavior = oldBehavior;
            if (card) {
              card.classList.add("flash");
              setTimeout(function () { card.classList.remove("flash"); }, 2200);
            }
            setTimeout(updateActive, 80);
          }
        }, 300);
      }
    });
  }

  /* ---------------------------------------------------------------- step ui */
  function setupStepUI() {
    stepEls = $$("#steps .step-card[data-step]");
    activeStep = 0;
    if (observer) observer.disconnect();
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) en.target.classList.remove("pre"); });
    }, { threshold: 0.06, rootMargin: "0px 0px -6% 0px" });
    stepEls.forEach(function (el) {
      if (!REVEAL_ALL && el.getBoundingClientRect().top > window.innerHeight * 0.94) {
        el.classList.add("pre");
        observer.observe(el);
      }
    });
    var onScroll = APP.debounce(updateActive, 60);
    if (setupStepUI._h) window.removeEventListener("scroll", setupStepUI._h);
    setupStepUI._h = onScroll;
    window.addEventListener("scroll", onScroll, { passive: true });
    updateActive();

    $("#prevBtn").onclick = function () { gotoStep(activeStep - 1); };
    $("#nextBtn").onclick = function () { gotoStep(activeStep + 1); };
    $("#autoBtn").onclick = toggleAuto;
    $("#jumpSelect").onchange = function () {
      var el = activeEl();
      if (!el) return;
      gotoKey(el.getAttribute("data-run"), this.value);
    };
    $$(".run-chip").forEach(function (c) {
      c.onclick = function () { gotoRun(parseInt(c.getAttribute("data-run"), 10)); };
    });
    $$("[data-goto-run]").forEach(function (b) {
      b.onclick = function () { gotoRun(parseInt(b.getAttribute("data-goto-run"), 10)); };
    });
  }

  function activeEl() { return stepEls[activeStep]; }

  function updateActive() {
    if (!stepEls.length) return;
    var mid = window.innerHeight * 0.42, best = 0, bestD = 1e9;
    stepEls.forEach(function (el, i) {
      var r = el.getBoundingClientRect();
      var d = Math.abs(r.top + r.height / 2 - mid);
      if (r.bottom > 80 && r.top < window.innerHeight - 40 && d < bestD) { bestD = d; best = i; }
    });
    if (best !== activeStep) { activeStep = best; updateToolbar(); }
  }

  function updateToolbar() {
    var total = stepEls.length;
    if (!total) return;
    var bar = $("#stepBar");
    if (bar) bar.style.width = ((activeStep + 1) / total * 100).toFixed(1) + "%";
    var el = stepEls[activeStep];
    var run = el ? el.getAttribute("data-run") : "";
    var key = el ? el.getAttribute("data-key") : "";
    var txt = $("#stepTxt");
    if (txt) txt.textContent = "第 " + (activeStep + 1) + " / " + total + " 张 · run " + run;
    var sel = $("#jumpSelect");
    if (sel && key && key !== "summary") sel.value = key;
    $$(".run-chip").forEach(function (c) { c.classList.toggle("on", c.getAttribute("data-run") === String(run)); });
  }

  function gotoStep(i) {
    if (!stepEls.length) return;
    i = Math.max(0, Math.min(stepEls.length - 1, i));
    activeStep = i;
    stepEls[i].scrollIntoView({ behavior: "smooth", block: "start" });
    updateToolbar();
  }
  function gotoRun(run) {
    var head = document.getElementById("run-head-" + run);
    if (head) {
      head.scrollIntoView({ behavior: "smooth", block: "start" });
      for (var i = 0; i < stepEls.length; i++) {
        if (parseInt(stepEls[i].getAttribute("data-run"), 10) === run) { activeStep = i; break; }
      }
      updateToolbar();
    }
  }
  function gotoKey(run, key) {
    var el = document.getElementById("item-" + key + "-" + run);
    if (el) {
      el.classList.remove("pre");
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("flash");
      setTimeout(function () { el.classList.remove("flash"); }, 2200);
    }
  }
  function toggleAuto() {
    var btn = $("#autoBtn");
    if (autoplay) {
      clearInterval(autoplay); autoplay = null; btn.textContent = "▶ 自动"; return;
    }
    btn.textContent = "❚❚ 暂停";
    autoplay = setInterval(function () {
      if (activeStep >= stepEls.length - 1) {
        clearInterval(autoplay); autoplay = null; btn.textContent = "▶ 自动"; return;
      }
      gotoStep(activeStep + 1);
    }, 3200);
  }

  /* ---------------------------------------------------------------- data */
  function updateChrome(ds, s) {
    APP.setBadge(s.source === "demo" ? "演示数据" : "JSON · " + ds.runs.length + " runs", s.source !== "demo");
    var note;
    if (s.source === "demo") note = "<b>演示数据</b>：oldcal + noise；94208 故意注入异常。";
    else note = "<b>" + APP.esc(s.source === "disk" ? (s.load || "data") + " · JSON" : "导入的 JSON") + "</b>：" +
      ds.runs.length + " 个 run，检查 " + ds.checkRuns.length + " 个。";
    $("#datasetNote").innerHTML = note;
    $("#backOnepass").href = APP.pageURL("onepass.html");
  }

  var token = 0;
  function run() {
    var s = APP.collect();
    APP.applyToForm(s);
    var my = ++token;
    $("#runBtn").disabled = true;
    $("#resultArea").innerHTML = '<div class="loading on"><div class="spinner"></div>' +
      "<h4>STEP CHECK</h4><p>正在拟合每个 run，并准备卡片…</p></div>";
    var p = (!S.dataset || S.datasetSource !== s.source || s.source === "demo")
      ? APP.ensureDataset(s) : Promise.resolve(S.dataset);
    Promise.resolve(p).then(function (ds) {
      if (my !== token) return;
      S.datasetSource = s.source;
      try { APP.filterCheckRuns(ds, s.checkStart, s.checkEnd); } catch (e) {
        $("#resultArea").innerHTML = '<div class="anomaly-empty">' + APP.esc(e.message) + "</div>";
        return;
      }
      S.dataset = ds;
      var res = APP.analyze(ds, s);
      render(res, ds);
      updateChrome(ds, s);
      try {
        var page = location.pathname.split("/").pop() || "step.html";
        history.replaceState(null, "", APP.pageURL(page, DEEP.run ? { run: DEEP.run, item: DEEP.item } : null,
          DEEP.run ? "item-" + (DEEP.item || "summary") + "-" + DEEP.run : ""));
      } catch (e) { /* ignore */ }
    }).catch(function (err) {
      $("#resultArea").innerHTML = '<div class="anomaly-empty">载入失败：' + APP.esc(err.message) + "</div>";
    }).then(function () { $("#runBtn").disabled = false; });
  }

  /* ---------------------------------------------------------------- bind */
  function bind() {
    $("#runBtn").onclick = run;
    var t = APP.debounce(run, 550);
    ["#startRun", "#endRun", "#checkStartRun", "#checkEndRun", "#cfgM", "#cfgN", "#cfgMinRuns", "#cfgBand"].forEach(function (sel) {
      var el = $(sel); if (el) el.addEventListener("change", t);
    });
    var algoEl = $("#algoSelect");
    if (algoEl) algoEl.addEventListener("change", function () { APP.updateAlgoParams(); t(); });
    var pkgList = $("#pkgList");
    if (pkgList) pkgList.addEventListener("change", t);
    APP.bindDateSync();
    $$(".chip-btn[data-range]").forEach(function (b) {
      b.onclick = function () {
        var p = b.getAttribute("data-range").split("-");
        $("#startRun").value = p[0];
        $("#endRun").value = p[1];
        run();
      };
    });

    APP.bindSourceButtons(run, function () { $("#fileInput").click(); });
    $("#pickFilesBtn").onclick = function () { $("#fileInput").click(); };
    $("#fileInput").onchange = function (ev) {
      var files = ev.target.files;
      if (!files || !files.length) return;
      APP.toast("读取 " + files.length + " 个 JSON…");
      APP.importFiles(files).then(function (ds) {
        S.settings.source = "local";
        APP.persist();
        S.dataset = ds; S.datasetSource = "local";
        run();
      }).catch(function (err) { APP.toast("导入失败：" + err.message); });
      ev.target.value = "";
    };
    $("#loadDiskBtn").onclick = function () {
      APP.loadDisk("data").then(function (ds) {
        S.settings.source = "disk"; S.settings.load = "data";
        APP.persist();
        S.dataset = ds; S.datasetSource = "disk";
        run();
      }).catch(function (err) { APP.toast("读取 data/ 失败：" + err.message); });
    };
  }

  function init() {
    APP.initChrome();
    PKG = document.body.getAttribute("data-pkg") || null;
    S.settings = APP.loadStored();
    try { REVEAL_ALL = new URLSearchParams(location.search).get("reveal") === "all"; } catch (e) { REVEAL_ALL = false; }
    var deep = APP.parseQuery();
    DEEP.run = deep.run || null;
    DEEP.item = deep.item || null;
    APP.applyToForm(S.settings);
    bind();
    APP.updateAlgoParams();
    run();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

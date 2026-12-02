/* =========================================================================
 * MDC CHECK DESK — charts.js
 * Small dependency-free canvas renderer: ROOT-flavoured histograms, trend
 * charts with a mean +/- n sigma band, category bars and multiplicity bars.
 * ========================================================================= */
(function (global) {
  "use strict";

  var PAPER = "#ffffff";
  var INK = "#141414";
  var INK2 = "#333333";
  var MUTED = "#666666";
  var FAINT = "#999999";
  var GRID = "#e8e8e8";
  var AXIS = "#b0b0b0";
  var TEAL = "#0b3d91";
  var RED = "#b00000";
  var BLUE = "#1f4e79";
  var MONO = '11px ui-monospace, "Cascadia Code", Consolas, monospace';
  var MONO_SM = '9.5px ui-monospace, "Cascadia Code", Consolas, monospace';

  var tip = null;
  function tipBox() {
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "canvas-tip";
      document.body.appendChild(tip);
    }
    return tip;
  }
  function showTip(html, x, y) {
    var t = tipBox();
    t.innerHTML = html;
    t.classList.add("on");
    var w = t.offsetWidth, h = t.offsetHeight;
    var left = Math.min(x + 14, window.innerWidth - w - 10);
    var top = Math.min(y + 14, window.innerHeight - h - 10);
    t.style.left = left + "px";
    t.style.top = top + "px";
  }
  function hideTip() { if (tip) tip.classList.remove("on"); }

  function setup(canvas) {
    var rect = canvas.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return null;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    return { ctx: ctx, w: rect.width, h: rect.height };
  }

  function niceTicks(lo, hi, n) {
    if (!(hi > lo)) return [lo];
    var span = hi - lo;
    var raw = span / Math.max(n, 1);
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var norm = raw / mag;
    var step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    var ticks = [];
    var v = Math.ceil(lo / step) * step;
    for (var i = 0; i < 40 && v <= hi + step * 1e-6; i++) {
      ticks.push(Math.abs(v) < step * 1e-6 ? 0 : v);
      v += step;
    }
    return ticks;
  }

  function tickLabel(v, step) {
    if (v === 0) return "0";
    var a = Math.abs(v);
    if (a >= 1e5) return (v / 1e3).toFixed(0) + "k";
    if (step >= 1) return String(Math.round(v));
    var d = Math.min(4, Math.max(0, Math.ceil(-Math.log10(step))));
    return v.toFixed(d);
  }

  function frame(ctx, w, h, m) {
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.font = MONO_SM;
    ctx.fillStyle = MUTED;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    return m;
  }

  function axisLabels(ctx, w, h, m, xLabel, yLabel) {
    ctx.fillStyle = MUTED;
    ctx.font = MONO;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    if (xLabel) ctx.fillText(xLabel, m.l + (w - m.l - m.r) / 2, h - 15);
    if (yLabel) {
      ctx.save();
      ctx.translate(13, m.t + (h - m.t - m.b) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(yLabel, 0, 0);
      ctx.restore();
    }
  }

  function drawGrid(ctx, box, yTicks, xTicks, xOf, yOf) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    ctx.clip();
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    yTicks.forEach(function (t) {
      var y = yOf(t);
      ctx.beginPath(); ctx.moveTo(box.x0, y); ctx.lineTo(box.x1, y); ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.strokeStyle = "#efe9dd";
    xTicks.forEach(function (t) {
      var x = xOf(t);
      ctx.beginPath(); ctx.moveTo(x, box.y0); ctx.lineTo(x, box.y1); ctx.stroke();
    });
    ctx.restore();
  }

  function drawFrame(ctx, box) {
    ctx.strokeStyle = AXIS;
    ctx.lineWidth = 1;
    ctx.strokeRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
  }

  function drawTicksX(ctx, box, ticks, xOf, step) {
    ctx.strokeStyle = AXIS;
    ctx.font = MONO_SM;
    ctx.fillStyle = MUTED;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ticks.forEach(function (t) {
      var x = xOf(t);
      ctx.beginPath(); ctx.moveTo(x, box.y1); ctx.lineTo(x, box.y1 + 4); ctx.stroke();
      ctx.fillText(tickLabel(t, step), x, box.y1 + 7);
    });
  }

  function drawTicksY(ctx, box, ticks, yOf, step, fmt) {
    ctx.strokeStyle = AXIS;
    ctx.font = MONO_SM;
    ctx.fillStyle = MUTED;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ticks.forEach(function (t) {
      var y = yOf(t);
      ctx.beginPath(); ctx.moveTo(box.x0 - 4, y); ctx.lineTo(box.x0, y); ctx.stroke();
      ctx.fillText(fmt ? fmt(t) : tickLabel(t, step), box.x0 - 7, y);
    });
  }

  function stepPath(ctx, hist, xOf, yOf, x0, x1) {
    var bw = (hist.xmax - hist.xmin) / hist.nbins;
    ctx.beginPath();
    var started = false;
    for (var i = 0; i < hist.bins.length; i++) {
      var xc = hist.xmin + (i + (hist.offset || 0) + 0.5) * bw;
      if (xc < x0 || xc > x1) continue;
      var xl = xOf(xc - bw / 2), xr = xOf(xc + bw / 2), y = yOf(hist.bins[i]);
      if (!started) { ctx.moveTo(xl, y); started = true; }
      else ctx.lineTo(xl, y);
      ctx.lineTo(xr, y);
    }
    if (started) {
      var lastX = xOf(x1);
      ctx.lineTo(lastX, yOf(0));
      ctx.lineTo(xOf(x0), yOf(0));
      ctx.closePath();
    }
    return started;
  }

  /* ------------------------------------------------------------------ */
  /* histogram panel                                                     */
  /* ------------------------------------------------------------------ */
  function drawHist(canvas, spec) {
    var s = setup(canvas);
    if (!s) return;
    var ctx = s.ctx, w = s.w, h = s.h;
    var m = { l: 54, r: 14, t: 14, b: 40 };
    var box = { x0: m.l, y0: m.t, x1: w - m.r, y1: h - m.b };
    frame(ctx, w, h, m);

    var range = spec.range;
    var series = spec.series || [];
    var visible = [];
    var yMax = 0;
    series.forEach(function (se) {
      var hst = se.hist;
      if (!hst || !hst.bins) return;
      var bw = (hst.xmax - hst.xmin) / hst.nbins;
      var max = 0;
      for (var i = 0; i < hst.bins.length; i++) {
        var x = hst.xmin + (i + (hst.offset || 0) + 0.5) * bw;
        if (x < range[0] || x > range[1]) continue;
        if (hst.bins[i] > max) max = hst.bins[i];
      }
      visible.push({ se: se, hist: hst });
      yMax = Math.max(yMax, max);
    });
    series.forEach(function (se) {
      if (!se.fit) return;
      for (var i = 0; i <= 40; i++) {
        var x = range[0] + (range[1] - range[0]) * i / 40;
        yMax = Math.max(yMax, se.fit.counts(x));
      }
    });
    if (!(yMax > 0)) yMax = 1;
    yMax *= spec.logY ? 2.4 : 1.14;

    var xOf = function (x) { return box.x0 + (x - range[0]) / (range[1] - range[0]) * (box.x1 - box.x0); };
    var logY = !!spec.logY;
    var yMin = logY ? 0.5 : 0;
    var yOf = logY
      ? function (v) {
          var lo = Math.log10(yMin), hi = Math.log10(yMax);
          return box.y1 - (Math.log10(Math.max(v, yMin)) - lo) / (hi - lo) * (box.y1 - box.y0);
        }
      : function (v) { return box.y1 - (v - yMin) / (yMax - yMin) * (box.y1 - box.y0); };

    var xTicks = niceTicks(range[0], range[1], 6);
    var yTicks;
    if (logY) {
      yTicks = [];
      for (var e = Math.floor(Math.log10(yMin)); e <= Math.ceil(Math.log10(yMax)); e++) {
        var val = Math.pow(10, e);
        if (val >= yMin * 0.99 && val <= yMax) yTicks.push(val);
      }
    } else {
      yTicks = niceTicks(0, yMax, 5);
    }

    drawGrid(ctx, box, yTicks, xTicks, xOf, yOf);

    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    ctx.clip();

    if (spec.fitRange) {
      ctx.fillStyle = "rgba(11,61,145,.055)";
      ctx.fillRect(xOf(spec.fitRange[0]), box.y0, xOf(spec.fitRange[1]) - xOf(spec.fitRange[0]), box.y1 - box.y0);
      ctx.strokeStyle = "rgba(11,61,145,.35)";
      ctx.setLineDash([3, 3]);
      [spec.fitRange[0], spec.fitRange[1]].forEach(function (x) {
        ctx.beginPath(); ctx.moveTo(xOf(x), box.y0); ctx.lineTo(xOf(x), box.y1); ctx.stroke();
      });
      ctx.setLineDash([]);
    }
    (spec.highlight || []).forEach(function (hl) {
      ctx.fillStyle = hl.color || "rgba(176,0,0,.07)";
      ctx.fillRect(xOf(Math.max(hl.from, range[0])), box.y0,
        xOf(Math.min(hl.to, range[1])) - xOf(Math.max(hl.from, range[0])), box.y1 - box.y0);
    });

    visible.forEach(function (v) {
      var color = v.se.color || BLUE;
      if (spec.barMode) {
        var hh = v.hist;
        var bwv = (hh.xmax - hh.xmin) / hh.nbins;
        for (var bi = 0; bi < hh.bins.length; bi++) {
          var bx = hh.xmin + (bi + (hh.offset || 0) + 0.5) * bwv;
          if (bx < range[0] || bx > range[1] || !hh.bins[bi]) continue;
          var bwpx = Math.max(1, xOf(bx + bwv / 2) - xOf(bx - bwv / 2));
          ctx.fillStyle = hexA(color, 0.55);
          ctx.fillRect(xOf(bx) - bwpx / 2, yOf(hh.bins[bi]), bwpx, box.y1 - yOf(hh.bins[bi]));
        }
        return;
      }
      ctx.fillStyle = hexA(color, 0.13);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      if (stepPath(ctx, v.hist, xOf, yOf, range[0], range[1])) {
        ctx.fill();
        ctx.stroke();
      }
    });

    visible.forEach(function (v) {
      if (!v.se.fit) return;
      ctx.beginPath();
      var n = 360, started = false;
      for (var i = 0; i <= n; i++) {
        var x = range[0] + (range[1] - range[0]) * i / n;
        var y = v.se.fit.counts(x);
        if (!(y > 0) && logY) { started = false; continue; }
        var px = xOf(x), py = yOf(Math.max(y, yMin));
        if (!started) { ctx.moveTo(px, py); started = true; }
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = v.se.fitColor || TEAL;
      ctx.lineWidth = 2;
      ctx.stroke();
    });

    (spec.hlines || []).forEach(function (hl) {
      ctx.strokeStyle = hl.color || RED;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(box.x0, yOf(hl.y)); ctx.lineTo(box.x1, yOf(hl.y)); ctx.stroke();
      ctx.setLineDash([]);
    });

    ctx.restore();
    drawFrame(ctx, box);
    drawTicksX(ctx, box, xTicks, xOf, xTicks.length > 1 ? xTicks[1] - xTicks[0] : 1);
    drawTicksY(ctx, box, yTicks, yOf, yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1,
      logY ? function (v) { return "10" + sup(Math.round(Math.log10(v))); } : null);
    axisLabels(ctx, w, h, m, spec.xLabel, spec.yLabel);

    /* legend */
    if (series.length > 1 || (series[0] && series[0].label)) {
      var lx = box.x0 + 10, ly = box.y0 + 9;
      ctx.font = MONO_SM;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      series.forEach(function (se) {
        if (!se.label) return;
        ctx.strokeStyle = se.fitColor || se.color || TEAL;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + 14, ly); ctx.stroke();
        ctx.fillStyle = INK2;
        ctx.fillText(se.label, lx + 19, ly + 1);
        ly += 14;
      });
    }

    canvas._meta = { kind: "hist", box: box, range: range, series: series, logY: logY, yMin: yMin, yMax: yMax };
    if (!canvas._tipBound) {
      canvas._tipBound = true;
      canvas.addEventListener("mousemove", function (ev) { histTip(canvas, ev); });
      canvas.addEventListener("mouseleave", hideTip);
    }
  }

  function histTip(canvas, ev) {
    var meta = canvas._meta, rect = canvas.getBoundingClientRect();
    if (!meta) return;
    var px = ev.clientX - rect.left;
    var x = meta.range[0] + (px - meta.box.x0) / (meta.box.x1 - meta.box.x0) * (meta.range[1] - meta.range[0]);
    if (px < meta.box.x0 || px > meta.box.x1) { hideTip(); return; }
    var lines = [];
    meta.series.forEach(function (se) {
      var hst = se.hist;
      if (!hst || !hst.bins) return;
      var bw = (hst.xmax - hst.xmin) / hst.nbins;
      var i = Math.floor((x - hst.xmin) / bw) - (hst.offset || 0);
      if (i < 0 || i >= hst.bins.length) return;
      var c = hst.bins[i];
      var lo = hst.xmin + (i + (hst.offset || 0)) * bw;
      var hi = lo + bw;
      var fit = se.fit ? " · fit " + se.fit.counts((lo + hi) / 2).toFixed(0) : "";
      var name = se.label || hst.name || "";
      lines.push("<b>" + name + "</b> " + fmtRange(lo, hi, bw) + "<br>N = " + c + fit);
      if (se.fit) {
        lines.push("fit μ=" + se.fit.params[1].toFixed(4));
      }
    });
    if (!lines.length) { hideTip(); return; }
    showTip(lines.join("<br>"), ev.clientX, ev.clientY);
  }

  function fmtRange(lo, hi, bw) {
    var d = bw >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(bw)) + 1);
    return "[" + lo.toFixed(d) + ", " + hi.toFixed(d) + ")";
  }

  function hexA(hex, a) {
    var c = hex.replace("#", "");
    if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    var r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }

  function sup(n) {
    var map = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
    return String(n).split("").map(function (ch) { return map[ch] || ch; }).join("");
  }

  /* ------------------------------------------------------------------ */
  /* trend: value vs run with historical band                            */
  /* ------------------------------------------------------------------ */
  function drawTrend(canvas, spec) {
    var s = setup(canvas);
    if (!s) return;
    var ctx = s.ctx, w = s.w, h = s.h;
    var m = { l: 58, r: 12, t: 12, b: 38 };
    var box = { x0: m.l, y0: m.t, x1: w - m.r, y1: h - m.b };
    frame(ctx, w, h, m);

    var series = spec.series || [];
    if (!series.length) return;
    var runs = series.map(function (p) { return p.run; });
    var xMin = Math.min.apply(null, runs), xMax = Math.max.apply(null, runs);
    if (xMax === xMin) { xMin -= 1; xMax += 1; }
    var pad = Math.max(2, (xMax - xMin) * 0.12);
    xMin -= pad; xMax += pad;

    var yVals = [];
    series.forEach(function (p) {
      yVals.push(p.value);
      if (isFinite(p.err)) { yVals.push(p.value - p.err, p.value + p.err); }
      if (p.low != null) yVals.push(p.low);
      if (p.high != null) yVals.push(p.high);
    });
    if (spec.hardBand) {
      if (typeof spec.hardBand === "function") {
        runs.forEach(function (r) {
          var hb = spec.hardBand(r);
          yVals.push(hb[0], hb[1]);
        });
      } else {
        yVals.push(spec.hardBand[0], spec.hardBand[1]);
      }
    }
    var yLo = Math.min.apply(null, yVals), yHi = Math.max.apply(null, yVals);
    var span = yHi - yLo || Math.abs(yHi) * 0.02 || 1;
    yLo -= span * 0.18; yHi += span * 0.18;

    var xOf = function (x) { return box.x0 + (x - xMin) / (xMax - xMin) * (box.x1 - box.x0); };
    var yOf = function (y) { return box.y1 - (y - yLo) / (yHi - yLo) * (box.y1 - box.y0); };

    var xTicks = niceTicks(xMin, xMax, 4);
    var yTicks = niceTicks(yLo, yHi, 4);
    drawGrid(ctx, box, yTicks, xTicks, xOf, yOf);

    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    ctx.clip();

    /* check window */
    if (spec.checkRange) {
      ctx.fillStyle = "rgba(11,61,145,.06)";
      ctx.fillRect(xOf(spec.checkRange[0] - 0.5), box.y0,
        xOf(spec.checkRange[1] + 0.5) - xOf(spec.checkRange[0] - 0.5), box.y1 - box.y0);
    }

    /* historical band */
    var seg = [];
    function flush() {
      if (seg.length < 2) { seg = []; return; }
      ctx.beginPath();
      ctx.moveTo(xOf(seg[0].run), yOf(seg[0].high));
      for (var i = 1; i < seg.length; i++) ctx.lineTo(xOf(seg[i].run), yOf(seg[i].high));
      for (var j = seg.length - 1; j >= 0; j--) ctx.lineTo(xOf(seg[j].run), yOf(seg[j].low));
      ctx.closePath();
      ctx.fillStyle = "rgba(11,61,145,.13)";
      ctx.fill();
      ctx.strokeStyle = "rgba(11,61,145,.45)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      seg.forEach(function (p, i) { i ? ctx.lineTo(xOf(p.run), yOf(p.high)) : ctx.moveTo(xOf(p.run), yOf(p.high)); });
      ctx.stroke();
      ctx.beginPath();
      seg.forEach(function (p, i) { i ? ctx.lineTo(xOf(p.run), yOf(p.low)) : ctx.moveTo(xOf(p.run), yOf(p.low)); });
      ctx.stroke();
      seg = [];
    }
    series.forEach(function (p) {
      if (p.low == null || p.high == null) { flush(); return; }
      seg.push(p);
    });
    flush();

    /* hard band */
    if (spec.hardBand) {
      ctx.strokeStyle = "rgba(176,0,0,.5)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      for (var hi2 = 1; hi2 < series.length; hi2++) {
        var a = series[hi2 - 1], b = series[hi2];
        var hbA = typeof spec.hardBand === "function" ? spec.hardBand(a.run) : spec.hardBand;
        var hbB = typeof spec.hardBand === "function" ? spec.hardBand(b.run) : spec.hardBand;
        [0, 1].forEach(function (k) {
          ctx.beginPath();
          ctx.moveTo(xOf(a.run), yOf(hbA[k]));
          ctx.lineTo(xOf(b.run), yOf(hbA[k]));
          ctx.lineTo(xOf(b.run), yOf(hbB[k]));
          ctx.stroke();
        });
      }
      ctx.setLineDash([]);
    }

    /* points + error bars */
    series.forEach(function (p) {
      var isCheck = spec.checkRuns && spec.checkRuns[p.run];
      var isOut = p.status === "out";
      var colour = isOut && isCheck ? RED : (isOut ? "#b07a1e" : (isCheck ? TEAL : INK2));
      if (isFinite(p.err) && p.err > 0) {
        ctx.strokeStyle = colour;
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.moveTo(xOf(p.run), yOf(p.value - p.err));
        ctx.lineTo(xOf(p.run), yOf(p.value + p.err));
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.arc(xOf(p.run), yOf(p.value), isCheck ? 3.4 : 2.1, 0, Math.PI * 2);
      ctx.fillStyle = colour;
      ctx.fill();
      if (isOut && isCheck) {
        ctx.strokeStyle = RED;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(xOf(p.run), yOf(p.value), 5.6, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isOut) {
        ctx.strokeStyle = "rgba(176,122,30,.55)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(xOf(p.run), yOf(p.value), 3.6, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    ctx.restore();
    drawFrame(ctx, box);
    drawTicksX(ctx, box, xTicks, xOf, xTicks.length > 1 ? xTicks[1] - xTicks[0] : 1);
    drawTicksY(ctx, box, yTicks, yOf, yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1);
    axisLabels(ctx, w, h, m, spec.xLabel || "Run", spec.yLabel);

    canvas._meta = { kind: "trend", box: box, xMin: xMin, xMax: xMax, series: series, spec: spec };
    if (!canvas._tipBound) {
      canvas._tipBound = true;
      canvas.addEventListener("mousemove", function (ev) { trendTip(canvas, ev); });
      canvas.addEventListener("mouseleave", hideTip);
    }
  }

  function trendTip(canvas, ev) {
    var meta = canvas._meta, rect = canvas.getBoundingClientRect();
    if (!meta) return;
    var px = ev.clientX - rect.left;
    if (px < meta.box.x0 || px > meta.box.x1) { hideTip(); return; }
    var run = meta.xMin + (px - meta.box.x0) / (meta.box.x1 - meta.box.x0) * (meta.xMax - meta.xMin);
    var best = null, bd = 1e9;
    meta.series.forEach(function (p) {
      var d = Math.abs(p.run - run);
      if (d < bd) { bd = d; best = p; }
    });
    if (!best) { hideTip(); return; }
    var html = "<b>run " + best.run + "</b> · " + best.value.toFixed(meta.spec.digits == null ? 3 : meta.spec.digits) +
      (meta.spec.unit ? " " + meta.spec.unit : "");
    if (best.low != null) html += "<br>band [" + best.low.toFixed(meta.spec.digits) + ", " + best.high.toFixed(meta.spec.digits) + "]";
    if (best.status === "out") html += "<br><span style='color:#ff9b90'>× outside band</span>";
    showTip(html, ev.clientX, ev.clientY);
  }

  /* ------------------------------------------------------------------ */
  /* category bars (hit efficiency)                                      */
  /* ------------------------------------------------------------------ */
  function drawCat(canvas, spec) {
    var s = setup(canvas);
    if (!s) return;
    var ctx = s.ctx, w = s.w, h = s.h;
    var m = { l: 54, r: 14, t: 16, b: 40 };
    var box = { x0: m.l, y0: m.t, x1: w - m.r, y1: h - m.b };
    frame(ctx, w, h, m);

    var vals = spec.values, errs = spec.errors || [];
    var lo = spec.yMin, hi = spec.yMax;
    if (lo == null) {
      lo = Math.min.apply(null, vals);
      hi = Math.max.apply(null, vals);
      var pad = (hi - lo) * 0.6 || 0.005;
      lo -= pad; hi += pad;
    }
    var yOf = function (v) { return box.y1 - (v - lo) / (hi - lo) * (box.y1 - box.y0); };
    var yTicks = niceTicks(lo, hi, 4);
    var n = vals.length;
    var slot = (box.x1 - box.x0) / n;
    var xOf = function (i) { return box.x0 + slot * (i + 0.5); };

    drawGrid(ctx, box, yTicks, [], xOf, yOf);
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    ctx.clip();

    for (var i = 0; i < n; i++) {
      var bw = slot * 0.5;
      var x = xOf(i);
      if (spec.bands && spec.bands[i]) {
        var b = spec.bands[i];
        if (b && b.low != null) {
          ctx.fillStyle = "rgba(11,61,145,.14)";
          ctx.fillRect(x - bw / 2, yOf(b.high), bw, yOf(b.low) - yOf(b.high));
          ctx.strokeStyle = "rgba(11,61,145,.6)";
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x - bw / 2, yOf(b.high)); ctx.lineTo(x + bw / 2, yOf(b.high)); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(x - bw / 2, yOf(b.low)); ctx.lineTo(x + bw / 2, yOf(b.low)); ctx.stroke();
        }
      }
      var color = spec.colors && spec.colors[i] ? spec.colors[i] : TEAL;
      ctx.fillStyle = hexA(color, 0.22);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.fillRect(x - bw / 2, yOf(vals[i]), bw, box.y1 - yOf(vals[i]));
      ctx.strokeRect(x - bw / 2, yOf(vals[i]), bw, box.y1 - yOf(vals[i]));
      if (errs[i] > 0) {
        ctx.beginPath();
        ctx.moveTo(x, yOf(vals[i] - errs[i]));
        ctx.lineTo(x, yOf(vals[i] + errs[i]));
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 4, yOf(vals[i] + errs[i])); ctx.lineTo(x + 4, yOf(vals[i] + errs[i]));
        ctx.moveTo(x - 4, yOf(vals[i] - errs[i])); ctx.lineTo(x + 4, yOf(vals[i] - errs[i]));
        ctx.stroke();
      }
      ctx.fillStyle = INK2;
      ctx.font = MONO_SM;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(vals[i].toFixed(spec.digits == null ? 4 : spec.digits), x, yOf(vals[i]) - 5);
    }
    ctx.restore();
    drawFrame(ctx, box);
    drawTicksY(ctx, box, yTicks, yOf, yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1);
    ctx.font = MONO_SM;
    ctx.fillStyle = MUTED;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (var j = 0; j < n; j++) ctx.fillText(spec.labels[j], xOf(j), box.y1 + 8);
    axisLabels(ctx, w, h, m, spec.xLabel, spec.yLabel);
  }

  /* ------------------------------------------------------------------ */
  /* simple multiplicity bars (HNtrack)                                  */
  /* ------------------------------------------------------------------ */
  function drawBars(canvas, spec) {
    var s = setup(canvas);
    if (!s) return;
    var ctx = s.ctx, w = s.w, h = s.h;
    var m = { l: 54, r: 14, t: 16, b: 40 };
    var box = { x0: m.l, y0: m.t, x1: w - m.r, y1: h - m.b };
    frame(ctx, w, h, m);
    var hist = spec.hist;
    if (!hist || !hist.bins) return;
    var n = hist.bins.length;
    var max = Math.max.apply(null, hist.bins) * 1.12 || 1;
    var yOf = function (v) { return box.y1 - v / max * (box.y1 - box.y0); };
    var slot = (box.x1 - box.x0) / n;
    var xOf = function (i) { return box.x0 + slot * (i + 0.5); };
    var yTicks = niceTicks(0, max, 4);
    drawGrid(ctx, box, yTicks, [], xOf, yOf);
    ctx.save();
    ctx.beginPath(); ctx.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0); ctx.clip();
    for (var i = 0; i < n; i++) {
      var x = xOf(i);
      var bw = slot * 0.7;
      var hi = spec.highlight != null && i === spec.highlight;
      ctx.fillStyle = hi ? "rgba(11,61,145,.7)" : "rgba(47,79,127,.18)";
      ctx.strokeStyle = hi ? TEAL : BLUE;
      ctx.lineWidth = 1;
      ctx.fillRect(x - bw / 2, yOf(hist.bins[i]), bw, box.y1 - yOf(hist.bins[i]));
      ctx.strokeRect(x - bw / 2, yOf(hist.bins[i]), bw, box.y1 - yOf(hist.bins[i]));
    }
    ctx.restore();
    drawFrame(ctx, box);
    drawTicksY(ctx, box, yTicks, yOf, yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1);
    ctx.font = MONO_SM; ctx.fillStyle = MUTED; ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (var j = 0; j < n; j++) ctx.fillText(String(j), xOf(j), box.y1 + 8);
    axisLabels(ctx, w, h, m, spec.xLabel, spec.yLabel);
  }

  global.MDCCharts = { drawHist: drawHist, drawTrend: drawTrend, drawCat: drawCat, drawBars: drawBars, hideTip: hideTip };
})(typeof globalThis !== "undefined" ? globalThis : this);

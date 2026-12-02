/* =========================================================================
 * MDC CHECK DESK — page-onepass.js
 * Quick verdict page: package cards + side TOC + two-line error entries.
 * ========================================================================= */
(function () {
  "use strict";
  var APP = window.MDCApp;
  var S = APP.state;
  var $ = APP.$, $$ = APP.$$;

  function shortStatus(st) {
    if (st.cls !== "bad") return st.text;
    if (/RMS/.test(st.text)) return "RMS 越界";
    if (/σP/.test(st.text)) return "σP 越界";
    if (/TES|事例数/.test(st.text)) return "事例不足";
    if (/缺少/.test(st.text)) return "缺少产物";
    return "越界";
  }

  function pageForFamily(family) { return family === "calib" ? "oldcal.html" : "noise.html"; }

  function detailLink(run, q) {
    var key = APP.cardKeyOf(q.id);
    return APP.pageURL(pageForFamily(q.family), { run: run, item: key }, "item-" + key + "-" + run);
  }
  function pkgLink(run, family) {
    var items = APP.itemsOf(family);
    var key = APP.cardKeyOf(items[0].id);
    return APP.pageURL(pageForFamily(family), { run: run, item: key }, "item-" + key + "-" + run);
  }

  function itemRow(run, q) {
    var st = APP.itemStatus(run, q);
    var ref = APP.itemBandText(q, run);
    return '<tr class="row-' + st.cls + '" id="q-' + run + "-" + q.id + '">' +
      '<td class="q"><span class="qname">' + APP.esc(q.label) + '</span><code>' + q.id + "</code></td>" +
      '<td class="val">' + APP.itemValueText(q, run) + "</td>" +
      '<td class="ref">' + APP.esc(ref) + "</td>" +
      '<td class="st"><span class="pill ' + (st.cls === "off" ? "na" : st.cls) + '" title="' + APP.esc(st.text) + '">' +
        APP.esc(shortStatus(st)) + "</span></td>" +
      '<td class="lnk"><a href="' + APP.esc(detailLink(run, q)) + '">详情 →</a></td>' +
    "</tr>";
  }

  function packageCard(run, family) {
    var fam = APP.FAMILIES[family];
    var items = APP.itemsOf(family);
    var st = APP.packageStatus(run, family);
    var href = pkgLink(run, family);
    var rows = items.map(function (q) { return itemRow(run, q); }).join("");
    var note = "";
    if (family === "noise" && st.cls === "na" && st.text === "无产物") {
      note = '<p class="pkg-note">没有找到 <code>nhitRawStp</code> / <code>nhitRawOut</code> 等 noise_check 直方图。</p>';
    }
    return '<section class="pkg-card ' + family + '" id="pkg-' + run + "-" + family + '">' +
      '<header class="pkg-head"><div><span class="pkg-kicker">' + fam.name + " · " + fam.sub + "</span>" +
        '<h3>' + (family === "calib" ? "刻度 / 性能" : "噪声占有率") + "</h3></div>" +
        '<div class="pkg-side">' + APP.statusPill(st) +
          '<a class="pkg-link" href="' + APP.esc(href) + '">全部逐张 →</a></div></header>' +
      '<div class="table-wrap"><table class="check-table">' +
        "<thead><tr><th>检查项</th><th>值</th><th>参考</th><th>结论</th><th></th></tr></thead>" +
        "<tbody>" + rows + "</tbody></table></div>" +
      note +
      '<footer class="pkg-foot">判据来源：' + fam.file + "</footer></section>";
  }

  function runBlock(run) {
    var rs = APP.runStatus(run);
    var calib = APP.packageStatus(run, "calib");
    var noise = APP.packageStatus(run, "noise");
    return '<section class="run-block" id="run-' + run + '">' +
      '<header class="run-line"><span class="run-no">' + run + "</span>" +
        '<span class="run-tag">' + APP.esc(rs.text) + "</span>" +
        '<span class="run-meta">' + APP.dateOfRun(run) + " · oldcal " + APP.esc(calib.text) +
        " · noise " + APP.esc(noise.text) + "</span>" +
        '<a class="run-link" href="' + APP.esc(APP.pageURL("step.html")) + '">检查列表 →</a></header>' +
      '<div class="pkg-grid">' + packageCard(run, "calib") + packageCard(run, "noise") + "</div></section>";
  }

  function summary(res, ds) {
    var runs = ds.checkRuns;
    var ok = 0, bad = 0, na = 0;
    runs.forEach(function (r) {
      var st = APP.runStatus(r);
      if (st.cls === "ok") ok++;
      else if (st.cls === "bad") bad++;
      else na++;
    });
    var total = runs.length;
    var cls = bad ? "bad" : (ok === total ? "ok" : "warn");
    var seal = cls === "bad" ? "异常" : cls === "ok" ? "通过" : "复核";
    var title = bad ? (bad + " 个 run 不正确") : (ok === total ? ok + " 个 run 全部正确" : total + " 个 run 需复核");
    var badRuns = runs.filter(function (r) { return APP.runStatus(r).cls === "bad"; });
    var h3 = bad
      ? ("错误 ID：" + badRuns.join("、") + " 不正确")
      : (ok === total ? "直接结论：正确" : "直接结论：部分无法判断");
    var p = "数据区间 " + APP.dateOfRun(ds.runs[0]) + "–" + APP.dateOfRun(ds.runs[ds.runs.length - 1]) +
      " · 检查 " + ds.checkRuns.length + " 个 run · 算法 " + APP.esc(APP.algoName(res.config.algorithm || "mean_nsig"));
    return '<section class="summary onepass-summary">' +
      '<div class="summary-top"><div><h2>' + title + "</h2>" +
      '<div class="sub">' + p + "</div></div>" +
      '<div class="sub">' + res.summary.anomalies.length + " 个越界点</div></div>" +
      '<div class="verdict-banner ' + cls + '">' +
        '<div class="seal">' + seal + "</div><div><h3>" + h3 + "</h3><p>" + p + "</p></div>" +
        '<div class="meta">' + ok + " 正确<br>" + bad + " 不正确<br>" + na + " 无法判断</div></div></section>";
  }

  function errorBlock(res, ds) {
    var entries = [];
    ds.checkRuns.forEach(function (run) {
      ["calib", "noise"].forEach(function (family) {
        if (APP.packageStatus(run, family).cls !== "bad") return;
        var items = APP.itemsOf(family);
        var badItems = items.filter(function (q) { return APP.itemStatus(run, q).cls === "bad"; });
        if (!badItems.length) return;
        var first = badItems[0];
        var label = first.label + (badItems.length > 1 ? " 等" + badItems.length + "项" : "");
        var link = APP.pageURL(pageForFamily(family), { run: run, item: APP.cardKeyOf(first.id) },
          "item-" + APP.cardKeyOf(first.id) + "-" + run);
        entries.push(
          '<div class="error-entry">' +
            '<div class="error-msg">error: ' + APP.dateOfRun(run) + " " + APP.esc(label) + " " +
              APP.esc(APP.FAMILIES[family].name) + " 错误</div>" +
            '<div class="error-link"><a href="' + APP.esc(link) + '">请查看此包检查详细结果 →</a></div>' +
          "</div>");
      });
    });
    if (!entries.length) return "";
    return '<section class="error-block"><h3 class="error-title">错误</h3>' + entries.join("") + "</section>";
  }

  function tocHTML(ds) {
    var html = "";
    ds.checkRuns.forEach(function (run) {
      var rs = APP.runStatus(run);
      html += '<div class="toc-run ' + rs.cls + '"><a href="#run-' + run + '">run ' + run +
        " <span>" + APP.dateOfRun(run) + "</span></a></div>";
      html += '<ul class="toc-pkgs">';
      ["calib", "noise"].forEach(function (family) {
        html += '<li><a href="#pkg-' + run + "-" + family + '">' + APP.FAMILIES[family].name + "</a></li>";
      });
      html += "</ul>";
    });
    return html;
  }

  function render(ds, res) {
    $("#toc").innerHTML = '<div class="toc-title">目录</div>' + tocHTML(ds);
    var html = summary(res, ds) + errorBlock(res, ds);
    html += '<div class="section-head"><h3>逐 run / 逐项结论</h3>' +
      '<span class="hint">绿色正常 · 红色越界 · 灰色未启用或历史不足</span></div>';
    html += ds.checkRuns.map(runBlock).join("");
    $("#result").innerHTML = html;
  }

  function updateChrome(ds, s) {
    APP.setBadge(s.source === "demo" ? "演示数据" : "JSON · " + ds.runs.length + " runs", s.source !== "demo");
    var note;
    if (s.source === "demo") note = "<b>演示数据</b>：oldcal + noise；94208 故意注入异常。";
    else note = "<b>" + APP.esc(s.source === "disk" ? (s.load || "data") + " · JSON" : "导入的 JSON") + "</b>：" +
      ds.runs.length + " 个 run，检查 " + ds.checkRuns.length + " 个。";
    $("#datasetNote").innerHTML = note;
  }

  function setLoading(text) {
    $("#result").innerHTML = '<div class="loading on"><div class="spinner"></div>' +
      "<h4>RUNNING CHECK</h4><p>" + APP.esc(text || "正在拟合历史窗口与检查 run…") + "</p></div>";
  }

  var token = 0;
  function run() {
    var s = APP.collect();
    APP.applyToForm(s);
    var my = ++token;
    $("#runBtn").disabled = true;
    setLoading();
    var p = (!S.dataset || S.datasetSource !== s.source || s.source === "demo")
      ? APP.ensureDataset(s) : Promise.resolve(S.dataset);
    Promise.resolve(p).then(function (ds) {
      if (my !== token) return;
      S.datasetSource = s.source;
      try { APP.filterCheckRuns(ds, s.checkStart, s.checkEnd); } catch (e) {
        $("#result").innerHTML = '<div class="anomaly-empty">' + APP.esc(e.message) + "</div>";
        return;
      }
      S.dataset = ds;
      var res = APP.analyze(ds, s);
      render(ds, res);
      updateChrome(ds, s);
      try {
        var page = location.pathname.split("/").pop() || "onepass.html";
        history.replaceState(null, "", APP.pageURL(page));
      } catch (e) { /* ignore */ }
    }).catch(function (err) {
      $("#result").innerHTML = '<div class="anomaly-empty">载入失败：' + APP.esc(err.message) + "</div>";
    }).then(function () { $("#runBtn").disabled = false; });
  }

  function bind() {
    $("#runBtn").onclick = run;
    var t = APP.debounce(run, 500);
    ["#startRun", "#endRun", "#checkStartRun", "#checkEndRun", "#cfgM", "#cfgN", "#cfgMinRuns", "#cfgBand"].forEach(function (sel) {
      var el = $(sel); if (el) el.addEventListener("change", t);
    });
    var algoEl = $("#algoSelect");
    if (algoEl) algoEl.addEventListener("change", function () { APP.updateAlgoParams(); t(); });
    $("#pkgList").addEventListener("change", t);
    APP.bindDateSync();

    APP.bindSourceButtons(run, function () { $("#fileInput").click(); });
    $("#pickFilesBtn").onclick = function () { $("#fileInput").click(); };
    $("#fileInput").onchange = function (ev) {
      var files = ev.target.files;
      if (!files || !files.length) return;
      setLoading("读取 " + files.length + " 个 JSON…");
      APP.importFiles(files).then(function (ds) {
        S.settings.source = "local";
        APP.persist();
        S.dataset = ds; S.datasetSource = "local";
        run();
      }).catch(function (err) { APP.toast("导入失败：" + err.message); });
      ev.target.value = "";
    };
    $("#loadDiskBtn").onclick = function () {
      setLoading("读取 data/manifest.json…");
      APP.loadDisk("data").then(function (ds) {
        S.settings.source = "disk"; S.settings.load = "data";
        APP.persist();
        S.dataset = ds; S.datasetSource = "disk";
        run();
      }).catch(function (err) { APP.toast("读取 data/ 失败：" + err.message); run(); });
    };
  }

  function init() {
    APP.initChrome();
    S.settings = APP.loadStored();
    APP.parseQuery();
    APP.applyToForm(S.settings);
    bind();
    APP.updateAlgoParams();
    run();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

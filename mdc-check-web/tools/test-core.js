/* Headless sanity test for the MDC check engine.
 * Run:  node tools/test-core.js
 */
const path = require("path");
const CORE = require(path.join(__dirname, "..", "assets", "core.js"));
const DEMO = require(path.join(__dirname, "..", "assets", "demo.js"));

function show(run, res) {
  const a = res.analysis;
  const v = a.values;
  console.log(
    `run ${run}  ${res.judgment.status.toUpperCase()}  ` +
    `reso=${CORE.fmt(v.reso, 1)}  rms=${CORE.fmt(v.rms, 1)}  ` +
    `pcms=${CORE.fmt(v.pcms, 2)}  pmean=${CORE.fmt(v.pmean, 4)}  ` +
    `effRec=${CORE.fmt(v.effRec, 4)}  bbeff=${CORE.fmt(v.bbeffRec, 4)}  ` +
    `effStep=${CORE.fmt(v.effDet2, 4)}  effOut=${CORE.fmt(v.effDet3, 4)}  ` +
    `noise=${CORE.fmt(v.noiseRatio, 5)}  z0=${CORE.fmt(v.z0, 3)}`
  );
  if (a.fits.reso) {
    console.log(`   reso fit: chi2/ndf=${a.fits.reso.red.toFixed(2)} f=${a.fits.reso.params[2].toFixed(3)} ` +
      `s1=${(a.fits.reso.params[3] * 1000).toFixed(1)} s2=${(a.fits.reso.params[4] * 1000).toFixed(1)}`);
  }
  if (a.fits.pcms) {
    console.log(`   pcms fit: chi2/ndf=${a.fits.pcms.red.toFixed(2)} mu=${a.fits.pcms.params[1].toFixed(5)} ` +
      `sigma=${(a.fits.pcms.params[2] * 1000).toFixed(2)} alpha=${a.fits.pcms.params[3].toFixed(2)} n=${a.fits.pcms.params[4].toFixed(2)}`);
  }
  a.flags.forEach(f => console.log(`   [${f.level}] ${f.text}`));
  res.judgment.outs.forEach(o => console.log(`   [band] ${o.q.id} ${o.b.value.toFixed(4)} out [${o.b.low}, ${o.b.high}] dev=${o.b.dev.toFixed(2)}`));
  console.log(`   advice: ${res.advice.verdict}`);
}

console.log("=== demo dataset (full 94180..94208, check 94207..94208) ===");
const ds = DEMO.buildDataset({ start: 94180, end: 94208, checkStart: 94207, checkEnd: 94208 });
const out = CORE.analyzeDataset(ds, CORE.defaultConfig());
console.log(`runs=${ds.runs.length} check=${ds.checkRuns.join(",")} elapsed=${out.elapsedMs.toFixed(0)}ms`);
show(94207, out.results[94207]);
show(94208, out.results[94208]);
console.log("summary", out.summary.counts, "anomalies", out.summary.anomalies.length);

console.log("\n=== only check runs (no history) ===");
const ds2 = DEMO.buildDataset({ start: 94207, end: 94208, checkStart: 94207, checkEnd: 94208 });
const out2 = CORE.analyzeDataset(ds2, CORE.defaultConfig());
[94207, 94208].forEach(r => console.log(r, out2.results[r].judgment.status,
  "insufficient:", out2.results[r].judgment.insufficient.map(x => x.q.id).join(",")));

console.log("\n=== assertions ===");
const assert = require("assert");
assert(out.results[94207].judgment.status !== "bad", "94207 should not be bad");
assert(out.results[94208].judgment.status === "bad", "94208 should be bad");
assert(out.results[94207].analysis.values.reso > 80 && out.results[94207].analysis.values.reso < 160, "reso in range");
assert(Math.abs(out.results[94207].analysis.values.pcms - 6.0) < 0.6, "pcms near 6");
assert(out.results[94208].analysis.flags.some(f => f.code === "rms"), "94208 hard rms flag");
console.log("all assertions passed");

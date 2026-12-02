#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""root2json.py — turn hist<run>.root files into the JSON view used by index.html.

The ROOT files stay the source of truth. This script only projects the
histograms the check page needs (plus a few optional reference numbers from
fitResults.txt) into one small JSON per run and a manifest.

Backends
--------
1. uproot  (pip install uproot awkward)   — no ROOT installation needed
2. PyROOT  (BOSS / CMSSW style environment) — used automatically if uproot
   is missing

Usage
-----
    python tools/root2json.py --indir hist --range 94207-94208 --outdir data
    python tools/root2json.py --indir hist                 # check window = all
    python tools/root2json.py --selftest                   # no ROOT needed

Output
------
    data/manifest.json
    data/94207.json
    ...

The page treats every run found in the directory as possible history and uses
only the runs inside --range for the verdict.
"""
from __future__ import print_function

import argparse
import glob
import json
import math
import os
import re
import sys
import time

SCHEMA = 1

# Histograms used by the page. Missing ones are simply skipped and reported.
WANTED = [
    # calibration / performance family (MdcPerfData)
    "TesAll", "HResAllAve", "HResAllInc", "HResAllExc",
    "HPCMS", "HP_Pos_cms", "HP_Neg_cms", "HP", "HPMax", "HPMax_Cms",
    "HNtrack", "HNtrackCal", "BbTrkFlg", "HNhitsCal", "HNhitsRec",
    "hitEffAll", "hitEffRec", "nRawHit", "dz",
    # noise family (MdcNoiseAlg), used if present
    "nhitRawStp", "nhitRawStpTch", "nhitRawOut", "nhitRawOutTch",
]

# Large per-wire histograms: keep only the marker region (ROOT bins 6741..6800).
WINDOWED = {"hitEffAll": (6740, 6800), "hitEffRec": (6740, 6800)}
# Big multiplicity histogram: merge bins to keep the JSON small; sums are kept.
REBIN = {"nRawHit": 8}


# ---------------------------------------------------------------------------
# backend abstraction
# ---------------------------------------------------------------------------
class _UprootBackend(object):
    name = "uproot"

    def __init__(self):
        import uproot  # noqa: F401
        self._uproot = uproot

    def open(self, path):
        return _UprootFile(self._uproot.open(path))


class _UprootFile(object):
    def __init__(self, f):
        self.f = f
        self.paths = {}
        try:
            keys = f.keys(recursive=True)
        except TypeError:
            keys = f.keys()
        for key in keys:
            base = key.split("/")[-1].split(";")[0]
            self.paths.setdefault(base, key)

    def get(self, name):
        path = self.paths.get(name)
        if path is None:
            return None
        try:
            return self.f[path]
        except Exception:
            return None

    def close(self):
        try:
            self.f.close()
        except Exception:
            pass


def _uproot_hist(obj):
    edges = obj.axis().edges()
    values = obj.values(flow=False)
    nbins = len(values)
    xmin, xmax = float(edges[0]), float(edges[-1])
    try:
        entries = float(obj.member("fEntries"))
    except Exception:
        entries = float(sum(values))
    bins = [_num(v) for v in values]
    return dict(nbins=nbins, xmin=xmin, xmax=xmax, entries=entries, bins=bins)


class _PyRootBackend(object):
    name = "PyROOT"

    def __init__(self):
        import ROOT  # noqa: F401
        ROOT.PyConfig.IgnoreCommandLineOptions = True
        ROOT.gROOT.SetBatch(True)
        self._root = ROOT

    def open(self, path):
        return _PyRootFile(self._root.TFile.Open(path))


class _PyRootFile(object):
    def __init__(self, f):
        self.f = f
        self.names = {}
        if not f or f.IsZombie():
            return
        self._walk(f)

    def _walk(self, node):
        for key in node.GetListOfKeys():
            obj = key.ReadObj()
            name = obj.GetName()
            self.names.setdefault(name, obj)
            if obj.InheritsFrom("TDirectory"):
                self._walk(obj)

    def get(self, name):
        return self.names.get(name)

    def close(self):
        try:
            if self.f:
                self.f.Close()
        except Exception:
            pass


def _pyroot_hist(h):
    nbins = h.GetNbinsX()
    xmin = h.GetXaxis().GetXmin()
    xmax = h.GetXaxis().GetXmax()
    edges = [h.GetXaxis().GetBinLowEdge(i) for i in range(1, nbins + 2)]
    bins = [_num(h.GetBinContent(i)) for i in range(1, nbins + 1)]
    return dict(nbins=nbins, xmin=float(xmin), xmax=float(xmax),
                entries=float(h.GetEntries()), bins=bins)


def _num(v):
    try:
        f = float(v)
    except Exception:
        return 0
    if abs(f - round(f)) < 1e-9:
        return int(round(f))
    return round(f, 6)


def pick_backend():
    try:
        return _UprootBackend()
    except Exception:
        pass
    try:
        return _PyRootBackend()
    except Exception:
        return None


# ---------------------------------------------------------------------------
# histogram post-processing
# ---------------------------------------------------------------------------
def window_hist(hist, first, last):
    """Keep ROOT bins [first, last] (1-based, inclusive), remember the offset."""
    off = first - 1
    nb = last - first + 1
    bins = hist["bins"]
    if len(bins) < last:
        return None
    out = dict(hist)
    out["nbins"] = hist["nbins"]
    out["offset"] = off
    out["bins"] = bins[off:off + nb]
    out["window"] = [first, last]
    return out


def rebin_hist(hist, factor):
    bins = hist["bins"]
    n = len(bins) // factor
    if n < 1:
        return hist
    merged = [0] * n
    for i in range(n * factor):
        merged[i // factor] += bins[i]
    bw = (hist["xmax"] - hist["xmin"]) / hist["nbins"]
    out = dict(hist)
    out["nbins"] = n
    out["xmax"] = hist["xmin"] + n * factor * bw
    out["bins"] = merged
    out["rebin"] = factor
    return out


def uniform(hist):
    # we only store uniform binning; the page assumes it
    return hist["nbins"] > 0 and hist["xmax"] > hist["xmin"]


# ---------------------------------------------------------------------------
# fitResults.txt (optional reference values)
# ---------------------------------------------------------------------------
KEYS1 = ["reso", "rms", "plab", "plabErr", "pcms", "pcmsErr"]
KEYS2 = ["pmean", "pmeanErr", "ppos", "pposErr", "pneg", "pnegErr"]
KEYS3 = ["effRec", "effRecErr", "bbeffRec", "bbeffRecErr", "effCal", "effCalErr"]
KEYS4 = ["effDet1", "effDet1Err", "effDet2", "effDet2Err", "effDet3", "effDet3Err"]
KEYS5 = ["noiseRatio", "noiseRatioErr", "z0", "z0Err", "z0sig", "z0sigErr"]


def parse_fit_results(path):
    """run -> {quantity: value}; mirrors steps/check.py::parse_fit_results."""
    if not path or not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", errors="replace") as fh:
            lines = [ln for ln in fh.read().splitlines() if ln.strip()]
    except Exception:
        return {}
    out = {}
    i = 0
    while i < len(lines):
        toks = lines[i].split()
        if len(toks) >= 8 and toks[0].isdigit() and toks[1] in ("GOOD", "FAIL") and i + 4 < len(lines):
            try:
                run = int(toks[0])
                vals = {}
                for k, v in zip(KEYS1, toks[2:8]):
                    vals[k] = float(v)
                groups = [(lines[i + 1], KEYS2), (lines[i + 2], KEYS3),
                          (lines[i + 3], KEYS4), (lines[i + 4], KEYS5)]
                for line, keys in groups:
                    nums = []
                    for tok in line.split():
                        try:
                            nums.append(float(tok))
                        except ValueError:
                            nums.append(float("nan"))
                    for k, v in zip(keys, nums):
                        vals[k] = v
                keep = dict((k, vals[k]) for k in
                            ("reso", "rms", "plab", "pcms", "pmean", "ppos", "pneg",
                             "effRec", "bbeffRec", "effCal", "effDet1", "effDet2",
                             "effDet3", "noiseRatio", "z0", "z0sig")
                            if k in vals and math.isfinite(vals[k]))
                keep["flag"] = toks[1]
                out[run] = keep
                i += 5
                continue
            except Exception:
                pass
        i += 1
    return out


# ---------------------------------------------------------------------------
# conversion
# ---------------------------------------------------------------------------
def discover(indir):
    found = []
    for path in glob.glob(os.path.join(indir, "hist*.root")):
        m = re.search(r"hist(\d+)\.root$", os.path.basename(path))
        if m:
            found.append((int(m.group(1)), path))
    found.sort()
    return found


def convert_one(backend, path, run):
    f = backend.open(path)
    if not f:
        return None, ["cannot open"]
    notes = []
    hists = {}
    try:
        for name in WANTED:
            obj = f.get(name)
            if obj is None:
                continue
            try:
                hist = _uproot_hist(obj) if backend.name == "uproot" else _pyroot_hist(obj)
            except Exception as exc:
                notes.append("%s: %s" % (name, exc))
                continue
            if not uniform(hist):
                notes.append("%s: non-uniform or empty axis, skipped" % name)
                continue
            if name in REBIN and hist["nbins"] > 800:
                hist = rebin_hist(hist, REBIN[name])
            if name in WINDOWED:
                hist = window_hist(hist, WINDOWED[name][0], WINDOWED[name][1])
                if hist is None:
                    notes.append("%s: too few bins for window" % name)
                    continue
            hists[name] = hist
    finally:
        f.close()
    if not hists:
        notes.append("no wanted histogram found")
    data = {
        "run": run,
        "source": os.path.basename(path),
        "schema": SCHEMA,
        "histograms": hists,
    }
    return data, notes


def write_json(path, obj):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Convert hist<run>.root to the MDC CHECK DESK JSON view.")
    ap.add_argument("--indir", help="directory containing hist<run>.root")
    ap.add_argument("--outdir", default="data", help="output directory (default: data)")
    ap.add_argument("--range", dest="range_", help="check window, e.g. 94207-94208")
    ap.add_argument("--fitresults", help="path to fitResults.txt (optional reference values)")
    ap.add_argument("--limit", type=int, help="only convert the first N runs (debug)")
    ap.add_argument("--selftest", action="store_true", help="write a synthetic dataset, no ROOT needed")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args(argv)

    if args.selftest:
        return selftest(args)

    if not args.indir:
        ap.error("--indir is required (or use --selftest)")

    backend = pick_backend()
    if backend is None:
        print("error: neither uproot nor PyROOT is available.", file=sys.stderr)
        print("  pip install uproot awkward", file=sys.stderr)
        print("  # or run inside an environment that provides import ROOT", file=sys.stderr)
        return 2

    runs = discover(args.indir)
    if not runs:
        print("error: no hist<run>.root found in %s" % args.indir, file=sys.stderr)
        return 2
    if args.limit:
        runs = runs[:args.limit]

    check_runs = [r for r, _ in runs]
    if args.range_:
        m = re.match(r"^\s*(\d+)\s*[-:]\s*(\d+)\s*$", args.range_)
        if not m:
            print("error: --range must look like 94207-94208", file=sys.stderr)
            return 2
        lo, hi = int(m.group(1)), int(m.group(2))
        if lo > hi:
            lo, hi = hi, lo
        check_runs = [r for r, _ in runs if lo <= r <= hi]
        if not check_runs:
            print("error: no run inside %d-%d" % (lo, hi), file=sys.stderr)
            return 2

    fit_path = args.fitresults
    if not fit_path:
        for cand in (os.path.join(args.indir, "fitResults.txt"),
                     os.path.join(args.indir, os.pardir, "plot", "fitResults.txt"),
                     os.path.join(args.indir, "..", "..", "plot", "fitResults.txt")):
            if os.path.isfile(cand):
                fit_path = cand
                break
    reference = parse_fit_results(fit_path)
    if reference and not args.quiet:
        print("  reference: %s (%d runs)" % (fit_path, len(reference)))

    os.makedirs(args.outdir, exist_ok=True)
    manifest_files = {}
    written = []
    failed = []
    t0 = time.time()
    for run, path in runs:
        try:
            data, notes = convert_one(backend, path, run)
        except Exception as exc:
            failed.append((run, str(exc)))
            continue
        if not data:
            failed.append((run, "; ".join(notes)))
            continue
        if run in reference:
            data["reference"] = reference[run]
        name = "%d.json" % run
        write_json(os.path.join(args.outdir, name), data)
        manifest_files[str(run)] = name
        written.append(run)
        if notes and not args.quiet:
            print("  run %d: %s" % (run, "; ".join(notes)))

    manifest = {
        "schema": SCHEMA,
        "generated": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "source": os.path.abspath(args.indir),
        "backend": backend.name,
        "runs": sorted(written),
        "checkRuns": sorted(check_runs),
        "files": manifest_files,
        "counts": {"runs": len(written), "failed": len(failed)},
    }
    write_json(os.path.join(args.outdir, "manifest.json"), manifest)

    total = sum(os.path.getsize(os.path.join(args.outdir, f)) for f in os.listdir(args.outdir)
                if f.endswith(".json"))
    if not args.quiet:
        print("")
        print("  backend : %s" % backend.name)
        print("  runs    : %d written, %d failed" % (len(written), len(failed)))
        print("  window  : %d-%d (%d run(s))" % (check_runs[0], check_runs[-1], len(check_runs)))
        print("  output  : %s (%.1f KB)" % (os.path.abspath(args.outdir), total / 1024.0))
        print("  next    : python tools/serve.py --data %s" % args.outdir)
    if failed:
        for run, why in failed[:10]:
            print("  ! run %d: %s" % (run, why), file=sys.stderr)
        return 1
    return 0


# ---------------------------------------------------------------------------
# selftest: synthetic JSON, validates the schema without ROOT
# ---------------------------------------------------------------------------
def selftest(args):
    outdir = args.outdir if args.outdir != "data" else "data-selftest"
    os.makedirs(outdir, exist_ok=True)
    try:
        import numpy as np
    except Exception:
        print("error: selftest needs numpy", file=sys.stderr)
        return 2

    def hist(name, nbins, xmin, xmax, total, fn, varname=None):
        edges = np.linspace(xmin, xmax, nbins + 1)
        centers = 0.5 * (edges[:-1] + edges[1:])
        shape = np.maximum(fn(centers), 0)
        shape = shape / shape.sum() * total
        vals = np.random.default_rng(12345).poisson(shape)
        return {"nbins": nbins, "xmin": float(xmin), "xmax": float(xmax),
                "entries": float(total), "bins": [int(v) for v in vals]}

    g = lambda mu, s: (lambda x: np.exp(-0.5 * ((x - mu) / s) ** 2) / s)
    runs = list(range(94200, 94209))
    files = {}
    for run in runs:
        rng = np.random.default_rng(run)
        hists = {
            "HResAllAve": hist("HResAllAve", 200, -1, 1, 26000,
                               lambda x: 0.72 * g(0, .075)(x) + 0.28 * g(0, .21)(x)),
            "HPCMS": hist("HPCMS", 2400, 0, 3, 16000, g(2.35, .006)),
            "HP_Pos_cms": hist("HP_Pos_cms", 2400, 0, 3, 16000, g(2.351, .006)),
            "HP_Neg_cms": hist("HP_Neg_cms", 2400, 0, 3, 16000, g(2.349, .006)),
            "HNtrack": {"nbins": 10, "xmin": -0.5, "xmax": 9.5, "entries": 16000,
                        "bins": [120, 3300, 11300, 1000, 200, 50, 20, 5, 4, 1]},
            "BbTrkFlg": {"nbins": 100, "xmin": 0, "xmax": 6, "entries": 430000,
                         "bins": [430000] + [0] * 99},
            "HNhitsCal": {"nbins": 100, "xmin": -0.5, "xmax": 99.5, "entries": 313600,
                          "bins": [0] * 100},
            "TesAll": {"nbins": 2000, "xmin": 0, "xmax": 2000, "entries": 470000},
            "dz": hist("dz", 2000, -500, 500, 15000, g(0.1, 10.2)),
            # noise_check family, so the one-pass page has both packages
            "nhitRawStp": hist("nhitRawStp", 200, 0, 160, 2000, g(24 + 0.0026 * 1288, 3.4)),
            "nhitRawOut": hist("nhitRawOut", 200, 0, 300, 2000, g(46 + 0.0019 * 5024, 6.0)),
            "nhitRawStpTch": hist("nhitRawStpTch", 200, 0, 200, 2000, g(24 + 0.0032 * 1288, 3.8)),
            "nhitRawOutTch": hist("nhitRawOutTch", 200, 0, 340, 2000, g(46 + 0.0023 * 5024, 6.5)),
        }
        allbins = [0] * 6800
        recbins = [0] * 6800
        for wire in range(6796):
            allbins[wire] = 2400 + int(50 * np.sin(wire))
            recbins[wire] = int(allbins[wire] * 0.972)
        allbins[6796], recbins[6796] = 4800000, 4660000
        allbins[6797], recbins[6797] = 5100000, 4955000
        allbins[6798], recbins[6798] = 3900000, 3795000
        hists["hitEffAll"] = {"nbins": 6800, "xmin": -0.5, "xmax": 6799.5,
                              "offset": 6740, "bins": allbins[6740:6800], "entries": 0}
        hists["hitEffRec"] = {"nbins": 6800, "xmin": -0.5, "xmax": 6799.5,
                              "offset": 6740, "bins": recbins[6740:6800], "entries": 0}
        raw = [0] * 6797
        for nh in rng.normal(122, 11, 900).astype(int):
            if 0 <= nh < 6797:
                raw[nh] += 1
        hists["nRawHit"] = {"nbins": 6797, "xmin": -0.5, "xmax": 6796.5,
                            "entries": 900, "bins": raw}
        name = "%d.json" % run
        write_json(os.path.join(outdir, name),
                   {"run": run, "source": "selftest", "schema": SCHEMA, "histograms": hists})
        files[str(run)] = name

    manifest = {
        "schema": SCHEMA, "generated": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "source": "selftest", "backend": "numpy", "runs": runs,
        "checkRuns": [94207, 94208], "files": files, "counts": {"runs": len(runs)},
    }
    write_json(os.path.join(outdir, "manifest.json"), manifest)

    # round-trip validation
    with open(os.path.join(outdir, "94207.json"), encoding="utf-8") as fh:
        back = json.load(fh)
    assert back["histograms"]["HPCMS"]["nbins"] == 2400
    print("selftest OK -> %s (%d runs)" % (os.path.abspath(outdir), len(runs)))
    print("open index.html and choose '选择文件...' with all JSONs, or serve the folder.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

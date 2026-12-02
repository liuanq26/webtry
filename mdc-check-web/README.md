# MDC CHECK DESK

BESIII MDC 数据质量检查台，拆成三个页面：

| 页面 | 做什么 |
|---|---|
| **`index.html`** | 主页：选区间、数据源、判异参数，决定走一键还是分步 |
| **`onepass.html`** | 一键检查：按 `oldcal_check` / `noise_check` 分组，每一项直接给“正确 / 不正确 / 无法判断”，每行都带链接进分步页的对应图 |
| **`step.html`** | 检查列表：参数和原来一致，逐张滚动看拟合、历史带和建议；支持 `?run=…&item=…` 深链接 |

页面是纯 HTML/CSS/JS，没有构建步骤。双击 `index.html` 就能用；内置合成演示数据，
其中 **94208 是故意做坏的**（RMS 越界 + σP / 效率 / z0 / 噪声占有率偏离历史带）。

![主页](preview.png)

---

## 30 秒开始

### 只看演示

双击 `index.html`，选“一键检查”或“检查列表”。主页、一键页、分步页共用同一份区间与参数。

### 看真实数据

```bash
# 1) 转换：hist/ 下有多少 hist*.root 就转多少
pip install uproot awkward          # 或直接用 BOSS 环境里的 PyROOT
python tools/root2json.py --indir hist --range 94207-94208 --outdir data

# 2) 起本地静态服务（浏览器不允许 file:// 页面 fetch 本地 JSON）
python tools/serve.py --data data
#    打开终端打印的地址（自动带 ?load=data）

# 3) 在主页点“读取 data/”，或直接打开
#    http://127.0.0.1:8765/onepass.html?load=data
```

不想起服务：主页 / 一键页都支持 **导入 JSON → 选择文件…**，多选 `manifest.json` 和所有
`<run>.json`。导入的数据会存进浏览器 IndexedDB，三个页面之间不用重复选择。

> `--range` 只决定“哪些 run 出结论”。目录里的其它 run 仍会转换，并作为统计判异的历史窗口。

---

## 一键检查怎么读

顶部先给总判断：`X 个 run 正确 / Y 个不正确 / Z 个无法判断`。

![一键检查](preview-onepass.png)

下面每个 run 一块，分两个软件包：

- **oldcal_check**（刻度 / 性能）：`reso`、`rms`、`σP`、`pmean`、`e⁺/e⁻`、`p_lab`、
  `effRec`、`bbeffRec`、`effCal`、`effDet1/2/3`、`noiseRatio`、`z0`、`z0sig`。
- **noise_check**（噪声占有率）：`occStp`、`occOut`、`occStp_T`、`occOut_T`。

每行四件事：

```
检查项 | 值 | 参考（历史带 / 硬阈值） | 结论 | 详情 →
```

- 结论只有四种：`正常（+0.3σ）`、`越界`、`未启用`、`无法判断（历史不足 / 缺少产物）`。
- “详情”链接到 `step.html?run=…&item=…`，分步页会直接滚到那张卡片并高亮。
- 包标题旁的“全部逐张”进入该 run 的第一张分步卡片。

如果 `hist<run>.root` 里只有 oldcal 的 `common` 目录（没有 `nhitRawStp` 等），
noise 包会标成 **无产物**，而不是硬判成“不正确”。这是 normal 的：noise_check 需要它自己的
`MdcNoiseAlg` 产物。

---

## 检查列表

参数与原来完全一致：区间、`m`、`n`、`min_runs`、`min_rel_band`、检查项开关。

每个 run 依次是：

| # | 卡片 | 直方图 | 拟合 | 对应源码 |
|---|---|---|---|---|
| 01 | 空间分辨率 | `HResAllAve` | 双高斯 | check_pdf.cpp:385–409 |
| 02 | 动量分辨率 σP | `HPCMS` | Crystal Ball | check_pdf.cpp:411–446 |
| 03 | e⁺ / e⁻ 动量 | `HP_Pos_cms`、`HP_Neg_cms` | 两个 CB | check_pdf.cpp:448–464 |
| 04 | 重建效率 | `HNtrack`、`BbTrkFlg` | 计数比值 | check_pdf.cpp:475–497 |
| 05 | 击中效率 | `hitEffAll`、`hitEffRec` | marker bin 比值 | check_pdf.cpp:499–526 |
| 06 | 原始击中数 / 噪声 | `nRawHit` | 无（对数图） | check_pdf.cpp:528–547 |
| 07 | z0 | `dz` | 高斯 | check_pdf.cpp:549–570 |
| 08 | 噪声占有率 · T&Q | `nhitRawStp`、`nhitRawOut` | 无（趋势带） | plot_pdf.cpp:223–246 |
| 09 | 噪声占有率 · T | `nhitRawStpTch`、`nhitRawOutTch` | 无（趋势带） | plot_pdf.cpp:223–246 |

每 9 张之后一张“小结”。顶部工具条可以按 run 跳、跳到某个检查项、上一张/下一张、自动播放。

![检查列表](preview-step.png)

深链接：

```
step.html?run=94208&item=pcms
step.html?run=94208&item=occ-tq#item-occ-tq-94208
```

`item` 取值：`reso`、`pcms`、`pposneg`、`eff`、`hiteff`、`noise`、`z0`、`occ-tq`、`occ-t`。

---

## 判据

### 1. 硬阈值（`check_pdf.cpp`）

```
TesAll entries < 200                     -> 跳过
RMS  ∉ [110, 140] µm                     -> FAIL
σP   ∉ 按 run 分段的能窗                 -> FAIL
```

94xxx 的 `σP` 能窗是 `[3, 8] MeV/c`；更大 run 回落到 `[4, 14]`。

### 2. 历史窗口（`steps/check.py::evaluate`）

```
history = 当前 run 之前、有该量的最近 m 个 run
band = mean(history) ± n * sample_sigma
若 band 宽度 < 2 * |mean| * min_rel_band，则 band = mean ± |mean| * min_rel_band
value 落在 band 外 -> 异常
```

默认：`m=200, n=1.0, min_runs=5, min_rel_band=0.01`；启用的量与 `Parameter.txt` 一致
（oldcal 的 8 项 + noise 的 4 项）。

`min_rel_band` 生效时页面用“有效 sigma”算偏差，保证“在带内”一定对应 `|dev| < n`。

### 3. 噪声占有率（`noise_check/plot_pdf.cpp`）

```
occStp   = (mean(nhitRawStp)    - 24) / 1288
occOut   = (mean(nhitRawOut)    - 46) / 5024
occStp_T = (mean(nhitRawStpTch) - 24) / 1288
occOut_T = (mean(nhitRawOutTch) - 46) / 5024
```

误差取 `RMS/√N / wires`；随后走同一套 `mean ± nσ` 历史带。注意 `noise_check` 会跳过
`nhitRawStp` 少于 50 个事例的 run，页面会标“历史/统计不可用”。

### 4. 拟合质量

双高斯 / CB / 高斯都用分 bin 泊松似然；页面给出 `χ²/ndf`。`χ²/ndf > 6` 降级为“告警”。

---

## 数据链路

```
hist94207.root
   │  oldcal: TFolder common / ResQ / time / adc / resolution / resAve / momPhi / res2d
   │  noise : TFolder all（nhitRawStp 等）
   ▼
tools/root2json.py        uproot 或 PyROOT，只取判据要用的直方图
   ▼
data/94207.json + data/manifest.json
   ▼
index.html / onepass.html / step.html
```

为什么保留 ROOT、JSON 只做视图：

- ROOT 是原程序的母语；`check_pdf.cpp` 直接 `TFolder::FindObjectAny`，改 JSON 要重写整条链。
- ROOT 自带 bin 误差、目录、元信息；线下 ROOT 画图和线上网页检查可以共用同一份 hist。
- 浏览器不能原生读 ROOT；JSROOT 可行但要 CDN/本地服务、解析慢；JSON 零依赖。
- JSON 随时可以从 ROOT 重新生成，不存在“两份真源”。

### 转换脚本做了什么

- 只导出判据用到的直方图；缺哪个就跳过，页面显示“缺少产物”。
- `hitEffAll` / `hitEffRec` 只保留 ROOT bin 6741–6800（`offset: 6740`）。
- `nRawHit` 默认按 8 个 bin 合并；页面判定仍按“bin 中心 > 1000”取尾部。
- 若同目录能找到 `fitResults.txt`（或 `--fitresults` 指定），会把 ROOT/RooFit 结果写进
  `reference`；页面读数区会显示“ROOT 参考 vs 网页拟合”的差值。
- 输出约 30–80 KB/run。

### JSON 结构（节选）

```json
{
  "run": 94207,
  "source": "hist94207.root",
  "schema": 1,
  "histograms": {
    "HResAllAve": { "nbins": 200, "xmin": -1, "xmax": 1, "entries": 26000,
                    "bins": [2, 1, 0, ...] },
    "HPCMS":      { "nbins": 2400, "xmin": 0, "xmax": 3, "entries": 16000, "bins": [...] },
    "hitEffAll":  { "nbins": 6800, "xmin": -0.5, "xmax": 6799.5,
                    "offset": 6740, "bins": [ ... 60 个数 ... ] },
    "nhitRawStp": { "nbins": 200, "xmin": 0, "xmax": 160, "entries": 2000, "bins": [...] },
    "TesAll":     { "nbins": 2000, "xmin": 0, "xmax": 2000, "entries": 470000 }
  },
  "reference": { "reso": 102.4, "rms": 131.0, "pcms": 6.02, "z0": 0.14 }
}
```

---

## 目录

```
mdc-check-web/
  index.html              主页（选模式 + 共享设置 + 文档）
  onepass.html            一键检查
  step.html               检查列表
  assets/
    core.js               判据引擎（Node 可单测）
    demo.js               合成演示直方图（oldcal + noise）
    charts.js             canvas：直方图 / 趋势带 / 分类条
    store.js              IndexedDB，跨页共享导入数据
    shared.js             设置、数据加载、判据 helper、图表注册
    page-home.js
    page-onepass.js
    page-step.js
    style.css
  tools/
    root2json.py          ROOT -> JSON
    serve.py              本地静态服务（自动带 ?load=data）
    test-core.js          无浏览器单测
  README.md
```

设置存在 `localStorage`；导入的 dataset 存在 IndexedDB。URL 参数优先级高于本地设置，
所以一键页生成的详情链接即使换标签页打开，也会恢复同一套参数。

---

## 验证

```bash
node tools/test-core.js
# 期望：94207 通过 / 94208 BAD；94208 有 RMS 硬阈值标记

python tools/root2json.py --selftest --outdir data-selftest
# 不需要 ROOT，只依赖 numpy；生成 9 个 run 的 JSON 并 round-trip 校验
```

页面自检：

```
onepass.html?load=data
step.html?run=94208&item=pcms
```

---

## 与原程序的差异（有意为之）

1. **没有复刻 `effDet > 0.9999 时沿用上一个 run` 的补丁**；页面按当前 run 的真实比值显示。
2. **动量拟合统一限制在能窗内**（`plab` 也是）；原程序对 `HP` 用全范围。
3. **`n = 1.0` 很激进**：正态涨落约 32% 落在 ±1σ 外；一键页的“无法判断”和“需复核”是有意保留的中间态。
4. **历史不足不硬判**：只给 2 个 run 时，统计判异会显示“历史 0/5”或“无法判断”；转换时把更早的 run 一起带上即可。
5. **noise 卡片只认 noise 产物**：没有 `nhitRawStp` 等 hist 就标“无产物”，不会拿 oldcal 的 `nRawHit` 冒充 noise occupancy。
6. **演示数据 94208 是假的异常**，不要当真实物理结论。

---

## 常见问题

**页面打开没有样式？**
`index.html` 必须和 `assets/` 在同一层；三个页面都要一起保留。

**点“读取 data/”404？**
`file://` 下浏览器禁止 fetch 本地文件。用 `python tools/serve.py`，或改用“选择文件…”。

**一键页的“详情”打开后没滚到卡片？**
确认链接里同时有 `run` 和 `item`；`item` 必须是 `reso / pcms / pposneg / eff / hiteff / noise / z0 / occ-tq / occ-t` 之一。

**转换脚本报没有 uproot / PyROOT？**
`pip install uproot awkward`，或在 BOSS 环境里运行。

**fitResults.txt 在哪？**
`oldcal_check` 默认在 `<result>/plot/fitResults.txt`；脚本会自动找 `hist/../plot/fitResults.txt`。

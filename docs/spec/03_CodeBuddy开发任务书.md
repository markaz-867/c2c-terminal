# C2C 传导台 2.0（方案 B）· CodeBuddy 开发任务书

> **使用方式**：将本文件夹 `plan-b-spec/` 与原始文件（`C2C.html`、`C2C传导台_离线归档_20261201.zip`）一起交给 CodeBuddy，先粘贴下方「开篇总指令」，再按 **M1 → M2 → M3 → M4** 四个里程碑逐步推进。每完成一个里程碑，必须跑完本阶段的验收命令后再进入下一阶段。

---

## 一、给 CodeBuddy 的开篇总指令（可直接复制粘贴）

```text
请严格阅读以下规范文档并按里程碑开发「C2C 传导台 2.0（方案 B）」纯在线 Web 投研终端：
1. /Users/mark/Gmini/C2C/plan-b-spec/01_整体策略与技术架构方案.md
2. /Users/mark/Gmini/C2C/plan-b-spec/02_交互设计与视觉规范.md
3. /Users/mark/Gmini/C2C/plan-b-spec/03_CodeBuddy开发任务书.md
4. /Users/mark/Gmini/C2C/plan-b-spec/04_终版验收标准.md

项目根目录建议创建在：/Users/mark/Gmini/C2C/c2c-terminal/

不可妥协的红线（违反任一条直接验收不通过）：
1. 技术栈必须为 React 18 + TypeScript (strict) + Vite + Tailwind CSS + ECharts 5（按需引入）+ lucide-react。
2. 必须先运行 /Users/mark/Gmini/C2C/plan-b-spec/scripts/extract_seed_data.py 从真实归档包与 C2C.html 抽取种子数据到 public/data/，严禁编造任何行情数字、估值数字或假研报内容。
3. 严守四态隔离 [C] / [S] / [L] / [—]：缺失值（null）一律显示 "—"，严禁填 0，严禁把盘中快照标注为“收盘”。
4. 彻底修复原版 C2C.html 个股表三列错位 Bug：YTD 列必须读 ytd_pct，近60日列必须读 d60_pct，距52周高列必须读 dd_hi52_pct（验证基准：中际旭创 300308 在 2026-12-01 为 YTD=-18.9%、近60日=-41.9%、距52周高=-65.1%）。
5. 全站 A 股涨跌色强制为红涨（#D7263D / #F43F5E）、绿跌（#1B7F4B / #10B981）。
6. 请按 M1 -> M2 -> M3 -> M4 顺序推进，每完成一个里程碑停止并汇报已完成文件列表与自检结果，等确认后再进入下一个里程碑。

现在请先开始执行里程碑 M1。
```

---

## 二、严禁事项（Do NOT 红线清单）

CodeBuddy 在开发过程中**严禁出现以下偷懒行为**：
- ❌ **严禁用 Hardcode Mock 数组替代 `public/data/` 真实 JSON**（哪怕只写一个假股票都不行）。
- ❌ **严禁把原版 `C2C.html` 里的 100 张静态 `<svg>` 直接复制粘贴进 React 组件**（必须用 ECharts 或数据驱动组件渲染）。
- ❌ **严禁全量引入 `import * as echarts from 'echarts'`**（必须从 `echarts/core` 按需引入以控制包体）。
- ❌ **严禁在 `2026-12-01` 盘中快照上写“收盘价”**（`is_intraday=true` 时必须显示“盘中快照”）。
- ❌ **严禁混算 L2（48 只）与 L3（41 只）个股均值**，也严禁混算 52 周窗口与 3 年窗口。
- ❌ **严禁在排序时把 `null / —` 当作 `0` 排进中间**（空值永远置底）。
- ❌ **严禁遗漏第 8 赛道「上游小金属」**，且文案中不得再把 L2 错误写成“七赛道”。

---

## 三、分阶段里程碑拆解（M1 → M4）

### 里程碑 M1：工程骨架、种子数据底座与核心布局（地基）
**目标**：跑通真实数据加载、强类型契约、主视觉框架与双主题。

1. 初始化 `c2c-terminal/` 项目（React 18 + TS + Vite + Tailwind + ECharts + lucide-react）。
2. 执行 `python3 ../plan-b-spec/scripts/extract_seed_data.py --out ./public/data` 生成全套标准 JSON，检查无报错。
3. 编写 `src/types/c2c.ts`（完整契约）、`src/utils/format.ts`、`src/hooks/useSnapshotData.ts`、`src/hooks/useTheme.ts`。
4. 实现页面外壳与全局组件：
   - `CommandHeader`（含搜索框触发、时光机日期与对比选择、浅/深主题切换、口径警示入口）；
   - `DeltaTickerBar`（顶部异动简报条，基于 `delta_latest.json`）；
   - `ConductionAxis`（左侧 L1→L4 纵轴 + `IntersectionObserver` 真实 ScrollSpy）；
   - `Hero` 精简态势头 + 四层核心 KPI 卡（所有数字由 JSON 实时派生，零写死文案）；
   - `DetailDrawer` 右侧滑出抽屉骨架（支持 `Esc` 关闭与键盘可访问性）。
5. **M1 完成定义（DoD）**：`npm run build` 0 报错；页面能加载真实 `2026-12-01` 数据；浅/深主题可切；左侧纵轴随滚动高亮；`DeltaTickerBar` 展示真实涨跌异动。

---

### 里程碑 M2：专业看盘表格、全动态图表与宏观周期区（看盘引擎）
**目标**：把所有数据和图表变成真正可排序、可筛选、可悬停、可穿透的专业看盘组件。

1. 实现通用 `MarketDataTable`：
   - 覆盖总览的 ②宽基+ETF代理、③L2板块ETF、③b L3主题ETF、④L2个股、④b L3个股、④c 上游小金属个股；
   - 支持全列排序（空值置底）、搜索过滤、赛道下拉过滤、去重/展开切换、单元格 DataBar 热力条、一键导出 CSV（带 UTF-8 BOM）；
   - **严格校验列映射**：`ytd_pct` / `d60_pct` / `dd_hi52_pct` 绝对不可错位；点击任意行打开 `DetailDrawer` 完整标的档案（含 52 周区间标尺与 3 年进度条）。
2. 实现 ECharts 动态图表族（全部支持暗色主题同步切换 + 精准 Tooltip）：
   - `DrawdownStripChart`（三层回撤梯度图，点圆点直接弹 `DetailDrawer`）；
   - `CapexBarChart`（L1 六大厂 Capex 交互柱图 + 下方 9 张 `[C]` 证据卡片）；
   - `Trend12mChart`（12 月归一化 / 月度涨跌幅双视图折线图）；
   - `AnnualBandChart`（5 品种 2016–2026 逐年高低点区间带 + `±5%` 锚定带）；
   - 3 年板块位置温度计（16 项，支持按位置/回撤/上行空间排序）。
3. **M2 完成定义（DoD）**：全部表格排序、筛选、CSV 导出可用；中际旭创等标的数值与 JSON 100% 一致；全部图表在浅色/深色模式下无文字重叠与截断。

---

### 里程碑 M3：100× 质变核心 — 传导图谱、错杀雷达、八赛道工作台与全局检索
**目标**：完成超越原版静态网页 100 倍的核心投研与交互体验。

1. **`ConductionGraph`（可交互四层传导图谱）**：
   - 基于 `ledger_verified.json` 中的传导边定义，绘制 L1 → L2（8 赛道）→ L3（7 应用）→ L4（核心定价池）交互图谱；
   - 点击任意节点高亮全链路上下游路径，并在下方渲染「链路穿透聚合卡」（展示关联标的、平均回撤、中位 PE、今日最强/最弱 Top3 及一键跳转）。
2. **`MispricingRadar`（基本面/估值 × 市场定价错杀雷达）**：
   - ECharts 散点四象限图，支持切换 X 轴（距52周高 / 3年分位）与 Y 轴（PE / 近60日涨跌），气泡大小=市值，按层级着色；
   - 自动绘制中位数十字线与左下「深回调×低估值关注区」；支持赛道勾选过滤，负 PE 标的在独立警示带提示不丢弃；点击气泡直接开 `DetailDrawer`。
3. **`L2BoardsSection`（8 赛道）与 `L3AppsSection`（7 应用）懒加载深度工作台**：
   - 仅渲染当前激活 Tab，首屏 DOM 严格 `< 1,500`；
   - 内置赛道内模块快速导航 + 全部展开/收起 + 代际/价值链覆盖矩阵交互 + 赛道专属动态行情表；
   - L3 保留「真实缺口可视化条」明确标注 13 条 `[C]` 与 7 个 `[—]` 留白。
4. **`CatalystCalendar`（54 条统一催化日历）** + **`Cmd+K` 全局闪电检索**（含 5 个内置投研筛选芯片与键盘上下回车）。
5. **`GovernanceSection`（治理与口径面板）**：完整展示 15 条口径警示、13 个数据源契约与项目状态（保留 `RC BLOCKED` 与 `CAR=None` 说明）。
6. **M3 完成定义（DoD）**：全局 `Cmd+K` 响应 `< 50ms`；传导图谱点击联动流畅；错杀雷达点气泡可弹抽屉；时光机对比模式（`vs 前一交易日收盘`）全站生效。

---

### 里程碑 M4：在线自动日更管道、时光机多日验证与部署配置
**目标**：跑通 GitHub Actions 每日盘后自动抓取、校验、生成增量快照并自动发布。

1. 编写 `pipeline/fetch_daily_live.py`：
   - 依据 `universe` 清单抓取新浪不复权日 K + 腾讯实时行情；
   - 内置严苛零错配校验（代码齐备、名称核对、非 NaN、涨跌幅误差验证），失败则非零退出中止提交；
   - 支持 `--dry-run` 模式供测试。
2. 编写 `pipeline/compute_delta.py`：对比最新两期快照输出 `delta_latest.json` 与更新 `snapshots/index.json`。
3. 编写 `.github/workflows/daily-update.yml` 与 `.github/workflows/deploy.yml`（同时提供 `Cloudflare Pages` 一键部署说明 `README.md`）。
4. 编写基础单元测试（校验 `format.ts`、`diff.ts`、排序空值置底、三列映射无错位）。
5. **M4 完成定义（DoD）**：运行 `python3 ../plan-b-spec/scripts/verify_c2c_plan_b.py --project ./` 全部自动化检查 **PASS**，随后交由 Antigravity 做终版真机浏览器验收。

---

## 四、给用户的「CodeBuddy 熔断信号清单」（如何判断是否卡壳）

如果开发过程中出现以下任一情况，**直接叫停并把现场交给我处理或接管**：
1. **数据作弊**：CodeBuddy 偷懒自己编了 Mock 数据，或者没跑 `extract_seed_data.py` 直接写死 5 只假股票充数。
2. **口径违规**：把缺失值填成 `0`、把盘中写成“收盘”、或者依然照搬原版 HTML 导致 `YTD / 近60日 / 距52周高` 错位。
3. **核心图谱缩水**：把「可交互四层传导图谱」做成静态流程图、点不动或不联动下游标的；或者把「错杀雷达」做崩/ECharts 报错白屏。
4. **构建死循环**：连续 3 轮修改仍无法通过 `tsc --noEmit && npm run build` 或打包产物超大（单 chunk > 1.5MB）。

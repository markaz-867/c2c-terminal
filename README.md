# C2C 传导台 2.0（方案 B）

纯在线 Web 投研终端。数据与视图分离，全部表格与图表直读 `public/data/` 下真实抽取的 JSON；严守 `[C]` 账本 / `[S]` 研究快照 / `[L]` 实时行情 / `[—]` 缺失四态隔离。

## 本地运行

```bash
npm install
npm run dev        # 开发预览
npm run build      # tsc --noEmit && vite build
npm run preview    # 预览生产构建
npm test           # Vitest 单元测试
```

## 自动日更

```bash
pip install -r pipeline/requirements.txt
python3 pipeline/fetch_daily_live.py --dry-run              # 抓取 + 零错配校验，不写盘
python3 pipeline/fetch_daily_live.py --out public/data/snapshots/YYYY-MM-DD.json
python3 pipeline/compute_delta.py                            # 更新 delta_latest.json 与 index.json
```

`.github/workflows/daily-update.yml` 已配置工作日北京时间 15:35（`cron: 35 7 * * 1-5`，UTC）自动触发，支持 `workflow_dispatch` 手动运行。校验失败（代码缺失 / 名称不一致 / 非 NaN / 涨跌幅误差 ≥ 0.05%）时脚本返回非零退出码，工作流中止，绝不覆盖健康快照。休市日（与最新快照同日）干净退出。

## GitHub Pages 部署

`.github/workflows/deploy.yml` 在推送 `main` / `master` 后自动 `npm ci && npm run build`，上传 `dist` 并由 `actions/deploy-pages@v4` 发布。需在仓库 Settings → Pages 中把 Source 设为 **GitHub Actions**。

## Cloudflare Pages 一键接入

1. Cloudflare Dashboard → **Workers & Pages** → **Create application** → **Pages** → **Connect to Git**。
2. 选择本仓库，构建配置：
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Node version: `20`
   - Root directory: 保持默认（仓库根目录）
3. 环境变量：无需任何密钥；数据文件位于 `public/data/`，构建时会原样复制到 `dist/data/`。
4. 保存并部署。后续每次推送主分支自动重建；也可在 CF Pages 中手动重试部署。

> 前端使用 `import.meta.env.BASE_URL` 相对路径加载数据，因此 GitHub Pages 子路径与 Cloudflare Pages 自定义域名均可直接部署，无需额外改写。

## 口径声明

研究监测口径与行情整理，不构成投资建议；页面展示对齐与传导穿透路径，不作因果结论与收益承诺。`2026-12-01` 快照 `is_intraday=true`，页面显式标注「盘中」，不写「收盘」。`IC/IM` 为上游 `2026-11-30` 收盘层（未刷新），在表格中独立标注时间角标，不与 `[L]` 盘中数据调和。

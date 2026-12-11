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

### 飞书推送（云端）

日更 workflow 在快照有变更时，会调用 `pipeline/notify_feishu.py` 生成摘要并推送飞书群（与 A股高低点报表同一机器人，关键词锚点「A股高低点报表」）。首次使用需在仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加：

| Secret 名 | 值 |
| --- | --- |
| `FEISHU_WEBHOOK` | 飞书机器人 webhook 完整 URL（不要提交到仓库） |

- 无新交易日 / 数据未变化 → 快照不变更，飞书**不推送**（静默）。
- 未配置 `FEISHU_WEBHOOK` → 步骤返回 `WEBHOOK_NOT_SET` 并使工作流失败，提醒补配 Secret（不会静默漏推）。
- 本地调试：`python3 pipeline/notify_feishu.py --dry-run` 只打印摘要不推送；`FEISHU_WEBHOOK=<url> python3 pipeline/notify_feishu.py` 可本机实测推送。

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

---

## 本地双击离线版（单文件 `C2C.html`）

运行以下命令可将全部前端代码与 `public/data/` 下所有时光机快照内联打包成单文件 `C2C.html`（零外链，支持断网直接双击打开或发微信分享）：

```bash
npm run build:offline
```

生成的单文件位于项目根目录：`c2c-terminal/C2C.html`（双击即可在 Chrome / Safari / Edge 中打开）。

---

## 云端部署到 GitHub + 交易日 17:00 飞书推送配置

### 1. 推送代码到 GitHub 并开启 Pages
1. 在 GitHub 新建仓库（例如 `c2c-terminal`，公开仓库可免费使用 GitHub Pages）。
2. 在本机执行：
   ```bash
   cd /Users/mark/Gmini/C2C/c2c-terminal
   git remote add origin https://github.com/<你的用户名>/c2c-terminal.git
   git branch -M main
   git push -u origin main
   ```
3. 打开仓库 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**，等待约 1 分钟自动部署完成即可获得在线网址 `https://<你的用户名>.github.io/c2c-terminal/`。
4. 打开 **Settings → Actions → General → Workflow permissions**，确认选中 **Read and write permissions**（允许定时日更自动提交新快照）。

### 2. 配置交易日每日 17:00 飞书推送
1. 在飞书群右上角 **设置（Settings）→ 群机器人（Bots）→ 添加机器人 → 自定义机器人**，复制生成的 **Webhook 地址**（如开启「签名校验」，顺手复制密钥）。
2. 打开 GitHub 仓库 **Settings → Secrets and variables → Actions → Repository secrets**：
   - 新增 `FEISHU_WEBHOOK`：粘贴飞书机器人 Webhook 地址；
   - （可选）新增 `FEISHU_SECRET`：若开启了签名校验则填入密钥。
3. （可选）在 **Variables** 中新增 `C2C_SITE_URL` 填入你的在线网址（不填也会自动使用 GitHub Pages 部署地址）。
4. 工作流 `.github/workflows/daily-update.yml` 已设为 **每个工作日北京时间 17:00 自动运行**（法定休市日自动识别跳过、不发骚扰消息）；你也可以在仓库 **Actions → C2C Daily Snapshot Update & Feishu Push (17:00 BJT) → Run workflow**（勾选 `force_notify: true`）立刻测试发一条飞书卡片。

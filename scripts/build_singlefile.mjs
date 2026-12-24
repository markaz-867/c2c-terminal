#!/usr/bin/env node
/**
 * 构建单文件离线版 C2C.html（零外链、断网可用、双击直接打开、完整保留全部 9+ 期时光机快照）
 * 用法：npm run build:offline
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const DIST_SINGLE = path.join(ROOT, 'dist-single');
const OUT_FILE = path.join(ROOT, 'C2C.html');

console.log('1/3 正在执行 Vite 单文件编译…');
execSync('npx vite build --config vite.config.singlefile.ts', {
  cwd: ROOT,
  stdio: 'inherit',
});

console.log('2/3 正在内联全部真实 JSON 数据快照…');
const embedded = {};
function walk(dir, prefix = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      walk(full, rel);
    } else if (entry.name.endsWith('.json')) {
      embedded[rel] = JSON.parse(fs.readFileSync(full, 'utf8'));
    }
  }
}
walk(DATA_DIR);

let html = fs.readFileSync(path.join(DIST_SINGLE, 'index.html'), 'utf8');

// 内联 favicon.svg，消除 file:// 模式下外链图标报错
const favPath = path.join(ROOT, 'public', 'favicon.svg');
if (fs.existsSync(favPath)) {
  const b64 = fs.readFileSync(favPath).toString('base64');
  html = html.replace(
    /href=["']\.\/favicon\.svg["']/,
    `href="data:image/svg+xml;base64,${b64}"`,
  );
}

// 防止 JSON 内包含 </script> 字符导致脚本提前闭合
const safeJson = JSON.stringify(embedded).replace(/</g, '\\u003c');
const injectTag = `<script>window.__C2C_EMBEDDED_DATA__=${safeJson};</script>\n`;

if (html.includes('</head>')) {
  html = html.replace('</head>', `${injectTag}</head>`);
} else {
  html = injectTag + html;
}

fs.writeFileSync(OUT_FILE, html, 'utf8');
fs.rmSync(DIST_SINGLE, { recursive: true, force: true });

// 若位于本机 C2C 工作目录下（存在 ../archive_v1 或 ../docs_plan_b），自动同步一份到外层 C2C/C2C.html
const parentDir = path.dirname(ROOT);
const outerOut = path.join(parentDir, 'C2C.html');
if (
  fs.existsSync(path.join(parentDir, 'archive_v1')) ||
  fs.existsSync(path.join(parentDir, 'docs_plan_b'))
) {
  fs.copyFileSync(OUT_FILE, outerOut);
  console.log(`    已同步更新外层双击版: ${outerOut}`);
}

const whitepaper = path.join(parentDir, '00_C2C传导台_机构级策略与项目蓝本白皮书.md');
if (fs.existsSync(whitepaper)) {
  execSync('python3 scripts/render_whitepaper_html.py --if-exists', {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

const sizeMB = (fs.statSync(OUT_FILE).size / (1024 * 1024)).toFixed(2);
const keys = Object.keys(embedded);
console.log(`3/3 ✅ 单文件离线版已生成: ${OUT_FILE}`);
console.log(`    体积: ${sizeMB} MB | 内嵌 JSON 文件: ${keys.length} 份（含全部时光机快照）`);

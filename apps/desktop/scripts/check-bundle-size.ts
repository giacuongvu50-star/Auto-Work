/**
 * Bundle size budget check(评审 §3 M2 段:防依赖膨胀)。
 *
 * 用法:`pnpm --filter @gravity/desktop build:bundle-check`
 *
 * 检查 out/{main,preload,renderer} 三个产物的总大小,
 * 超阈值 → process.exit(1)(CI 会 fail)。
 *
 * 阈值设计:
 * - main:Electron 主进程(Node + better-sqlite3 + drizzle + 部分 core)
 *   阈值 5 MB(未 gzip;prod 装包后用户感知的 dmg 还要 + electron runtime 二进制,
 *   这里的 main 是产品代码部分)
 * - preload:Electron context bridge(Node)
 *   阈值 200 KB(应只暴露 window.gravity.* API,极薄)
 * - renderer:浏览器端 SPA(React + radix + tailwind + lucide-react)
 *   阈值 2.1 MiB(未 gzip；ASAR 本身不压缩文件)
 *
 * 阈值调优:
 * - 第一次跑可能超 main(5 MB 给的偏紧;5.x 系列主进程含 ts runtime / sqlite native
 *   binding wrapper / electron-vendor 等通常 3-4 MB)。超阈值就调高 + 记 commit
 *   message,慢慢收紧。
 * - renderer 2.1 MiB(React 19 + tailwindcss-runtime 通常 800 KB - 1.2 MB)——
 *   留余量防 lucide-react / 临时加的 debug 工具把 bundle 顶大。
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const BUDGETS: { pattern: RegExp; budgetBytes: number; label: string }[] = [
  { pattern: /^main\/.+\.(js|cjs|mjs)$/, budgetBytes: 5 * 1024 * 1024, label: "main (Node)" },
  { pattern: /^preload\/.+\.(js|cjs|mjs)$/, budgetBytes: 200 * 1024, label: "preload (Node)" },
  // 2026-12-01：迁入原生节点式创作画布（引入 @xyflow/react v12，未引入 zustand）；预算由 2.1 MiB 调至 2.6 MiB。
  // 2026-12-16：新增 3:4 封面轻量加字排版器、一鱼多吃跨平台配文弹窗、手动发布入账、账号续签提醒与今日总览（零新增外部依赖，弹窗按需懒加载）；预算调至 2.75 MiB。
  // 计入所有 renderer JS/CSS 与 chunks，不排除分包或改用 gzip 回避检查。
  { pattern: /^renderer\/.+\.(js|css)$/, budgetBytes: 2.75 * 1024 * 1024, label: "renderer (browser)" },
];

const ROOT = process.cwd(); // 跑 vitest 脚本时 cwd 是 apps/desktop
const OUT = join(ROOT, "out");

if (!existsSync(OUT)) {
  console.error(`[bundle-check] ${OUT} 不存在 —— 先跑 pnpm build:bundle 生成产物`);
  process.exit(1);
}

function walk(dir: string): { relPath: string; size: number }[] {
  const out: { relPath: string; size: number }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full));
    } else {
      const st = statSync(full);
      out.push({ relPath: relative(OUT, full).split(sep).join("/"), size: st.size });
    }
  }
  return out;
}

const files = walk(OUT);
let failed = false;
for (const { pattern, budgetBytes, label } of BUDGETS) {
  const matched = files.filter((f) => pattern.test(f.relPath));
  if (!matched.length) {
    console.error(`[bundle-check] ${label} 缺少构建产物，不能按 0 KB 通过`);
    failed = true;
    continue;
  }
  const total = matched.reduce((sum, f) => sum + f.size, 0);
  const totalKb = (total / 1024).toFixed(1);
  const budgetKb = (budgetBytes / 1024).toFixed(1);
  const status = total <= budgetBytes ? "OK" : "OVER";
  console.log(`[bundle-check] ${label.padEnd(20)} ${totalKb.padStart(8)} KB / ${budgetKb.padStart(8)} KB  [${status}]`);
  if (total > budgetBytes) failed = true;
  for (const f of matched.sort((a, b) => b.size - a.size).slice(0, 3)) {
    console.log(`                          ${(f.size / 1024).toFixed(1).padStart(8)} KB  ${f.relPath}`);
  }
}

if (failed) {
  console.error("\n[bundle-check] ❌ 超预算 —— 评审 §3 M2 段 dependency-bloat 防护触发");
  console.error("[bundle-check] 看 git log 最近 deps 提交找嫌疑,或调高阈值(更新 BUDGETS 数字 + 写 commit)");
  process.exit(1);
}
console.log("\n[bundle-check] ✅ all bundles within budget");

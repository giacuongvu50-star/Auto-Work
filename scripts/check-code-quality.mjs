#!/usr/bin/env node
/**
 * 轻量跨平台静态代码质量门禁（零外部依赖，macOS / Windows / Linux 通用）。
 *
 * 检查项：
 * 1. 桌面渲染层禁止直接使用阻塞式 window.alert / window.confirm / window.prompt（Windows Electron 会失焦卡死）；
 * 2. 禁止在生产代码中引入已移除的死依赖（@dnd-kit/*）；
 * 3. 限制 preload/index.ts 中 Promise<unknown> 数量不再回退；
 * 4. 生产源码禁止硬编码本机用户目录（/Users/... 或 C:\Users\...）；
 * 5. 生产源码禁止新增裸 @ts-ignore。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(["node_modules", "out", ".next", "dist", ".git", "artifacts"]);
const MAX_PRELOAD_UNKNOWN = 9;

function walk(dir, acc = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, acc);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

const violations = [];

// 1. 桌面渲染层禁止阻塞式原生弹窗
const rendererFiles = walk(join(ROOT, "apps", "desktop", "src", "renderer", "src"));
for (const file of rendererFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  if (rel.endsWith("uiDialog.ts") || rel.endsWith("GlobalDialogHost.tsx")) continue;
  const content = readFileSync(file, "utf-8");
  const match = content.match(/\bwindow\.(alert|confirm|prompt)\s*\(/);
  if (match) {
    violations.push(`[blocking-dialog] ${rel}: 请使用 uiDialog 替代 ${match[0]}`);
  }
}

// 2 & 4 & 5. 扫描核心生产源码目录
const prodRoots = [
  join(ROOT, "apps", "desktop", "src"),
  join(ROOT, "apps", "site", "lib"),
  join(ROOT, "packages", "core", "src"),
];
for (const root of prodRoots) {
  for (const file of walk(root)) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const content = readFileSync(file, "utf-8");
    if (!rel.endsWith("changelog/data.ts") && /from\s+["']@dnd-kit\//.test(content)) {
      violations.push(`[dead-dep] ${rel}: 禁止重新引入已移除的 @dnd-kit 依赖`);
    }
    if (/@ts-ignore\b/.test(content)) {
      violations.push(`[ts-ignore] ${rel}: 请使用显式类型修复或带说明的 @ts-expect-error 替代 @ts-ignore`);
    }
    if (/["'](\/Users\/[A-Za-z0-9._-]+\/|C:\\\\Users\\\\[A-Za-z0-9._-]+\\\\)/.test(content)) {
      violations.push(`[hardcoded-home-path] ${rel}: 生产源码不得硬编码本机用户目录路径`);
    }
  }
}

// 3. preload/index.ts Promise<unknown> 回归守卫
const preloadPath = join(ROOT, "apps", "desktop", "src", "preload", "index.ts");
const preloadContent = readFileSync(preloadPath, "utf-8");
const unknownCount = (preloadContent.match(/Promise<unknown/g) || []).length;
if (unknownCount > MAX_PRELOAD_UNKNOWN) {
  violations.push(
    `[preload-types] apps/desktop/src/preload/index.ts: Promise<unknown> 数量为 ${unknownCount}，超过基线 ${MAX_PRELOAD_UNKNOWN}，请为新增 IPC 声明显式类型`,
  );
}

if (violations.length > 0) {
  console.error("❌ 静态代码质量检查未通过：");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `✓ 静态代码质量检查通过（preload Promise<unknown>: ${unknownCount}/${MAX_PRELOAD_UNKNOWN}）`,
);

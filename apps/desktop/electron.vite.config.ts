import { copyFileSync, cpSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { visualizer } from "rollup-plugin-visualizer";

// workspace 内的 core 以源码别名接入(而非产物),主/渲染进程都直接打包它
const coreAlias = [
  { find: "@gravity/core/db", replacement: resolve(__dirname, "../../packages/core/src/db/schema.ts") },
  // 子路径别名必须排在裸包名之前:vite 的字符串 find 是**前缀匹配**,裸 "@gravity/core"
  // 会把 "@gravity/core/platforms/bilibili" 改写成 ".../src/index.ts/platforms/bilibili" ——
  // 把文件当目录用,rolldown 报 "Not a directory (os error 20)"。
  // 之前没炸是因为平台适配器全是死代码、进不了模块图;调度器接上后才暴露(评审 #180 ①)。
  { find: /^@gravity\/core\/(.+)$/, replacement: resolve(__dirname, "../../packages/core/src") + "/$1" },
  { find: "@gravity/core", replacement: resolve(__dirname, "../../packages/core/src/index.ts") },
];

// 评审 §3 M2 段:bundle size budget(regression-guard 防依赖膨胀)
// 仅当 ANALYZE=1 时挂 visualizer;CI 通过 build:bundle-check 跑全。
const analyzerPlugins = process.env.ANALYZE === "1"
  ? [visualizer({ filename: "out/renderer/bundle.html", gzipSize: true, brotliSize: true })]
  : [];

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ["@gravity/core"] }), {
      name: "image-text-inspection",
      buildStart() {
        execFileSync(process.execPath, [resolve(__dirname, "../../packages/core/scripts/embed-video-direction-skill.mjs"), "--check"]);
        execFileSync(process.execPath, [resolve(__dirname, "../../packages/core/scripts/embed-image-direction-skill.mjs"), "--check"]);
      },
      writeBundle() {
        execFileSync(process.execPath, [resolve(__dirname, "../extension/build-embedded-receipt.mjs"), resolve(__dirname, "out/main/embedded-receipt.js")]);
        cpSync(resolve(__dirname, "../../packages/core/src/prompts/gravity-video-direction"),
          resolve(__dirname, "out/main/skills/gravity-video-direction"), { recursive: true });
        copyFileSync(resolve(__dirname, "scripts/document-pages-worker.cjs"), resolve(__dirname, "out/main/document-pages-worker.cjs"));
        cpSync(resolve(__dirname, "../../packages/core/src/prompts/context-optimization"),
          resolve(__dirname, "out/main/skills/context-optimization"), { recursive: true });
        cpSync(resolve(__dirname, "../../packages/core/src/prompts/gravity-image-direction"),
          resolve(__dirname, "out/main/skills/gravity-image-direction"), { recursive: true });
        copyFileSync(resolve(__dirname, "scripts/document-text-worker.cjs"), resolve(__dirname, "out/main/document-text-worker.cjs"));
        copyFileSync(resolve(__dirname, "scripts/rea-video-worker.cjs"), resolve(__dirname, "out/main/rea-video-worker.cjs"));
        copyFileSync(resolve(__dirname, "scripts/image-text-check.ps1"), resolve(__dirname, "out/main/image-text-check.ps1"));
        if (process.platform !== "darwin") return;
        const slices = ["arm64", "x86_64"].map(arch => {
          const binary = resolve(tmpdir(), `gravity-image-text-check-${arch}`);
          execFileSync("/usr/bin/swiftc", [resolve(__dirname, "scripts/image-text-check.swift"),
            "-O", "-target", `${arch}-apple-macos12`, "-module-cache-path", resolve(tmpdir(), "gravity-vision-module-cache"), "-o", binary]);
          return binary;
        });
        execFileSync("/usr/bin/lipo", ["-create", ...slices, "-output", resolve(__dirname, "out/main/image-text-check")]);
      },
    }],
    resolve: { alias: coreAlias },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    build: { minify: true, ...(process.env.GRAVITY_KEEP_RENDERER_ASSETS === "1" ? { emptyOutDir: false } : {}) },
    plugins: [react(), tailwindcss(), ...analyzerPlugins, {
      name: "development-renderer-csp",
      apply: "serve",
      transformIndexHtml(html) {
        // Production remains closed to renderer networking; dev alone needs Vite HMR.
        return html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace(/connect-src [^;"]+/, "connect-src 'self' gravity-media: ws://localhost:* ws://127.0.0.1:* ws://[::1]:*");
      },
    }],
    resolve: {
      alias: [{ find: "@", replacement: resolve(__dirname, "src/renderer/src") }, ...coreAlias],
    },
  },
});

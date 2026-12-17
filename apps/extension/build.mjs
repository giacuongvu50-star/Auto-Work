import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("./", import.meta.url));
await mkdir(root + "dist", { recursive: true });
// 主世界脚本**一个渠道一个入口**(各渠道的身份判据与响应结构不同,不能合并)——
// 加渠道时这里要同步加一行,manifest 里也要加对应的 matches。
await build({ absWorkingDir: root, entryPoints: { "creator-identity": "src/content/creator-identity-main.ts", "zhihu-identity": "src/content/zhihu-identity-main.ts", "douyin-identity": "src/content/douyin-identity-main.ts", background: "src/background/index.ts", content: "src/content/index.ts", popup: "src/popup/index.ts" }, outdir: "dist", bundle: true, format: "iife", target: "chrome120", sourcemap: true });
await copyFile(root + "manifest.json", root + "dist/manifest.json");
await copyFile(root + "src/popup/index.html", root + "dist/popup.html");

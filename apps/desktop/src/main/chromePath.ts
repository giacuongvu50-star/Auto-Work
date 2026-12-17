import { statSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

function clean(value: string | undefined): string {
  return (value ?? "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
}
export function chromeCandidates(platform: string, env: NodeJS.ProcessEnv, home: string): string[] {
  if (platform === "win32") {
    const drive = clean(env.SystemDrive) || "C:";
    const roots = [env.PROGRAMFILES, env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA,
      `${drive}\\Program Files`, `${drive}\\Program Files (x86)`, win32.join(home, "AppData", "Local")];
    return [...new Set(roots.map(clean).filter(root => win32.isAbsolute(root)).map(root => win32.join(root, "Google", "Chrome", "Application", "chrome.exe")))];
  }
  if (platform === "darwin") return ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", posix.join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")];
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"];
}

export function edgeCandidates(platform: string, env: NodeJS.ProcessEnv, home: string): string[] {
  if (platform === "win32") {
    const drive = clean(env.SystemDrive) || "C:";
    const roots = [env.PROGRAMFILES, env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA,
      `${drive}\\Program Files`, `${drive}\\Program Files (x86)`, win32.join(home, "AppData", "Local")];
    return [...new Set(roots.map(clean).filter(root => win32.isAbsolute(root)).map(root => win32.join(root, "Microsoft", "Edge", "Application", "msedge.exe")))];
  }
  if (platform === "darwin") return ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", posix.join(home, "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")];
  return ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable", "/opt/microsoft/msedge/msedge"];
}

/** 路径必须是实际文件；不执行 shell，也不回退到未安装的 Playwright Chromium。 */
export function resolveChromePath(options: { platform?: string; env?: NodeJS.ProcessEnv; home?: string; isFile?: (path: string) => boolean } = {}): string {
  const platform = options.platform ?? process.platform, env = options.env ?? process.env;
  const isFile = options.isFile ?? ((path: string) => { try { return statSync(path).isFile(); } catch { return false; } });
  const explicit = clean(env.GRAVITY_CHROME_PATH);
  if (explicit) {
    if (!(platform === "win32" ? win32 : posix).isAbsolute(explicit) || !isFile(explicit)) throw new Error("GRAVITY_CHROME_PATH 不是有效的 Chrome 可执行文件，请填写完整路径");
    return explicit;
  }
  const found = chromeCandidates(platform, env, options.home ?? homedir()).find(isFile);
  if (!found) throw new Error("未找到 Google Chrome，请安装 Chrome 后重试；自定义安装位置可通过 GRAVITY_CHROME_PATH 指定可执行文件完整路径");
  return found;
}

/** 数据插件支持 Chrome 与 Edge；返回所有已安装候选，连接层按顺序逐个尝试。 */
export function resolveCollectionBrowserPaths(options: { platform?: string; env?: NodeJS.ProcessEnv; home?: string; isFile?: (path: string) => boolean } = {}): string[] {
  const platform = options.platform ?? process.platform, env = options.env ?? process.env, home = options.home ?? homedir();
  const pathApi = platform === "win32" ? win32 : posix;
  const isFile = options.isFile ?? ((path: string) => { try { return statSync(path).isFile(); } catch { return false; } });
  const explicit = clean(env.GRAVITY_COLLECTION_BROWSER_PATH);
  if (explicit) {
    if (!pathApi.isAbsolute(explicit) || !isFile(explicit)) throw new Error("GRAVITY_COLLECTION_BROWSER_PATH 不是有效的浏览器可执行文件，请填写完整路径");
    return [explicit];
  }
  const legacyChrome = clean(env.GRAVITY_CHROME_PATH);
  const candidates = [legacyChrome, ...chromeCandidates(platform, env, home), ...edgeCandidates(platform, env, home)]
    .filter(path => pathApi.isAbsolute(path));
  const found = [...new Set(candidates)].filter(isFile);
  if (!found.length) throw new Error("未找到 Google Chrome 或 Microsoft Edge，请安装浏览器后重试；自定义位置可通过 GRAVITY_COLLECTION_BROWSER_PATH 指定");
  return found;
}

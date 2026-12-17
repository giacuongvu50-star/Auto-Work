// 引力场 Gravity · Windows 通信宿主的安装与注册(Native Messaging)
//
// ## 这个文件解决的是什么
//
// 插件要和 Gravity 说话,靠的是浏览器的 Native Messaging:浏览器按注册表里的一条记录
// 找到宿主 manifest,manifest 里写着宿主可执行文件的位置和**允许哪些扩展调用它**。
// 在此之前,Windows 上这一步只有 `apps/native-host/register.ps1` —— 要用户自己开
// PowerShell、自己编译(还得有 .NET Framework 的 csc.exe)、自己传扩展 ID。
// 实际后果是 Windows 用户装完 Gravity 之后**插件永远连不上**,而界面只会说「插件待唤起」。
//
// 现在:宿主随安装包一起装(electron-builder 的 `win.extraResources`),这里负责
// 「认出扩展 ID → 写 manifest → 写 HKCU 注册表」,用户在数据中心点一次按钮即可。
//
// ## 为什么扩展 ID 要探测
//
// manifest 的 `allowed_origins` **必须写死扩展 ID**,而「加载已解压的扩展」得到的 ID
// 是按扩展目录路径派生的 —— 每台机器都不一样,安装包里没法预置。所以这里读 Chrome / Edge
// 自己的档案配置(`Preferences` / `Secure Preferences`),按**插件显示名**认出它的 ID。
// 探测不到时仍然可以手填(`chrome://extensions` 上看得到),不把用户堵死。
//
// ## 边界
//
// - **只做 Windows**。macOS 的注册由 `apps/native-host/register-macos.sh` 负责(宿主本身
//   要用 Xcode 命令行工具编译,不在安装包里),这轮不动它 —— 见 `docs/collection/macos.md`;
// - **不删别人的注册**:注册表里已经指向另一份宿主时停下来报冲突,由用户明确选择覆盖
//   (与 `register.ps1` 同一个分寸);
// - **不执行任何命令行拼接**:`reg.exe` 用参数数组调用,不经 shell。

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { win32 } from "node:path";
import { COLLECTION_EXTENSION_NAME, COLLECTION_HOST_NAME } from "@gravity/core";

/** 扩展 ID 的形状(浏览器派生出来的永远是 32 位 a–p) */
const EXTENSION_ID = /^[a-p]{32}$/;

export type BrowserKey = "chrome" | "edge";

export interface BrowserSpec {
  key: BrowserKey;
  label: string;
  /** HKCU 下的注册表键 —— Chrome 与 Edge 各一份,**不能共用** */
  registryKey: string;
  /** 浏览器的用户数据目录(扩展 ID 从这里认) */
  userDataDir(env: NodeJS.ProcessEnv, home: string): string;
}

function localAppData(env: NodeJS.ProcessEnv, home: string): string {
  const explicit = (env.LOCALAPPDATA ?? "").trim();
  return explicit || win32.join(home, "AppData", "Local");
}

export const NATIVE_HOST_BROWSERS: readonly BrowserSpec[] = [
  {
    key: "chrome",
    label: "Chrome",
    registryKey: `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${COLLECTION_HOST_NAME}`,
    userDataDir: (env, home) => win32.join(localAppData(env, home), "Google", "Chrome", "User Data"),
  },
  {
    key: "edge",
    label: "Edge",
    registryKey: `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${COLLECTION_HOST_NAME}`,
    userDataDir: (env, home) => win32.join(localAppData(env, home), "Microsoft", "Edge", "User Data"),
  },
];

/** 文件系统与注册表的出入口 —— 抽成接口是为了让上面那些判断能在 macOS 上单测 */
export interface NativeHostIo {
  exists(path: string): boolean;
  /** 列出目录下的子目录名;目录不存在返回空数组(**不抛**) */
  listDirs(path: string): string[];
  /** 读 JSON;读不出(不存在 / 坏了)返回 null(**不抛**) */
  readJson(path: string): unknown;
  writeFile(path: string, content: string): void;
  /** 跑 `reg.exe`,返回退出码与 stdout;**失败不抛**(键不存在就是 code≠0) */
  reg(args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number; stdout: string }>;
}

export const nodeIo: NativeHostIo = {
  exists: (path) => existsSync(path),
  listDirs: (path) => {
    try {
      return readdirSync(path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  },
  readJson: (path) => {
    try {
      return JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch {
      return null;
    }
  },
  writeFile: (path, content) => writeFileSync(path, content, "utf8"),
  reg: (args, env) =>
    new Promise((resolve) => {
      // 用 System32 下的绝对路径,不靠 PATH —— PATH 上放一个同名 reg.exe 就能顶替它
      const exe = win32.join((env.SystemRoot ?? "C:\\Windows").trim() || "C:\\Windows", "System32", "reg.exe");
      execFile(exe, args, { windowsHide: true }, (error, stdout) => {
        resolve({ code: error ? ((error as NodeJS.ErrnoException & { code?: number }).code ?? 1) as number : 0, stdout: stdout ?? "" });
      });
    }),
};

export interface NativeHostContext {
  platform: NodeJS.Platform;
  /** app.isPackaged */
  packaged: boolean;
  /** process.resourcesPath(打包后宿主在它下面) */
  resourcesPath: string;
  /** app.getAppPath() —— 开发期用它回到仓库里的 apps/native-host */
  appPath: string;
  env: NodeJS.ProcessEnv;
  home: string;
  io: NativeHostIo;
}

export function nativeHostContext(overrides: Partial<NativeHostContext> = {}): NativeHostContext {
  return {
    platform: process.platform,
    packaged: false,
    resourcesPath: process.resourcesPath ?? "",
    appPath: process.cwd(),
    env: process.env,
    home: homedir(),
    io: nodeIo,
    ...overrides,
  };
}

/**
 * 宿主可执行文件的位置。
 *
 * - 打包后:`resources/native-host/gravity-collector.exe`(electron-builder 的
 *   `win.extraResources` 放进去的,见 `apps/desktop/electron-builder.yml`);
 * - 开发期:仓库里 `apps/native-host/dist/gravity-collector.exe`(先跑 `build.ps1` 编出来)。
 *   `appPath` 在开发期是 `<仓库>/apps/desktop`,所以往上一级再进 native-host。
 */
export function hostExecutablePath(ctx: NativeHostContext): string {
  if (ctx.platform !== "win32") return "";
  return ctx.packaged
    ? win32.join(ctx.resourcesPath, "native-host", "gravity-collector.exe")
    : win32.join(ctx.appPath, "..", "native-host", "dist", "gravity-collector.exe");
}

/** 宿主自己读的那份配置 —— 必须与可执行文件同目录(`Program.cs` 按 BaseDirectory 找它) */
export function hostManifestPath(executable: string): string {
  return win32.join(win32.dirname(executable), `${COLLECTION_HOST_NAME}.json`);
}

/** 写给浏览器看的宿主 manifest。`allowed_origins` 是**白名单**,没在里面的扩展调用会被宿主拒掉 */
export function hostManifest(executable: string, ids: readonly string[]) {
  return {
    name: COLLECTION_HOST_NAME,
    description: "Gravity 数据采集通信宿主",
    path: executable,
    type: "stdio" as const,
    allowed_origins: [...new Set(ids)].sort().map((id) => `chrome-extension://${id}/`),
  };
}

/**
 * 从一份浏览器档案配置里认出 Gravity 插件的扩展 ID。
 *
 * 判据是**插件的显示名**(`COLLECTION_EXTENSION_NAME`)—— 不是 ID 前缀、不是路径:
 * 「加载已解压的扩展」的 ID 由目录路径派生,没有任何可预测的部分。
 * `apps/extension/manifest.test.ts` 盯着这个名字与 manifest 的一致性。
 */
export function extensionIdsFrom(preferences: unknown, name: string = COLLECTION_EXTENSION_NAME): string[] {
  const settings = (preferences as { extensions?: { settings?: unknown } } | null)?.extensions?.settings;
  if (!settings || typeof settings !== "object") return [];
  return Object.entries(settings as Record<string, unknown>)
    .filter(([id, value]) => EXTENSION_ID.test(id) && (value as { manifest?: { name?: unknown } } | null)?.manifest?.name === name)
    .map(([id]) => id);
}

/**
 * 扫一个浏览器的用户数据目录,找出它所有档案里装着的 Gravity 插件 ID。
 *
 * 两个文件都要读:商店安装的扩展记在 `Secure Preferences`,开发期「加载已解压」的记在
 * `Preferences` —— 只读一个的表现是「插件明明装着却说找不到」,而这正是 Windows 上
 * 最常见的装法(插件还没上架)。
 */
export function discoverExtensionIds(userDataDir: string, io: NativeHostIo): string[] {
  if (!io.exists(userDataDir)) return [];
  const found = new Set<string>();
  // 档案目录形如 Default / Profile 1 / Profile 2;直接列子目录,不去猜有几个
  for (const profile of io.listDirs(userDataDir)) {
    for (const file of ["Preferences", "Secure Preferences"]) {
      const path = win32.join(userDataDir, profile, file);
      if (!io.exists(path)) continue;
      for (const id of extensionIdsFrom(io.readJson(path))) found.add(id);
    }
  }
  return [...found].sort();
}

/**
 * `reg query <键> /ve` 的输出里那个值。
 *
 * 输出形如(**默认值的标签是本地化的**,中文系统上是「(默认)」,所以只能锚 `REG_SZ`):
 * ```
 * HKEY_CURRENT_USER\Software\Google\Chrome\NativeMessagingHosts\com.gravity.collector
 *     (默认)    REG_SZ    C:\Users\me\...\com.gravity.collector.json
 * ```
 */
export function parseRegQuery(stdout: string): string {
  const line = stdout.split(/\r?\n/).find((l) => l.includes("REG_SZ"));
  if (!line) return "";
  return line.slice(line.indexOf("REG_SZ") + "REG_SZ".length).trim();
}

export interface BrowserHostStatus {
  browser: BrowserKey;
  label: string;
  /** 用户数据目录在不在 —— 不在就是没装,或装了从没启动过 */
  installed: boolean;
  /** 探测到的 Gravity 插件扩展 ID */
  extensionIds: string[];
  /** 注册表里现在指向哪份 manifest(""=没注册) */
  registeredPath: string;
  /** 指向的就是本机这一份 */
  registered: boolean;
}

export interface NativeHostStatus {
  /** 本轮只做 Windows;其他平台返 false,界面据此不渲染这一块 */
  supported: boolean;
  hostPath: string;
  /** 宿主可执行文件在不在(打包漏了 / 开发期没编都会是 false) */
  hostReady: boolean;
  manifestPath: string;
  /** 已写进 manifest 的扩展 ID(注册过才有) */
  allowedIds: string[];
  browsers: BrowserHostStatus[];
}

function allowedIdsOf(manifest: unknown): string[] {
  const origins = (manifest as { allowed_origins?: unknown } | null)?.allowed_origins;
  if (!Array.isArray(origins)) return [];
  return origins
    .map((origin) => (typeof origin === "string" ? origin.replace(/^chrome-extension:\/\//, "").replace(/\/$/, "") : ""))
    .filter((id) => EXTENSION_ID.test(id));
}

export async function nativeHostStatus(ctx: NativeHostContext = nativeHostContext()): Promise<NativeHostStatus> {
  const hostPath = hostExecutablePath(ctx);
  const manifestPath = hostPath ? hostManifestPath(hostPath) : "";
  if (ctx.platform !== "win32") {
    return { supported: false, hostPath, hostReady: false, manifestPath, allowedIds: [], browsers: [] };
  }
  const browsers: BrowserHostStatus[] = [];
  for (const spec of NATIVE_HOST_BROWSERS) {
    const userDataDir = spec.userDataDir(ctx.env, ctx.home);
    const query = await ctx.io.reg(["query", spec.registryKey, "/ve"], ctx.env);
    const registeredPath = query.code === 0 ? parseRegQuery(query.stdout) : "";
    browsers.push({
      browser: spec.key,
      label: spec.label,
      installed: ctx.io.exists(userDataDir),
      extensionIds: discoverExtensionIds(userDataDir, ctx.io),
      registeredPath,
      registered: registeredPath.toLowerCase() === manifestPath.toLowerCase(),
    });
  }
  return {
    supported: true,
    hostPath,
    hostReady: ctx.io.exists(hostPath),
    manifestPath,
    allowedIds: allowedIdsOf(ctx.io.readJson(manifestPath)),
    browsers,
  };
}

export interface RegisterOptions {
  /** 手填的扩展 ID(探测不到时用;在 chrome://extensions 上能看到) */
  ids?: string[];
  /** 覆盖指向其他位置的既有注册 —— 必须由用户明确选择,不默认 */
  force?: boolean;
}

export interface RegisterResult {
  ok: true;
  /** 实际写进白名单的扩展 ID */
  ids: string[];
  /** 实际写了注册表的浏览器 */
  browsers: BrowserKey[];
  status: NativeHostStatus;
}

/**
 * 一键注册:认扩展 ID → 写 manifest → 写两个浏览器的 HKCU 注册表。
 *
 * 失败一律**抛中文错误**,由 IPC 原样带到界面 —— 这一步的每一种失败用户都能自己处理
 * (装插件 / 重装 Gravity / 确认覆盖),说不清就等于让他去猜。
 */
export async function registerNativeHost(
  options: RegisterOptions = {},
  ctx: NativeHostContext = nativeHostContext(),
): Promise<RegisterResult> {
  if (ctx.platform !== "win32") {
    throw new Error("一键连接浏览器目前只支持 Windows;macOS 请按 docs/collection/macos.md 注册宿主");
  }
  const hostPath = hostExecutablePath(ctx);
  if (!ctx.io.exists(hostPath)) {
    throw new Error(
      `没找到通信宿主(${hostPath})。安装包里缺它请重新安装 Gravity;开发期请先在 Windows 上运行 apps/native-host/build.ps1 编译宿主`,
    );
  }

  const manual = (options.ids ?? []).map((id) => id.trim().toLowerCase()).filter(Boolean);
  const invalid = manual.filter((id) => !EXTENSION_ID.test(id));
  if (invalid.length) throw new Error(`扩展 ID 不合法:${invalid.join("、")}(应为 32 位 a–p 字母)`);

  const manifestPath = hostManifestPath(hostPath);
  // 逐浏览器决定「给谁注册、用哪些 ID」:手填的 ID 适用于所有装了的浏览器
  // (用户在哪个浏览器里装的插件,他自己比探测更清楚)
  const targets = NATIVE_HOST_BROWSERS.map((spec) => {
    const userDataDir = spec.userDataDir(ctx.env, ctx.home);
    const installed = ctx.io.exists(userDataDir);
    const ids = [...new Set([...discoverExtensionIds(userDataDir, ctx.io), ...(installed ? manual : [])])];
    return { spec, installed, ids };
  }).filter((target) => target.ids.length);

  if (!targets.length) {
    const anyBrowser = NATIVE_HOST_BROWSERS.some((spec) => ctx.io.exists(spec.userDataDir(ctx.env, ctx.home)));
    throw new Error(
      anyBrowser
        ? "没在 Chrome / Edge 里找到 Gravity 插件。请先在浏览器里安装插件(chrome://extensions → 打开开发者模式 → 加载已解压的扩展),或在下方手填扩展 ID"
        : "没找到 Chrome 或 Edge 的用户数据目录。请先安装并启动一次浏览器,再回来连接",
    );
  }

  // 冲突检查**排在写入之前**,而且是全部查完再报:一次说清哪几个浏览器有冲突,
  // 而不是写了一个再报另一个(那样注册表会停在只写了一半的状态)
  const conflicts: string[] = [];
  for (const { spec } of targets) {
    const query = await ctx.io.reg(["query", spec.registryKey, "/ve"], ctx.env);
    const existing = query.code === 0 ? parseRegQuery(query.stdout) : "";
    const sameFile = existing.toLowerCase() === manifestPath.toLowerCase();
    // 指向的文件已经不在了 = 上一次安装留下的残留,直接覆盖不需要问
    if (existing && !sameFile && ctx.io.exists(existing) && !options.force) conflicts.push(`${spec.label}:${existing}`);
  }
  if (conflicts.length) {
    throw new Error(
      `已存在指向其他位置的宿主注册(${conflicts.join(";")})。确认要换成当前这份 Gravity,请勾选「覆盖现有注册」后重试`,
    );
  }

  const ids = [...new Set(targets.flatMap((target) => target.ids))].sort();
  try {
    ctx.io.writeFile(manifestPath, `${JSON.stringify(hostManifest(hostPath, ids), null, 2)}\n`);
  } catch (error) {
    // 默认装在 %LOCALAPPDATA%\Programs 下(perMachine=false),当前用户可写;
    // 但安装时可以改目录,装进 Program Files 就会在这里 EPERM —— 那句原始英文错误
    // 对用户毫无用处,而这件事他确实有办法处理
    throw new Error(
      `写入宿主配置失败(${manifestPath}):${error instanceof Error ? error.message : String(error)}。` +
      "若把 Gravity 装在了 Program Files 这类需要管理员权限的目录,请改装到默认位置后重试",
    );
  }

  for (const { spec } of targets) {
    const result = await ctx.io.reg(["add", spec.registryKey, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f"], ctx.env);
    if (result.code !== 0) throw new Error(`写入 ${spec.label} 的宿主注册失败(reg.exe 退出码 ${result.code})`);
  }

  return { ok: true, ids, browsers: targets.map((t) => t.spec.key), status: await nativeHostStatus(ctx) };
}

/**
 * 移除注册 —— **只删指向本机这份宿主的**,别人装的同名宿主原样留着
 * (与 `unregister.ps1` 同一个分寸)。manifest 文件留着不删:它就在安装目录里,
 * 卸载 Gravity 时一起走。
 */
export async function unregisterNativeHost(ctx: NativeHostContext = nativeHostContext()): Promise<NativeHostStatus> {
  if (ctx.platform !== "win32") throw new Error("当前系统没有可移除的宿主注册");
  const manifestPath = hostManifestPath(hostExecutablePath(ctx));
  for (const spec of NATIVE_HOST_BROWSERS) {
    const query = await ctx.io.reg(["query", spec.registryKey, "/ve"], ctx.env);
    if (query.code !== 0 || parseRegQuery(query.stdout).toLowerCase() !== manifestPath.toLowerCase()) continue;
    const result = await ctx.io.reg(["delete", spec.registryKey, "/f"], ctx.env);
    if (result.code !== 0) throw new Error(`移除 ${spec.label} 的宿主注册失败(reg.exe 退出码 ${result.code})`);
  }
  return nativeHostStatus(ctx);
}

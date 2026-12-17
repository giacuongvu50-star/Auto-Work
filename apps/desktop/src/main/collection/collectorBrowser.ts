import { spawn } from "node:child_process";
import { resolveChromePath, resolveCollectionBrowserPaths } from "../chromePath";

type DetachedProcess = {
  once(event: "error", listener: (error: Error) => void): DetachedProcess;
  once(event: "spawn", listener: () => void): DetachedProcess;
  unref(): void;
};

type BrowserLauncher = (
  executable: string,
  args: string[],
  options: { detached: true; stdio: "ignore"; windowsHide: true },
) => DetachedProcess;

/**
 * 启动 Chromium 浏览器的后台进程，不携带扩展 ID 或页面网址。
 * 扩展由 background 权限唤醒，并通过自身 connectNative() 连接 Gravity 宿主。
 * 插件收到读取任务后会自行创建一个最小化临时窗口，并在读取结束时关闭。
 */
export async function wakeCollectionBrowser(options: {
  resolvePath?: () => string;
  launch?: BrowserLauncher;
} = {}): Promise<void> {
  const executable = (options.resolvePath ?? resolveChromePath)();
  const launch = options.launch ?? ((file, args, spawnOptions) => spawn(file, args, spawnOptions) as DetachedProcess);
  await new Promise<void>((resolve, reject) => {
    const child = launch(executable, ["--no-startup-window"], { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/** 每个候选独立启动；连接等待层先试 Chrome，未连接再试 Edge。 */
export function collectionBrowserWakers(options: {
  resolvePaths?: () => string[];
  launch?: BrowserLauncher;
} = {}): Array<() => Promise<void>> {
  const paths = (options.resolvePaths ?? resolveCollectionBrowserPaths)();
  return paths.map(executable => () => wakeCollectionBrowser({ resolvePath: () => executable, launch: options.launch }));
}

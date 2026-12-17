import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname } from "node:path";

/** Windows 保持原地址；macOS 用短路径，避免 Unix socket 的 103 字节限制。 */
export function collectorPipeName(platform: NodeJS.Platform = process.platform, home = homedir(), uid = process.geteuid?.()): string {
  if (platform === "win32") {
    const suffix = createHash("sha256").update(home.toLowerCase()).digest("hex").slice(0, 16);
    return `\\\\.\\pipe\\gravity-collector-${suffix}`;
  }
  if (platform === "darwin" && Number.isSafeInteger(uid) && uid! >= 0) return `/tmp/gravity-collector-${uid}/bridge.sock`;
  throw new Error("采集宿主当前支持 Windows 和 macOS");
}

export const isWindowsPipe = (path: string) => path.startsWith("\\\\.\\pipe\\");

function socketStat(path: string) {
  try { return lstatSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

/** 不删除普通文件、符号链接或正在使用的 socket；仅回收已退出进程的遗留端点。 */
export async function prepareUnixEndpoint(path: string): Promise<void> {
  const uid = process.geteuid?.();
  if (uid === undefined || Buffer.byteLength(path) > 103) throw new Error("本机通信路径不合法或过长");
  const directory = dirname(path);
  try { mkdirSync(directory, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const dir = lstatSync(directory);
  if (!dir.isDirectory() || dir.isSymbolicLink() || dir.uid !== uid || (dir.mode & 0o077) !== 0) throw new Error("本机通信目录须由当前用户独占，权限为 0700");
  const original = socketStat(path);
  if (!original) return;
  if (!original.isSocket() || original.uid !== uid) throw new Error("本机通信路径被其他文件占用，未执行删除");
  await new Promise<void>((resolve, reject) => {
    const probe = createConnection(path);
    probe.setTimeout(1000);
    probe.once("connect", () => { probe.destroy(); reject(new Error("已有 Gravity 采集服务运行，请勿重复启动")); });
    probe.once("timeout", () => { probe.destroy(); reject(new Error("本机通信端点状态不明，未执行清理")); });
    probe.once("error", (error: NodeJS.ErrnoException) => {
      probe.destroy();
      if (error.code === "ECONNREFUSED" || error.code === "ENOENT") resolve();
      else reject(new Error("无法确认本机通信端点是否空闲，未执行清理"));
    });
  });
  const current = socketStat(path);
  if (!current) return;
  if (current.ino !== original.ino || current.dev !== original.dev || !current.isSocket() || current.uid !== uid) throw new Error("本机通信端点已变化，未执行清理");
  unlinkSync(path);
}

export function restrictUnixEndpoint(path: string) { chmodSync(path, 0o600); }

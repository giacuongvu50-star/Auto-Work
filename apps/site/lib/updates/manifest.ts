/**
 * electron-updater 更新清单(latest*.yml)的生成。
 *
 * 格式以 **electron-builder 真实产物**为基准(2026-09-18 拉了 v0.2.1 draft 里的
 * 三份 yml 逐字比对):
 *
 *   version: "0.2.1"
 *   files:
 *     - url: Gravity-0.2.1-arm64.zip
 *       sha512: <base64>
 *       size: 140188719
 *   path: Gravity-0.2.1-arm64.zip      # 主文件,electron-updater 实际按 files 里的架构挑
 *   sha512: <base64>
 *   releaseDate: "2026-09-17T08:17:38.520Z"
 *
 * 两个刻意的取舍:
 * 1. **不写 `blockMapSize`** —— 写了就表示差分更新可用,而差分包(.blockmap)当前没有
 *    纳入上传流程;不写则客户端走全量下载,行为正确。等上传流程带上 blockmap 再加。
 * 2. 值一律用 JSON 字符串写法(引号包起来)—— JSON 字符串是合法 YAML 标量,文件名里
 *    万一有 `:` / `#` 之类也不会被 YAML 解析歪。electron-builder 不加引号只是可读性。
 */

export interface UpdateManifestFile {
  /** 包体文件名(相对 /downloads/<version>/<platform>/),客户端据此拼下载地址 */
  url: string;
  /** base64 编码的 sha512(与 pgcrypto/openssl 的 base64 一致) */
  sha512: string;
  size: number;
}

export interface UpdateManifestInput {
  version: string;
  files: UpdateManifestFile[];
  releaseDate: Date;
}

const q = (v: string): string => JSON.stringify(v);

/** 生成 latest*.yml 文本。files 为空时返回 null(没有可下发的版本) */
export function buildLatestYml(input: UpdateManifestInput): string | null {
  if (input.files.length === 0) return null;
  // path / 顶层 sha512 取第一个文件:electron-updater 实际按 files 里的架构挑文件,
  // 顶层这两个字段是兼容旧版客户端的兜底,取哪个不影响正确性(排序保持稳定以便 diff)。
  const primary = input.files[0];
  if (!primary) return null;

  const lines: string[] = [`version: ${q(input.version)}`, "files:"];
  for (const f of input.files) {
    lines.push(`  - url: ${q(f.url)}`);
    lines.push(`    sha512: ${q(f.sha512)}`);
    lines.push(`    size: ${f.size}`);
  }
  lines.push(`path: ${q(primary.url)}`);
  lines.push(`sha512: ${q(primary.sha512)}`);
  lines.push(`releaseDate: ${q(input.releaseDate.toISOString())}`);
  return lines.join("\n") + "\n";
}

/** 各平台对应的清单文件名(electron-updater 的 generic provider 按固定名取) */
export const PLATFORM_MANIFEST: Record<string, string> = {
  mac: "latest-mac.yml",
  win: "latest.yml",
  linux: "latest-linux.yml",
};

/** 从路径段解析平台;不认识返回 null(路由据此 404,不猜) */
export function parsePlatform(value: string): "mac" | "win" | "linux" | null {
  return value === "mac" || value === "win" || value === "linux" ? value : null;
}

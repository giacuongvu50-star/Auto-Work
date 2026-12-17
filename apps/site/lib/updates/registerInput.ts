import { resolve } from "node:path";
export interface ReleaseInput { version: string; platform: string; arch: string; filename: string; filePath: string; channel?: string }
export function parseReleaseInput(value: unknown): ReleaseInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("登记参数须为对象");
  const v = value as Record<string, unknown>;
  for (const key of ["version", "platform", "arch", "filename", "filePath"]) {
    if (typeof v[key] !== "string" || !v[key] || (v[key] as string).length > 4096) throw new Error(`${key} 须为非空字符串`);
  }
  const input = v as unknown as ReleaseInput;
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(input.version)) throw new Error("version 须为完整 semver");
  const prerelease = input.version.split("+")[0].split("-").slice(1).join("-");
  if (input.version.length > 256 || prerelease.split(".").some(part => /^0\d+$/.test(part)) || input.version.split(/[.+-]/).slice(0, 3).some(part => !Number.isSafeInteger(Number(part)))) throw new Error("version 须为完整 semver");
  if (!["mac", "win", "linux"].includes(input.platform)) throw new Error("platform 无效");
  if (!["arm64", "x64", "ia32", "universal", "armv7l"].includes(input.arch)) throw new Error("arch 无效");
  if (/[\\/\x00-\x1f]/.test(input.filename) || [".", ".."].includes(input.filename)) throw new Error("filename 只能是文件名");
  if (input.channel !== undefined && (typeof input.channel !== "string" || !/^[a-zA-Z0-9_-]{1,40}$/.test(input.channel))) throw new Error("channel 无效");
  return input;
}
export function releasePackagePath(root: string, input: ReleaseInput): string {
  const expected = resolve(root, input.version, input.platform, input.filename);
  if (resolve(input.filePath) !== expected) throw new Error("filePath 必须与版本、平台、文件名对应的下载路径一致");
  return expected;
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "gravity-backup-test-"));
const bin = join(root, "bin");
beforeAll(() => {
  mkdirSync(bin);
  // 只验证编排与失败传播，不模拟 age 的加密安全性或真实异地存储。
  const commands = {
    pg_dump: 'if [ "${FAIL_DUMP:-}" = 1 ]; then exit 7; fi; printf "test-dump"',
    age: 'while [ "$#" -gt 0 ]; do if [ "$1" = -o ]; then shift; output=$1; fi; shift; done; cat > "$output"',
    rclone: 'if [ "${FAIL_UPLOAD:-}" = 1 ]; then exit 8; fi; cp "$2" "$TEST_REMOTE"',
  };
  for (const [name, body] of Object.entries(commands)) writeFileSync(join(bin, name), `#!/bin/sh\nset -eu\n${body}\n`, { mode: 0o700 });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
function backup(name: string, extra: Record<string, string> = {}) {
  const dir = join(root, name);
  const result = spawnSync("bash", [resolve("deploy/database/backup.sh")], { encoding: "utf8", env: {
    ...process.env, PATH: `${bin}:${process.env.PATH}`, PGSERVICE: "test", BACKUP_DIR: dir,
    BACKUP_AGE_RECIPIENT: "test-public-key", BACKUP_REMOTE: "test:backups", TEST_REMOTE: join(root, `${name}-remote`), ...extra,
  } });
  return { result, dir };
}
// 部署目标为 Linux；fixture 依赖 POSIX 可执行文件与权限，不是 Windows 桌面脚本。
describe.skipIf(process.platform === 'win32')("备份脚本故障传播", () => {
  it("成功才完成文件并上传，不留下临时目录", () => {
    const { result, dir } = backup("success"); expect(result.status).toBe(0);
    expect(readdirSync(dir)).toHaveLength(1);
    expect(readFileSync(join(root, "success-remote"), "utf8")).toBe("test-dump");
  });
  it("dump 失败不发布半份备份", () => {
    const { result, dir } = backup("dump-failed", { FAIL_DUMP: "1" });
    expect(result.status).not.toBe(0); expect(readdirSync(dir)).toEqual([]);
  });
  it("异地上传失败保留本地文件并返回失败", () => {
    const { result, dir } = backup("upload-failed", { FAIL_UPLOAD: "1" });
    expect(result.status).not.toBe(0); expect(readdirSync(dir)).toHaveLength(1);
  });
  it("恢复脚本拒绝生产库名字，在执行数据库命令前终止", () => {
    const result = spawnSync("bash", [resolve("deploy/database/verify-restore.sh"), "missing"], { encoding: "utf8", env: {
      ...process.env, PGSERVICE: "test", BACKUP_AGE_IDENTITY: "test", RESTORE_DB: "gravity",
    } });
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("拒绝恢复到非演练库");
  });
});

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseVisibleCount, type CollectionTask, type MediaAccount, type PublishRecord } from "../../packages/core/src/index";
import { startCollectorBridge } from "../desktop/src/main/collection/collectorBridge";
import { CollectionCoordinator, type CollectionApi } from "../desktop/src/main/collection/coordinator";
import { encodeFrame, FrameDecoder } from "../desktop/src/main/collection/framing";

/**
 * 这个套件要一个**真的编出来的原生宿主**才能跑,编的命令是 `bash apps/native-host/build-macos.sh`。
 *
 * 没编就 skip,而不是让 `beforeAll` 的 `copyFileSync` 抛一个 ENOENT —— 后者看上去像测试
 * 坏了、得去查测试,实际只是少跑了一步构建。与 PG 集成测试同一套办法(没库就
 * `describe.skip`,见 `apps/site/lib/db/__tests__/setup.ts`)。
 *
 * ⚠️ 这条在 **CI 停用(2026-09-23)之后格外要紧**:从那时起「push 前本地自检」是唯一的
 * 门禁,而一个**永远红**的套件会让这个信号失效 —— 分不清是新断的还是本来就没编。
 * CI 在的时候它没红过:`collector-macos` workflow 会先 `build-macos.sh` 再跑测试。
 */
const collectorBinary = resolve("apps/native-host/dist/gravity-collector-macos");
const canRunNativeHost = process.platform === "darwin" && existsSync(collectorBinary);

describe.skipIf(!canRunNativeHost)("macOS 原生宿主", () => {
  let directory = "";
  let executable = "";
  const origin = `chrome-extension://${"a".repeat(32)}/`;
  beforeAll(() => {
    directory = realpathSync(mkdtempSync("/private/tmp/gravity-native-test-"));
    executable = join(directory, "gravity-collector-macos");
    // 用与生产相同的源码编译，仅端点路径替换为测试目录，保留全部权限和配对检查。
    execFileSync("xcrun", ["clang", "-fobjc-arc", "-Wall", "-Wextra", "-Wno-unused-parameter",
      "-framework", "Foundation", `-DGRAVITY_TEST_SOCKET_DIRECTORY="${directory}"`,
      resolve("apps/native-host/src/macos-host.m"), "-o", executable], { stdio: "pipe" });
    execFileSync("codesign", ["--force", "--sign", "-", executable], { stdio: "pipe" });
    writeFileSync(join(directory, "com.gravity.collector.json"), JSON.stringify({ path: executable, allowed_origins: [origin] }));
  });
  afterAll(() => { if (directory) rmSync(directory, { recursive: true, force: true }); });

  it("拒绝不在允许名单内的来源", () => {
    expect(() => execFileSync(executable, [`chrome-extension://${"b".repeat(32)}/`], { stdio: "pipe" })).toThrow();
    expect(() => execFileSync(executable, ["chrome-extension:///"] , { stdio: "pipe" })).toThrow();
  });

  it("真实宿主通过 Unix socket 配对、转发任务和批次、收到提交回执后退出", async () => {
    const path = join(directory, "bridge.sock");
    const account = { id: "a", profileId: "p", channel: "xiaohongshu", profileUrl: `https://www.xiaohongshu.com/user/profile/${"a".repeat(24)}` } as MediaAccount;
    const record = { id: "r", profileId: "p", channel: "xiaohongshu", url: `https://www.xiaohongshu.com/explore/${"b".repeat(24)}` } as PublishRecord;
    const api: CollectionApi = {
      getContextKey: () => "mac-test",
      getActiveProfile: async () => ({ profile: { id: "p" } }),
      listMediaAccounts: async () => ({ accounts: [account] }),
      listPublishOverview: async () => ({ overview: [{ record }] }),
      submitCollection: vi.fn(async (b) => ({ taskId: b.taskId, batchId: b.batchId, metricEntryId: "mac-test", duplicate: false, completeness: "complete" as const })),
    };
    const coordinator = new CollectionCoordinator(api);
    const bridge = startCollectorBridge(coordinator, path);
    await bridge.ready;
    const child = spawn(executable, [origin], { stdio: "pipe" });
    const exited = once(child, "exit");
    child.stdin.on("error", () => {});
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    const decoder = new FrameDecoder();
    const messages: { type: string; task: CollectionTask }[] = [];
    child.stdout.on("data", (chunk: Buffer) => messages.push(...decoder.push(chunk) as typeof messages));
    try {
      const hello = encodeFrame({ type: "HELLO", protocolVersion: "1.0", pairCode: bridge.status().pairCode });
      child.stdin.write(hello.subarray(0, 2));
      child.stdin.write(hello.subarray(2));
      await vi.waitFor(() => expect(messages.some((m) => m.type === "READY"), stderr).toBe(true));
      await coordinator.start("a", "r");
      await vi.waitFor(() => expect(messages.some((m) => m.type === "START_TASK")).toBe(true));
      const task = messages.find((m) => m.type === "START_TASK")!.task;
      child.stdin.write(encodeFrame({ type: "DATA_BATCH", batch: {
        protocolVersion: "1.0", taskId: task.taskId, batchId: "1", profileId: "p", accountId: "a", publishRecordId: "r", platform: "xiaohongshu",
        sourceAccountId: task.expectedAccountId, loggedAccountId: task.expectedAccountId, noteId: task.noteId,
        capturedAt: Date.now(), adapterVersion: "xhs-visible-2", scope: "lifetime",
        metrics: { likes: parseVisibleCount("1.2万"), favorites: parseVisibleCount("0"), comments: parseVisibleCount("2") },
      } }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === "BATCH_ACK"), stderr).toBe(true));
      expect(api.submitCollection).toHaveBeenCalledOnce();
      expect(coordinator.status().state).toBe("complete");
      child.stdin.end();
      expect((await exited)[0]).toBe(0);
    } finally {
      child.kill();
      await bridge.close();
    }
  });

  // 只在专用 CI 用户下测试系统约定的注册路径，禁止触碰日常浏览器配置。
  it.skipIf(process.env.GRAVITY_MACOS_REGISTRATION_TEST !== "1")("Chrome/Edge 分别注册、权限、冲突保护及卸载", () => {
    const paths = ["Google/Chrome", "Microsoft Edge"].map((browser) => join(homedir(), "Library/Application Support", browser, "NativeMessagingHosts/com.gravity.collector.json"));
    if (paths.some((p) => existsSync(p))) throw new Error("注册测试要求未安装此宿主的独立用户");
    const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
    try {
      expect(() => execFileSync(executable, ["--register", "--chrome-extension-id", "invalid"], { stdio: "pipe" })).toThrow();
      expect(paths.some((p) => existsSync(p))).toBe(false);
      execFileSync(executable, ["--register", "--chrome-extension-id", "a".repeat(32)]);
      execFileSync(executable, ["--register", "--edge-extension-id", "b".repeat(32)]);
      expect(read(paths[0]).path).toBe(executable);
      expect(read(join(directory, "com.gravity.collector.json")).allowed_origins).toHaveLength(2);
      expect(read(paths[1]).allowed_origins).toEqual([`chrome-extension://${"b".repeat(32)}/`]);
      execFileSync(executable, ["--register", "--chrome-extension-id", "c".repeat(32)]);
      expect(read(join(directory, "com.gravity.collector.json")).allowed_origins).toEqual([`chrome-extension://${"b".repeat(32)}/`, `chrome-extension://${"c".repeat(32)}/`]);
      expect(lstatSync(paths[0]).mode & 0o777).toBe(0o600);
      execFileSync(executable, ["--unregister"]);
      expect(paths.some((p) => existsSync(p))).toBe(false);
      mkdirSync(dirname(paths[0]), { recursive: true });
      writeFileSync(paths[0], JSON.stringify({ path: "/another/install/host" }));
      expect(() => execFileSync(executable, ["--register", "--chrome-extension-id", "a".repeat(32)], { stdio: "pipe" })).toThrow();
      execFileSync(executable, ["--unregister"]);
      expect(read(paths[0]).path).toBe("/another/install/host");
    } finally { for (const path of paths) rmSync(path, { force: true }); }
  });
});

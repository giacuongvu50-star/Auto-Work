import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { collectorPipeName, prepareUnixEndpoint } from "./endpoint";
import { startCollectorBridge } from "./collectorBridge";
import { CollectionCoordinator, type CollectionApi } from "./coordinator";

it("Windows 地址保持兼容，Mac 地址不受用户名和主目录长度影响", () => {
  expect(collectorPipeName("win32", "C:\\Users\\Test")).toEqual(collectorPipeName("win32", "c:\\users\\test"));
  expect(collectorPipeName("darwin", "/Users/中文 空格".repeat(20), 501)).toBe("/tmp/gravity-collector-501/bridge.sock");
  expect(() => collectorPipeName("linux", "/home/test", 1000)).toThrow();
});

describe.skipIf(process.platform === "win32")("Unix 端点权限及生命周期", () => {
  let directory = "";
  const path = () => `${directory ||= mkdtempSync("/tmp/gravity-test-")}/bridge.sock`;
  afterEach(() => { if (directory) rmSync(directory, { recursive: true, force: true }); directory = ""; });

  it("拒绝普通文件和符号链接，保留原内容", async () => {
    const target = path();
    writeFileSync(target, "keep");
    await expect(prepareUnixEndpoint(target)).rejects.toThrow("其他文件");
    expect(readFileSync(target, "utf8")).toBe("keep");
    rmSync(target);
    symlinkSync(`${directory}/absent`, target);
    await expect(prepareUnixEndpoint(target)).rejects.toThrow("其他文件");
    expect(lstatSync(target).isSymbolicLink()).toBe(true);
  });

  it("拒绝其他用户可访问的目录", async () => {
    const target = path();
    chmodSync(directory, 0o755);
    await expect(prepareUnixEndpoint(target)).rejects.toThrow("0700");
  });

  it("权限受限，保留运行中的端点，关闭后可重新启动", async () => {
    const target = path();
    const coordinator = new CollectionCoordinator({} as CollectionApi);
    const bridge = startCollectorBridge(coordinator, target);
    try {
      await bridge.ready;
      expect(lstatSync(directory).mode & 0o777).toBe(0o700);
      expect(lstatSync(target).mode & 0o777).toBe(0o600);
      await expect(prepareUnixEndpoint(target)).rejects.toThrow("已有 Gravity");
      expect(existsSync(target)).toBe(true);
    } finally { await bridge.close(); }
    expect(existsSync(target)).toBe(false);
    const restarted = startCollectorBridge(coordinator, target);
    try { await restarted.ready; } finally { await restarted.close(); }
  });

  it("仅回收进程崩溃后遗留的 socket", async () => {
    const target = path();
    const child = spawn(process.execPath, ["-e", "require('node:net').createServer().listen(process.argv[1],()=>process.stdout.write('ready'))", target], { stdio: ["ignore", "pipe", "pipe"] });
    try {
      await once(child.stdout, "data");
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
      expect(lstatSync(target).isSocket()).toBe(true);
      await prepareUnixEndpoint(target);
      expect(existsSync(target)).toBe(false);
    } finally { child.kill("SIGKILL"); }
  });
});

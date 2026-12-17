import { describe, expect, it, vi } from "vitest";
import { createConnection } from "node:net";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { startCollectorBridge } from "./collectorBridge";
import { CollectionCoordinator, type CollectionApi } from "./coordinator";
import { encodeFrame, FrameDecoder } from "./framing";

describe("本机配对边界", () => {
  it("发布连接的通信帧出错时保留断开原因", async () => {
    const directory = process.platform === "win32" ? null : mkdtempSync("/tmp/gravity-test-");
    const path = directory ? `${directory}/bridge.sock` : `\\\\.\\pipe\\gravity-test-${randomUUID()}`;
    const disconnect = vi.fn();
    const bridge = startCollectorBridge({ connect: () => {}, receive: async () => {}, disconnect }, path, { code: "c".repeat(48), persistent: true });
    await bridge.ready;
    const peer = createConnection(path);
    peer.on("error", () => {});
    peer.resume();
    try {
      await once(peer, "connect");
      peer.write(encodeFrame({ type: "HOST", origin: `chrome-extension://${"a".repeat(32)}/` }));
      peer.write(encodeFrame({ type: "HELLO", protocolVersion: "1.0", pairCode: "c".repeat(48) }));
      await vi.waitFor(() => expect(bridge.status().online).toBe(true));
      const invalid = Buffer.alloc(4);
      invalid.writeUInt32LE(128 * 1024 + 1);
      peer.write(invalid);
      await vi.waitFor(() => expect(disconnect).toHaveBeenCalledWith("通信帧长度不合法"));
    } finally { peer.destroy(); await bridge.close(); if (directory) rmSync(directory, { recursive: true }); }
  });
  it("客户端重启后同一凭据仍能握手并声明持久配对能力", async () => {
    const directory = process.platform === "win32" ? null : mkdtempSync("/tmp/gravity-test-");
    const path = directory ? `${directory}/bridge.sock` : `\\\\.\\pipe\\gravity-test-${randomUUID()}`;
    const pairing = { code: "c".repeat(48), persistent: true };
    try {
      for (let restart = 0; restart < 2; restart++) {
        const bridge = startCollectorBridge(new CollectionCoordinator({} as CollectionApi), path, pairing);
        await bridge.ready;
        const peer = createConnection(path);
        peer.on("error", () => {});
        try {
          await once(peer, "connect");
          const decoder = new FrameDecoder();
          const received = new Promise<any>((resolve, reject) => {
            peer.on("data", chunk => {
              for (const message of decoder.push(chunk as Buffer)) {
                if ((message as { type?: string }).type === "READY") resolve(message);
              }
            });
            peer.once("close", () => reject(new Error("握手前断开")));
          });
          peer.write(encodeFrame({ type: "HOST", origin: `chrome-extension://${"a".repeat(32)}/` }));
          peer.write(encodeFrame({ type: "HELLO", protocolVersion: "1.0", pairCode: pairing.code }));
          expect((await received).capabilities).toContain("persistent-pairing-v1");
          expect((await received).capabilities).toContain("account-v2");
          expect(bridge.status().online).toBe(true);
        } finally { peer.destroy(); await bridge.close(); }
      }
    } finally { if (directory) rmSync(directory, { recursive: true }); }
  });

  it("忘记浏览器会轮换配对码并断开在线插件", async () => {
    const directory = process.platform === "win32" ? null : mkdtempSync("/tmp/gravity-test-");
    const path = directory ? `${directory}/bridge.sock` : `\\\\.\\pipe\\gravity-test-${randomUUID()}`;
    const disconnect = vi.fn();
    const bridge = startCollectorBridge({ connect: () => {}, receive: async () => {}, disconnect }, path, { code: "c".repeat(48), persistent: true });
    await bridge.ready;
    const peer = createConnection(path);
    peer.on("error", () => {});
    peer.resume();
    try {
      await once(peer, "connect");
      peer.write(encodeFrame({ type: "HOST", origin: `chrome-extension://${"a".repeat(32)}/` }));
      peer.write(encodeFrame({ type: "HELLO", protocolVersion: "1.0", pairCode: "c".repeat(48) }));
      await vi.waitFor(() => expect(bridge.status().online).toBe(true));
      const next = bridge.rotatePairing("d".repeat(48), true);
      expect(next).toMatchObject({ online: false, pairCode: "d".repeat(48), persistent: true });
      expect(bridge.status()).toMatchObject({ online: false, pairCode: "d".repeat(48), persistent: true });
      expect(disconnect).toHaveBeenCalledWith("配对已更新，请填写新的配对码");
    } finally { peer.destroy(); await bridge.close(); if (directory) rmSync(directory, { recursive: true }); }
  });

  it.each(["wrong_code", "wrong_version", "unpaired_batch"])("拒绝 %s", async (mode) => {
    const c = new CollectionCoordinator({} as CollectionApi);
    const directory = process.platform === "win32" ? null : mkdtempSync("/tmp/gravity-test-");
    const path = directory ? `${directory}/bridge.sock` : `\\\\.\\pipe\\gravity-test-${randomUUID()}`;
    const bridge = startCollectorBridge(c, path);
    await bridge.ready;
    const peer = createConnection(path);
    peer.on("error", () => {});
    peer.resume();
    try {
      await once(peer, "connect");
      const closed = once(peer, "close");
      peer.write(encodeFrame({ type: "HOST", origin: `chrome-extension://${"a".repeat(32)}/` }));
      peer.write(encodeFrame(mode === "unpaired_batch" ? { type: "DATA_BATCH" } : { type: "HELLO", protocolVersion: mode === "wrong_version" ? "2.0" : "1.0", pairCode: mode === "wrong_code" ? "b".repeat(48) : bridge.status().pairCode }));
      await closed;
      expect(bridge.status().online).toBe(false);
      expect(c.status().state).toBe("idle");
    } finally { peer.destroy(); await bridge.close(); if (directory) rmSync(directory, { recursive: true }); }
  });
});

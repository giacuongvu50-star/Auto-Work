import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { COLLECTION_VERSION } from "@gravity/core";
import { encodeFrame, FrameDecoder } from "./framing";
import type { CollectionCoordinator } from "./coordinator";
import { collectorPipeName, isWindowsPipe, prepareUnixEndpoint, restrictUnixEndpoint } from "./endpoint";
export { collectorPipeName } from "./endpoint";

export function startCollectorBridge(coordinator: Pick<CollectionCoordinator, "connect" | "receive"> & { disconnect: (reason?: string) => void }, pipeName = collectorPipeName(), pairing?: { code: string; persistent: boolean }) {
  let pairCode = pairing?.code ?? randomBytes(24).toString("hex");
  let persistent = pairing?.persistent === true;
  let peer: Socket | null = null;
  let origin = "";
  let error = "";
  const sockets = new Set<Socket>();
  let closing = false;
  const server = createServer((socket) => {
    sockets.add(socket);
    const decoder = new FrameDecoder();
    let hostOrigin = "";
    let socketFailure = "";
    let queued = 0;
    let chain = Promise.resolve();
    const timer = setTimeout(() => { if (peer !== socket) socket.destroy(); }, 15_000);
    const send = (message: unknown) => { if (!socket.destroyed) socket.write(encodeFrame(message)); };
    socket.on("data", (chunk: Buffer) => {
      try {
        for (const raw of decoder.push(chunk)) {
          if (++queued > 8) throw new Error("消息过于频繁");
          chain = chain.then(async () => {
            if (socket.destroyed) return;
            const m = raw as { type?: string; origin?: string; pairCode?: string; protocolVersion?: string } | null;
            if (!m || typeof m !== "object") throw new Error("消息不合法");
            if (!hostOrigin) {
              if (m.type !== "HOST" || typeof m.origin !== "string" || !/^chrome-extension:\/\/[a-p]{32}\/$/.test(m.origin)) throw new Error("宿主来源不合法");
              hostOrigin = m.origin;
            } else if (peer !== socket) {
              const code = Buffer.from(typeof m.pairCode === "string" ? m.pairCode : "");
              if (peer || m.type !== "HELLO" || m.protocolVersion !== COLLECTION_VERSION || code.length !== pairCode.length || !timingSafeEqual(code, Buffer.from(pairCode))) throw new Error("版本或配对码不匹配，或已有插件连接");
              peer = socket;
              origin = hostOrigin;
              clearTimeout(timer);
              coordinator.connect(send);
              send({ type: "READY", protocolVersion: COLLECTION_VERSION, // publish-v1 **必须继续报**:老扩展只认字面量 "publish-v1",去掉它老扩展就协商不上了。
// 新扩展认 v2 并回 version 2;老扩展不认识 v2,自然回 v1 —— 这就是「取双方都懂的最高版本」。
              capabilities: ["visual-browser-v1", "publish-v1", "publish-v2", "publish-v3", "publish-v4", "publish-v5", "publish-v6", "publish-v7", "publish-v8", "account-v1", "account-v2", "record-v1", "record-verify-v1", "reference-list-v1", "reference-list-v2", "comments-v1", "hot-signal-v1", "hot-signal-search-v1", ...(persistent ? ["persistent-pairing-v1"] : [])] });
            } else {
              await coordinator.receive(raw);
            }
          }).catch((reason: unknown) => {
            socketFailure = reason instanceof Error ? reason.message : "通信消息处理失败";
            send({ type: "ERROR", message: "消息被拒绝，请核对配对、任务和账号" });
            socket.destroy();
          }).finally(() => { queued--; });
        }
      } catch (reason) { socketFailure = reason instanceof Error ? reason.message : "通信帧解析失败"; socket.destroy(); }
    });
    socket.on("error", (reason) => { socketFailure = reason.message; });
    socket.on("close", () => {
      clearTimeout(timer);
      sockets.delete(socket);
      if (peer === socket) { peer = null; origin = ""; coordinator.disconnect(socketFailure || "浏览器插件或通信宿主关闭了连接"); }
    });
  });
  server.maxConnections = 4;
  server.on("error", () => { error = "采集通信端口启动失败，可能另一个 Gravity 已运行"; });
  const ready = (async () => {
    if (!isWindowsPipe(pipeName)) await prepareUnixEndpoint(pipeName);
    if (closing) return;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(pipeName, () => { server.off("error", reject); resolve(); });
    });
    if (!isWindowsPipe(pipeName)) restrictUnixEndpoint(pipeName);
  })();
  void ready.catch((reason: unknown) => {
    error = reason instanceof Error ? reason.message : "采集通信启动失败";
    for (const socket of sockets) socket.destroy();
    if (server.listening) server.close();
  });
  return {
    ready,
    status: () => ({ listening: server.listening, online: !!peer, pairCode, persistent, origin, error }),
    /**
     * 轮换配对码并踢掉当前连接。旧插件手里的码随之失效，必须重新填写。
     * 只用于用户明确选择「忘记这台浏览器」；连接状态本身仍由 status 报告。
     */
    rotatePairing: (nextCode: string, nextPersistent: boolean) => {
      pairCode = nextCode;
      persistent = nextPersistent;
      if (peer) {
        const current = peer;
        peer = null;
        origin = "";
        current.destroy();
        coordinator.disconnect("配对已更新，请填写新的配对码");
      }
      return { listening: server.listening, online: false, pairCode, persistent, origin, error };
    },
    close: async () => {
      closing = true;
      for (const socket of sockets) socket.destroy();
      await ready.catch(() => {});
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

import { describe, expect, it } from "vitest";
import { FrameDecoder, encodeFrame } from "./framing";
describe("Native Messaging 分帧", () => {
  it("正确处理中文 UTF8 字节长度、拆包和粘包", () => {
    const d = new FrameDecoder();
    const frame = encodeFrame({ value: "收藏 1.2万" });
    expect(d.push(frame.subarray(0, 3))).toEqual([]);
    expect(d.push(Buffer.concat([frame.subarray(3), encodeFrame({ zero: 0 })]))).toEqual([{ value: "收藏 1.2万" }, { zero: 0 }]);
  });
  it("收到超长头即拒绝，不等待分配超大正文", () => {
    expect(() => new FrameDecoder().push(Buffer.from([255, 255, 255, 127]))).toThrow();
    expect(() => encodeFrame({ text: "x".repeat(129 * 1024) })).toThrow();
  });
  it("视频 64 KiB 分块可通过本机通信帧，采集批次上限仍独立", () => {
    const message = { type: "PUBLISH_REPLY", data: Buffer.alloc(65536, 1).toString("base64") };
    const frame = encodeFrame(message);
    expect(frame.length).toBeGreaterThan(16 * 1024);
    expect(frame.length).toBeLessThan(128 * 1024);
    expect(new FrameDecoder().push(frame)).toEqual([message]);
  });
});

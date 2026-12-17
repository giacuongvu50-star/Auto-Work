// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import { MediaBuffer } from "./media-buffer";

function command(size: number, kind: "video" | "image" = "video"): PublishCommand {
  return { jobId: "j", executionId: "e", channel: "douyin", expectedAccountId: "a", title: "标题", body: "正文",
    images: [{ name: kind === "video" ? "demo.mp4" : "cover.png", mime: kind === "video" ? "video/mp4" : "image/png", size, kind }] };
}

function encoded(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  return btoa(parts.join(""));
}

describe("视频分段送入内容脚本", () => {
  it("跨两条浏览器消息恢复原始视频字节，完整后才可填投稿页", async () => {
    const original = Uint8Array.from({ length: 300_000 }, (_, i) => i % 251);
    const media = new MediaBuffer();
    const cmd = command(original.length);
    media.append(cmd, 0, 0, encoded(original.subarray(0, 256 * 1024)));
    expect(media.complete(cmd)).toBe(false);
    expect(() => media.finish(cmd, 0)).toThrow("尚未完整");
    media.append(cmd, 0, 256 * 1024, encoded(original.subarray(256 * 1024)));
    media.finish(cmd, 0);
    expect(media.complete(cmd)).toBe(true);
    expect(media.files[0]?.type).toBe("video/mp4");
    const restored = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(media.files[0]!);
    });
    expect(new Uint8Array(restored)).toEqual(original);
  });

  it("错序或重复分块会停止，不把残缺文件交给投稿页", () => {
    const media = new MediaBuffer();
    const cmd = command(4);
    media.append(cmd, 0, 0, encoded(Uint8Array.from([1, 2])));
    expect(() => media.append(cmd, 0, 0, encoded(Uint8Array.from([3, 4])))).toThrow("顺序");
    expect(media.complete(cmd)).toBe(false);
  });

  it("旧后台的整张图片消息继续可用，整段视频消息被拒绝", () => {
    const bytes = Uint8Array.from([1, 2, 3, 4]);
    const image = new MediaBuffer();
    image.appendLegacyImage(command(4, "image"), 0, encoded(bytes));
    expect(image.complete(command(4, "image"))).toBe(true);
    expect(() => new MediaBuffer().appendLegacyImage(command(4), 0, encoded(bytes))).toThrow("不支持视频");
  });
});

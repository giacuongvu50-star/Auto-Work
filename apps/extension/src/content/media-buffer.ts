import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const VIDEO_MAX_BYTES = 60 * 1024 * 1024;
const MAX_PAGE_CHUNK_BYTES = 256 * 1024;

/** 内容脚本按顺序接收素材，避免一条 Chrome 消息承载整个视频。 */
export class MediaBuffer {
  readonly files: File[] = [];
  private pending: { index: number; bytes: number; chunks: Uint8Array[] } | null = null;

  reset() {
    this.files.length = 0;
    this.pending = null;
  }

  append(command: PublishCommand, index: number | undefined, offset: number | undefined, data: string | undefined) {
    const item = command.images[index ?? -1];
    const limit = item?.kind === "video" ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES;
    if (!item || !Number.isInteger(index) || index !== this.files.length || !Number.isInteger(offset) ||
        typeof data !== "string" || data.length > Math.ceil(MAX_PAGE_CHUNK_BYTES * 4 / 3) + 4) {
      throw new Error("素材分块顺序或大小不合法");
    }
    if (!Number.isSafeInteger(item.size) || item.size <= 0 || item.size > limit) throw new Error("素材大小不合法");
    if (!this.pending) this.pending = { index: index!, bytes: 0, chunks: [] };
    if (this.pending.index !== index || this.pending.bytes !== offset) throw new Error("素材分块顺序不合法");
    const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
    if (!bytes.length || bytes.length > MAX_PAGE_CHUNK_BYTES || this.pending.bytes + bytes.length > item.size) {
      throw new Error("素材分块大小不匹配");
    }
    this.pending.chunks.push(bytes);
    this.pending.bytes += bytes.length;
  }

  finish(command: PublishCommand, index: number | undefined) {
    const item = command.images[index ?? -1];
    if (!item || !this.pending || index !== this.files.length || this.pending.index !== index || this.pending.bytes !== item.size) {
      throw new Error("素材尚未完整传输");
    }
    // atob -> Uint8Array.from 创建的是普通 ArrayBuffer；TS 的泛型仍将它写成 ArrayBufferLike。
    this.files.push(new File(this.pending.chunks as Uint8Array<ArrayBuffer>[], item.name, { type: item.mime }));
    this.pending = null;
  }

  /** 兼容旧后台一次发送整张图片；视频必须使用分段消息。 */
  appendLegacyImage(command: PublishCommand, index: number | undefined, data: string | undefined) {
    const item = command.images[index ?? -1];
    if (!item || item.kind === "video" || typeof data !== "string" || data.length > Math.ceil(IMAGE_MAX_BYTES * 4 / 3) + 4) {
      throw new Error("旧版素材消息不支持视频，请更新插件并刷新页面");
    }
    const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
    if (bytes.length !== item.size) throw new Error("素材大小不匹配");
    for (let offset = 0; offset < bytes.length; offset += MAX_PAGE_CHUNK_BYTES) {
      const chunk = bytes.subarray(offset, offset + MAX_PAGE_CHUNK_BYTES);
      const binary: string[] = [];
      for (let start = 0; start < chunk.length; start += 8192) binary.push(String.fromCharCode(...chunk.subarray(start, start + 8192)));
      this.append(command, index, offset, btoa(binary.join("")));
    }
    this.finish(command, index);
  }

  complete(command: PublishCommand): boolean {
    return !this.pending && this.files.length === command.images.length;
  }
}

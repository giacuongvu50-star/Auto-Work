import { COLLECTION_FRAME_MAX_BYTES } from "@gravity/core";

export function encodeFrame(message: unknown): Buffer {
  const data = Buffer.from(JSON.stringify(message), "utf8");
  if (!data.length || data.length > COLLECTION_FRAME_MAX_BYTES) throw new Error("通信消息超过上限");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(data.length);
  return Buffer.concat([head, data]);
}

/** Native Messaging 和本机管道共用二进制分帧，支持拆包/粘包。 */
export class FrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);
  push(chunk: Buffer): unknown[] {
    // socket 的一次读取可能包含多个合法帧，不能按单帧大小限制读取块。
    if (chunk.length > (COLLECTION_FRAME_MAX_BYTES + 4) * 9) throw new Error("通信分片超过上限");
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const messages: unknown[] = [];
    while (this.buffer.length >= 4) {
      const size = this.buffer.readUInt32LE();
      if (!size || size > COLLECTION_FRAME_MAX_BYTES) throw new Error("通信帧长度不合法");
      if (this.buffer.length < size + 4) break;
      messages.push(JSON.parse(this.buffer.subarray(4, size + 4).toString("utf8")));
      this.buffer = this.buffer.subarray(size + 4);
      if (messages.length > 8) throw new Error("通信消息过于频繁");
    }
    return messages;
  }
}

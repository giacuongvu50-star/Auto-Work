// 引力场 Gravity · B站平台适配器 stub(评审 #177)
import type {
  PlatformAdapter,
  AdapterContext,
  AdapterResult,
  NoteMetrics,
  AccountStats,
  CommentsPage,
  ReadCommentsOptions,
} from "./adapter";
import type { Channel, PublishJobPayload } from "../types";

export class BilibiliAdapterStub implements PlatformAdapter {
  readonly channel: Channel = "bilibili";
  async ensureSession(): Promise<AdapterResult<true>> {
    return { ok: false, error: "B站平台适配器即将开放" };
  }
  async loginAndBind(
    _ctx: AdapterContext,
    _opts?: { timeoutMs?: number; onUrl?: (url: string) => void },
  ): Promise<AdapterResult<{ cookiePath: string; profileUrl?: string }>> {
    return { ok: false, error: "B站扫码绑定应由 desktop 端适配器接管,当前拿到的是 stub" };
  }
  async publishNote(_ctx: AdapterContext, _input: PublishJobPayload): Promise<AdapterResult<{ noteUrl: string }>> {
    return { ok: false, error: "B站平台适配器即将开放(B站视频上传链路长,需单独实现分片 + 转码)" };
  }
  async prefillNote(_ctx: AdapterContext, _input: PublishJobPayload): Promise<AdapterResult<true>> {
    return { ok: false, error: "B站平台适配器即将开放(等 publishNote 真实现后接入 prefillNote)" };
  }
  async readNoteMetrics(): Promise<AdapterResult<NoteMetrics>> {
    return { ok: false, error: "B站平台适配器即将开放" };
  }
  async readAccountStats(
    _ctx: AdapterContext,
    _opts?: { profileUrl?: string | null },
  ): Promise<AdapterResult<AccountStats>> {
    return { ok: false, error: "B站平台适配器即将开放" };
  }
  async readComments(
    _ctx: AdapterContext,
    _noteUrl: string,
    _opts?: ReadCommentsOptions,
  ): Promise<AdapterResult<CommentsPage>> {
    return { ok: false, error: "B站平台适配器即将开放" };
  }
}

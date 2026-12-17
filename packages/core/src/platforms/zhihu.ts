// 引力场 Gravity · 知乎平台适配器 stub(评审 #177)
// 真实实现待 xhs 跑通后接入,沿用同一 PlatformAdapter 契约。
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

export class ZhihuAdapterStub implements PlatformAdapter {
  readonly channel: Channel = "zhihu";
  async ensureSession(): Promise<AdapterResult<true>> {
    return { ok: false, error: "知乎平台适配器即将开放,先接通小红书再扩展" };
  }
  async loginAndBind(): Promise<AdapterResult<{ cookiePath: string }>> {
    return { ok: false, error: "知乎平台适配器即将开放" };
  }
  async publishNote(_ctx: AdapterContext, _input: PublishJobPayload): Promise<AdapterResult<{ noteUrl: string }>> {
    return { ok: false, error: "知乎平台适配器即将开放" };
  }
  async prefillNote(_ctx: AdapterContext, _input: PublishJobPayload): Promise<AdapterResult<true>> {
    return { ok: false, error: "知乎平台适配器即将开放(等 publishNote 真实现后接入 prefillNote)" };
  }
  async readNoteMetrics(): Promise<AdapterResult<NoteMetrics>> {
    return { ok: false, error: "知乎平台适配器即将开放" };
  }
  async readAccountStats(): Promise<AdapterResult<AccountStats>> {
    return { ok: false, error: "知乎平台适配器即将开放" };
  }
  async readComments(
    _ctx: AdapterContext,
    _noteUrl: string,
    _opts?: ReadCommentsOptions,
  ): Promise<AdapterResult<CommentsPage>> {
    return { ok: false, error: "知乎平台适配器即将开放" };
  }
}
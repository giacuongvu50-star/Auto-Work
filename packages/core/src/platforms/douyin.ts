// 引力场 Gravity · 抖音平台适配器 stub(评审 #177)
//
// ⚠️ **原来这里每个方法都返「抖音需要企业资质认证,商业评估后立项」,那句话是错位的。**
//
// 企业资质说的是抖音**开放平台 API** 的门槛,而这个适配器走的是 playwright 驱动用户自己的
// 浏览器 —— 两件事毫无关系。这句错话已经骗过两次:
//
// 1. `loginAndBind` 因此被当成「做不了」,抖音连账号都绑不上(2026-09-28 修,desktop 端已覆盖);
// 2. 用户点「刷新账号数据」时看到它,而真实情况只是**这个方法还没实现**(2026-09-28 实机)。
//
// 所以文案改成按方法说实情。`loginAndBind` 已由 desktop 端覆盖,不在这里返错。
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

export class DouyinAdapterStub implements PlatformAdapter {
  readonly channel: Channel = "douyin";
  async ensureSession(): Promise<AdapterResult<true>> {
    return { ok: false, error: "抖音的登录态检测还没实现(绑定本身已接通)" };
  }
  /**
   * 参数照抄接口(其余几个 stub 方法仍是零参)—— 因为 desktop 端 `DouyinAdapter`
   * **继承这个 stub 并覆盖绑定和账号数据读取**。零参签名虽然能满足接口(少参可赋值),
   * 但子类想按接口签名覆盖时会被 TS 拒掉:「Target signature provides too few arguments」。
   *
   * ⚠️ 这个 stub 实现本身**不该再被调用** —— desktop 端已覆盖。它留着是为了让
   * core 侧的类型仍然完整(core 不依赖 playwright,写不出真实现)。
   */
  async loginAndBind(
    _ctx: AdapterContext,
    _opts?: { timeoutMs?: number; onUrl?: (url: string) => void },
  ): Promise<AdapterResult<{ cookiePath: string }>> {
    // 走到这里说明 desktop 端的覆盖没生效(注册表接错了),说清楚比含糊地报「未实现」有用
    return { ok: false, error: "抖音的扫码绑定应由 desktop 端适配器接管,当前拿到的是 stub" };
  }
  async publishNote(_ctx: AdapterContext, _input: PublishJobPayload): Promise<AdapterResult<{ noteUrl: string }>> {
    return { ok: false, error: "抖音的桌面端自动发布没有实现;发布走「通过插件发布」" };
  }
  async prefillNote(_ctx: AdapterContext, _input: PublishJobPayload): Promise<AdapterResult<true>> {
    return { ok: false, error: "抖音的辅助预填还没实现;发布走「通过插件发布」" };
  }
  async readNoteMetrics(): Promise<AdapterResult<NoteMetrics>> {
    return { ok: false, error: "抖音的单条作品数据读取还没实现;可在数据中心用插件采集" };
  }
  async readAccountStats(
    _ctx: AdapterContext,
    _opts?: { profileUrl?: string | null },
  ): Promise<AdapterResult<AccountStats>> {
    return { ok: false, error: "抖音的账号数据读取还没实现(绑定与插件发布不受影响)" };
  }
  async readComments(
    _ctx: AdapterContext,
    _noteUrl: string,
    _opts?: ReadCommentsOptions,
  ): Promise<AdapterResult<CommentsPage>> {
    return { ok: false, error: "抖音的评论读取还没实现" };
  }
}

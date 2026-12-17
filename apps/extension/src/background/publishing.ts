import { watchPublishHttp, publishHttpFailure } from "./publish-http";
import { VisualPublishPage } from './visualPublish';
import type { VisualPlanner } from './visualBrowser';
/// <reference path="../chrome.d.ts" />
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import type { Channel } from "../../../../packages/core/src/types";
import { BILIBILI_RECEIPT_URLS, creatorPageLabel, creatorUrl, closeCreatorWorkspace, currentTabUrl, isEditorTab, landedLooksPublished, openCreatorWorkspace, publishedUrlFrom, waitForCreatorUrl } from './creatorTab';
import { isIdentityMissing, refreshForIdentity } from './identityRecovery';
import { observedDouyinCreatorId, waitForDouyinCreatorId } from './douyin-identity';
import { readDouyinSelfIdentity, readDouyinSelfIdentityWithNumber } from './douyin-self-identity';
import { readDouyinPublicWork } from './douyin-public-work';
import type { PublishInspectOutcome, PublishInspectPending } from "../platforms/publish-page";
class PageTransportError extends Error {}

/** check/user 未再次发出时，核对主站本人主页的 sec_uid+抖音号与创作者首页的抖音号。 */
async function douyinIdentityFromMatchingAccountNumbers(tabId: number, expectedAccountId: string): Promise<string | null> {
  const self = await readDouyinSelfIdentityWithNumber();
  if (!self) return null;
  if (self.accountId !== expectedAccountId) throw new Error("抖音本人主页与 Gravity 所选账号不一致，已停止发布");
  try {
    const result = await chrome.tabs.sendMessage(tabId, { type: "DOUYIN_CREATOR_NUMBER" }) as { douyinNumber?: unknown };
    return result?.douyinNumber === self.douyinNumber ? self.accountId : null;
  } catch { return null; }
}

/** 核对没结论时的**现场**:`detail` 是证据(列表里看到什么 / 当前停在哪个页面) */
export type PendingReason =
  | { reason: "identity"; detail?: string }
  | { reason: "elsewhere"; detail: string }
  | { reason: "no-match"; detail: string }
  | { reason: "page"; detail: string };

/**
 * 消息的硬上限,**与服务端同口径**(`extensionPublishRepo` 的 `message.slice(0, 240)`)。
 * 服务端从结尾截,所以超了就等于把「不要重新发布」那句警告吃掉 —— 这里必须自己截。
 */
const MAX_MESSAGE_LENGTH = 240;

/** 适配器给的 pending 原样接过来;`detail` 缺了补一句兜底 —— 文案里不能出现一对空括号 */
function pendingReason(pending: PublishInspectPending): PendingReason {
  if (pending.pending === "identity") return pending.detail ? { reason: "identity", detail: pending.detail } : { reason: "identity" };
  return { reason: pending.pending, detail: pending.detail || "核对没给出细节" };
}

/**
 * 核对失败时给用户看的那句话 —— **按原因分开写**。
 *
 * 原先四个互不相干的失败共用一句「笔记管理页的当前账号身份尚未就绪」:页面名对所有渠道
 * 写死(知乎根本没有「笔记管理页」),而原因那条更糟 —— 标签页停在编辑器上、列表里没有
 * 这条作品,报的都是「身份」,用户照着去查身份,查不出来(2026-09-23 实机)。
 *
 * 留一句「不要重新发布」是**必须的**:那时作品可能已经发出去了,重发的代价是平台上多一篇。
 */
export function inspectFailureMessage(channel: Channel, pluginVersion: string, last: PendingReason, landedUrl?: string | null): string {
  const page = creatorPageLabel(channel, "notes");
  // 「提交后落在哪」放在最前面,因为它是这条消息里**唯一一件实物** —— 其余都是「没核对到」。
  // 用户拿它去浏览器里查一眼就知道这篇到底发出去了没有,也是他手动补录链接时要填的地址。
  //
  // 只去掉 query / fragment,**保留 `https://`**:补录那一栏是拿 `new URL()` 解析的
  // (`core/collection.ts` 的 `zhihuId`),少了协议头会被判成链接不合法。服务端存链接时
  // 也是这么规范化的(见 `extensionPublishRepo` 的「去 query / fragment」),口径一致。
  // 落点后面跟着**平台有没有打「刚发布」标记**。它是这条消息里唯一能区分
  // 「点了没生效」和「发出去了但核对不到」的东西 —— 而前者原先只会表现成后者。
  // 标记**只做正向证据**:有它 = 平台认了这次操作;没看到它,**什么都不能推**。
  //
  // 2026-09-23 实机教训:那篇文章其实发出去了(作者视角打开地址,标题正文都在),
  // 而地址里没有这个标记。原先这里写的是「**没有标记 —— 多半没真的发出去**」,
  // 拿缺席当反证 —— 而同一份文档(`docs/39 §8`)里白纸黑字写着「读不到不构成『已删除』
  // 的证据」。同一个错,换个字段又犯了一次,所以这一次把话只留在能证明的那一半。
  const landed = landedUrl
    ? `提交后落在 ${shorten(landedUrl.split(/[?#]/)[0], 80)}${landedLooksPublished(channel, landedUrl) ? "（平台打了「刚发布」标记）" : ""}；`
    : "";
  const open = `[插件 ${pluginVersion}] ${landed}`;
  const { body, detail } = describePending(page, last);
  const tail = "，发布结果待核对。请在 Gravity 点击核对结果；不要重新发布，不会自动重发";
  // 服务端只留 240 字,而且是**从结尾截**的 —— 被截掉的正好是「不要重新发布,不会自动重发」。
  // 所以在这里把证据截到放得下为止:**截证据,不截那句警告**。适配器各自也会克制
  // (见 `zhihu-publish.ts` 的 `EVIDENCE_BUDGET`),但那不该是唯一一道防线。
  const room = MAX_MESSAGE_LENGTH - open.length - body.length - tail.length;
  const evidence = detail && `（${detail}）`.length <= room ? `（${detail}）`
    : detail && room > 3 ? `（${shorten(detail, room - 3)}）` : "";
  return `${open}${body}${evidence}${tail}`;
}

/** 长文本截断成「……」;预算不够时宁可不带证据,也不留一对空括号 */
function shorten(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, Math.max(1, limit - 1))}…`;
}

/** 原因 → 「结论句 + 证据」;四种现场各说各的,不共用一句话 */
function describePending(page: string, last: PendingReason): { body: string; detail?: string } {
  if (last.reason === "identity") return { body: `${page}的当前账号身份尚未就绪`, detail: last.detail };
  if (last.reason === "elsewhere") return { body: `核对标签页没有停在${page}`, detail: last.detail };
  if (last.reason === "no-match") return { body: `没有在${page}找到唯一匹配的作品`, detail: last.detail };
  return { body: `${page}连接尚未恢复`, detail: last.detail };
}
/**
 * 提交之后愿意等平台「接收」多久。
 *
 * 这个数字有来历:2026-09-24 无人值守首跑,知乎在原先的 ~30 秒窗口内**没有落定**,文章其实
 * 已经发出去了(13:26 实测),我们却记成「未确认」。判据(落点)没写错,是等待太短。
 */
export const SUBMISSION_ACK_TIMEOUT_MS = 3 * 60_000;

export class BrowserPublisher {
  private active = false;
  /** 正在跑的那一趟(executionId)—— 取消要能对上号,不然会取消了别人的发布 */
  private running: string | null = null;
  /**
   * 已请求取消的 executionId。
   *
   * **只能取消「还没点过发布」的那一趟** —— 提交不可逆,说「已取消」是撒谎(docs/41 §3.7)。
   * 所以取消是**协作式**的:流程在每个阶段边界检查一次,而不是打断异步操作。
   */
  private cancelled = new Set<string>();
  /** 已经走到提交那一步的 executionId —— 拒绝取消时要说得出来"为什么" */
  private submitted = new Set<string>();
  private pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private visualAbort: AbortController | null = null;
  private disconnected = false;
  constructor(private send: (message: unknown) => void, private visual?: VisualPlanner) {}

  /**
   * 请这一趟发布停下来。返回**接受与否** —— 拒绝时要说清原因,别让用户以为点了就算取消了。
   */
  cancel(executionId: string): { ok: boolean; reason?: string } {
    if (this.running !== executionId) return { ok: false, reason: "这一趟发布已经不在跑了" };
    if (this.submitted.has(executionId)) {
      return { ok: false, reason: "已经点过发布了，不能取消 —— 提交不可逆；请用「核对结果」确认平台有没有收到" };
    }
    this.cancelled.add(executionId);
    this.visualAbort?.abort();
    return { ok: true };
  }
  reply(m: { id: string; result?: unknown; error?: string }) {
    const p = this.pending.get(m.id); if (!p) return;
    this.pending.delete(m.id); clearTimeout(p.timer);
    if (m.error) p.reject(new Error(m.error)); else p.resolve(m.result);
  }
  disconnect() { this.disconnected = true; this.visualAbort?.abort(); for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error("Gravity 已断开")); } this.pending.clear(); }
  private rpc(command: PublishCommand, fields: Record<string, unknown>): Promise<any> {
    if (this.disconnected) return Promise.reject(new Error("Gravity 已断开"));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("Gravity 回执超时")); }, 20_000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ type: "PUBLISH_RPC", id, jobId: command.jobId, executionId: command.executionId, ...fields }); }
      catch { clearTimeout(timer); this.pending.delete(id); reject(new Error("Gravity 未连接")); }
    });
  }
  async run(command: PublishCommand) {
    if (this.active) {
      // 同一执行命令可能因连接重试重复送达；原执行仍在跑，不能把它误报为中断。
      if (this.running === command.executionId) return;
      // A resumed execution must receive a terminal reply; silently dropping it leaves
      // the server in "uploading" even though no work was started for this execution.
      const id = crypto.randomUUID();
      this.send({ type: "PUBLISH_RPC", id, jobId: command.jobId, executionId: command.executionId,
        op: "event", phase: command.submittedAt ? "unknown" : "needs_action",
        message: "插件仍在执行上一轮发布；请检查浏览器页面，等待上一轮结束后再继续" });
      return;
    }
    this.active = true;
    this.disconnected = false;
    this.visualAbort = new AbortController();
    const startedAt = Date.now();
    this.running = command.executionId;
    let committed = !!command.submittedAt;
    /** 提交之后标签页落在哪个地址;核对失败时它要跟着消息一起出去(见 `inspectFailureMessage`) */
    let landedUrl: string | null = null;
    let stage = "打开创作者页面";
    const event = (phase: string, more: Record<string, unknown> = {}) => this.rpc(command, { op: "event", phase, ...more });
    /**
     * 阶段边界的取消检查。
     *
     * 只在**阶段之间**停:异步操作(上传、填写、点提交)不打断 —— 打断了没法说清页面处于
     * 什么状态,而发布最怕的正是「说不清」。检查点选在「下一步还没做」的地方,停下来的代价
     * 就是这一次没提交,页面留在原地给人看。
     */
    const throwIfCancelled = () => {
      if (this.cancelled.has(command.executionId)) throw new Error(`已取消（${stage}）：这一趟没有提交到平台`);
    };
    let stopHttpWatch: (() => void) | undefined;
    let receiptWorkspace: Awaited<ReturnType<typeof openCreatorWorkspace>> | undefined;
    try {
      // 只读核对可从主站本人资料取得身份；发布仍只信创作者后台的成功请求。
      const selfIdentity = command.inspectOnly && command.channel === "douyin" ? await readDouyinSelfIdentity() : null;
      let verifiedCreatorId: string | null = null;
      if (selfIdentity && selfIdentity !== command.expectedAccountId) throw new Error("当前抖音账号与 Gravity 所选账号不一致，已停止核对");
      // 按**命令里的渠道**取入口 —— 这是加知乎的关键一步:原先直接拼
      // creator.xiaohongshu.com,无论发哪个渠道都只会打开小红书后台。
      // 抖音管理页不保证发本人身份请求；只核对时先经创作者首页取得本轮账号证据。
      const identityFirst = command.inspectOnly && command.channel === "douyin" && !selfIdentity;
      const publishIdentityFirst = !command.inspectOnly && command.channel === "douyin";
      const tab = await openCreatorWorkspace(command.channel, publishIdentityFirst || identityFirst ? 'home' : command.inspectOnly ? 'notes' : 'publish', { fresh: !command.inspectOnly || !!command.backgroundInspect, ...(command.inspectOnly && command.backgroundInspect ? { active: false } : {}) });
      if (command.inspectOnly && command.backgroundInspect) receiptWorkspace = tab;
      let visualPage: VisualPublishPage | undefined;
      const page = async (action: string, data: Record<string, unknown> = {}, timeout = 100_000): Promise<any> => {
        if (visualPage) {
          if (action === 'prepare') return visualPage.prepare();
          if (action === 'fill') return visualPage.fill();
          if (action === 'verify') return visualPage.verify();
          if (action === 'submit') return visualPage.verify(true);
        }
        let timer: ReturnType<typeof setTimeout>;
        try {
          const response = await Promise.race([
            chrome.tabs.sendMessage(tab.id!, { type: "PUBLISH_PAGE", action, command, observedCreatorId: command.channel === "douyin" ? selfIdentity ?? verifiedCreatorId ?? observedDouyinCreatorId(tab.id!, startedAt) : null, ...data }).catch(error => {
              const message = error instanceof Error ? error.message : '';
              const detail = /Receiving end does not exist|Could not establish connection/.test(message) ? '页面脚本未连接'
                : /No tab with id|tab was closed/i.test(message) ? '核对标签页已关闭'
                : /message port closed|channel closed/i.test(message) ? '页面消息通道中断' : '页面通信失败';
              throw new PageTransportError(detail);
            }),
            new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new PageTransportError("页面响应超时")), timeout); }),
          ]) as { value?: unknown; error?: string };
          if (!response || !("value" in response) && !response.error) throw new Error("页面脚本未返回操作结果，请更新插件并刷新创作者页面");
          if (response?.error) throw new Error(response.error);
          return response?.value;
        } finally { clearTimeout(timer!); }
      };
      if (this.visual && !command.inspectOnly) visualPage = new VisualPublishPage(command, tab.id!, this.visual,
        async () => { throwIfCancelled(); await page('visual-identity'); },
        async () => {
          const response = await this.rpc(command, { op: 'visual-files' });
          if (!response?.files || typeof response.files !== 'object') throw Error('本次素材未就绪');
          return response.files;
        }, async message => { if (!committed) await event('uploading', { message }); }, this.visualAbort.signal);
      // **每一次导航之后都要等地址真的到位**,再问内容脚本 —— 这不是核对那趟专属的。
      //
      // 发布这趟同样会撞上:`openCreatorWorkspace` 复用标签页时,会把用户正开着的页面
      // 导航到发布页,而**被导航离开的那个旧页面照样会答「ready」**(它的适配器仍然认
      // 自己的地址)。于是 `prepare` 打在旧页面上 —— 2026-09-23 实机:用户浏览器里开着
      // 刚发布的那篇文章,重新发布时 `prepare` 撞在 `/p/<id>` 上,报的却是
      // 「这是已发布的作品页,不能在这里发布」,看上去像"发布入口不对",其实是**页面没换过来**。
      const opened = creatorUrl(command.channel, publishIdentityFirst || identityFirst ? 'home' : command.inspectOnly ? 'notes' : 'publish');
      if (opened) await waitForCreatorUrl(tab.id, opened);
      if (publishIdentityFirst) {
        stage = "核对抖音账号";
        let id = await waitForDouyinCreatorId(tab.id, startedAt);
        if (!id) {
          await refreshForIdentity(tab.id);
          id = await waitForDouyinCreatorId(tab.id, startedAt);
        }
        if (!id) id = await douyinIdentityFromMatchingAccountNumbers(tab.id, command.expectedAccountId);
        if (!id) throw new Error("创作者首页尚未读取到抖音账号身份，已停止发布");
        if (id !== command.expectedAccountId) throw new Error("当前抖音账号与 Gravity 所选账号不一致，已停止发布");
        verifiedCreatorId = id;
        const publish = creatorUrl("douyin", "publish")!;
        await chrome.tabs.update(tab.id, { url: publish });
        await waitForCreatorUrl(tab.id, publish);
      }
      stage = "等待创作者页面脚本";
      if (!identityFirst) await this.ready(tab.id);
      if (identityFirst) {
        stage = "核对抖音账号";
        let id = await waitForDouyinCreatorId(tab.id!, startedAt);
        if (!id) {
          await refreshForIdentity(tab.id!);
          await this.ready(tab.id);
          id = await waitForDouyinCreatorId(tab.id!, startedAt);
        }
        if (!id) throw new Error("尚未读取到抖音创作者身份，已停止核对");
        if (id !== command.expectedAccountId) throw new Error("当前抖音账号与 Gravity 所选账号不一致，已停止核对");
        const notes = creatorUrl("douyin", "notes")!;
        await chrome.tabs.update(tab.id!, { url: notes });
        await waitForCreatorUrl(tab.id!, notes);
        await this.ready(tab.id!);
      }
      if (!command.inspectOnly) {
        stage = "核对账号和素材上传入口";
        throwIfCancelled();
        try {
          if (command.channel === "douyin" && !verifiedCreatorId) await waitForDouyinCreatorId(tab.id!, startedAt);
          await page("prepare");
        } catch (error) {
          // 创作者页的本人身份请求可能只在加载时发一次；证据过期或观察器
          // 错过它时，刷新同一发布页再核对一次。第二次仍失败就原样停下。
          if (command.channel !== "douyin" || !isIdentityMissing((error as Error).message)) throw error;
          await refreshForIdentity(tab.id!);
          await this.ready(tab.id);
          await waitForDouyinCreatorId(tab.id!, startedAt);
          await page("prepare");
        }
        if (!visualPage && command.channel === "zhihu" && command.images.length) {
          // 知乎新文章填标题会跳到 /p/<id>/edit。必须在传图片字节前完成这次导航，
          // 否则内容脚本的 File 缓冲区随旧页面一起销毁。
          stage = "建立知乎文章草稿";
          try { await page("prime"); }
          catch (error) {
            if (!(error instanceof PageTransportError) || error.message !== "页面消息通道中断") throw error;
          }
          const deadline = Date.now() + 20_000;
          while (!/^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+\/edit\/?(?:[?#]|$)/.test((await currentTabUrl(tab.id)) ?? "")) {
            if (Date.now() >= deadline) throw new Error("知乎草稿编辑页尚未就绪；已停止传图，请在浏览器核对后重试");
            await new Promise(resolve => setTimeout(resolve, 250));
          }
          await this.ready(tab.id);
          await page("prepare");
        }
        await event("uploading");
        const largeMedia = command.images.some(item => item.size > 1024 * 1024);
        for (let index = 0; !visualPage && index < command.images.length; index++) {
          throwIfCancelled();
          stage = `传输素材 ${index + 1}/${command.images.length}`;
          if (largeMedia) await event("uploading", { message: stage });
          const chunkBytes = command.mediaChunkBytes === 65536 ? 65536 : 8192;
          const transferBytes = 256 * 1024;
          let chunks: Uint8Array[] = [];
          let buffered = 0;
          let sent = 0;
          let reported = 0;
          const flush = async () => {
            if (!buffered) return;
            // 内容脚本逐块接收;不再把整个视频变成一条 80 MiB 的 base64 消息。
            const binary: string[] = [];
            for (const chunk of chunks) {
              for (let start = 0; start < chunk.length; start += 8192) {
                binary.push(String.fromCharCode(...chunk.subarray(start, start + 8192)));
              }
            }
            const data = btoa(binary.join(""));
            await page("image-chunk", { index, offset: sent, data });
            sent += buffered;
            chunks = [];
            buffered = 0;
            if (largeMedia && sent - reported >= 1024 * 1024) {
              reported = sent;
              await event("uploading", { message: `传输素材 ${index + 1}/${command.images.length}：${Math.floor(sent / command.images[index].size * 100)}%` });
            }
          };
          for (let offset = 0; offset < command.images[index].size; offset += chunkBytes) {
            const part = await this.rpc(command, { op: "image", index, offset });
            if (typeof part?.data !== "string") throw new Error("素材分块没有返回数据");
            const bytes = Uint8Array.from(atob(part.data), c => c.charCodeAt(0));
            if (bytes.length !== Math.min(chunkBytes, command.images[index].size - offset)) throw new Error("素材分块大小不匹配");
            chunks.push(bytes);
            buffered += bytes.length;
            if (buffered >= transferBytes) await flush();
          }
          await flush();
          await page("image-end", { index });
          if (largeMedia) await event("uploading", { message: `素材 ${index + 1}/${command.images.length} 已传入浏览器` });
        }
        stage = "上传素材并填写内容";
        if (largeMedia) await event("uploading", { message: "素材已传入浏览器，等待平台确认上传并填写内容" });
        throwIfCancelled();
        // 小红书图文依次等待上传 90 秒、表单 15 秒、控件就绪 30 秒，
        // 页面 RPC 必须覆盖这段预算，否则会在页面仍正常等待时提前终止。
        const fillTimeout = command.images.some(item => item.kind === "video") ? 12 * 60_000
          : command.channel === "xiaohongshu" ? 150_000 : command.articleCoverIndex !== undefined ? 240_000 : 100_000;
        try {
          // 视频上传与转码可等待十分钟；页面 RPC 的默认 100 秒会先超时，随后把
          // 同一视频重新填一遍。超时不能当成页面导航来重试。
          await page("fill", {}, fillTimeout);
        } catch (error) {
          // 有的渠道**填到一半会整页导航**:知乎写完标题就保存草稿并跳到
          // `/p/<id>/edit`,内容脚本随页面销毁、回复通道断开 —— 表现是
          // 「页面消息通道中断」,而**正文那一步压根没执行到**(2026-09-23 实机反馈)。
          //
          // 与下面 submit 那行的「导航可中断响应」是同一类情况,差别在于:
          // 提交没发出去可以只核对,内容没填完却没法发布 —— 所以这里**必须补**。
          //
          // 重来一轮是安全的:新页面上标题已经在了(同一个值,幂等),正文是空的
          // (正好补上),而跳转不会再发生(文章已经存在了)。`prepare` 也是幂等的,
          // 且新页的内容脚本状态是干净的(不会撞上「页面已有其他任务」)。
          // 上传媒体时若页面跳转,旧页面的内容脚本与 File 状态都已丢失。
          // 不能只重新 prepare/fill(那会在没视频的页面上继续),也不能盲目重传造成重复上传。
          if (error instanceof PageTransportError && error.message === "页面消息通道中断" && command.images.length > 0) {
            throw new Error("素材上传时页面跳转，无法确认视频或图片是否已保留；已停止，请在浏览器核对后继续");
          }
          if (!(error instanceof PageTransportError) || error.message !== "页面消息通道中断") throw error;
          stage = "页面已跳转,重新准备并补填内容";
          await this.ready(tab.id);
          await page("prepare");
          await page("fill", {}, fillTimeout);
        }
        // **先只读验一遍能不能点,再要许可** —— 顺序不能倒。
        // 要过许可(submittedAt)之后再发现点不了,任务就被记成「可能已经发出去了」,
        // 卡在队列里、要人工删掉才能重试(2026-09-23 实机连着三轮)。验证是只读的,
        // 提前做没有任何代价。
        stage = "核对发布按钮";
        await page("verify");
        // 服务端先持久化提交意图。即使 ACK 丢失，也不再次请求提交许可。
        stage = "提交作品";
        committed = true;
        const permit = await event("submitting");
        if (!Number.isFinite(permit.submittedAt)) throw new Error("提交许可缺少时间，停止发布并核对结果");
        command.submittedAt = permit.submittedAt;
        if (command.manualSubmit) {
          // Persist intent before handoff: recovery must only inspect, never resubmit.
          await event('unknown', { message: '内容已上传并检查，插件没有点击发布。请在原投稿页亲手点击发布；如出现验证请完成验证，Gravity会继续核对结果。' });
          return;
        }
        // **只吞「导航中断」这一类** —— 点完发布会整页跳转,回复通道断掉是预期的。
        //
        // 原先这里是个 `.catch(() => {})`,把**真错误**一起吞了:「发布按钮是灰的」「正文没
        // 正确保存」「账号不一致」都从这条路走,吞掉就等于**点了个寂寞还装作没事**,再等
        // 30 秒地址栏、最后报一句「未确认平台已接收提交」(2026-09-23 实机)。
        // 更糟的是它会把新加的诊断一起吞掉 —— 那一轮加的「按钮是灰的」就是这么消失的。
        stage = "提交发布";
        // **最后一道、也是唯一要紧的那道取消检查**:过了这里就不许再取消了 —— 提交不可逆,
        // 之后说「已取消」是撒谎(见 `cancel` 的拒绝话术)
        throwIfCancelled();
        this.submitted.add(command.executionId);
        if (command.channel === "xiaohongshu") stopHttpWatch = watchPublishHttp(tab.id);
        try { await page("submit"); }
        catch (error) { if (!(error instanceof PageTransportError)) throw error; }
        // **按时间预算等,不按次数**:次数 × 间隔会随实现漂,而「愿意等多久」是产品决定。
        //
        // 2026-09-24 无人值守首跑的教训:原先 30 次 × ~1 秒,知乎**没在这个窗口内落定**
        // (实测文章 13:26 才发出去,而循环 13:26:38 就放弃了)—— 于是一条**已经成功**的发布
        // 被记成「未确认平台已接收提交」。**假失败比慢一点糟得多**:用户以为没发出去、转头再发一遍,
        // 而重复文章正是这么来的。3 分钟是照那次实测留的余量;真发不出去时也只是多等一会儿。
        const ackDeadline = Date.now() + SUBMISSION_ACK_TIMEOUT_MS;
        let acknowledged = false;
        let interruption: string | null = null;
        let douyinReceipt: PublishInspectOutcome = null;
        while (Date.now() < ackDeadline) {
          try {
            const httpError = publishHttpFailure(tab.id);
            if (httpError) { interruption = httpError; break; }
            if (command.channel === 'bilibili' || command.channel === 'douyin' || command.channel === 'xiaohongshu') {
              const message = await page('interruption', {}, 2000);
              if (typeof message === 'string' && message) { interruption = message; break; }
            }
            if (command.channel === "douyin") {
              // 抖音点发布后可能跳到内容管理页，但跳页本身不能证明这条作品已被接收。
              // 只认同一标题、提交时间和状态都匹配的作品卡片。
              const receipt = await page("inspect", {}, 2000) as PublishInspectOutcome;
              if (receipt && "phase" in receipt) { douyinReceipt = receipt; break; }
              // 已匹配同一作品但缺公开链接，直接进入管理页 + 公开主页核对。
              // 这只是结束即时回执等待，不能作为 published 回写。
              if (receipt?.pending === "no-match" && receipt.detail === "同一作品显示已发布，但尚未找到唯一的公开作品链接") break;
            } else if (await page("submission", {}, 2000)) { acknowledged = true; break; }
          } catch {}
          await new Promise(resolve => setTimeout(resolve, 2000));
        }
        if (interruption) { await event('unknown', { message: interruption }); return; }
        if (douyinReceipt && "phase" in douyinReceipt) { await event(douyinReceipt.phase, douyinReceipt); return; }
        // 提交之后标签页落在哪里 —— **平台给出的唯一一件实物证据**,后面所有核对失败时
        // 它都是用户唯一能拿去查的东西。原先这里什么都不留,于是「核对不到」就只能是一句
        // 空话:用户既不知道那篇到底发出去没有,也没有地址去手动补录(2026-09-23 实机)。
        landedUrl = await currentTabUrl(tab.id);
        if (!acknowledged && (command.channel === 'bilibili' || command.channel === 'douyin') && isEditorTab(command.channel, { url: landedUrl ?? undefined })) {
          const platform = command.channel === 'bilibili' ? 'B站' : '抖音';
          throw new Error(`${platform}尚未确认接收投稿，已保留投稿页面。请检查页面提示或安全验证，完成后核对已提交作品；不要重复投稿`);
        }
        if (!acknowledged && command.channel !== 'bilibili' && command.channel !== 'douyin') {
          const location = landedUrl ? `，当前停在 ${landedUrl}` : "";
          if (command.channel === "xiaohongshu" && landedUrl?.includes("/publish/publish")) {
            throw new Error(`未确认平台已接收提交（已等 ${Math.round(SUBMISSION_ACK_TIMEOUT_MS / 60_000)} 分钟${location}）。请在笔记管理（含审核中）核对；暂未找到作品时稍后再核对，勿重复点击发布。找到作品后打开详情页，在 Gravity 点「核对已提交作品（不会重发）」`);
          }
          throw new Error(`未确认平台已接收提交（已等 ${Math.round(SUBMISSION_ACK_TIMEOUT_MS / 60_000)} 分钟${location}），保留当前页面，请核对结果`);
        }
        // **落点本身就能当回执的渠道,到此为止** —— 别再指望那个读不到的列表。
        //
        // 知乎那个账号的内容管理页永远是空的(用户自己看也是空的),列表核对永远走不通:
        // 文章明明发出去了(未登录窗口能读到正文),Gravity 里却停在「结果待确认」。
        // 现在按落点认定:`/p/<id>` = 平台已发布,`/p/<id>/edit` = 还是草稿(上面
        // `acknowledged` 那条就拦住了)。判据与理由见 `creatorTab.ts` 的 `publishedUrlFrom`。
        const publishedUrl = publishedUrlFrom(command.channel, landedUrl);
        if (publishedUrl) {
          // 「已发布」的判据是**落点**,不是**内容** —— 平台页面上到底长什么样,这一趟没有读。
          //
          // 那意味着有两类失败**不会在这里暴露**,而它们都是静默的:话题(`#词`)有没有被
          // 平台解析成真话题、图片有没有全部上传成功。原先那句「平台已发布」让用户以为
          // 整件事都核对过了,于是这两件事只能靠他自己事后发现。
          //
          // 所以把「没核对什么」直接写进成功提示里 —— 这是本 issue/文档 P2 里
          // 「每种失败都有明确提示,不静默」在**成功路径**上的那一半:
          //   不假装核对过内容,而是说清哪几项没核对。
          // 消息有长度上限且**从结尾截**,所以要点放前面、措辞从简。
          await event("published", {
            noteUrl: publishedUrl,
            message: "平台已发布（按落点认定）。话题是否生效、图片是否传全未经核对，请到平台确认",
          });
          return;
        }
        // B站、抖音仍在投稿页时保留现场；已离开投稿页才继续只读核对，不再次提交。
        // 其余的按老路:跳到**该渠道的作品列表**去核对。原先硬跳小红书笔记管理页 ——
        // 知乎发布会把窗口导到一个不存在的小红书后台地址。
        const notesUrl = creatorUrl(command.channel, 'notes');
        if (!notesUrl) throw new Error(`当前渠道没有可核对的作品列表页,请手动确认发布结果(渠道:${command.channel})`);
        await chrome.tabs.update(tab.id, { url: notesUrl });
        await waitForCreatorUrl(tab.id, notesUrl);
        await this.ready(tab.id);
      }
      stage = `核对${creatorPageLabel(command.channel, "notes")}上的作品状态和链接`;
      // 记的是**最后一次**尝试的现场,不是「哪种原因出现过」—— 用户下一刻要面对的就是
      // 页面现在的样子。原先这个变量会被每一轮无条件覆盖成当前轮的值,而最后那句文案
      // 只认 `identity` 一种,别的都算成「未找到唯一匹配」,两种都会说错。
      let last: PendingReason = { reason: "no-match", detail: "核对没有返回任何结果" };
      for (let attempt = 0; attempt < 12; attempt++) {
        // B 站路由和内容脚本先就绪，审核筛选及稿件列表随后异步更新。
        // 在读取前等待，避免每次读到旧筛选后立即导航而永远错过新列表。
        let result: PublishInspectOutcome;
        try {
          if (command.channel === 'bilibili') {
            await page('receipt-filter', {}, 20000);
            await new Promise(resolve => setTimeout(resolve, 2500));
          }
          result = await page("inspect", {}, 20000) as PublishInspectOutcome;
        }
        catch (error) {
          if (!(error instanceof PageTransportError)) throw error;
          last = { reason: 'page', detail: error.message };
          await new Promise(resolve => setTimeout(resolve, 2500));
          continue;
        }
        if (result && 'phase' in result) { await event(result.phase, result); return; }
        if (command.channel === "douyin" && result?.pending === "no-match" && result.detail === "同一作品显示已发布，但尚未找到唯一的公开作品链接") {
          const noteUrl = await readDouyinPublicWork(command.expectedAccountId, command.title, command.body);
          if (noteUrl) { await event("published", { noteUrl, message: "已在抖音作品管理页和账号公开主页核对同一作品" }); return; }
        }
        last = result?.pending ? pendingReason(result) : { reason: 'no-match', detail: '核对没有返回任何结果' };
        if (command.channel === 'bilibili' && result?.pending === 'no-match' && !/筛选仍在切换|没有唯一的审核状态筛选|尚未完成加载/.test(result.detail ?? '')) {
          // 一条 BV 链接在审核中也已存在，必须在明确状态的筛选列表中认领。
          const receiptUrl = BILIBILI_RECEIPT_URLS[(attempt + 1) % BILIBILI_RECEIPT_URLS.length]!;
          await chrome.tabs.update(tab.id, { url: receiptUrl });
          await waitForCreatorUrl(tab.id, receiptUrl);
          await this.ready(tab.id);
        }
        await new Promise(resolve => setTimeout(resolve, 2500));
      }
      const message = command.backgroundInspect && command.inspectOnly && command.channel === "xiaohongshu" && last.reason === "no-match"
        ? "本次未在小红书笔记管理中找到这条作品，可能已删除，也可能列表未完整加载。发布结果待确认；请核对平台，不会自动重发。"
        : inspectFailureMessage(command.channel, chrome.runtime.getManifest().version, last, landedUrl);
      await event("unknown", { message });
    } catch (error) {
      await event(committed ? "unknown" : "needs_action", { message: `${stage}：${error instanceof Error ? error.message : "发布执行失败"}` }).catch(() => {});
    } finally {
      stopHttpWatch?.();
      if (receiptWorkspace) await closeCreatorWorkspace(receiptWorkspace);
      this.active = false;
      this.visualAbort = null;
      this.running = null;
      // 这一趟已经结束:取消标记与「已提交」标记都跟着走 —— 留着会让下一次同 id 的执行被误判
      this.cancelled.delete(command.executionId);
      this.submitted.delete(command.executionId);
    }
  }
  private async ready(tabId: number) {
    for (let i = 0; i < 40; i++) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { if (await Promise.race([chrome.tabs.sendMessage(tabId, { type: "PUBLISH_READY" }), new Promise(resolve => { timer = setTimeout(() => resolve(false), 500); })])) return; } catch {}
      finally { clearTimeout(timer); }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error("创作者页未就绪，请检查登录或刷新扩展");
  }
}

import type { readEmbeddedLink } from './embeddedReads';
import { randomUUID } from "node:crypto";
import { CHANNEL_LABELS, idParserFor, type CollectablePlatform } from "@gravity/core";
import { validatePublishedNote, type PublishedNoteCapture, type PublishedNoteCaptureInput } from "../../../../../packages/core/src/publishing/schedule/published-note";
import type { apiV1 } from "../apiClient";

type Api = Pick<typeof apiV1, "getContextKey" | "getActiveProfile" | "listMediaAccounts" | "getPlanTask" | "getContent" | "listPublishRecordsForTask" | "capturePublishedNote">;
export class PublishedNoteCollector {
  private send: ((message: unknown) => void) | null = null;
  private capable = false;
  private verifyCapable = false;
  private busy = false;
  private verifying = false;
  private generation = 0;
  private pending: { requestId: string; resolve(value: unknown): void; reject(e: Error): void } | null = null;
  private verifyPending: { requestId: string; resolve(value: unknown): void; reject(e: Error): void } | null = null;
  constructor(private api: Api, private embeddedReader?: () => typeof readEmbeddedLink | undefined) {}
  connect(send: (message: unknown) => void) { this.send = send; this.capable = false; this.verifyCapable = false; this.generation++; }
  disconnect() {
    this.send = null; this.capable = false; this.verifyCapable = false; this.generation++;
    this.pending?.reject(new Error("插件已断开，请重新配对"));
    this.verifyPending?.reject(new Error("插件已断开，请重新配对"));
  }
  receive(raw: unknown) {
    const m = raw as { type?: string; version?: number; requestId?: string; result?: unknown; error?: string; status?: string; detail?: string };
    if (m?.type === "RECORD_CAPABILITIES" && m.version === 1 && this.send) this.capable = true;
    if (m?.type === "RECORD_VERIFY_CAPABILITIES" && m.version === 1 && this.send) this.verifyCapable = true;
    if (m?.type === "RECORD_VERIFY_RESULT" && m.requestId === this.verifyPending?.requestId) {
      const pending = this.verifyPending;
      this.verifyPending = null;
      if (!pending) return;
      if (m.status === "present" || m.status === "missing" || m.status === "unknown") pending.resolve({ status: m.status, detail: m.detail });
      else pending.reject(new Error(typeof m.error === "string" ? m.error.slice(0, 500) : "作品核实失败"));
      return;
    }
    if (m?.type !== "RECORD_RESULT" || m.requestId !== this.pending?.requestId) return;
    if (typeof m.error === "string") this.pending?.reject(new Error(m.error.slice(0, 500)));
    else this.pending?.resolve(m.result);
  }

  /** 定时核实能力；老插件没有这个能力时调度器直接跳过，不误报删除。 */
  canVerify() { return !!this.send && this.verifyCapable; }

  /**
   * 核实一条已登记作品是否仍在知乎创作中心列表里（docs/53）。
   * 只读，不登记、不替换；返回 missing 也只代表「列表里没找到」，由服务端累计后再提示用户。
   */
  async verifyRecord(input: { expectedAccountId: string; expectedNoteId: string; title?: string }): Promise<{ status: "present" | "missing" | "unknown"; detail?: string }> {
    if (!this.send || !this.verifyCapable) throw new Error("插件版本不支持自动核实，请更新插件并重新连接");
    if (this.busy || this.verifying) throw new Error("正在读取或核实作品，请稍候");
    if (!input.expectedAccountId || !input.expectedNoteId || input.expectedNoteId.length > 128) throw new Error("作品核实参数不合法");
    this.verifying = true;
    const requestId = randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise((resolve, reject) => {
        this.verifyPending = { requestId, resolve: value => resolve(value as { status: "present" | "missing" | "unknown"; detail?: string }), reject };
        timer = setTimeout(() => reject(new Error("作品核实超时")), 60_000);
        this.send!({ type: "RECORD_VERIFY", task: { requestId, channel: "zhihu", expectedAccountId: input.expectedAccountId, expectedNoteId: input.expectedNoteId, title: input.title ?? "", verifyOnly: true } });
      });
    } finally {
      clearTimeout(timer);
      this.verifyPending = null;
      this.verifying = false;
    }
  }
  async capture(input: PublishedNoteCaptureInput): Promise<PublishedNoteCapture> {
    const reader = this.embeddedReader?.();
    if (!reader && (!this.send || !this.capable)) throw new Error("读取作品需要 0.4.0 版插件，请升级、重新配对并刷新作品页");
    if (this.busy) throw new Error("正在读取作品，请等待");
    if (!input || [input.taskId, input.accountId, input.variantId].some(v => typeof v !== "string" || !v || v.length > 128)) throw new Error("作品读取参数不合法");
    this.busy = true;
    const context = this.api.getContextKey(), generation = this.generation;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => { if (context !== this.api.getContextKey() || (!reader && (generation !== this.generation || !this.send))) throw new Error("登录或插件连接已变化，请重新读取"); };
    try {
      const [{ profile }, { accounts }, { task }] = await Promise.all([this.api.getActiveProfile(), this.api.listMediaAccounts(), this.api.getPlanTask(input.taskId)]);
      const account = accounts.find(a => a.id === input.accountId && a.profileId === profile?.id && !a.autoDisabled);
      // 渠道由**账号**决定,不写死小红书(与 coordinator 同一套判据,共用 ID_PARSERS)
      const parser = idParserFor(account?.channel ?? "");
      const expectedAccountId = parser?.account(account?.profileUrl ?? null) ?? null;
      if (!profile || !task || task.profileId !== profile.id || task.channel !== account?.channel || !task.contentId || !["ready", "published"].includes(task.status) || !expectedAccountId) throw new Error(`请审核内容，并在数据中心保存所选${account ? CHANNEL_LABELS[account.channel as CollectablePlatform] ?? "" : ""}账号的本人主页`);
      const [{ content }, { records }] = await Promise.all([this.api.getContent(task.contentId), this.api.listPublishRecordsForTask(input.taskId)]);
      const variant = content?.variants.find(v => v.id === input.variantId);
      /**
       * 这条任务已登记且未被删除的作品 —— 有它就说明本次是**核对已有记录**,不是登记新作品。
       *
       * 这条路上标题靠不住:文案可能发布后被改过,承载它的 variant 也可能因为
       * 「重新生成」而不复存在。而作品 ID 是登记时落库的、不会变,所以改按它认身份
       * (见 core 的 validatePublishedNote)。新登记那条路仍然严格比对标题。
       */
      const liveRecord = records.find(record => !record.deletedAt);
      const expectedNoteId = liveRecord ? parser?.content(liveRecord.url) ?? null : null;
      if (!variant?.title?.trim() && !expectedNoteId) throw new Error("当前内容方案不存在或缺少标题");
      // 排除已确认删除的旧作品:重发时用户可能还开着旧作品页,插件读到它会先报「同一任务上一次已删除的发布记录」。
      // 用本账号渠道的解析器取 ID,与上面 expectedAccountId 同一套判据。
      const excludedNoteIds = [...new Set(records.filter(record => !!record.deletedAt).map(record => parser?.content(record.url)).filter((id): id is string => !!id))];
      // 带上渠道:插件据此决定读哪一页(xhs 作品详情页 / 知乎创作中心列表),core 的核对
      // 也用它选 URL 解析器 —— 不传的话知乎的作品链接会被按小红书规则判成「不符」
      //
      // tolerateTitleMismatch:手动重发常常把标题改过,核对已登记作品时文案也可能变过 ——
      // 标题不能当硬闸。放行之后由下面的 needs_confirmation 把「读到的到底是什么」
      // 交回用户拍板(2026-09-23)。
      const request = {
        requestId: randomUUID(),
        channel: account.channel as CollectablePlatform,
        expectedAccountId,
        title: variant?.title?.trim() ?? "",
        tolerateTitleMismatch: true,
        ...(excludedNoteIds.length ? { excludedNoteIds } : {}),
        ...(expectedNoteId ? { expectedNoteId } : {}),
      };
      check();
      const raw = reader ? await reader(request, { accountId: account.id, profileId: profile.id, recordUrl: liveRecord?.url }) : await new Promise<unknown>((resolve, reject) => {
        this.pending = { requestId: request.requestId, resolve, reject };
        // 覆盖插件的页面刷新（20s）、身份恢复和已发布列表核验（15s）。
        timer = setTimeout(() => reject(new Error("作品读取超时，请刷新浏览器中的作品详情页")), 60_000);
        this.send!({ type: "RECORD_READ", task: request });
      });
      check();
      const evidence = validatePublishedNote(raw, request, { requireTitle: false });
      if (excludedNoteIds.includes(parser!.content(evidence.url) ?? "")) throw Error("这条作品已登记为删除，请打开本次发布的新作品");
      const [current, bindings] = await Promise.all([this.api.getActiveProfile(), this.api.listMediaAccounts()]);
      const bound = bindings.accounts.find(a => a.id === account.id);
      check();
      if (current.profile?.id !== profile.id || !bound || bound.profileId !== profile.id || bound.autoDisabled || bound.channel !== account.channel || parser!.account(bound.profileUrl) !== expectedAccountId) throw Error("档案或账号绑定已变化，请重新读取");
      // 复用前面那一份快照(而不是读完再取一次):判定「这是不是当前那条」与生成
      // expectedNoteId / excludedNoteIds 用的是同一批记录 —— 两批之间变了会自相矛盾。
      // 权威校验在服务端,它自己会再核一次。
      const live = records.filter(record => !record.deletedAt);
      // 读到的就是当前那条 → 幂等重读，不涉及替换。否则这是一条新链接。
      const sameNote = live.some(record => parser?.content(record.url) === parser?.content(evidence.url));
      if (!sameNote && live.length > 1) throw new Error("此任务的有效作品不止一条，请刷新任务后重试");
      const previous = sameNote ? null : live[0] ?? null;
      const titleMismatch = evidence.title !== request.title;
      // 读到的就是**登记过的那一篇**(作品 ID 对上了)→ 标题不一致不构成疑问,不必再打扰
      // 用户确认一次;只有「另一篇」才需要他拍板。
      const sameAsExpected = !!expectedNoteId && parser?.content(evidence.url) === expectedNoteId;
      if ((previous && input.replacementConfirmed !== true) || (titleMismatch && !sameAsExpected && input.titleConfirmed !== true)) {
        return {
          status: "needs_confirmation",
          noteUrl: evidence.url,
          noteTitle: evidence.title,
          expectedTitle: request.title,
          replacesRecordId: previous?.id ?? null,
          previousUrl: previous?.url ?? null,
          previousPublishedAt: previous?.publishedAt ?? null,
          titleMismatch,
        };
      }
      // 用户确认的是他当时看到的那条(乐观并发同服务端的 replacesRecordId 校验):
      // 确认期间有效记录若被换掉,这里直接挡住,不去改一条他没见过的记录。
      if (previous && input.replacesRecordId !== previous.id) throw new Error("此任务的有效作品已变化，请重新读取");
      const saved = await this.api.capturePublishedNote({
        ...input,
        ...(previous ? { replacesRecordId: previous.id } : input.replacesRecordId === undefined && !live.length && records[0]?.deletedAt ? { replacesRecordId: records[0].id } : {}),
        profileId: profile.id,
        evidence,
      });
      return { status: "saved", url: saved.url, message: saved.message };
    } finally { clearTimeout(timer); this.pending = null; this.busy = false; }
  }
}

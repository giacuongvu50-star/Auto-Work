import { randomUUID } from "node:crypto";
import { collectionSubmitFailure } from './submitFailure';
import { CHANNEL_LABELS, COLLECTION_VERSION, ID_PARSERS, validateCollectionBatch, type CollectablePlatform, type CollectionBatch, type CollectionReceipt, type CollectionTask, type MediaAccount, type PublishRecord } from "@gravity/core";

export interface CollectionApi {
  getContextKey(): string;
  getActiveProfile(): Promise<{ profile: { id: string } | null }>;
  listMediaAccounts(): Promise<{ accounts: MediaAccount[] }>;
  listPublishOverview(): Promise<{ overview: { record: PublishRecord }[] }>;
  submitCollection(batch: CollectionBatch): Promise<CollectionReceipt>;
}
type State = "idle" | "preparing" | "collecting" | "waiting_login" | "submitting" | "retryable" | "complete" | "partial" | "failed" | "cancelled";

/** 只保留运行时状态；数据库写入唯一经过 Gravity 服务端。 */
export class CollectionCoordinator {
  private task: CollectionTask | null = null;
  private state: State = "idle";
  private message = "选择已登记作品开始采集";
  private receipt: CollectionReceipt | null = null;
  private send: ((message: unknown) => void) | null = null;
  private generation = 0;
  private contextKey = "";
  private readTimer: ReturnType<typeof setTimeout> | undefined;
  private loginWaitUsed = false;
  private pendingBatch: CollectionBatch | null = null;
  private batchWork: Promise<void> | null = null;
  constructor(private api: CollectionApi) {}

  status() { return { state: this.state, message: this.message, taskId: this.task?.taskId ?? null, publishRecordId: this.task?.publishRecordId ?? null, noteId: this.task?.noteId ?? null, receipt: this.receipt }; }
  connect(send: (message: unknown) => void) { this.send = send; }
  disconnect() {
    this.send = null;
    if (this.state === 'waiting_login') { clearTimeout(this.readTimer); this.state = 'failed'; this.message = '登录等待期间插件已断开，请重新读取'; }
    if (this.state === "collecting" || this.state === "retryable") this.message = "插件已断开，重新配对后可重传；插件重启则需取消并重新采集";
  }
  /**
   * 启动一次采集。
   *
   * `wake` 由调用方注入(collection/index.ts 的 `ensureExtensionReady`):浏览器没开时
   * 唤起它并等插件连上。**它被放在数据校验之后** —— 档案 / 账号 / 作品链接不对的请求
   * 不该先弹一个浏览器标签出来再报错(2026-09-21 review follow-up)。coordinator 不认识
   * `shell`,也不该认识:它只管状态机,唤起是宿主的事。
   */
  async start(accountId: string, recordId: string, wake?: (platform: CollectablePlatform) => Promise<void>, background = false) {
    if (["preparing", "collecting", "waiting_login", "submitting", "retryable"].includes(this.state)) throw new Error("当前采集尚未结束");
    // 没有唤起通道的调用方照旧快速失败;有 wake 的(生产路径)先校验数据、再唤起、最后才查连接
    if (!this.send && !wake) throw new Error("请先连接并配对插件");
    const generation = ++this.generation;
    this.contextKey = this.api.getContextKey();
    this.state = "preparing";
    this.task = null;
    this.receipt = null;
    this.pendingBatch = null;
    this.loginWaitUsed = false;
    try {
      const { profile } = await this.api.getActiveProfile();
      if (!profile) throw new Error("请先选择档案");
      const [{ accounts }, { overview }] = await Promise.all([this.api.listMediaAccounts(), this.api.listPublishOverview()]);
      const account = accounts.find((a) => a.id === accountId && a.profileId === profile.id);
      const record = overview.find((i) => i.record.id === recordId && i.record.profileId === profile.id)?.record;
      // 渠道由**账号**决定,不写死;但作品记录必须与账号同渠道(跨渠道采不出东西)
      if (!account || !record || record.channel !== account.channel) throw new Error("请选择当前档案的账号和作品");
      if (record.accountId && record.accountId !== account.id) throw new Error("作品属于另一个媒体账号");
      const platform = account.channel as CollectablePlatform;
      const parsers: (typeof ID_PARSERS)[CollectablePlatform] | undefined = ID_PARSERS[platform];
      if (!parsers) throw new Error(`暂不支持采集${CHANNEL_LABELS[platform] ?? platform}`);
      const expectedAccountId = parsers.account(account.profileUrl);
      const noteId = parsers.content(record.url);
      if (!expectedAccountId) throw new Error(`所选账号缺少有效主页，请在数据中心保存本人的${CHANNEL_LABELS[platform] ?? ""}主页链接`);
      if (!noteId) throw new Error("该作品登记的链接不是详情页，请在任务看板通过“从浏览器读取作品”重新关联");
      if (generation !== this.generation) return;
      if (this.contextKey !== this.api.getContextKey()) throw new Error("Gravity 登录会话或服务地址已变化，请重新采集");
      // 档案 / 账号 / 链接都校验过了,这时才唤起浏览器(见 start 的注释)
      if (wake) await wake(platform);
      if (generation !== this.generation) return;
      if (this.contextKey !== this.api.getContextKey()) throw new Error('Gravity 登录会话或服务地址已变化，请重新采集');
      // URL 用**记录里存的那个**(发布时写进去的),不要按渠道拼 —— 各平台路径规则不同,
      // 拼错了扩展会打不开目标页(即便打开了,该渠道的 id 解析器也会判它不在目标页)
      this.task = { protocolVersion: COLLECTION_VERSION, taskId: randomUUID(), profileId: profile.id, accountId, accountName: account.displayName, publishRecordId: recordId, platform, expectedAccountId, noteId, url: record.url, ...(record.title?.trim() ? { title: record.title.trim() } : {}) };
      if (!this.send) throw new Error("插件已断开，请重新连接");
      this.state = "collecting";
      this.message = "正在核对账号并读取目标作品，必要时会打开创作者后台";
      clearTimeout(this.readTimer);
      // 抖音可能要先刷新公开页、再读取本人主页和创作者管理页；两次页面加载不能共用 30 秒上限。
      this.readTimer = setTimeout(() => {
        if (generation !== this.generation || this.state !== "collecting") return;
        this.state = "failed";
        this.message = "作品读取超时，请刷新浏览器目标作品页后重试";
        this.send?.({ type: "CANCEL_TASK", taskId: this.task?.taskId });
      }, platform === "douyin" || platform === "zhihu" ? 150_000 : 90_000);
      this.readTimer.unref();
      this.send({ type: "START_TASK", task: this.task, ...(background ? { background: true } : {}) });
    } catch (error) {
      if (generation === this.generation) { this.state = "failed"; this.message = error instanceof Error ? error.message : "采集启动失败"; }
      throw error;
    }
  }
  cancel() {
    if (this.state === "submitting") throw new Error("当前批次正在提交，请等待提交结果");
    this.generation++;
    this.pendingBatch = null;
    clearTimeout(this.readTimer);
    this.send?.({ type: "CANCEL_TASK", taskId: this.task?.taskId });
    this.state = "cancelled";
    this.message = "已取消，已入库数据保留";
  }
  async retry() {
    if (this.state !== 'retryable' || !this.pendingBatch) throw new Error('当前没有可重新提交的数据，请重新读取');
    await this.receive({type:'DATA_BATCH',batch:this.pendingBatch});
  }
  async receive(raw: unknown): Promise<void> {
    if (!raw || typeof raw !== "object") throw new Error("插件消息不合法");
    const msg = raw as { type?: string; taskId?: string; error?: string; batch?: unknown; state?: string; message?: string };
    if (msg.type === 'TASK_PROGRESS' && this.task?.platform === 'xiaohongshu' && msg.taskId === this.task.taskId && ['collecting','waiting_login'].includes(this.state)) {
      if (msg.state === 'waiting_login' && this.state === 'collecting' && !this.loginWaitUsed) {
        this.loginWaitUsed = true; this.state = 'waiting_login';
        this.message = typeof msg.message === 'string' ? msg.message.slice(0,500) : '请登录目标账号，完成后自动继续读取';
        clearTimeout(this.readTimer);
        this.readTimer = setTimeout(() => { if (this.state !== 'waiting_login') return; this.state = 'failed'; this.message = '等待登录超时，请完成登录后重新读取'; this.send?.({type:'CANCEL_TASK',taskId:this.task?.taskId}); }, 330_000);
        this.readTimer.unref();
      } else if (msg.state === 'collecting' && this.state === 'waiting_login') {
        this.state = 'collecting'; this.message = '已确认目标账号，正在继续读取';
        clearTimeout(this.readTimer);
        this.readTimer = setTimeout(() => { if(this.state !== 'collecting')return; this.state='failed';this.message='作品读取超时，请重新读取';this.send?.({type:'CANCEL_TASK',taskId:this.task?.taskId}); },90_000);
        this.readTimer.unref();
      }
      return;
    }
    if (msg.type === "TASK_ERROR" && msg.taskId === this.task?.taskId && ['collecting','waiting_login'].includes(this.state)) {
      clearTimeout(this.readTimer);
      this.state = "failed";
      this.message = this.task?.platform === "douyin" && msg.error?.includes("抖音登录账号或作品作者与 Gravity 目标账号不一致")
        ? "当前抖音页面仍使用旧版采集脚本：请重新加载 Gravity 浏览器插件，刷新作品页后再点“读取并保存”"
        : typeof msg.error === "string" ? msg.error.slice(0, 500) : "页面身份或指标读取失败，请查看插件提示，核对账号并打开目标作品后重试";
      return;
    }
    if (msg.type !== "DATA_BATCH") return;
    if (this.batchWork) return this.batchWork;
    const work = this.saveBatch(msg.batch);
    this.batchWork = work;
    try { await work; } finally { if (this.batchWork === work) this.batchWork = null; }
  }
  private async saveBatch(input: unknown): Promise<void> {
    const batch = validateCollectionBatch(input);
    const task = this.task;
    if (!task || this.state === "cancelled" || this.state === "failed") throw new Error("任务不存在或已经终止");
    if (this.state === 'submitting') return;
    if (this.contextKey !== this.api.getContextKey()) {
      this.state = "failed";
      this.message = "Gravity 登录会话或服务地址已变化，请重新采集";
      throw new Error(this.message);
    }
    for (const key of ["taskId", "profileId", "accountId", "publishRecordId", "platform", "noteId"] as const) {
      if (batch[key] !== task[key]) throw new Error("批次与当前任务不一致");
    }
    if (batch.loggedAccountId !== task.expectedAccountId || batch.sourceAccountId !== task.expectedAccountId) throw new Error("采集账号不匹配");
    const generation = this.generation;
    const [{profile}, {accounts}] = await Promise.all([this.api.getActiveProfile(), this.api.listMediaAccounts()]);
    const account = accounts.find(a => a.id === task.accountId);
    if (generation !== this.generation || ['failed','cancelled'].includes(this.state) || this.contextKey !== this.api.getContextKey() || profile?.id !== task.profileId || account?.profileId !== task.profileId || account.autoDisabled || ID_PARSERS[task.platform].account(account.profileUrl) !== task.expectedAccountId) {
      clearTimeout(this.readTimer);
      if (generation === this.generation) { this.state = 'failed'; this.message = '档案、登录会话或账号绑定已变化，请重新读取'; }
      throw new Error('档案、登录会话或账号绑定已变化，请重新读取');
    }
    clearTimeout(this.readTimer);
    this.pendingBatch = structuredClone(batch);
    this.state = "submitting";
    this.message = "正在提交 Gravity 服务端";
    let receipt: CollectionReceipt;
    try {
      receipt = await this.api.submitCollection(batch);
      if (receipt.taskId !== batch.taskId || receipt.batchId !== batch.batchId || !receipt.metricEntryId) throw new Error("服务端回执不匹配");
    } catch (error) {
      const failure = collectionSubmitFailure(error);
      this.state = failure.retryable ? 'retryable' : 'failed';
      this.message = failure.message;
      console.warn('[gravity:collection] 保存未完成', {status:failure.status,retryable:failure.retryable});
      if (!failure.retryable) this.pendingBatch = null;
      try { this.send?.({ type: failure.retryable ? 'BATCH_RETRY' : 'CANCEL_TASK', taskId: batch.taskId }); } catch { /* 界面和内存批次仍可用于重试。 */ }
      return;
    }
    this.pendingBatch = null;
    this.receipt = receipt;
    this.state = receipt.completeness === "complete" ? "complete" : "partial";
    const labels: Record<string, string> = { views: "阅读／播放量", likes: "点赞", comments: "评论", favorites: "收藏" };
    const missing = Object.entries(batch.metrics).filter(([, value]) => value.value === null).map(([key]) => labels[key] ?? key);
    this.message = this.state === "complete" ? batch.metrics.views ? "阅读／播放量及三项互动指标已入库" : "三项互动指标已入库" : `已保存可读取指标；未获取：${missing.join("、")}。已有有效值保留并标注原采集时间。`;
    try { this.send?.({ type: "BATCH_ACK", receipt }); }
    catch { console.warn('[gravity:collection] 数据已保存，插件回执通知未送达'); }
  }
}

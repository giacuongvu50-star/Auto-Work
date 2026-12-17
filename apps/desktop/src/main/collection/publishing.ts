import {requireVideoReview,videoDigest} from '../publish/review/videoPublishReview';
import { requiresVerification } from "../publish/delivery/publishRecovery";
import { readFile, realpath, stat, mkdtemp, writeFile, rm } from "node:fs/promises";
import { basename, relative, isAbsolute, join } from "node:path";
import { tmpdir } from 'node:os';
import { extensionPublishInactivityMs, publishBody, validatePublishPayload, type PublishCommand, type PublishJob, type PublishJobInput, type PublishJobPayload } from "@gravity/core";
import { complianceRejectMessage, findContextualBlockingIssues } from "../publish/review/publishGuard";
import { emitToRenderer } from "../events";
import { apiV1 } from "../apiClient";

/**
 * 素材大小上限。
 *
 * ⚠️ **视频那个是拍的,不是实测的**:平台上传上限没有一手来源。v3 使用 64 KiB
 * 分块(旧版 v2 仍为 8 KiB),60 MiB 分别约 960 / 7680 次往返。这个数仍是
 * 内存占用与通道可用性之间的折中,不是 B 站或抖音的平台上限,
 * 实测后按真实情况调整(见 `docs/39` §5.3)。
 *
 * 图片那两个是既有值,没动。
 */
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const IMAGES_TOTAL_MAX_BYTES = 40 * 1024 * 1024;
const VIDEO_MAX_BYTES = 60 * 1024 * 1024;

/** 按魔数认图片。认不出返 null —— **不猜**(扩展名与 Content-Type 都是调用方可控的) */
function sniffImageMime(data: Buffer): "image/png" | "image/jpeg" | "image/webp" | null {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255) return "image/jpeg";
  if (data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * 按魔数认视频。
 *
 * **MP4 的魔数不在开头** —— 前 4 字节是首个 box 的长度,第 4~8 字节才是 `ftyp`。
 * 从 0 开始比对是这类校验最常见的错法,而且它只会**静默拒绝所有合法 mp4**。
 */
function sniffVideoMime(data: Buffer): "video/mp4" | "video/webm" | null {
  if (data.length >= 12 && data.toString("ascii", 4, 8) === "ftyp") return "video/mp4";
  if (data.length >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return "video/webm";
  return null;
}

/** 原图仅驻留主进程内存；扩展只可按索引读取当前任务的受限分块。 */
export class ExtensionPublisher {
  isBusy(): boolean { return Boolean(this.active || this.starting || this.retryPending); }
  private send: ((message: unknown) => void) | null = null;
  private active: { job: PublishJob; context: string; images: Buffer[]; chunkBytes: number; timeoutMs: number; timer: ReturnType<typeof setTimeout>; lastOperation: string; inspectOnly: boolean; visualDirectory?: string; visualFiles?: Record<string, string> } | null = null;
  private starting = false;
  private startingInspect = false;
  private retryPending = false;
  private interruption = 0;
  /**
   * 扩展声明的**发布协议版本**,0 = 没声明(不可用)。
   *
   * v2 增加视频素材描述符,v3 增加 64 KiB 媒体分块；旧扩展仍按自己支持的版本运行。
   */
  private capableVersion = 0;
  /** 正在等插件回话的取消请求(executionId → 等的那个 promise) */
  private cancelPending = new Map<string, { resolve: (value: { ok: boolean; reason?: string }) => void; timer: ReturnType<typeof setTimeout> }>();
  /**
   * 渠道**从账号查**,不让 UI 传进来。
   *
   * 渠道决定校验规则(标题上限、是否必须配图)与插件走哪条链路,由调用方声称等于把
   * 「用哪套规则」交给了一个可以填错的字段;而账号的渠道是服务端的既有事实。
   * 多加一次 `listMediaAccounts` 换这个确定性,值。
   */
  constructor(
    private api: Pick<typeof apiV1, "extensionPublish" | "getContextKey" | "listAssets" | "listMediaAccounts">,
    private assetRoot: string,
    private assertAllowed: () => void = () => {},
  ) {}
  connect(send: (message: unknown) => void) { this.send = send; }
  disconnect(reason?: string) {
    this.send = null;
    this.capableVersion = 0;
    this.interrupt(`插件连接已断开${reason ? `（${reason}）` : ""}，请重新连接后继续发布`);
  }
  private requireImagePlacementSupport(channel: string, payload: PublishJobPayload) {
    if (channel === "xiaohongshu" && payload.videoPath && this.capableVersion < 8) throw new Error("小红书视频需要新版插件，请更新并重载 Gravity 插件后重试");
    if (payload.manualSubmit && this.capableVersion < 7) throw new Error('请更新并重载插件后使用手动提交对照模式');
    if (payload.articleCoverPath && this.capableVersion < 6) {
      throw new Error("知乎独立封面需要新版 Gravity 插件，请重新加载插件并重新连接");
    }
    if (channel === "zhihu" && payload.coverPaths.length && this.capableVersion < 4) {
      throw new Error("知乎正文插图需要新版 Gravity 插件，请更新插件并重新配对");
    }
  }
  /**
   * 把载荷里的素材读成缓冲区(插件按索引来取分块)。
   *
   * `start` 与 `dispatchQueued` **共用这一段** —— 两处各写一遍的话,「视频要求扩展声明 v2」
   * 这类判据迟早只在其中一处生效,而另一处会拿着 mp4 当图片塞进 `input[accept*=image]`。
   */
  private async collectMedia(payload: PublishJobPayload, taskId: string, channel: Channel,accountId:string): Promise<{ images: Buffer[]; descriptions: PublishCommand["images"] }> {
      const { assets } = await this.api.listAssets();
    const root = await realpath(this.assetRoot);
    const images: Buffer[] = [];
    const descriptions: PublishCommand["images"] = [];
    /** 读一个素材:归属校验 + 路径必须在素材目录内 + 按类型认 MIME 与大小 */
    const load = async (path: string, kind: "image" | "video"): Promise<Buffer> => {
      if (!assets.some(a => a.filePath === path && !a.deletedAt)) throw new Error("素材不属于当前可用素材库");
      if (requiresTaskMedia(channel) && !assets.some(a => a.filePath === path && isTaskMedia(a, taskId, channel)
        && (kind === "video" ? a.type === "video" : a.type === "image" || a.type === "screenshot"))) {
        throw new Error("只能使用当前任务生成的素材，请返回本任务生成图片或视频后再发布");
      }
      const canonical = await realpath(path);
      const rel = relative(root, canonical);
      if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("素材路径不在 Gravity 素材目录内");
      const info = await stat(canonical);
      const limit = kind === "video" ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES;
      if (!info.isFile() || info.size > limit) throw new Error(kind === "video" ? `视频不能超过 ${Math.round(VIDEO_MAX_BYTES / 1024 / 1024)} MiB` : "素材文件过大或不可用");
      const data = await readFile(canonical);
      if (data.length < 12) throw new Error("素材文件不可用(内容过短)");
      const mime = kind === "video" ? sniffVideoMime(data) : sniffImageMime(data);
      if (channel === "xiaohongshu" && kind === "video" && mime !== "video/mp4") throw new Error("小红书视频请使用 MP4 文件");
      if (!mime) throw new Error(kind === "video" ? "只支持 MP4 和 WebM 视频" : "只支持 JPEG、PNG 和 WebP 图片");
      descriptions.push({ name: basename(path), mime, size: data.length, kind });
      return data;
    };
    for (const path of [...payload.coverPaths, ...(payload.articleCoverPath ? [payload.articleCoverPath] : [])]) {
      images.push(await load(path, "image"));
      if (images.reduce((sum, b) => sum + b.length, 0) > IMAGES_TOTAL_MAX_BYTES) throw new Error("图片合计不能超过40 MiB");
    }
    if (payload.videoPath) {
      // 视频**要求扩展声明 v2** —— 老扩展不认识带 kind 的描述符,放过去它会拿着一个
      // mp4 当图片塞进 input[accept*=image]。宁可在这里拒绝并说清原因。
      if (this.capableVersion < 2) {
        throw new Error("当前插件版本不支持发布视频，请更新并重新配对插件");
      }
      const video=await load(payload.videoPath, "video");
      requireVideoReview(taskId,accountId,payload,videoDigest(video));
      images.push(video);
    }
    return { images, descriptions };
  }

  private release() {
    if (this.active?.visualDirectory) void rm(this.active.visualDirectory, { recursive: true, force: true }).catch(() => {});
    if (this.active) clearTimeout(this.active.timer);
    this.active = null;
    // 这一趟已经收了尾,还挂着的取消请求就别等了 —— 如实说「已经不在跑了」
    for (const [id, p] of this.cancelPending) { clearTimeout(p.timer); p.resolve({ ok: false, reason: "这一趟发布已经不在跑了" }); this.cancelPending.delete(id); }
  }
  private interrupt(message: string) {
    const active = this.active;
    if (!active) return;
    this.interruption++;
    this.release();
    const meta = active.job.payload.extension!;
    const detail = active.lastOperation ? `；最后操作：${active.lastOperation}` : "；尚未收到插件发布请求";
    const progress = meta.message && meta.message !== "正在准备" && meta.message !== "正在上传" ? `；上次进度：${meta.message}` : "";
    void this.api.extensionPublish({ action: "event", jobId: active.job.id, executionId: meta.executionId,
      phase: meta.submittedAt ? "unknown" : "needs_action", message: (message + detail + progress).slice(0, 240) }).catch(() => {});
  }
  private touch(active: NonNullable<ExtensionPublisher["active"]>) {
    clearTimeout(active.timer);
    active.timer = setTimeout(() => this.interrupt("插件长时间没有回应；请检查创作者页面后继续发布"), active.timeoutMs);
  }
  async resume(jobId: string, verificationResolved = false) {
    const { job } = await this.api.extensionPublish({ action: "get", jobId });
    if (job.payload.extension?.submittedAt) return this.inspect(jobId);
    this.assertAllowed();
    if (requiresVerification(job.payload.extension?.message) && verificationResolved !== true) throw new Error("请先在原投稿页完成验证并核对作品。确认尚未提交后，再从验证接管入口继续；本次没有重新上传。");
    if (job.payload.extension?.message?.includes('服务端未保存手动提交设置')) throw new Error('请更新服务端，并移除这条未提交任务后重新选择手动提交模式');
    if (job.payload.extension?.message?.includes("服务端尚未保存独立封面")) throw new Error("请更新服务端，并移除这条未提交的发布任务后重新选择封面发布");
    if (!this.send || this.capableVersion < 1) throw new Error("请先配对支持发布的 Gravity 插件");
    if (this.active || this.starting) throw new Error("上一次发布还在执行，请等它在队列里回报后再试");
    this.starting = true;
    try {
      const context = this.api.getContextKey();
      const payload = validatePublishPayload(job.payload, job.channel);
      this.requireImagePlacementSupport(job.channel, payload);
      const issues = await findContextualBlockingIssues(payload, job.channel);
      if (issues.length) throw new Error(complianceRejectMessage(issues));
      const { images, descriptions } = await this.collectMedia(payload, job.taskId, job.channel,job.accountId);
      if (context !== this.api.getContextKey() || !this.send) throw new Error("连接或登录已变化，请重新发布");
      const resumed = (await this.api.extensionPublish({ action: "resume_job", jobId })).job;
      if (payload.manualSubmit && !resumed.payload.manualSubmit) throw new Error('服务端未保存手动提交设置，已停止恢复');
      await this.dispatch(resumed, images, descriptions, context, false);
      return resumed;
    } finally { this.starting = false; }
  }
  async retrySubmitted(jobId: string) {
    this.assertAllowed();
    if (this.retryPending) throw new Error("正在核对并准备重发，请勿重复点击");
    this.retryPending = true;
    const context = this.api.getContextKey();
    const send = this.send;
    const interruption = this.interruption;
    try {
      // 核对与发布共用串行通道。只等待只读核对，不取消或抢占正在上传的任务。
      const deadline = Date.now() + 60_000;
      while (this.active?.inspectOnly || this.startingInspect) {
        if (Date.now() >= deadline) throw new Error("平台结果核对尚未结束，本次没有重发。请稍后查看结果再试");
        await new Promise(resolve => setTimeout(resolve, 100));
        if (context !== this.api.getContextKey() || send !== this.send || interruption !== this.interruption) {
          throw new Error("核对期间连接或状态发生变化，本次没有重发。请先核对平台结果");
        }
      }
      if (this.active || this.starting) throw new Error("另一条投稿正在上传或提交，本次没有重发。请等待发布队列完成");
      // 必须在等待后重新读取：核对可能刚刚找到了已发布或审核中的作品。
      const { job } = await this.api.extensionPublish({ action: "get", jobId });
      if (context !== this.api.getContextKey() || send !== this.send) throw new Error("连接或登录已变化，本次没有重发");
      if (job.publishRecordId || ["published", "reviewing"].includes(job.payload.extension?.phase ?? "")) return job;
      if (job.channel !== "douyin" || job.payload.extension?.phase !== "unknown" || !job.payload.extension.submittedAt) {
        throw new Error("仅可重发抖音结果待确认、且未关联作品的任务");
      }
      return await this.start({ taskId: job.taskId, accountId: job.accountId, payload: job.payload, replacesRecordId: job.payload.replacesRecordId, retryOfJobId: job.id });
    } finally { this.retryPending = false; }
  }

  async start(input: PublishJobInput, resume = false) {
    this.assertAllowed();
    // 两种原因分开说。原先揉成一句「请先配对支持发布的 Gravity 插件,并等待当前发布结束」——
    // 而撞上这条的绝大多数是「上一次还在跑」,用户看到的是「我没配对?」,于是去重新配对
    // (2026-09-23 实机:第二次点核对结果时撞的正是这个,用户原话是「我明明已经配置过了」)。
    if (!this.send || this.capableVersion < 1) throw new Error("请先配对支持发布的 Gravity 插件");
    if (this.active || this.starting) throw new Error("上一次发布还在执行，请等它在队列里回报后再试");
    this.starting = true;
    try {
      const context = this.api.getContextKey();
      const { accounts } = await this.api.listMediaAccounts();
      const account = accounts.find((a) => a.id === input.accountId);
      if (!account) throw new Error("账号不存在,无法发布");
      const channel = account.channel;
      const payload = validatePublishPayload(input.payload, channel);
      this.requireImagePlacementSupport(channel, payload);
      const issues = await findContextualBlockingIssues(payload, channel);
      if (issues.length) throw new Error(complianceRejectMessage(issues));
      const { images, descriptions } = await this.collectMedia(payload, input.taskId, channel,input.accountId);
      if (context !== this.api.getContextKey() || !this.send) throw new Error("连接或登录已变化，请重新发布");
      const { job, created } = await this.api.extensionPublish({ action: "create", ...input, payload, resume });
      if (payload.manualSubmit && !job.payload.manualSubmit) {
        const message = '服务端未保存手动提交设置，已停止；请更新服务端后重试';
        if (created && job.payload.extension) await this.api.extensionPublish({action:'event',jobId:job.id,executionId:job.payload.extension.executionId,phase:'needs_action',message});
        throw new Error(message);
      }
      if (payload.articleCoverPath && job.payload.articleCoverPath !== payload.articleCoverPath) {
        const message = "服务端尚未保存独立封面设置，请更新服务端并移除这条未提交的任务后重新发布";
        if (created && job.payload.extension) await this.api.extensionPublish({ action: "event", jobId: job.id, executionId: job.payload.extension.executionId, phase: "needs_action", message });
        throw new Error(message);
      }
      // `created: false` = 这条内容已经有一条任务了(服务端按**内容**算 id,是幂等重入),
      // 因此**什么都没派发**。原先这里静默返回 —— 用户点「重新发布」,界面纹丝不动,
      // 而那条旧任务还停在「需要处理」上(2026-09-23 实机)。点不动就得说清去哪点。
      if (!created) throw new Error("这条内容已经有一条发布任务了（相同内容不会重复创建）；请在发布队列里核对它，或在发布助手上用「处理后继续发布」继续这条");
      await this.dispatch(job, images, descriptions, context, false);
      return job;
    } finally { this.starting = false; }
  }
  async inspect(jobId: string, background = false) {
    if (this.retryPending) throw new Error("正在核对并准备重发，请等待本次操作完成");
    if (!this.send || this.capableVersion < 1) throw new Error("请先配对支持发布的 Gravity 插件");
    // 核对是**几十秒**的活(插件要开列表页、逐条比对),而点击本身很快就返回 ——
    // 这期间再点一次撞的就是这一条。说清「还在跑」,别说成没配对。
    if (this.active || this.starting) throw new Error("插件正在执行上一次核对，请等它回报后再点（重复点击不会加快它）");
    this.starting = true;
    this.startingInspect = true;
    try {
      const context = this.api.getContextKey();
      const { job } = await this.api.extensionPublish({ action: "get", jobId });
      if (!job.payload.extension?.submittedAt) throw new Error("尚未提交的平台任务无法核对；请检查浏览器和任务提示");
      if (background && (this.capableVersion < 5 || job.publishRecordId || !["reviewing", "unknown"].includes(job.payload.extension.phase))) return job;
      await this.dispatch(job, [], [], context, true, background);
      return job;
    } finally { this.starting = false; this.startingInspect = false; }
  }
  /**
   * 请插件**取消**这一趟发布。
   *
   * **只有还没点过发布的那一趟能取消** —— 提交不可逆,说「已取消」是撒谎(docs/41 §3.7)。
   * 所以这里不自己判断「能不能取消」,而是问插件(它才知道走到哪一步了);三条路都要如实回报:
   * 插件接受 / 插件拒绝(已提交,带上原因)/ 插件没回应(旧版不认这条消息)。
   */
  /** 插件这条路现在**能不能**发:连着、且声明了 v1 以上的发布协议 */
  canInspectInBackground(): boolean { return this.available() && this.capableVersion >= 5 && !this.active && !this.starting && !this.retryPending; }

  available(): boolean {
    return Boolean(this.send) && this.capableVersion >= 1;
  }

  /**
   * 把一条**排队中**的任务交给插件执行 —— 无人值守那条路(docs/41 §3.2)。
   *
   * 与 `start()` 的区别:任务**已经存在**(审核中心入队时建的),这里只做两件事 —— 让服务端
   * **认领**它(挂上执行凭证,不新建任务),然后把发布指令发给插件。判据(能力位 / 开关 / 同意 /
   * 频次 / 插件就绪)都在调度器那边,这里只管执行 —— 见 `publisher.ts` 的 `extensionDispatchBlock`。
   */
  async dispatchQueued(jobId: string, legacyQueued?: PublishJob): Promise<PublishJob> {
    this.assertAllowed();
    if (!this.send || this.capableVersion < 1) throw new Error("请先配对支持发布的 Gravity 插件");
    // 串行的另一半:插件一次只能跑一个,`start` 也靠它挡住重复点击
    if (this.active || this.starting) throw new Error("上一次发布还在执行，请等它在队列里回报后再试");
    this.starting = true;
    try {
      const context = this.api.getContextKey();
      const queued = legacyQueued ?? (await this.api.extensionPublish({ action: "get", jobId })).job;
      this.requireImagePlacementSupport(queued.channel, queued.payload);
      // 在认领前校验文件与插件版本，缺素材时保持 queued，避免留下假 uploading。
      const payload = validatePublishPayload(queued.payload, queued.channel);
      const issues=await findContextualBlockingIssues(payload,queued.channel);
      if(issues.length)throw Error(complianceRejectMessage(issues));
      const { images, descriptions } = await this.collectMedia(payload, queued.taskId, queued.channel,queued.accountId);
      if (context !== this.api.getContextKey() || !this.send) throw new Error("连接或登录已变化，任务已保留，下一轮会重试");
      const { job } = await this.api.extensionPublish({ action: "dispatch", jobId });
      if (context !== this.api.getContextKey() || !this.send) throw new Error("连接或登录已变化，任务已保留，下一轮会重试");
      await this.dispatch(job, images, descriptions, context, false);
      return job;
    } finally { this.starting = false; }
  }

  async pauseActive(): Promise<{ok:boolean;reason?:string}> {
    if (!this.active || this.active.inspectOnly) return {ok:true};
    return this.cancel(this.active.job.id);
  }

  async cancel(jobId: string): Promise<{ ok: boolean; reason?: string }> {
    const active = this.active;
    if (!this.send) return { ok: false, reason: "插件未连接" };
    if (!active || active.job.id !== jobId) return { ok: false, reason: "这一趟发布已经不在跑了" };
    const executionId = active.job.payload.extension?.executionId;
    if (!executionId) return { ok: false, reason: "这条任务没有正在执行的发布" };
    const answer = new Promise<{ ok: boolean; reason?: string }>((resolve) => {
      // 旧版插件根本不认这条消息 —— 与其挂着,不如 3 秒后如实说「没回应」
      const timer = setTimeout(() => { this.cancelPending.delete(executionId); resolve({ ok: false, reason: "插件没有回应取消请求（可能需要更新插件）" }); }, 3_000);
      this.cancelPending.set(executionId, { resolve, timer });
    });
    this.send({ type: "PUBLISH_CANCEL", jobId, executionId });
    return answer;
  }

  private async dispatch(job: PublishJob, images: Buffer[], descriptions: PublishCommand["images"], context: string, inspectOnly: boolean, backgroundInspect = false) {
    if (!inspectOnly) {
      try { this.assertAllowed(); }
      catch(error) {
        // A pause can arrive while the server is claiming the job. Keep a recoverable receipt.
        await this.api.extensionPublish({action:"event", jobId:job.id, executionId:job.payload.extension?.executionId, phase:"needs_action", message:"本机发布已暂停，尚未向插件派发。恢复开关后可继续此任务。"});
        emitToRenderer("plan:event", {type:"changed"});
        throw error;
      }
    }
    if (context !== this.api.getContextKey() || !this.send) throw new Error("登录或连接已变化，任务已保留，请核对后继续");
    // 视频从桌面传到插件后还要等平台上传/转码；5 分钟会在中途释放素材。
    const timeoutMs = extensionPublishInactivityMs(job.payload);
    const timer = setTimeout(() => this.interrupt("插件长时间没有回应；请检查创作者页面后继续发布"), timeoutMs);
    // 实机小红书图文的第一张图在 64 KiB 回包时原生宿主报 write EOF；
    // 先退回已有协议的 8 KiB 分块，视频仍保留 64 KiB 以免传输过慢。
    const chunkBytes = this.capableVersion >= 3 && !(job.channel === "xiaohongshu" && !job.payload.videoPath) ? 65536 : 8192;
    this.active = { job, context, images, chunkBytes, timeoutMs, timer, lastOperation: "", inspectOnly };
    const m = job.payload.extension!;
    this.send({ type: "PUBLISH_START", command: { jobId: job.id, executionId: m.executionId, channel: job.channel, expectedAccountId: m.expectedAccountId, title: job.payload.title, body: job.channel === "bilibili" ? job.payload.body : publishBody(job.payload), ...(job.channel === "bilibili" ? { bilibili: job.payload.bilibili, hashtags: job.payload.hashtags } : {}), images: descriptions, ...(!inspectOnly && job.payload.articleCoverPath ? { articleCoverIndex: job.payload.coverPaths.length } : {}), ...(chunkBytes === 65536 ? { mediaChunkBytes: 65536 as const } : {}), format: job.payload.format, ...(job.payload.manualSubmit ? { manualSubmit: true } : {}), submittedAt: m.submittedAt, noteUrl: m.noteUrl, inspectOnly, ...(backgroundInspect ? { backgroundInspect: true } : {}) } satisfies PublishCommand });
  }
  async receive(raw: unknown) {
    const m = raw as Record<string, unknown>;
    if (m?.type === "PUBLISH_CAPABILITIES") { this.capableVersion = typeof m.version === "number" ? m.version : 0; return; }
    if (m?.type === "PUBLISH_CANCEL_RESULT") {
      const waiting = this.cancelPending.get(String(m.executionId));
      if (waiting) {
        clearTimeout(waiting.timer);
        this.cancelPending.delete(String(m.executionId));
        waiting.resolve({ ok: m.ok === true, ...(typeof m.reason === "string" ? { reason: m.reason } : {}) });
      }
      return;
    }
    if (m?.type !== "PUBLISH_RPC") return;
    const send = this.send;
    try {
      const a = this.active;
      if (!a || a.context !== this.api.getContextKey() || m.jobId !== a.job.id || m.executionId !== a.job.payload.extension?.executionId || typeof m.id !== "string" || m.id.length > 80) throw new Error("发布任务或登录会话已变化");
      this.touch(a);
      a.lastOperation = m.op === "image" && Number.isInteger(m.index) && Number.isInteger(m.offset)
        ? `读取素材 ${(m.index as number) + 1}/${a.images.length}，偏移 ${Math.floor((m.offset as number) / 1024)} KiB`
        : m.op === "event" && typeof m.phase === "string" ? `回报阶段 ${m.phase}` : "未知插件请求";
      let result: unknown;
      if (m.op === 'visual-files') {
        if (a.inspectOnly || !['preparing', 'uploading'].includes(a.job.payload.extension!.phase)) throw Error('当前阶段不能读取素材');
        if (!a.visualFiles) {
          const directory = await mkdtemp(join(tmpdir(), 'gravity-visual-'));
          try {
            const files: Record<string, string> = {};
            for (let index = 0; index < a.images.length; index++) {
              const bytes = a.images[index];
              const mime = sniffImageMime(bytes) ?? sniffVideoMime(bytes);
              if (!mime) throw Error('素材格式不受支持');
              const name = `media-${index}.${mime.split('/')[1]}`;
              const path = join(directory, name);
              await writeFile(path, bytes, { mode: 0o600, flag: 'wx' });
              files[name] = path;
            }
            if (this.active !== a || a.context !== this.api.getContextKey() || this.send !== send) throw Error('素材准备期间任务已变化');
            a.visualDirectory = directory; a.visualFiles = files;
          } catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
        }
        result = { files: a.visualFiles };
      } else if (m.op === "image") {
        if (!["preparing", "uploading"].includes(a.job.payload.extension!.phase) || !Number.isInteger(m.index) || !Number.isInteger(m.offset)) throw new Error("素材请求不合法");
        const bytes = a.images[m.index as number]; const offset = m.offset as number;
        if (!bytes || offset < 0 || offset >= bytes.length || offset % a.chunkBytes !== 0) throw new Error("素材分块越界");
        result = { data: bytes.subarray(offset, offset + a.chunkBytes).toString("base64") };
      } else if (m.op === "event") {
        const response = await this.api.extensionPublish({ action: "event", jobId: a.job.id, executionId: a.job.payload.extension!.executionId, phase: m.phase, message: m.message, noteUrl: m.noteUrl });
        if (this.active !== a || a.context !== this.api.getContextKey() || this.send !== send) throw new Error("等待回执期间会话或连接已变化，请核对结果");
        a.job = response.job;
        emitToRenderer("plan:event", { type: "changed" });
        result = { phase: a.job.payload.extension!.phase, submittedAt: a.job.payload.extension!.submittedAt };
        if (["reviewing", "published", "needs_action", "unknown"].includes(a.job.payload.extension!.phase)) this.release();
      } else throw new Error("不支持的发布操作");
      send?.({ type: "PUBLISH_REPLY", id: m.id, result });
    } catch (error) { send?.({ type: "PUBLISH_REPLY", id: m.id, error: error instanceof Error ? error.message : "发布操作失败" }); }
  }
}
import { isTaskMedia, requiresTaskMedia, type Channel } from "@gravity/core";

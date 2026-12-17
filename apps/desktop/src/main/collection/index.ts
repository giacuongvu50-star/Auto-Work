import { readEmbeddedWork, readEmbeddedStats, readEmbeddedFavorites, readEmbeddedLink } from './embeddedReads';
import type { CollectionTask } from '@gravity/core';
import { CollectionSchedule } from './schedule';
import { getSetting, setSetting } from '../storage';
import { getActiveProfileId } from '../repo';
import { browserWorkspaceBusy } from '../browserWorkspace';
import { CommentCollector, useCommentReader } from './commentCollector';
import { readEmbeddedComments } from './embeddedComments';
import { EmbeddedBrowserTasks } from './embeddedZhihu';
import { VisualBridge } from './visualBridge';
import { assertPublishingAllowed, publishingPaused, setPublishingPaused } from "../publish/delivery/publishControl";
import { secureHandle } from "../ipcSecurity";
import { ReceiptSync } from "./receiptSync";
import { app, BrowserWindow } from "electron";
import { CHANNEL_LABELS, CHANNELS, idParserFor, type Channel } from "@gravity/core";
import { apiMode, apiAuthenticated, apiBaseUrl, apiV1 } from "../apiClient";
import { CollectionCoordinator } from "./coordinator";
import { collectorPipeName, startCollectorBridge } from "./collectorBridge";
import { forgetCollectorPairing, loadCollectorPairing } from "./pairing";
import { ExtensionPublisher } from "./publishing";
import { useExtensionExecutor } from "../publish/delivery/publisher";
import { registerUpdateGuard } from "../autoUpdate";
import { join } from "node:path";
import type { PublishJobInput, PublishedNoteCaptureInput } from "@gravity/core";

import { PublishedNoteCollector } from "./publishedNote";
import { startDeletionMonitor } from "./deletionMonitor";
import { emitPublish } from "../publish/delivery/publish-events";
import { AccountCollector } from "./accounts";
import { LoginStatusCollector } from "./loginStatus";
import { ReferenceListCollector } from "./referenceCollector";
import { HotSignalCollector } from "./hotSignals";
import { setHotSignalReader } from "./hotSignalReader";
import { collectReferences, setReferenceCollectorForAdapters } from "./referenceManager";
import { ensureCollectorOnline } from "./collectorWake";
import { collectionBrowserWakers } from "./collectorBrowser";
import { nativeHostContext, nativeHostStatus, registerNativeHost, unregisterNativeHost } from "./nativeHost";
let accountCollector: AccountCollector | null = null;
let referenceCollector: ReferenceListCollector | null = null;
let wakeCollector: (() => Promise<void>) | null = null;
/** 仅供开发期 PoC 调用的采集协调器；不暴露给渲染进程。 */
let testCollectionCoordinator: CollectionCoordinator | null = null;

/**
 * 依赖插件的入口统一先过这里:后台唤醒 Chrome / Edge 进程 + 等插件连上。
 * 插件在 READY 时会立刻声明全部能力(见 extension/background `index.ts`),而唤醒内部
 * 有 settleMs 的二次确认,所以返回后各 collector 的 `capable` 已就绪。
 *
 * 2026-09-21 review follow-up:此前只有「单作品读取 / 账号刷新」接了唤起,
 * `collection:published-note` 与 `references:*` 没接 —— 浏览器没开时它们会抛
 * 「读取作品需要 0.4.0 版插件」「请在数据中心显示配对码,并连接浏览器插件」这类
 * **指错方向**的提示(插件没问题,只是浏览器没运行)。
 */
async function ensureExtensionReady(): Promise<void> {
  if (!wakeCollector) throw new Error("采集通信尚未就绪，请重启 Gravity");
  await wakeCollector();
}

export function collectionBrowser() {
  return getSetting('collection_browser') === 'extension' ? 'extension' : 'embedded';
}
async function wakeForCollection() {
  if (collectionBrowser() === 'extension') await ensureExtensionReady();
}

export async function refreshAccountViaExtension(id: string) {
  try {
    if (!apiAuthenticated()) throw new Error("请到设置 → 服务与数据配置服务地址，重启并登录 Gravity 服务端；本地绑定账号不能直接写入云端");
    if (!accountCollector) throw new Error("采集服务尚未就绪，请重启 Gravity");
    await wakeForCollection();
    return await accountCollector.refresh(id);
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "账号刷新失败" }; }
}

/**
 * 开发期 PoC 入口：用现有采集协调器跑一次指定账号/作品。
 * 仅主进程内部调用；packaged 版本拒绝，不新增 IPC 面。
 */
export async function startCollectionForTest(accountId: string, recordId: string) {
  if (app.isPackaged) throw new Error("采集测试入口只在开发环境可用");
  if (!testCollectionCoordinator) throw new Error("采集服务尚未就绪");
  if (!apiAuthenticated()) throw new Error("请先登录 Gravity 服务端");
  await testCollectionCoordinator.start(accountId, recordId, wakeForCollection);
  return testCollectionCoordinator.status();
}

export function testCollectionStatus() {
  return testCollectionCoordinator?.status() ?? null;
}

export function registerCollectionIpc() {
  const visual = new VisualBridge();
  const coordinator = new CollectionCoordinator(apiV1);
  testCollectionCoordinator = coordinator;
  const comments = new CommentCollector();
  useCommentReader(readEmbeddedComments);
  const accounts = new AccountCollector(apiV1, () => collectionBrowser() === "embedded" ? readEmbeddedStats : undefined);
  const loginStatus = new LoginStatusCollector();
  const hotSignals = new HotSignalCollector();
  setHotSignalReader((platform, expectedAccountId, accountName, query) => hotSignals.read(platform, expectedAccountId, accountName, query));
  const records = new PublishedNoteCollector(apiV1, () => collectionBrowser() === "embedded" ? readEmbeddedLink : undefined);
  referenceCollector = new ReferenceListCollector(apiV1, () => collectionBrowser() === "embedded" ? readEmbeddedFavorites : undefined);
  // 让 referenceAdapter 通过依赖注入拿到 collector(避免单例状态漂移)
  setReferenceCollectorForAdapters(referenceCollector);
  accountCollector = accounts;
  const embeddedPublisher = new ExtensionPublisher(apiV1, join(app.getPath("userData"), "assets"), assertPublishingAllowed);
  const embedded = new EmbeddedBrowserTasks(message => embeddedPublisher.receive(message), message => coordinator.receive(message));
  embeddedPublisher.connect(embedded.send);
  void embeddedPublisher.receive({ type: 'PUBLISH_CAPABILITIES', version: 8 });
  let externalSend: ((message: unknown) => void) | null = null;
  let embeddedCollection = false;
  let workRead: { id: string; controller: AbortController } | undefined;
  const collectionSend = (raw: unknown) => {
    const message = raw as { type: string; task: CollectionTask; taskId?: string; background?: boolean };
    if (message.type === 'START_TASK') embeddedCollection = collectionBrowser() === 'embedded';
    if (!embeddedCollection) {
      if (!externalSend) throw Error('请连接所选的外部浏览器插件');
      externalSend(raw);
      return;
    }
    if (message.type === 'START_TASK') {
      const task = message.task;
      const controller = new AbortController();
      workRead = { id: task.taskId, controller };
      void readEmbeddedWork(task, controller.signal, !!message.background).then(batch =>
        coordinator.receive({ type: 'DATA_BATCH', batch }), async error => {
          if (!controller.signal.aborted && !message.background && task.platform === 'zhihu' && task.url.includes('/p/') && String(error).includes('尚未显示该作品')) {
            workRead = undefined;
            embedded.send(raw);
          } else await coordinator.receive({ type: 'TASK_ERROR', taskId: task.taskId, error: error instanceof Error ? error.message : '读取失败' });
        }
      ).catch(error => coordinator.receive({ type: 'TASK_ERROR', taskId: task.taskId, error: error instanceof Error ? error.message : '采集结果校验失败' }))
        .finally(() => { if (workRead?.controller === controller) workRead = undefined; });
    } else if (message.type === 'CANCEL_TASK' && workRead && workRead.id === message.taskId) workRead.controller.abort();
    else embedded.send(raw);
  };
  coordinator.connect(collectionSend);
  const workspaceReady = () => !browserWorkspaceBusy() && !embedded.busy() && !embeddedPublisher.isBusy()
    && BrowserWindow.getAllWindows().some(win => !win.isDestroyed() && !win.getParentWindow() && win.isVisible() && !win.isMinimized());
  registerUpdateGuard("extension-publish", () => embeddedPublisher.isBusy() || embedded.busy());
  useExtensionExecutor({
    dispatch: (jobId, legacyQueued) => embeddedPublisher.dispatchQueued(jobId, legacyQueued),
    available: () => apiMode() && apiAuthenticated() && workspaceReady(),
  });
  const transport = {
    connect: (send: (message: unknown) => void) => {
      visual.connect(send);
      externalSend = send;
      coordinator.connect(collectionSend);
      comments.connect(send);
      accounts.connect(send);
      loginStatus.connect(send);
      hotSignals.connect(send);
      records.connect(send);
      // referenceCollector 在闭包构造前已赋值 + referenceCollector!.connect 非空断言:
      // TS 不跟踪模块顶层的赋值顺序,但 startup path 保证 referenceCollector 已注入
      referenceCollector!.connect(send);
    },
    disconnect: () => {
      visual.disconnect();
      externalSend = null;
      if (!embeddedCollection) coordinator.disconnect();
      coordinator.connect(collectionSend);
      comments.disconnect();
      accounts.disconnect();
      loginStatus.disconnect();
      hotSignals.disconnect();
      records.disconnect();
      referenceCollector!.disconnect();
    },
    receive: async (raw: unknown) => {
      if (visual.receive(raw)) return;
      const t = (raw as { type?: string })?.type ?? "";
      if (loginStatus.receive(raw)) return;
      if (t.startsWith("HOT_SIGNAL_")) { hotSignals.receive(raw); return; }
      if (t.startsWith("COMMENT_")) comments.receive(raw);
      else if (t.startsWith("REFERENCE_")) referenceCollector!.receive(raw);
      else if (t.startsWith("RECORD_")) records.receive(raw);
      else if (t.startsWith("ACCOUNT_")) accounts.receive(raw);
      else if (t.startsWith("PUBLISH_")) return;
      else if (!embeddedCollection) await coordinator.receive(raw);
    },
  };
  const bridge = ["win32", "darwin"].includes(process.platform) ? startCollectorBridge(transport, undefined, loadCollectorPairing()) : null;
  const deletionMonitor = startDeletionMonitor({
    api: apiV1,
    records,
    online: () => bridge?.status().online ?? false,
    authenticated: apiAuthenticated,
    onChecked: (record, suspected) => emitPublish({ type: "record-verification", recordId: record.id, taskId: record.taskId, suspected }),
  });
  const receiptSync = new ReceiptSync({
    ready: () => apiMode() && apiAuthenticated() && workspaceReady() && embeddedPublisher.canInspectInBackground(),
    context: () => apiV1.getContextKey(),
    list: async () => (await apiV1.listJobsByStatus(["platform_reviewing", "waiting_user_action"])).jobs,
    inspect: id => embeddedPublisher.inspect(id, true),
  });
  const receiptTimer = setInterval(() => void receiptSync.tick(), 30_000);
  let wakePromise: Promise<void> | null = null;
  wakeCollector = async () => {
    if (!bridge) throw new Error("当前系统暂不支持浏览器插件采集");
    if (bridge.status().online) return;
    if (!wakePromise) {
      wakePromise = ensureCollectorOnline({
        isOnline: () => bridge.status().online,
        openBrowsers: collectionBrowserWakers(),
      }).finally(() => { wakePromise = null; });
    }
    await wakePromise;
  };
  const allowed = (event: Electron.IpcMainInvokeEvent) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error("采集调用来源不合法");
  };
  // 本机通信状态独立于云端登录；检查、唤起插件均不请求云端服务。
  const localServiceStatus = () => {
    const status = bridge?.status();
    return {
      supported: Boolean(bridge),
      endpoint: bridge ? collectorPipeName() : null,
      listening: status?.listening ?? false,
      online: status?.online ?? false,
      error: status?.error ?? (bridge ? "" : "本地浏览器服务目前支持 Windows 和 macOS"),
    };
  };
  secureHandle("collection:local-service", (event) => { allowed(event); return localServiceStatus(); });
  secureHandle("collection:connect-local", async (event) => {
    allowed(event);
    if (!bridge) throw new Error("本地浏览器服务目前支持 Windows 和 macOS");
    await bridge.ready;
    if (bridge.status().error) throw new Error(bridge.status().error);
    await ensureExtensionReady();
    return localServiceStatus();
  });
  // 评审 §17 reference videos Phase 2:reference list IPC
  // desktop 端发 READ_REFERENCES 任务经现有 native messaging 通道到 extension,
  // 拿到 REFERENCE_RESULT 后写本地 assets(source="reference")
  secureHandle("references:list", async (event, input: { platform: Channel; accountId: string }) => {
    allowed(event);
    if (!apiAuthenticated()) throw new Error("请先登录 Gravity 服务端");
    if (!referenceCollector) throw new Error("采集服务尚未就绪,请重启 Gravity");
    if (!input || (input.platform !== "xiaohongshu" && input.platform !== "douyin")) throw new Error("参考收藏平台不合法");
    if (typeof input.accountId !== "string" || !input.accountId) throw new Error("请选择要读取收藏的账号");
    await wakeForCollection(); // 参考列表同样经插件读取,浏览器没开时要唤起(同上)
    return referenceCollector.list(input.platform, input.accountId);
  });
  secureHandle(
    "references:collect",
    async (event, input: { platform: Channel; accountId: string; noteIds: string[] }) => {
      allowed(event);
      if (!apiAuthenticated()) throw new Error("请先登录 Gravity 服务端");
      if (!input || (input.platform !== "xiaohongshu" && input.platform !== "douyin")) throw new Error("参考收藏平台不合法");
      if (typeof input.accountId !== "string" || !input.accountId) throw new Error("请选择要导入收藏的账号");
      if (!Array.isArray(input.noteIds) || input.noteIds.length > 100 || input.noteIds.some(id => typeof id !== "string" || !id)) throw new Error("请选择要导入的收藏作品");
      await wakeForCollection(); // 同上:这条也经适配器用插件读取
      return collectReferences(input.platform, input.accountId, input.noteIds);
    },
  );
  secureHandle("collection:published-note", async (event, input: PublishedNoteCaptureInput) => {
    allowed(event);
    if (!apiAuthenticated()) throw new Error("请先登录 Gravity 服务端");
    await wakeForCollection();
    return records.capture(input);
  });
  secureHandle("publish:control", event => { allowed(event); return {paused:publishingPaused()}; });
  secureHandle("publish:set-paused", async (event, paused:boolean) => {
    allowed(event); const state=setPublishingPaused(paused);
    const active=paused ? await embeddedPublisher.pauseActive() : {ok:true};
    return {...state, message:paused ? `已停止派发新的发布任务。${active.ok ? '已向正在执行的内置浏览器任务请求停止；已提交作品仍需核对。' : active.reason ?? '当前请求可能仍在执行，请核对平台结果。'} 浏览器已提交的操作无法撤回。` : '已恢复发布。到期且符合条件的排队任务将继续执行。'};
  });
  secureHandle("extension-publish:start", async (event, input: PublishJobInput) => { allowed(event); if (!apiMode()) throw new Error("发布需要登录 Gravity 服务端"); return embeddedPublisher.start(input); });
  secureHandle("extension-publish:inspect", async (event, id: string) => { allowed(event); if (!apiMode()) throw new Error("请连接服务端"); return embeddedPublisher.inspect(id); });
  secureHandle("extension-publish:resume", async (event, id: string, verificationResolved?:boolean) => { allowed(event); if (!apiMode()) throw new Error("请连接服务端"); return embeddedPublisher.resume(id, verificationResolved === true); });
  secureHandle("extension-publish:retry-submitted", async (event, id: string) => { allowed(event); if (!apiMode()) throw new Error("请连接服务端"); return embeddedPublisher.retrySubmitted(id); });
  secureHandle("extension-publish:confirm-deleted", async (event, id: string, executionId: string, retireTask: boolean) => { allowed(event); if (!apiAuthenticated()) throw new Error("请先登录服务端"); return (await apiV1.extensionPublish({action:"confirm_deleted",jobId:id,executionId,confirmed:true,retireTask})).job; });
  secureHandle("extension-publish:get", async (event, id: string) => { allowed(event); if (!apiMode()) throw new Error("请连接服务端"); return (await apiV1.extensionPublish({ action: "get", jobId: id })).job; });
  // 取消这一趟发布 —— 能不能取消由**插件**判断(它才知道走到哪一步了):提交不可逆,
  // 过了那一步只会有「不能取消」这一个答案,这里不替它猜(docs/41 §3.7)
  secureHandle("extension-publish:cancel", async (event, id: string) => { allowed(event); if (!apiMode()) throw new Error("请连接服务端"); return embeddedPublisher.cancel(id); });
  // Publish readiness reflects Gravity's window. Collection transport reports its own online state.
  secureHandle('collection:set-browser', (event, source: unknown) => {
    allowed(event);
    if (source !== 'embedded' && source !== 'extension') throw Error('采集浏览器无效');
    setSetting('collection_browser', source);
  });
  secureHandle("collection:status", (event) => { allowed(event); return { ...coordinator.status(), ...(bridge?.status() ?? { online: false, pairCode: "", persistent: false, error: "当前宿主支持 Windows 和 macOS" }), apiMode: apiMode(), authenticated: apiAuthenticated(), publishReady: workspaceReady(), embeddedPublishChannels: CHANNELS, collectionBrowser: collectionBrowser(), embeddedChannels: collectionBrowser() === 'embedded' ? CHANNELS : [], ...accounts.status(), ...hotSignals.status(), ...(referenceCollector?.status() ?? {}) }; });
  // 手动触发一轮已发布作品核实（测试/用户主动检查）；自动核实仍由 deletionMonitor 定时跑。
  secureHandle("publish:verify-records", async (event) => {
    allowed(event);
    const canVerify = records.canVerify();
    const online = bridge?.status().online ?? false;
    await deletionMonitor.checkNow();
    return { canVerify, online };
  });
  // 用户主动撤销长期配对。轮换后旧插件必须重新填写新码；不轮换只在界面上隐藏
  // 等于假装忘记了，插件下次仍会自动连回来。
  secureHandle("collection:forget-pairing", (event) => {
    allowed(event);
    if (!bridge) throw new Error("采集通信尚未就绪，请重启 Gravity");
    const next = forgetCollectorPairing();
    return bridge.rotatePairing(next.code, next.persistent);
  });
  const schedule = new CollectionSchedule({
    context: () => {
      const profileId = getActiveProfileId();
      return apiAuthenticated() && profileId ? {
        key: `collection-schedule:${JSON.stringify([apiBaseUrl(), profileId])}`,
        generation: apiV1.getContextKey(),
      } : null;
    },
    read: getSetting, write: setSetting, now: Date.now,
    status: () => coordinator.status(),
    start: (accountId, recordId) => coordinator.start(accountId, recordId, wakeForCollection, true),
    cancel: () => coordinator.cancel(),
    ready: () => {
      if (!BrowserWindow.getAllWindows().some(win => !win.isDestroyed() && !win.getParentWindow() && (collectionBrowser() === 'embedded' || win.isVisible() && !win.isMinimized()))) return '等待 Gravity 窗口恢复后采集';
      if (embeddedPublisher.isBusy() || embedded.busy() || browserWorkspaceBusy()) return '等待浏览器中的当前任务完成';
      return null;
    },
    candidates: async () => {
      const [{ profile }, { accounts }, { overview }] = await Promise.all([
        apiV1.getActiveProfile(), apiV1.listMediaAccounts(), apiV1.listPublishOverview(),
      ]);
      if (!profile || profile.id !== getActiveProfileId()) throw Error('当前档案已变化');
      const replaced = new Set(overview.map(item => item.record.replacesRecordId).filter(Boolean));
      return overview.filter(({ record }) => record.profileId === profile.id && !record.deletedAt && !replaced.has(record.id)).map(({ record, task }) => {
        const account = accounts.find(a => a.id === record.accountId && a.profileId === profile.id && a.channel === record.channel);
        const parser = idParserFor(record.channel);
        const blocked = !account ? '请先为作品绑定所属账号' : !parser ? '该渠道暂不支持自动采集' : !parser.account(account.profileUrl || '') ? '请完善账号主页链接' : !parser.content(record.url) ? '作品链接无法识别，请检查链接' : undefined;
        return { id: record.id, accountId: account?.id || '', channel: record.channel, accountName: account?.displayName, title: record.title || task?.topic || '未命名作品',
          fingerprint: JSON.stringify([record.url, account?.id, account?.profileUrl]), blocked };
      });
    },
  });
  const scheduleTimer = setInterval(() => { void schedule.tick(); }, 15_000);
  scheduleTimer.unref();
  secureHandle('collection:schedule-state', event => { allowed(event); return schedule.state(); });
  secureHandle('collection:schedule-configure', (event, input) => { allowed(event); return schedule.configure(input); });
  secureHandle("collection:start", async (event, accountId: unknown, recordId: unknown) => {
    allowed(event);
    if (!apiAuthenticated()) throw new Error("采集需要配置并登录 Gravity 服务端，不使用本地回退数据库");
    if (typeof accountId !== "string" || typeof recordId !== "string") throw new Error("采集参数不合法");
    // 唤起交给 coordinator 在**数据校验之后**触发:档案 / 账号 / 作品链接不对的请求,
    // 不该先弹一个浏览器标签出来再报错(2026-09-21 review follow-up)
    await coordinator.start(accountId, recordId, wakeForCollection);
  });
  secureHandle("collection:cancel", (event) => { allowed(event); coordinator.cancel(); });
  secureHandle('collection:retry', async (event) => { allowed(event); await coordinator.retry(); });
  secureHandle("collection:login-status", (event, channel: unknown) => {
    allowed(event);
    if (typeof channel !== "string" || !(CHANNELS as string[]).includes(channel)) throw new Error("渠道参数不合法");
    if (collectionBrowser() === 'embedded') return { known: false, loggedIn: false, message: '任务启动时在内置浏览器核对所选账号' };
    return loginStatus.query(channel as Channel, { fresh: true });
  });
  // ── 通信宿主(Windows)的安装状态与一键注册 ──
  //
  // **不并进 `collection:status`**:那个是 1.5 秒一轮的轮询,而这里每次要起两三次
  // `reg.exe` + 读浏览器的档案配置(可以是几 MB 的 JSON)。挂进去等于让面板一直在跑子进程。
  const hostCtx = () => nativeHostContext({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() });
  secureHandle("collection:host-status", (event) => { allowed(event); return nativeHostStatus(hostCtx()); });
  secureHandle("collection:host-register", (event, options: unknown) => {
    allowed(event);
    const input = (options ?? {}) as { ids?: unknown; force?: unknown };
    const ids = Array.isArray(input.ids) ? input.ids.filter((id): id is string => typeof id === "string") : [];
    return registerNativeHost({ ids, force: input.force === true }, hostCtx());
  });
  secureHandle("collection:host-unregister", (event) => { allowed(event); return unregisterNativeHost(hostCtx()); });
  secureHandle("collection:profile-url", async (event, accountId: unknown, url: unknown) => {
    allowed(event);
    if (!apiAuthenticated()) throw new Error("请先配置并登录 Gravity 服务端");
    if (typeof accountId !== "string" || typeof url !== "string" || url.length > 2048) throw new Error("账号主页参数不合法");
    // 渠道从**账号**取,不写死小红书 —— 写死的后果是抖音/B站账号永远存不进主页链接,
    // 而「没有主页链接」又会让采集在 coordinator 那步报另一个错,查起来要跨两个模块
    const { accounts } = await apiV1.listMediaAccounts();
    const account = accounts.find((a) => a.id === accountId);
    const parsers = account ? idParserFor(account.channel) : undefined;
    if (!account || !parsers) throw new Error("该账号的渠道不支持浏览器采集,无法保存主页链接");
    if (!parsers.account(url)) throw new Error(`请填写标准的${CHANNEL_LABELS[account.channel] ?? account.channel}个人主页链接`);
    // 只存「协议 + 域名 + 路径」,丢掉 query 与 fragment:平台链接常带一堆跟踪参数
    // (xhs 的 xsec_token、抖音弹窗形态的 modal_id),存进去既没用又会让人误以为这是作品页
    const clean = new URL(url);
    clean.search = "";
    clean.hash = "";
    const profileUrl = clean.toString();
    await apiV1.updateMediaAccount(accountId, { profileUrl });
    // 返回**实际存下来的那个值**,而不是让调用方自己再算一遍 —— 归一化只有一处权威,
    // 面板的乐观更新直接用这个,不会出现「界面显示的和库里存的不一样」
    return profileUrl;
  });
  app.once("before-quit", () => { clearInterval(receiptTimer); clearInterval(scheduleTimer); schedule.stop(); deletionMonitor.stop(); wakeCollector = null; setHotSignalReader(null); bridge?.close(); });
}

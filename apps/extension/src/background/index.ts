import { readCommentsTab } from './readComments';
import type { CommentReadTask } from '../../../../packages/core/src/collection/comments/comment-collection';
import { registerPublishHttpObserver } from "./publish-http";
import { readNoteTab } from "./readNote";
import { readVisualNote } from './visualNote';
import { COLLECTION_VERSION, type CollectionReceipt, type CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";
import { readVisualAccount } from './visualAccount';
import { VisualClient } from './visualClient';
import type { AccountReadTask } from "../../../../packages/core/src/collection/accounts/account-collection";
import { readReferenceTab } from "./readReference";
import type { ReferenceListTask } from "../../../../packages/core/src/media/reference/reference-list";
import { CollectionRunner } from "./taskRunner";
import { pickPublishVersion } from "./capabilities";
import { BrowserPublisher } from "./publishing";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import { bilibiliIdentityForSender, isBilibiliUploadSender } from "./bilibili-identity";
import { registerDouyinIdentityObserver } from "./douyin-identity";
import { readLoginStatus } from "./loginStatus";
import { CHANNELS, type Channel } from "../../../../packages/core/src/types";

import { findPublishedNote, verifyPublishedNote } from "./published-note";
import type { PublishedNoteTask } from "../../../../packages/core/src/publishing/schedule/published-note";

import { PersistentConnection, RECONNECT_ALARM } from "./connection";
import { readHotSignalTab } from "./readHotSignal";
import type { HotSignalTask } from "../../../../packages/core/src/research/topics/hot-signal";
registerDouyinIdentityObserver();
registerPublishHttpObserver();
const accountReads = new Map<string, AbortController>();
const hotSignalReads = new Map<string, AbortController>();
let visualCapable = false;
const connection = new PersistentConnection(receive, () => {
  visualCapable = false;
  visual.disconnect();
  publisher.disconnect(); runner.disconnect();
  for (const controller of accountReads.values()) controller.abort();
  accountReads.clear();
  for (const controller of hotSignalReads.values()) controller.abort();
  hotSignalReads.clear();
});
const visual = new VisualClient(message => {
  if (!connection.port || !connection.online) throw Error('Gravity 未连接');
  if (!visualCapable) throw Error('请更新 Gravity App 后使用视觉插件');
  connection.port.postMessage(message);
});
const publisher = new BrowserPublisher(message => { if (!connection.port || !connection.online) throw new Error("Gravity 未连接"); connection.port.postMessage(message); }, (request, signal) => visual.decide(request, signal));
const runner = new CollectionRunner((task, options) => task.platform === 'zhihu'
  ? readVisualNote(task, (request, signal) => visual.decide(request, signal), options)
  : readNoteTab(task, options), (message) => {
  if (!connection.port || !connection.online) throw new Error("Gravity 未连接；自动连接恢复后可重传内存批次");
  connection.port.postMessage(message);
});

function receive(raw: unknown, current: ExtensionPort) {
  if (connection.online && visual.receive(raw)) return;
  const m = raw as { type: string; protocolVersion?: string; task?: CollectionTask; taskId?: string; receipt?: CollectionReceipt };
  if (connection.online && m.type === 'COMMENT_READ') {
    const task=(raw as {task:CommentReadTask}).task;
    void readCommentsTab(task).then(result=>{if(connection.port===current&&connection.online)current.postMessage({type:'COMMENT_RESULT',taskId:task.taskId,result});},error=>{if(connection.port===current&&connection.online)current.postMessage({type:'COMMENT_RESULT',taskId:task?.taskId,error:error instanceof Error?error.message:'评论读取失败'});});
    return;
  }
  if (connection.online && m.type === "RECORD_READ") {
    const task = (raw as { task: PublishedNoteTask }).task;
    void findPublishedNote(task).then(result => { if (connection.port === current && connection.online) current.postMessage({ type: "RECORD_RESULT", requestId: task.requestId, result }); }, error => { if (connection.port === current && connection.online) current.postMessage({ type: "RECORD_RESULT", requestId: task?.requestId, error: error instanceof Error ? error.message : "作品读取失败" }); });
    return;
  }
  if (connection.online && m.type === "RECORD_VERIFY") {
    const task = (raw as { task: PublishedNoteTask }).task;
    void verifyPublishedNote(task).then(result => {
      if (connection.port === current && connection.online) current.postMessage({ type: "RECORD_VERIFY_RESULT", requestId: task.requestId, ...result });
    }, error => {
      if (connection.port === current && connection.online) current.postMessage({ type: "RECORD_VERIFY_RESULT", requestId: task?.requestId, status: "unknown", detail: error instanceof Error ? error.message : "作品核实失败" });
    });
    return;
  }
  if (connection.online && m.type === "ACCOUNT_READ") {
    const task = (raw as { task: AccountReadTask }).task;
    for (const controller of accountReads.values()) controller.abort();
    accountReads.clear();
    const controller = new AbortController();
    accountReads.set(task.taskId, controller);
    void readVisualAccount(task, (request, signal) => visual.decide(request, signal), {signal:controller.signal, progress:(state,message)=>{
      if (!controller.signal.aborted && connection.port === current && connection.online) current.postMessage({type:'ACCOUNT_PROGRESS',taskId:task.taskId,state,message});
    }}).then(result => { if (!controller.signal.aborted && connection.port === current && connection.online) current.postMessage({ type: "ACCOUNT_RESULT", taskId: task.taskId, result }); }, error => { if (!controller.signal.aborted && connection.port === current && connection.online) current.postMessage({ type: "ACCOUNT_RESULT", taskId: task?.taskId, error: error instanceof Error ? error.message : "账号读取失败" }); }).finally(()=>{if(accountReads.get(task.taskId)===controller)accountReads.delete(task.taskId);});
    return;
  }
  if (m.type === 'ACCOUNT_CANCEL' && m.taskId) { accountReads.get(m.taskId)?.abort(); return; }
  if (connection.online && m.type === "HOT_SIGNAL_READ") {
    const task = (raw as { task: HotSignalTask }).task;
    for (const controller of hotSignalReads.values()) controller.abort();
    hotSignalReads.clear();
    const controller = new AbortController();
    hotSignalReads.set(task.requestId, controller);
    void readHotSignalTab(task, { signal: controller.signal, progress: (state, message) => {
      if (!controller.signal.aborted && connection.port === current && connection.online) current.postMessage({ type: "HOT_SIGNAL_PROGRESS", requestId: task.requestId, state, message });
    } }).then(result => {
      if (!controller.signal.aborted && connection.port === current && connection.online) current.postMessage({ type: "HOT_SIGNAL_RESULT", requestId: task.requestId, result });
    }, error => {
      if (!controller.signal.aborted && connection.port === current && connection.online) current.postMessage({ type: "HOT_SIGNAL_RESULT", requestId: task?.requestId, error: error instanceof Error ? error.message : "热点读取失败" });
    }).finally(() => { if (hotSignalReads.get(task.requestId) === controller) hotSignalReads.delete(task.requestId); });
    return;
  }
  if (m.type === "HOT_SIGNAL_CANCEL" && typeof (raw as { requestId?: unknown }).requestId === "string") { hotSignalReads.get((raw as { requestId: string }).requestId)?.abort(); return; }
  // 账号收藏：真实读取小红书/抖音收藏页，返回 reference-list-v2。
  if (connection.online && m.type === "READ_REFERENCES") {
    const task = (raw as { task: ReferenceListTask }).task;
    void readReferenceTab(task).then(result => { if (connection.port === current && connection.online) current.postMessage({ type: "REFERENCE_RESULT", taskId: task.taskId, result }); }, error => { if (connection.port === current && connection.online) current.postMessage({ type: "REFERENCE_RESULT", taskId: task?.taskId, error: error instanceof Error ? error.message : "参考列表读取失败" }); });
    return;
  }
  if (connection.online && m.type === "LOGIN_STATUS") {
    const requestId = (raw as { requestId?: unknown }).requestId;
    const channel = (raw as { channel?: unknown }).channel;
    if (typeof requestId === "string" && typeof channel === "string" && (CHANNELS as string[]).includes(channel)) {
      void readLoginStatus(channel as Channel, chrome.cookies).then(result => {
        if (connection.port === current && connection.online) current.postMessage({ type: "LOGIN_STATUS_RESULT", requestId, channel, ...result });
      });
    }
    return;
  }
  if (connection.online && m.type === "PUBLISH_START") { void publisher.run((raw as { command: PublishCommand }).command); return; }
  // 取消这一趟发布:**只能取消还没点过发布的那一趟**,拒了也要把原因说回去
  // (「已经点过发布了,不能取消」与「没在跑」是两件事,用户该做的事不一样)
  if (connection.online && m.type === "PUBLISH_CANCEL") {
    const executionId = (raw as { executionId?: unknown }).executionId;
    const result = typeof executionId === "string" ? publisher.cancel(executionId) : { ok: false, reason: "取消请求缺少执行标识" };
    if (connection.port === current && connection.online) current.postMessage({ type: "PUBLISH_CANCEL_RESULT", executionId, ...result });
    return;
  }
  if (connection.online && m.type === "PUBLISH_REPLY") { publisher.reply(raw as { id: string; result?: unknown; error?: string }); return; }
  if (m.type === "READY" && m.protocolVersion === COLLECTION_VERSION) {
    visualCapable = !!(raw as { capabilities?: string[] }).capabilities?.includes('visual-browser-v1');
    if ((raw as {capabilities?:string[]}).capabilities?.includes("comments-v1")) current.postMessage({type:"COMMENT_CAPABILITIES",version:1});
    if ((raw as { capabilities?: string[] }).capabilities?.includes("record-v1")) current.postMessage({ type: "RECORD_CAPABILITIES", version: 1 });
    if ((raw as { capabilities?: string[] }).capabilities?.includes("record-verify-v1")) current.postMessage({ type: "RECORD_VERIFY_CAPABILITIES", version: 1 });
    if ((raw as { capabilities?: string[] }).capabilities?.includes("account-v2")) current.postMessage({ type: "ACCOUNT_CAPABILITIES", version: 2 });
    if ((raw as { capabilities?: string[] }).capabilities?.includes("account-v1")) current.postMessage({ type: "ACCOUNT_CAPABILITIES", version: 1 });
    if ((raw as { capabilities?: string[] }).capabilities?.includes("hot-signal-v1")) current.postMessage({ type: "HOT_SIGNAL_CAPABILITIES", version: 1 });
    if ((raw as { capabilities?: string[] }).capabilities?.includes("hot-signal-search-v1")) current.postMessage({ type: "HOT_SIGNAL_SEARCH_CAPABILITIES", version: 1 });
    {
      const caps = (raw as { capabilities?: string[] }).capabilities;
      const version = pickPublishVersion(caps);
      // 0 = 双方没有共同版本,什么都不发 —— 桌面会因此认为「没有能发图的插件」,
      // 比协商上一个不存在的版本要安全。
      if (version > 0) current.postMessage({ type: "PUBLISH_CAPABILITIES", version });
    }
    // reference-list-v2 才支持真实的小红书 + 抖音收藏读取；旧版 mock 已移除。
    if ((raw as { capabilities?: string[] }).capabilities?.includes("reference-list-v2")) {
      current.postMessage({ type: "REFERENCE_CAPABILITIES", version: 2, platforms: ["xiaohongshu", "douyin"] });
    }
  }
  else if (connection.online && m.type === "START_TASK" && m.task?.protocolVersion === COLLECTION_VERSION) void runner.start(m.task).catch(() => { connection.message = "任务通信失败，请重新连接"; });
  else if (connection.online && m.type === "BATCH_ACK" && m.receipt) runner.acknowledge(m.receipt);
  else if (connection.online && m.type === "CANCEL_TASK" && m.taskId) runner.cancel(m.taskId);
  else if (m.type === "BATCH_RETRY") runner.message = "提交未确认，请点击重传；若切换了 Gravity 档案，请取消后重新采集";
  else if (m.type === "ERROR") connection.message = "Gravity 拒绝了连接或消息，请核对配对码与任务";
}

chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === RECONNECT_ALARM) void connection.reconnect().catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { void connection.reconnect().catch(() => {}); });
void connection.reconnect().catch(() => {});

chrome.runtime.onMessage.addListener((raw, sender, reply) => {
  if (raw && typeof raw === "object" && (raw as { type?: string }).type === "BILIBILI_PUBLISH_IDENTITY") {
    if (!isBilibiliUploadSender(sender, chrome.runtime.id)) return;
    void bilibiliIdentityForSender(sender, chrome.runtime.id, chrome.cookies).then(
      identity => reply(identity),
      () => reply({ error: "无法读取当前 B 站浏览器会话，请检查插件的 Cookie 权限" }),
    );
    return true;
  }
  // 网页内容脚本不能配对或触发重传；仅本扩展弹窗入口可操作。
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html") || !raw || typeof raw !== "object") return;
  const m = raw as { type?: string; pairCode?: string };
  void (async () => {
    try {
      await connection.ready;
      if (m.type === "CONNECT") await connection.connect(m.pairCode ?? "");
      else if (m.type === "FORGET") await connection.forget();
      else if (m.type === "RETRY") runner.retry();
      else if (m.type === "RECONNECT") await connection.reconnect();
      reply({ online: connection.online, remembered: connection.remembered, connectionMessage: connection.message, taskMessage: runner.message });
    } catch (error) { reply({ error: error instanceof Error ? error.message : "操作失败" }); }
  })();
  return true;
});

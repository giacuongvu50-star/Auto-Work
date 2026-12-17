import {
  validateReferenceListResult,
  validateReferenceListTask,
  type ReferenceListResult,
  type ReferenceListTask,
} from "../../../../packages/core/src/media/reference/reference-list";
import { readDouyinSelfIdentity } from "./douyin-self-identity";
import type { ReferencePageResult } from "../platforms/reference-list";

/**
 * 账号收藏读取（reference-list-v2）。
 *
 * 小红书走本人的「我的收藏」页，抖音走 `/user/self?showTab=favorite_collection`。
 * 只读页面可见卡片；登录/验证/账号不一致时保留页面让用户处理，不自动绕过。
 * 旧版 `reference-list-v1` 的 mock 返回已删除——没有读到真实收藏就报错或返回空列表。
 */
export function referenceFavoritesUrl(platform: ReferenceListTask["platform"], expectedAccountId: string): string {
  if (platform === "xiaohongshu") {
    return `https://www.xiaohongshu.com/user/profile/${encodeURIComponent(expectedAccountId)}?tab=fav&subTab=note`;
  }
  return "https://www.douyin.com/user/self?from_tab_name=main&showTab=favorite_collection";
}

class ReferenceReadError extends Error {
  constructor(message: string, public readonly keepOpen = false) {
    super(message);
  }
}

function urlMatches(task: ReferenceListTask, raw: string): boolean {
  try {
    const url = new URL(raw);
    if (task.platform === "xiaohongshu") {
      return url.hostname === "www.xiaohongshu.com"
        && url.pathname.replace(/\/$/, "") === `/user/profile/${task.expectedAccountId}`
        && url.searchParams.get("tab") === "fav";
    }
    return url.hostname === "www.douyin.com"
      && (url.pathname === "/user/self" || url.pathname.replace(/\/$/, "") === `/user/${task.expectedAccountId}`)
      && url.searchParams.get("showTab") === "favorite_collection";
  } catch {
    return false;
  }
}

async function findReferenceTab(task: ReferenceListTask): Promise<number | undefined> {
  const patterns = task.platform === "xiaohongshu"
    ? ["https://www.xiaohongshu.com/*"]
    : ["https://www.douyin.com/*"];
  const tabs = await chrome.tabs.query({ url: patterns }).catch(() => []);
  return tabs.find(tab => tab.id !== undefined && urlMatches(task, tab.url ?? ""))?.id;
}

async function waitForReady(tabId: number, timeout = 25_000): Promise<void> {
  const deadline = Date.now() + timeout;
  for (;;) {
    let tab: { status?: string } | undefined;
    try { tab = await chrome.tabs.get(tabId); }
    catch (error) {
      if (/No tab with id|tab was closed/i.test(error instanceof Error ? error.message : "")) throw new ReferenceReadError("收藏页标签页已关闭", false);
      throw error;
    }
    if (tab?.status === "complete") return;
    if (Date.now() >= deadline) throw new ReferenceReadError("收藏页加载超时，请检查浏览器登录后重试", true);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

async function readPage(tabId: number, task: ReferenceListTask): Promise<ReferencePageResult> {
  let lastError = "页面内容脚本尚未就绪";
  let reloaded = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        chrome.tabs.sendMessage(tabId, { type: "READ_REFERENCE_LIST", task }) as Promise<{ result?: ReferencePageResult; error?: string; keepOpen?: boolean }>,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("收藏页读取超时")), 30_000); }),
      ]);
      if (response?.result) return response.result;
      if (response?.error) throw new ReferenceReadError(response.error, response.keepOpen === true);
      lastError = "页面没有返回收藏结果";
    } catch (error) {
      if (error instanceof ReferenceReadError) throw error;
      lastError = error instanceof Error ? error.message : lastError;
      // 只有内容脚本尚未注入/通道断开才重试；页面结构错误直接上报。
      if (!/Receiving end|Could not establish|连接|content script|页面响应超时|收藏页读取超时|message port/i.test(lastError)) throw error;
      // 复用的旧标签页可能是在扩展重载前打开的，旧 content script 已失效；刷新一次以注入新脚本。
      if (!reloaded && /Receiving end|Could not establish/i.test(lastError)) {
        reloaded = true;
        await chrome.tabs.reload(tabId).catch(() => {});
        await waitForReady(tabId).catch(() => {});
      }
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new ReferenceReadError(`无法连接收藏页内容脚本：${lastError}`, false);
}

export async function readReferenceTab(taskInput: ReferenceListTask): Promise<ReferenceListResult> {
  const task = validateReferenceListTask(taskInput);
  const target = referenceFavoritesUrl(task.platform, task.expectedAccountId);
  let tabId = await findReferenceTab(task);
  let created = false;
  let keepOpen = false;
  if (tabId === undefined) {
    const tab = await chrome.tabs.create({ url: target, active: false });
    if (tab.id === undefined) throw new ReferenceReadError("未能打开收藏页", false);
    tabId = tab.id;
    created = true;
  }
  try {
    await waitForReady(tabId);
    const page = await readPage(tabId, task);
    let loggedAccountId = page.loggedAccountId;
    if (!loggedAccountId && task.platform === "douyin") {
      loggedAccountId = await readDouyinSelfIdentity(20_000);
    }
    if (!loggedAccountId) {
      keepOpen = true;
      throw new ReferenceReadError("无法确认当前登录的账号，请打开收藏页完成登录后重试", true);
    }
    if (loggedAccountId !== task.expectedAccountId) {
      keepOpen = true;
      throw new ReferenceReadError("插件浏览器登录的账号与 Gravity 所选账号不一致", true);
    }
    return validateReferenceListResult({
      protocolVersion: "reference-list-v2",
      taskId: task.taskId,
      platform: task.platform,
      sourceAccountId: task.expectedAccountId,
      loggedAccountId,
      items: page.items,
      nextCursor: null,
      sourcePage: page.sourcePage,
      adapterVersion: page.adapterVersion,
      capturedAt: page.capturedAt,
      loginState: "logged-in",
    }, task);
  } catch (error) {
    keepOpen = keepOpen || (error instanceof ReferenceReadError && error.keepOpen);
    if (keepOpen) await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    const message = error instanceof Error ? error.message : "收藏读取失败";
    throw new ReferenceReadError(
      keepOpen && !/完成后|登录后|处理/.test(message) ? `${message}；收藏页已保留，请完成登录或核对账号后重试` : message,
      keepOpen,
    );
  } finally {
    if (created && !keepOpen) await chrome.tabs.remove(tabId).catch(() => {});
  }
}

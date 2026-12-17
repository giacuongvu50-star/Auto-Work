import {
  hotSearchUrl,
  validateHotSignalResult,
  validateHotSignalTask,
  type HotSignalResult,
  type HotSignalTask,
} from "../../../../packages/core/src/research/topics/hot-signal";
import { closeCreatorWorkspace, creatorUrl, openCreatorWorkspace, type CreatorPurpose } from "./creatorTab";
import { checkReadCancelled } from "./xhs-login-recovery";
import type { CollectionReadOptions } from "./collection-read-options";

/**
 * 插件读取登录态创作中心热点页。
 *
 * 两步：
 * 1. 打开已知的创作中心首页，由内容脚本找「热点/灵感/热榜」入口；
 * 2. 导航到入口后读取页面，返回结构化快照。
 *
 * 不认识的页面结构、登录墙、验证码、跨域未授权页面都会抛可读错误；
 * 桌面端据此回退公开榜，绝不返回空列表冒充成功。
 */
export async function readHotSignalTab(task: HotSignalTask, options: CollectionReadOptions = {}): Promise<HotSignalResult> {
  validateHotSignalTask(task);
  if (task.query) return readHotSearchTab(task, options);
  checkReadCancelled(options);
  options.progress?.("collecting", "正在打开创作中心热点页…");
  // 已知热点页的渠道直接打开热点页；未知的（如抖音）仍从创作中心首页找入口。
  const purpose: CreatorPurpose = creatorUrl(task.platform, "hot") ? "hot" : "home";
  const tab = await openCreatorWorkspace(task.platform, purpose, { active: true });
  let keepOpen = false;
  try {
    let entry = await sendWithRetry(tab.id, { type: "HOT_SIGNAL_ENTRY", platform: task.platform }, options);
    // 抖音热点宝会先跳授权再跳分析页；页面切换期间内容脚本可能只回一个空对象。
    // 空结果不代表「没有入口」，给页面几次加载机会再下结论。
    for (let attempt = 0; attempt < 20 && !entry?.error && !entry?.url && !entry?.clicked && !entry?.ready; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      checkReadCancelled(options);
      entry = await sendWithRetry(tab.id, { type: "HOT_SIGNAL_ENTRY", platform: task.platform }, options, 2);
    }
    checkReadCancelled(options);
    if (entry?.error) throw new Error(entry.error);
    if (entry?.url) {
      const target = new URL(entry.url);
      if (!allowedHotOrigin(target, task.platform)) throw new Error(`热点入口跳到了未授权域名 ${target.hostname}，已停止读取`);
      options.progress?.("collecting", "正在打开热点页…");
      await chrome.tabs.update(tab.id, { url: target.href, active: true });
      await waitForTabUrl(tab.id, target.href, 20_000, options);
    } else if (entry?.clicked) {
      options.progress?.("collecting", "正在等待热点页加载…");
      await waitForUrlChange(tab.id, 8_000, options);
    } else if (!entry?.ready) {
      throw new Error("没有在创作中心找到热点/灵感入口，请手动打开热点页后重试");
    }

    options.progress?.("collecting", "正在读取热点与相关作品…");
    let raw: Awaited<ReturnType<typeof sendWithRetry>> | undefined;
    let lastError = "";
    // 抖音热榜是前端渲染：入口页先 ready，但「话题榜」区块可能还没渲染完。
    // 解析类错误（没有找到/条目不足）给页面几次重试机会；登录/权限错误立即抛出。
    for (let attempt = 0; attempt < 80; attempt++) {
      raw = await sendWithRetry(tab.id, { type: "READ_HOT_SIGNAL", task }, options, 2);
      checkReadCancelled(options);
      if (!raw?.error) break;
      lastError = raw.error;
      if (!/没有找到|足够|未读取到|页面结构|未就绪|当前页面不是/.test(raw.error)) throw new Error(raw.error);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    if (raw?.error) throw new Error(lastError || raw.error);
    return validateHotSignalResult(raw?.result, task);
  } catch (error) {
    const message = error instanceof Error ? error.message : "热点读取失败";
    if (/登录|验证|账号|权限/.test(message)) {
      keepOpen = true;
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      options.progress?.("waiting_login", message);
      throw new Error(`${message}；页面已保留，请完成登录或验证后重试`);
    }
    throw error;
  } finally {
    if (!keepOpen) await closeCreatorWorkspace(tab);
  }
}

async function readHotSearchTab(task: HotSignalTask, options: CollectionReadOptions): Promise<HotSignalResult> {
  if (!task.query) throw new Error("缺少热点搜索词");
  options.progress?.("collecting", "正在打开平台搜索结果…");
  const tab = await chrome.tabs.create({ url: hotSearchUrl(task.platform, task.query), active: true });
  if (tab.id === undefined) throw new Error("未能打开平台搜索页");
  let keepOpen = false;
  try {
    await waitForSearchTab(tab.id, 20_000, options);
    let raw: Awaited<ReturnType<typeof sendWithRetry>> | undefined;
    let lastError = "";
    for (let attempt = 0; attempt < 30; attempt++) {
      raw = await sendWithRetry(tab.id, { type: "READ_HOT_SIGNAL", task }, options, 2);
      checkReadCancelled(options);
      if (!raw?.error) break;
      lastError = raw.error;
      if (!/没有读到|未读取到|页面结构|未就绪|当前页面不是|搜索结果/.test(raw.error)) throw new Error(raw.error);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    if (raw?.error) throw new Error(lastError || raw.error);
    return validateHotSignalResult(raw?.result, task);
  } catch (error) {
    const message = error instanceof Error ? error.message : "热点搜索失败";
    if (/登录|验证|账号|权限/.test(message)) {
      keepOpen = true;
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      options.progress?.("waiting_login", message);
      throw new Error(`${message}；搜索页已保留，请完成登录或验证后重试`);
    }
    throw error;
  } finally {
    if (!keepOpen) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function waitForSearchTab(tabId: number, timeout: number, options: CollectionReadOptions): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    checkReadCancelled(options);
    const tab = await chrome.tabs.get(tabId).catch(error => {
      throw new Error(/No tab with id|tab was closed/i.test(error instanceof Error ? error.message : "") ? "搜索页标签页已关闭" : error);
    });
    if (tab.status === "complete") return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("平台搜索页加载超时");
}

function allowedHotOrigin(url: URL, platform: HotSignalTask["platform"]): boolean {
  if (url.protocol !== "https:" || url.username || url.password) return false;
  return platform === "xiaohongshu"
    ? ["creator.xiaohongshu.com", "www.xiaohongshu.com", "xiaohongshu.com"].includes(url.hostname)
    : ["creator.douyin.com", "www.douyin.com", "douyin.com", "douhot.douyin.com"].includes(url.hostname);
}

async function sendWithRetry(
  tabId: number,
  message: unknown,
  options: CollectionReadOptions,
  attempts = 40,
): Promise<{ ready?: boolean; url?: string; clicked?: boolean; result?: unknown; error?: string }> {
  let lastError = "页面内容脚本尚未就绪";
  for (let attempt = 0; attempt < attempts; attempt++) {
    checkReadCancelled(options);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        chrome.tabs.sendMessage(tabId, message) as Promise<{ ready?: boolean; url?: string; clicked?: boolean; result?: unknown; error?: string }>,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("页面响应超时")), 1_500);
        }),
      ]);
      checkReadCancelled(options);
      return result ?? {};
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`无法连接创作中心页面内容脚本：${lastError}`);
}

async function waitForTabUrl(tabId: number, target: string, timeout: number, options: CollectionReadOptions): Promise<void> {
  const wanted = new URL(target);
  const deadline = Date.now() + timeout;
  for (;;) {
    checkReadCancelled(options);
    const tab = await chrome.tabs.get(tabId).catch(error => {
      throw new Error(/No tab with id|tab was closed/i.test(error instanceof Error ? error.message : "") ? "热点页标签页已关闭" : error);
    });
    let current: URL | null = null;
    try {
      current = tab.url ? new URL(tab.url) : null;
    } catch {
      current = null;
    }
    if (current && current.origin === wanted.origin && current.pathname.replace(/\/$/, "") === wanted.pathname.replace(/\/$/, "") && current.hash === wanted.hash) return;
    if (Date.now() >= deadline) throw new Error(`热点页没有打开 ${wanted.host}${wanted.pathname}，请手动打开后重试`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

async function waitForUrlChange(tabId: number, timeout: number, options: CollectionReadOptions): Promise<void> {
  const initial = await chrome.tabs.get(tabId).then(tab => tab.url ?? "").catch(() => "");
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    checkReadCancelled(options);
    const current = await chrome.tabs.get(tabId).then(tab => tab.url ?? "").catch(() => "");
    if (current && current !== initial) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  // 入口可能只是打开同页弹层；不把「地址没变」当失败，交给读取阶段判断页面内容。
}

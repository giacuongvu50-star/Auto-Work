/**
 * 登录身份的**兜底**:读不到身份时,把那一页刷新一次再读。
 *
 * 知乎身份从页面自己发的 `/api/v4/me` 里**观察**，抖音主站身份从本人资料响应观察；
 * 两者都有 180 秒保质期。页面开着不动超过三分钟，观察就作废了；
 * 页面又未必再发身份请求。2026-09-24 知乎真机:回填核对就是这么失败的，
 * **手动刷新那一页之后立刻通过**。
 *
 * 刷新之所以有效:观察器在 `document_start` 注入,页面重新加载就会重新观察一次。
 * 代价是那一页会重新加载(滚动位置、列表筛选会丢),所以:
 *
 * - **只在读不到身份时做** —— 真没登录、页面改版仍会在重试后如实报出;
 * - **只做一次** —— 第二次仍读不到就把原因照旧报出去,不在这里吞掉。
 *
 * 为什么不让插件自己去请求 `/api/v4/me`:那是「主动请求」,与 `zhihu-identity.ts` 里
 * 「只观察副本、不主动请求、不签名」这条纪律冲突 —— 改这条纪律要有明确的决定,不是顺手。
 */
export function isIdentityMissing(error: string | undefined | null): boolean {
  return typeof error === "string" && (error.includes("尚未读取到抖音登录身份") || error.includes("尚未读取到抖音创作者身份") || error.includes("知乎登录身份") || error.includes("无法确认抖音登录身份") || error.includes("笔记管理页尚未读取到当前创作者账号 ID") || error.includes("尚未读取到创作者当前账号 ID"));
}

/**
 * 刷新这一页并等它加载完。
 *
 * **尽力而为**:刷新失败(标签被关掉、标签页权限变化)一律吞掉、直接返回 —— 兜底自己出事
 * 时绝不能把失败的**类型**也改掉,否则现场会从「读不到登录身份」变成「页面未连接」,
 * 下一个看日志的人会往完全错误的方向查。
 */
export async function refreshForIdentity(tabId: number, timeoutMs = 10_000): Promise<void> {
  try {
    await chrome.tabs.reload(tabId);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const tab = await chrome.tabs.get(tabId);
      if (!tab || tab.status === "complete") break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    // 加载完**不等于**观察器已经有值:内容脚本到 document_idle 才注入,页面还要自己发一次
    // `/api/v4/me`。给一段固定等待,而不是在这里假装已经就绪 —— 真读不出来时,报错照旧。
    await new Promise((resolve) => setTimeout(resolve, 800));
  } catch { /* 刷新没成:调用方照旧把原文报出去 */ }
}

/** 已登记作品的核对必须读刷新后的页面；刷新失败不能退回旧页面宣称核对成功。 */
export async function refreshPublishedPage(tabId: number, bypassCache = true): Promise<void> {
  const documentState = async (): Promise<{ documentId?: string; ready?: boolean } | null> => {
    try {
      const value = await chrome.tabs.sendMessage(tabId, { type: "PUBLISHED_PAGE_READY" });
      return value && typeof value === "object" ? value as { documentId?: string; ready?: boolean } : null;
    }
    catch { return null; }
  };
  const previous = await documentState();
  await chrome.tabs.reload(tabId, { bypassCache });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    // 第三方资源未加载完时 Chrome 会一直 loading；新文档的内容脚本已就绪即可继续。
    // 必须比较文档实例，不能把刷新前仍在响应的旧列表当作新证据。
    const current = await documentState();
    if (typeof current?.documentId === "string" && current.ready && current.documentId !== previous?.documentId) return;
    const tab = await chrome.tabs.get(tabId);
    if (tab?.status === "complete") {
      await new Promise(resolve => setTimeout(resolve, 800));
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("作品页面刷新超时，本次未能核实作品是否仍在平台上");
}

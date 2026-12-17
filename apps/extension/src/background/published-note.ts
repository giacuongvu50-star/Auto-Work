import { idParserFor, type CollectablePlatform } from "../../../../packages/core/src/collection/accounts/collection";
import { creatorPageLabel, creatorUrl } from "./creatorTab";
import { isIdentityMissing, refreshForIdentity, refreshPublishedPage } from "./identityRecovery";
import { validatePublishedNote, type PublishedNoteTask, type PublishedNoteEvidence } from "../../../../packages/core/src/publishing/schedule/published-note";

/**
 * 「已发布作品」在浏览器里读哪一页 —— **各渠道形态不同,不能共用一套选页规则**。
 *
 * | 渠道 | 一个标签页承载 | 标签页上有作品 ID 吗 | 身份怎么认 |
 * | --- | --- | --- | --- |
 * | 小红书 | **一个作品**(公开详情页) | 有,地址里就是 | 选页时按 ID 挑 |
 * | 知乎 | **全部作品**(创作中心内容管理列表) | 没有 | 进页面后由 `readPublishedNote` 认 |
 *
 * 知乎这边**不能用作品详情页**:`zhuanlan.zhihu.com/p/<id>` 持续被风控挡(40362),
 * 页面上连标题和作者链接都没有(2026-09-23 实测),在那上面写选择器只能是盲猜。
 *
 * ⚠️ 这份表原先只写了小红书,`chrome.tabs.query` 与 ID 解析都写死 —— 于是知乎的
 * 「从浏览器读取作品」**在选页这一步就断了**:知乎的创作中心页永远选不中,报出来的
 * 却是「请打开刚发布的作品详情页」,而那个页面在知乎上根本不存在。内容脚本那侧
 * (`platforms/published-note.ts`)早就实现了知乎分支,够不着。
 */
const NOTE_PAGE_TABS: Partial<Record<CollectablePlatform, {
  /** `chrome.tabs.query` 的匹配模式 */
  pattern: string;
  /**
   * 这一页是不是「承载已发布作品」的那种页;顺带给出**该页承载的作品 ID**。
   * 列表页承载很多作品,给不出单一 ID,返 null。
   */
  locate: (url: string) => { isNotePage: boolean; noteId: string | null };
}>> = {
  xiaohongshu: {
    pattern: "https://www.xiaohongshu.com/*",
    // 用共享的 ID_PARSERS 取作品 ID,不手写正则 —— 协议 / 域名 / 端口 / 路径白名单
    // 都在 `xhsId` 里,自制一份迟早跟它对不上。
    locate: (url) => {
      const noteId = idParserFor("xiaohongshu")?.content(url) ?? null;
      return { isNotePage: !!noteId, noteId };
    },
  },
  zhihu: {
    pattern: "https://www.zhihu.com/*",
    locate: (url) => ({ isNotePage: (safePathname(url) ?? "").startsWith("/creator/manage/creation"), noteId: null }),
  },
};

function safePathname(url: string): string | null {
  try { return new URL(url).pathname; } catch { return null; }
}

/** 读完作品后用户该打开哪一页;写进报错文案里,必须是用户在那家平台上认得的说法 */
function openPageHint(channel: CollectablePlatform): string {
  if (channel === "xiaohongshu") return "请在安装插件的浏览器打开刚发布的作品详情页，再点击读取，无需复制网址";
  const label = creatorPageLabel(channel, "notes");
  const url = creatorUrl(channel, "notes");
  return `请在安装插件的浏览器打开${label}${url ? `（${url}）` : ""}，再点击读取`;
}

/** 这个渠道是不是「一个标签页一个作品」—— 决定 expectedNoteId / 排除旧作品 能不能按标签页筛 */
function perTabNoteId(channel: CollectablePlatform): boolean {
  return channel === "xiaohongshu";
}

export interface PublishedNoteVerification {
  status: "present" | "missing" | "unknown";
  evidence?: PublishedNoteEvidence;
  detail?: string;
}

/**
 * 定时核实一条已登记作品是否还在创作中心列表里（docs/53）。
 *
 * 与 `findPublishedNote` 的区别：这条**允许自己开一个非激活标签页**——定时任务不能
 * 假设用户正停在创作中心。读完立即关闭，不登记、不替换，只回 present/missing/unknown。
 *
 * 任何「页面没加载、身份缺失、风控」都回 unknown；只有**列表已加载、身份已确认、
 * 按作品 ID 找不到**才回 missing，避免把加载失败误报成删除。
 */
export async function verifyPublishedNote(task: PublishedNoteTask): Promise<PublishedNoteVerification> {
  if (!task.expectedNoteId) return { status: "unknown", detail: "缺少已登记的作品 ID" };
  const url = creatorUrl(task.channel, "notes");
  if (!url) return { status: "unknown", detail: "该渠道没有可核实的创作中心页" };
  let tabId: number | undefined;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    if (tabId === undefined) return { status: "unknown", detail: "未能打开创作中心核实页" };
    await waitForTabComplete(tabId, 20_000);
    const response = await askUntilReady(tabId, task, 30_000);
    if (response?.error) {
      return {
        status: response.code === "missing" ? "missing" : "unknown",
        detail: String(response.error).slice(0, 240),
      };
    }
    const evidence = validatePublishedNote(response?.result, task, { requireTitle: false });
    return { status: "present", evidence };
  } catch (error) {
    return { status: "unknown", detail: (error instanceof Error ? error.message : "创作中心核实失败").slice(0, 240) };
  } finally {
    if (tabId !== undefined) await Promise.resolve(chrome.tabs.remove(tabId)).catch(() => {});
  }
}

function waitForTabComplete(tabId: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const timer = setTimeout(() => reject(new Error("创作中心页面加载超时")), timeoutMs);
    const check = () => {
      void chrome.tabs.get(tabId).then(tab => {
        if (tab.status === "complete") { clearTimeout(timer); resolve(); return; }
        if (Date.now() >= deadline) { clearTimeout(timer); reject(new Error("创作中心页面加载超时")); return; }
        setTimeout(check, 250);
      }, error => { clearTimeout(timer); reject(error); });
    };
    check();
  });
}

async function askUntilReady(tabId: number, task: PublishedNoteTask, timeoutMs: number): Promise<{ result?: unknown; error?: string; code?: string }> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "作品页未响应";
  while (Date.now() < deadline) {
    try {
      return await Promise.race([
        chrome.tabs.sendMessage(tabId, { type: "READ_PUBLISHED_NOTE", task }) as Promise<{ result?: unknown; error?: string; code?: string }>,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("作品页未响应")), Math.min(20_000, deadline - Date.now()))),
      ]);
    } catch (error) {
      lastError = error instanceof Error ? error.message : "作品页未响应";
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  throw new Error(lastError);
}

/** 仅扫描已打开页面；多个同标题作品必须由用户关闭多余页面后再读取。 */
export async function findPublishedNote(task: PublishedNoteTask) {
  const page = NOTE_PAGE_TABS[task.channel];
  if (!page) throw new Error("该渠道暂不支持从浏览器读取作品");
  const perTab = perTabNoteId(task.channel);
  const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  // 小红书:创作者后台**不是**作品详情页,把它算进来只会导出「打开的作品页过多」这种误导。
  // 知乎相反 —— 内容管理页正是要读的那一页,拦了就没法读了,所以这条守卫只对小红书生效。
  const creatorTabs = perTab ? activeTabs.filter(tab => { try { const u = new URL(tab.url ?? ""); return u.origin === "https://creator.xiaohongshu.com" && u.pathname === "/new/note-manager"; } catch { return false; } }) : [];
  const excluded = new Set(Array.isArray(task.excludedNoteIds) ? task.excludedNoteIds.filter(id => typeof id === "string") : []);
  const located = (await chrome.tabs.query({ url: page.pattern }))
    .filter(t => t.id !== undefined)
    .map(tab => ({ tab, ...page.locate(tab.url ?? "") }))
    .filter(t => t.isNotePage);
  // 候选 = 排除掉已确认删除的旧作品。只有「一个标签页一个作品」的渠道能这么筛;
  // 列表页承载全部作品,筛了就等于一篇都不剩。
  // expectedNoteId 是**优先项,不是门槛**:手动重发之后要读的往往是**另一篇**新作品,
  // 把范围锁死在登记过的那一篇上会让那条路根本读不到。所以先试只挑那一篇,挑不到就退回
  // 全部候选 —— 读到的到底是不是同一篇,由读取现场交用户确认(不再从设备里硬判)。
  let tabs = located;
  if (perTab) {
    const candidates = located.filter(t => !excluded.has(t.noteId ?? ""));
    const preferred = task.expectedNoteId ? candidates.filter(t => t.noteId === task.expectedNoteId) : [];
    tabs = preferred.length ? preferred : candidates;
  }
  if (creatorTabs.length) tabs = creatorTabs.map(tab => ({ tab, isNotePage: true, noteId: null }));
  // 已登记作品重新核验使用全新列表文档，避免旧标签重载被浏览器挂起或旧脚本残留。
  let freshCreatorTab: number | undefined;
  if (creatorTabs.length && task.expectedNoteId) {
    const created = await chrome.tabs.create({ url: "https://creator.xiaohongshu.com/new/note-manager", active: true });
    if (created.id === undefined) throw new Error("未能打开小红书作品核对页");
    freshCreatorTab = created.id;
    tabs = [{ tab: created, isNotePage: true, noteId: null }];
  }
  if (!tabs.length) {
    if (perTab && located.length) throw new Error("当前打开的是同一任务上一次已删除的发布记录。请打开本次重新发布后的作品详情页；Gravity 会将新的平台作品 ID 关联回原任务");
    throw new Error(openPageHint(task.channel));
  }
  if (tabs.length > 10) throw new Error("打开的作品页过多，请关闭无关作品页后重试");
  const results = new Map<string, PublishedNoteEvidence>();
  let unreadable = 0, unmatched = 0, disconnected = 0;
  const reasons = new Set<string>();
  await Promise.all(tabs.map(async ({ tab }) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => Promise.race([
      chrome.tabs.sendMessage(tab.id!, { type: "READ_PUBLISHED_NOTE", task }) as Promise<{ result?: unknown; error?: string }>,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("作品页未响应")), creatorTabs.length ? 25_000 : 5000); }),
    ]);
    try {
      if (task.expectedNoteId && tab.id !== freshCreatorTab) {
        try { await refreshPublishedPage(tab.id!, !creatorTabs.length); }
        catch (error) { unreadable++; reasons.add(`刷新失败，本次未核实：${error instanceof Error ? error.message : String(error)}`); return; }
      }
      let response: { result?: unknown; error?: string } | undefined;
      const readyDeadline = Date.now() + 20_000;
      do {
        try { response = await ask(); break; }
        catch (error) {
          clearTimeout(timer);
          if (tab.id !== freshCreatorTab || Date.now() >= readyDeadline) throw error;
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      } while (Date.now() < readyDeadline);
      if (!response) throw new Error("作品页未响应");
      // 登录身份过期是**可自愈**的一种失败(页面开着超过 180 秒就不再观察)——见
      // `identityRecovery`:刷新那一页让它重新观察一次。刷新后内容脚本要重新注入,
      // 所以给它几次机会;仍读不到就把原因原样交出去,不在这里吞掉。
      if (isIdentityMissing(response?.error)) {
        clearTimeout(timer);
        await refreshForIdentity(tab.id!);
        for (let i = 0; i < 3 && isIdentityMissing(response?.error); i++) {
          if (i) await new Promise((resolve) => setTimeout(resolve, 700));
          try { response = await ask(); } catch { /* 页面还没就绪,下一轮再试 */ }
        }
      }
      if (response?.error) { unreadable++; if (typeof response.error === "string") reasons.add(response.error); return; }
      // 与内容脚本同一口径:标题放行与否由 task 说明决定,这里不能又把它卡回去。
      try { const value = validatePublishedNote(response?.result, task, { requireTitle: !task.tolerateTitleMismatch }); results.set(value.url, value); }
      catch { unmatched++; }
    } catch { disconnected++; } finally { clearTimeout(timer); }
  }));
  // **每一页都联系不上**时,最可能是「插件刚重载过」:content script 不会追加到重载之前
  // 已经打开的标签页里,必须刷新那一页才有脚本。dogfooding 期每改一次插件都要重载,
  // 这个坑会反复踩(2026-09-23 实机:重载后点「关联本次重新发布」,只看到「页面未连接 2 个」,
  // 而这一条**只读已打开的页面**,不像自动发布那样会自己导航过去)。
  const reloadHint = disconnected > 0 && disconnected === tabs.length
    ? "；若刚重载过插件，已打开的那几页里没有插件脚本，请刷新（F5）它们再试"
    : "";
  // 页面**连上了却读不出**时,真正的原因在内容脚本抛的那句话里 ——「还没读到登录身份」,
  // 还是「列表里没有这一篇」,修法完全不同(前者刷新页面让页面自己再发一次 `/api/v4/me`,
  // 后者改选择器)。原先只数个数、把那句话丢掉,现场就只剩「未识别 1 个」,还得回浏览器里猜。
  // 截到一句话的量,别把整段诊断塞进 IPC 错误里。
  const reasonHint = reasons.size ? `；读到了页面但没通过：${[...reasons].join(" / ").slice(0, 200)}` : "";
  if (results.size !== 1) throw new Error(results.size ? "找到多篇同标题作品，请仅保留要关联的作品详情页后重试" : perTab
    ? (task.expectedNoteId
      ? `没有读到这条任务已登记的那篇作品：页面未连接 ${disconnected} 个，作者或登录身份未识别 ${unreadable} 个，与该作品不符 ${unmatched} 个。请打开它的详情页并刷新后重试${reasonHint}${reloadHint}`
      : `未读取到可登记作品：页面未连接 ${disconnected} 个，作者/登录身份/标题未识别 ${unreadable} 个，与所选账号或标题不符 ${unmatched} 个。请保留本人作品详情页并刷新后重试${reasonHint}${reloadHint}`)
    : `未读取到可登记作品：页面未连接 ${disconnected} 个，登录身份或标题未识别 ${unreadable} 个，与所选账号或标题不符 ${unmatched} 个。请刷新${creatorPageLabel(task.channel, "notes")}后重试${reasonHint}${reloadHint}`);
  if (freshCreatorTab !== undefined) await chrome.tabs.remove(freshCreatorTab).catch(() => {});
  return [...results.values()][0];
}

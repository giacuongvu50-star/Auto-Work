import { CHANNEL_PUBLISH_URLS, type Channel } from "../../../../packages/core/src/types";

const BACKGROUND_SOURCE = 'background_collection';
/** 三个审核筛选均在 2026-10-06 登录后的稿件管理页逐项实测。 */
export const BILIBILI_RECEIPT_URLS = ['pubed', 'is_pubing', 'not_pubed'].map(group => `https://member.bilibili.com/platform/upload-manager/article?group=${group}&page=1`);

/** 创作者后台里我们真正会打开的几类页面 */
export type CreatorPurpose = 'home' | 'notes' | 'publish' | 'hot';

/**
 * 各渠道的创作者后台入口 —— **按用途给完整 URL**。
 *
 * 为什么不写「origin + path」:知乎的发布页和作品列表**不在同一个域名**
 * (发布在 `zhuanlan.zhihu.com/write`,作品列表在 `www.zhihu.com/creator/...`)。
 * 拆成 origin + path 就得给每个用途各配一个 origin,不如直接给 URL。
 *
 * **缺哪个用途 = 该渠道没有这个入口**,调用方拿到 null 时明确报错 —— 而不是拼出一个
 * 不存在的路径、打开一个 404 页再让人去猜哪里错了。
 *
 * ⚠️ 这里的「后台」只服务于**发布**与**小红书式的账号/作品读取**。知乎的采集不走后台
 * (互动数据就在公开内容页上,见 `readNote.ts` 的 `TAB_RULES`),所以知乎不需要 `home`。
 */
export const CREATOR_SITES: Partial<Record<Channel, Partial<Record<CreatorPurpose, string>>>> = {
  xiaohongshu: {
    home: 'https://creator.xiaohongshu.com/new/home',
    notes: 'https://creator.xiaohongshu.com/new/note-manager',
    publish: 'https://creator.xiaohongshu.com/publish/publish',
    // 2026-11-09 实机确认：登录后的「笔记灵感」页就是这一条。
    hot: 'https://creator.xiaohongshu.com/new/inspiration',
  },
  zhihu: {
    // 发布:专栏写作页(文章)。知乎的文章编辑器就在这一个页面上。
    publish: 'https://zhuanlan.zhihu.com/write',
    // 核对已提交的作品:创作中心的内容管理。**域名和发布页不同**,这正是上面
    // 不给「origin + path」的原因。
    //
    // `?type=article` 不能省:不带的话落在别的页签上(实测 2026-09-23),核对会
    // 一直读到一个空列表,表现为「发布成功但核对不到」。
    notes: 'https://www.zhihu.com/creator/manage/creation/all?type=article',
  },
  douyin: {
    // 上传页有时不发 check/user；创作者首页实机确认会发本人检查请求。
    home: 'https://creator.douyin.com/creator-micro/home',
    // 发布页:2026-09-28 实机确认(地址栏就是这一条)。页面上有「发布视频 / 发布图文 /
    // 发布全景视频 / 发布文章」四个 tab,图文那条在。
    publish: 'https://creator.douyin.com/creator-micro/content/upload',
    // 2026-09-29 登录后的创作者中心实测:此地址显示「内容管理」和作品列表。
    notes: 'https://creator.douyin.com/creator-micro/content/manage',
    // 抖音热点宝的独立站点；2026-11-09 用户确认允许新增该域名权限。
    // /welcome 会落到「我的数据」仪表盘；真正的热榜在 /square/hotspot。
    hot: 'https://douhot.douyin.com/square/hotspot?active_tab=hotspot_all',
  },
  bilibili: {
    // 与 core 的 B 站发布入口一致；登录后投稿页的 DOM 尚待真机验证。
    publish: CHANNEL_PUBLISH_URLS.bilibili,
    notes: BILIBILI_RECEIPT_URLS[0],
  },
};

/** 标签页当前地址;读不到返 null（**不抛** —— 这是尽力而为的证据,不该因为它中断发布流程） */
export async function currentTabUrl(tabId: number): Promise<string | null> {
  try { return (await chrome.tabs.get(tabId)).url ?? null; } catch { return null; }
}

/** 某渠道某用途的入口 URL;没有就返 null(调用方负责给出可读报错) */
export function creatorUrl(channel: Channel, purpose: CreatorPurpose): string | null {
  return CREATOR_SITES[channel]?.[purpose] ?? null;
}

/**
 * 这几个页面**在各家平台自己的叫法**。
 *
 * 写进报错文案里必须是用户在那家平台上认得的名字:小红书叫「笔记管理页」,知乎叫
 * 「创作中心的内容管理」。原先无论哪个渠道都写死「笔记管理页」—— 知乎的用户照着这句
 * 话去找一个不存在的页面(2026-09-23 实机)。
 */
export const CREATOR_PAGE_LABELS: Partial<Record<Channel, Partial<Record<CreatorPurpose, string>>>> = {
  xiaohongshu: { home: "创作首页", notes: "笔记管理页", publish: "发布页", hot: "笔记灵感页" },
  zhihu: { notes: "创作中心的内容管理", publish: "专栏编辑器" },
  douyin: { home: "创作者首页", notes: "作品管理页", publish: "发布页", hot: "热点宝" },
  bilibili: { publish: "视频投稿页", notes: "稿件管理页" },
};

/**
 * 提交成功后**平台自己会在地址栏留下的标记**。
 *
 * 知乎点完「发布」,地址里会多一个 `just_published=1`(2026-09-23 实测)。这条**不是**
 * 「发布成功」的判据 —— 取证在作品列表页,地址栏只能说明「平台认了这次操作」。
 *
 * ⚠️ **只做正向证据**。原先这里写着「它缺席时几乎就说明点击没真的发出去」,而实机当场
 * 证伪:一篇**确实发出去了**的文章(作者视角打开地址,标题正文都在),地址里就没有这个
 * 标记。「没看到」不等于「没有」—— 与 `docs/39 §8` 里那条「列表读不到不构成『已删除』
 * 的证据」是同一条纪律,别因为换了个字段就忘了。
 */
const PUBLISHED_URL_MARKERS: Partial<Record<Channel, string>> = {
  zhihu: "just_published=",
};

/** 落点里有没有平台自己打的「刚发布」标记;该渠道没有标记可判时返 null(**不表态**) */
export function landedLooksPublished(channel: Channel, url: string | null): boolean | null {
  const marker = PUBLISHED_URL_MARKERS[channel];
  if (!marker || !url) return null;
  return url.includes(marker);
}

/**
 * 提交后落到的地址**本身构成发布回执**时,返规范化后的作品链接;否则返 null。
 *
 * ## 为什么需要这一条
 *
 * 有的渠道**作品列表读不到** —— 那个知乎账号的创作中心内容管理永远是空的(用户自己看
 * 也是空的,2026-09-23 实机),于是列表核对永远走不通:文章明明发出去了(无痕窗口能读到
 * 正文),Gravity 里却永远停在「结果待确认」,每次都要人肉收尾。
 *
 * 而平台自己给的落点已经够说话了:
 *
 * | 落点 | 是什么 |
 * | --- | --- |
 * | `zhuanlan.zhihu.com/p/<id>` | **发布成功**(实测:未登录窗口能读到标题与正文) |
 * | `zhuanlan.zhihu.com/p/<id>/edit` | **草稿**(未发布的编辑页) |
 *
 * ⚠️ 两个样本够不上定律,所以判据锚死在**不带 `/edit`** 上;真出现第三种落点时返 null,
 * 退回列表核对那条老路 —— 宁可多等一轮,也不误报「已发布」。
 */
export function publishedUrlFrom(channel: Channel, url: string | null): string | null {
  if (channel !== "zhihu" || !url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== "https://zhuanlan.zhihu.com" || !/^\/p\/\d+\/?$/.test(parsed.pathname)) return null;
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch { return null; }
}

/** 报错文案里该用哪个页面名;没登记就退到「创作者后台」,不猜一个具体的名字 */
export function creatorPageLabel(channel: Channel, purpose: CreatorPurpose): string {
  return CREATOR_PAGE_LABELS[channel]?.[purpose] ?? "创作者后台";
}

type CreatorTab = { id: number; url?: string; active?: boolean };
export type CreatorWorkspace = { id: number; temporaryWindowId?: number };

/**
 * 等标签页**真的**落在目标地址上。
 *
 * `chrome.tabs.update` 的 promise 回来,只说明这次导航**被受理了**,不代表它已经发生。
 * 原先更新完地址就直接 `ready()`,而 `ready()` 只问一句「这一页有没有内容脚本」——
 * **正在被导航离开的那个页面同样会答 true**。于是核对的头几次 inspect 打在旧页面上:
 * 知乎那几页的 inspect 一律返回 pending,编排层只能把它说成「身份尚未就绪」,
 * 12 次机会全耗在这儿(2026-09-23 实机)。
 *
 * 只比 origin + pathname:平台自己会往地址后面挂参数(知乎的 `?type=article&page=2`),
 * 拿整串比会永远等不到。
 */
export async function waitForCreatorUrl(tabId: number, url: string, timeout = 20_000): Promise<void> {
  const target = new URL(url);
  const deadline = Date.now() + timeout;
  for (;;) {
    let tab: { url?: string } | undefined;
    try { tab = await chrome.tabs.get(tabId); }
    catch (error) {
      // **只把「这个 tab 没了」翻成人话**,别的原样抛。
      // 原先 catch 兜住一切:桩里漏了 `tabs.get` 时,`is not a function` 被翻成
      // 「核对标签页已关闭」,一条假的生产故障把人引到错误的方向查了半天。
      // 与 `publishing.ts` 里那句 `No tab with id|tab was closed` 同一套判据。
      if (/No tab with id|tab was closed/i.test(error instanceof Error ? error.message : "")) throw new Error("核对标签页已关闭，请从 Gravity 重新发起核对");
      throw error;
    }
    let current: URL | null = null;
    try { current = tab?.url ? new URL(tab.url) : null; } catch {}
    const receiptFilterMatches = target.origin !== 'https://member.bilibili.com' || !target.searchParams.has('group') ||
      current?.searchParams.get('group') === target.searchParams.get('group');
    if (current && receiptFilterMatches && current.origin === target.origin && current.pathname.replace(/\/$/, "") === target.pathname.replace(/\/$/, "")) return;
    if (Date.now() >= deadline) throw new Error(`标签页没能打开 ${target.host}${target.pathname}，请手动打开该页面后重试`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

function pathnameOf(tab: { url?: string }): string | null {
  try { return new URL(tab.url ?? '').pathname; } catch { return null; }
}

function isBackgroundCollector(tab: { url?: string }): boolean {
  try { return new URL(tab.url ?? '').searchParams.get('gravity_source') === BACKGROUND_SOURCE; } catch { return false; }
}

/** 某渠道「发布页」的路径 —— 复用标签时**不要**把它导航走,那是用户正填着的页面 */
function publishPathOf(channel: Channel): string | null {
  const url = creatorUrl(channel, 'publish');
  if (!url) return null;
  try { return new URL(url).pathname; } catch { return null; }
}

/** 编辑页可能已从上传入口跳到具体稿件路由，不能仅保护入口路径。 */
export function isEditorTab(channel: Channel, tab: { url?: string }): boolean {
  const path = pathnameOf(tab)?.replace(/\/$/, '');
  if (!path) return false;
  if (path === publishPathOf(channel)?.replace(/\/$/, '')) return true;
  if (channel === 'douyin') return /^\/creator-micro\/content\/(?:publish|post|publish-media)(?:\/|$)/.test(path);
  if (channel === 'zhihu') return /^\/p\/\d+\/edit$/.test(path);
  return false;
}

async function createBackgroundWorkspace(url: string): Promise<CreatorWorkspace> {
  const target = `${url}${url.includes('?') ? '&' : '?'}gravity_source=${BACKGROUND_SOURCE}`;
  const created = await chrome.windows.create({ url: target, focused: false, state: 'minimized' });
  if (created.id === undefined) throw new Error('无法创建后台采集窗口');
  const tabs = await chrome.tabs.query({ windowId: created.id });
  const tab = tabs.find((item): item is CreatorTab => item.id !== undefined);
  if (!tab) {
    await chrome.windows.remove(created.id).catch(() => {});
    throw new Error('后台采集窗口未创建页面');
  }
  return { id: tab.id, temporaryWindowId: created.id };
}

/** 只关闭本次读取创建的最小化窗口，不触碰用户原有页面。 */
export async function closeCreatorWorkspace(workspace: CreatorWorkspace): Promise<void> {
  if (workspace.temporaryWindowId === undefined) return;
  await chrome.windows.remove(workspace.temporaryWindowId).catch(() => {});
}

/** 发布复用可见页面；后台读取只复用非活跃页面，否则创建可回收的最小化窗口。 */
export async function openCreatorWorkspace(channel: Channel, purpose: CreatorPurpose, options: { active?: boolean; fresh?: boolean } = {}): Promise<CreatorWorkspace> {
  const url = creatorUrl(channel, purpose);
  if (!url) throw new Error(`当前渠道没有可打开的创作者后台页面(渠道:${channel},用途:${purpose})`);
  const origin = new URL(url).origin;
  const targetPath = new URL(url).pathname;
  const active = options.active ?? true;

  if (options.fresh && !active) return createBackgroundWorkspace(url);
  if (options.fresh && active) {
    // A failed upload may leave an unsent editor in the previous publish tab.
    // Keep it for inspection, and start the next execution on a clean page.
    const created = await chrome.tabs.create({ url, active: true });
    if (created.id === undefined) throw new Error('无法打开创作者工作台');
    return { id: created.id };
  }

  let tabs: { id?: number; url?: string; active?: boolean; windowId?: number }[] = [];
  try { tabs = await chrome.tabs.query({ url: `${origin}/*` }); } catch {}
  const usable = tabs.filter((tab): tab is CreatorTab => tab.id !== undefined && !isBackgroundCollector(tab));
  const reusable = usable.filter(tab => !isEditorTab(channel, tab));
  const exact = reusable.find(tab => pathnameOf(tab) === targetPath);
  // 后台读取不能导航用户当前页（包括首页和发布页）；active:false 只改变标签状态，
  // 并不能隐藏仅有一个标签的窗口。没有现成的非活跃页时改用最小化临时窗口。
  const tab = active
    ? exact ?? reusable.find(tab => tab.active) ?? reusable[0]
    : reusable.find(tab => !tab.active && pathnameOf(tab) === targetPath)
      ?? reusable.find(tab => !tab.active);
  if (tab) {
    await chrome.tabs.update(tab.id, { url, active });
    return { id: tab.id };
  }
  if (!active) return createBackgroundWorkspace(url);
  const created = await chrome.tabs.create({ url, active });
  if (created.id === undefined) throw new Error('无法打开创作者工作台');
  return { id: created.id };
}

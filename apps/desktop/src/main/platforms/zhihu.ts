import { watchBindingIdentity } from "../accounts/bindingIdentity";
// 引力场 Gravity · 知乎平台适配器
//
// 知乎没有开放的个人发布 API(docs/02-技术方案.md §115),所以走浏览器自动化:复用用户
// Chrome 的 persistent context(登录态已由 chromium-profile/ 持久化)。
//
// **三种内容形态**(2026-09-21 定,三种都要):
// - **想法 / pin**    → https://www.zhihu.com/pin/create   短内容,最轻,先跑通
// - **文章 / article** → https://zhuanlan.zhihu.com/write   专栏长文
// - **回答 / answer**  → 在**目标问题页**写回答(入口是问题 URL,不是固定页)
//
// 选择器集中在下方的 ZHIHU 表:知乎 DOM 改版频繁,失效时**只改这里**。排查顺序:
//   ① 看截图确认真的到了目标页 ② DevTools / Playwright traceViewer 看实际 DOM ③ 改这里
// 这些选择器是经验值,本仓库只在少量真实账号上 dogfooding —— 首次接通时请实测一遍。
//
// 与原先 stub 的关系:本文件此前只是 `extends ZhihuAdapterStub`(7 个方法全返「即将开放」)。
// 现在逐个替换为真实实现,**尚未接通的方法仍返回同样的文案**,调用方行为不变。

import { OVERVIEW_LABELS, parseOverviewSample, parseVisibleCount, zhihuId, type Channel, type CreatorOverview, type OverviewKey, type PublishJobPayload } from "@gravity/core";
import type {
  AdapterResult,
  AccountStats,
  CommentItem,
  CommentsPage,
  NoteMetrics,
  PlatformAdapter,
  ReadCommentsOptions,
} from "@gravity/core/platforms/adapter";
import type { Page } from "playwright-core";
import type { DesktopAdapterContext } from "./adapter-runtime";
import { humanSleep } from "./adapter-runtime";

/** 未接通的方法统一返这个 —— 与原先 ZhihuAdapterStub 的文案一致,调用方与测试都认它 */
const NOT_READY = { ok: false as const, error: "知乎平台适配器即将开放" };

/**
 * 把 `checkLoggedIn` 的失败结果转成调用方要的 `AdapterResult<T>`。
 *
 * `AdapterResult<T>` 不是判别联合(只有 `ok: boolean`),所以 `AdapterResult<true>` 不能
 * 直接赋给 `AdapterResult<AccountStats>` —— 但失败分支的载荷与 T 无关,转换是安全的。
 */
function notLoggedIn<T>(r: AdapterResult<true>): AdapterResult<T> {
  return { ok: false, error: r.error, needsUserAction: r.needsUserAction };
}

/**
 * 从**个人主页**文本里抠出账号级数字。
 *
 * **抽成纯函数是为了可测** —— 浏览器自动化里能单测的部分不多,文本解析是其中最有价值的一块:
 * 它错了**不会报错**,只会静默写进一个错数字,然后上层拿它画趋势图、算增长率。
 *
 * ## 为什么从「创作中心」改到「个人主页」(2026-09-22)
 *
 * 原先这个函数读的是 `www.zhihu.com/creator`,依据是「创作中心渲染 关注者/关注/内容/获得赞同
 * 四张卡片」。**那个依据已经失效了** —— 实测把该页 `body.innerText` 抓下来跑,四个字段里
 * **三个直接匹配不到**(关注者 / 内容 / 获得赞同),唯一匹配到的「关注」抓到的还是错的:
 *
 * 创作中心右侧「影响力榜」把每个用户的「+关注」按钮和下一位的**排名数字**渲染成相邻两行,
 * innerText 压平后形如:
 * ```
 * 关注
 * 4          ← 榜单第 4 名
 * 斜绿天蛾
 * ```
 * 于是 `关注(?!者)\s*([\d,]+)` 抓到 4,一个真实关注数是 2 的账号被写成 4。
 * 前 3 名用奖牌图标没有数字,所以第一个带数字的恰好是第 4 名。
 *
 * 账号数据实际在**个人主页**上,纯文本化后形如:
 * ```
 * 关注了
 * 2
 * 关注者
 * 0
 * ```
 *
 * ⚠️ 注意「关注」的标签是 **「关注了」** —— 按「关注」写会匹配不上(中间夹着一个「了」),
 * 而匹配不上的后果是静默返回 undefined,看起来像「这个渠道没数据」。
 * **绝不能用 `关注(?!者)` 去兜**:它在个人主页上匹配不到(正是「关注了」那个原因),
 * 却能在创作中心页面上误命中榜单名次 —— 两条路都不对,只能老老实实认「关注了」。
 */
export function parseZhihuProfileStats(text: string): Omit<AccountStats, "capturedAt"> {
  /** 抓「标签后面跟的那个数字」—— 标签与数字之间可能有换行/空白/轻度噪声 */
  const pick = (label: string): number | undefined => {
    const m = new RegExp(`${label}\\s*[:：]?\\s*([\\d,]+)`).exec(text);
    if (!m) return undefined;
    const n = Number(m[1].replace(/,/g, ""));
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    followerCount: pick("关注者"),
    followingCount: pick("关注了"),
    // 这两个数**个人主页与创作中心都不公开**(实测:主页侧栏只有「关注了 / 关注者 /
    // 关注的话题 / 关注的专栏 / 关注的问题 / 关注的收藏夹」,没有内容数,也没有累计赞同;
    // 「获得赞同」在主页上只有「今日新增赞同数」)。
    // 契约里这两个字段本来就是可选的 —— **宁可缺失也不编**,上层会写 null,
    // 好过拿一个来源不明或含义不符的数去画趋势。
    noteCount: undefined,
    totalLikes: undefined,
  };
}

/**
 * 知乎创作中心的周期统计:`标签 → Gravity 的键`。
 *
 * 实测(2026-09-23)四个页签里,**这三个**能对上 Gravity 的指标模型:
 * - 作品数据 → 阅读数 → `views`
 * - 互动数据 → 赞同数 / 评论数 / 收藏数 / 分享数
 * - 关注数据 → 净增关注
 *
 * 对不上的(知乎有、模型里没有的):发布数 / 播放数 / 喜欢数 / 转发数。
 * 模型里有、知乎没探到的(先留空,**不编**):曝光数 / 封面点击率 / 完播率 /
 * 新增关注 / 取消关注 / 主页访客 —— 前三个是小红书那套口径,知乎未必有。
 *
 * 「流量数据」那个页签没读(没探它的内容),所以它的指标一律留空。
 */
const ZHIHU_OVERVIEW_TABS: ReadonlyArray<{ tab: string; keys: ReadonlyArray<readonly [string, OverviewKey]> }> = [
  { tab: "作品数据", keys: [["阅读数", "views"]] },
  { tab: "互动数据", keys: [["赞同数", "likes"], ["评论数", "comments"], ["收藏数", "favorites"], ["分享数", "shares"]] },
  { tab: "关注数据", keys: [["净增关注", "netFollowers"]] },
];

/**
 * 按可见文字点一个元素 —— 知乎的 class 名是 hash 化的(`css-xxxxx`),不可依赖;
 * 页签与周期切换器都是纯文字元素。
 */
async function clickByText(page: Page, text: string): Promise<boolean> {
  return page.evaluate((t) => {
    const el = [...document.querySelectorAll<HTMLElement>("div,span,a,button,li")]
      .filter((e) => e.getClientRects().length > 0 && (e.textContent ?? "").trim() === t)
      // 取**最深**的那个:外层容器也含同样的文字,点外层不触发
      .pop();
    if (!el) return false;
    el.click();
    return true;
  }, text);
}

/** 标签**下一行**就是周期值(实测的卡片形态:`发布数 / 1 / 今日 / 1`) */
function valueAfterLabel(text: string, label: string): string | null {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const i = lines.indexOf(label);
  return i >= 0 && i + 1 < lines.length ? lines[i + 1] : null;
}

/**
 * 读账号**周期统计**(近 30 日)。
 *
 * 与 `parseZhihuProfileStats` 的区别:那个读的是**累计值**(个人主页上的关注/粉丝/获赞),
 * 这个读的是**一段时间内的增量** —— 两者在 Gravity 里是两个面板,别混。
 *
 * 读不到时返回 undefined(不抛):周期统计是**附加**数据,取不到不该让整个账号刷新失败 ——
 * 累计值那一半仍然是有效的。上层会把旧快照留着,不会用空值覆盖。
 */
export async function readZhihuOverview(page: Page, slug: string): Promise<CreatorOverview | undefined> {
  try {
    await page.goto(ZHIHU.analyticsUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    return await collectZhihuOverview(slug, text => clickByText(page, text), () => page.locator("body").innerText());
  } catch {
    return undefined;
  }
}

export async function collectZhihuOverview(slug: string, click: (label: string) => Promise<boolean>, bodyText: () => Promise<string>): Promise<CreatorOverview | undefined> {
  await humanSleep(2000, 3500);
  if (!(await click("近30日"))) return undefined;
  await humanSleep(1200, 2200);

  const found: Partial<Record<OverviewKey, string | null>> = {};
  for (const { tab, keys } of ZHIHU_OVERVIEW_TABS) {
    if (!(await click(tab))) continue;
    await humanSleep(1500, 2500);
    const text = await bodyText();
    for (const [label, key] of keys) {
      const raw = valueAfterLabel(text, label);
      if (raw !== null) found[key] = raw;
    }
  }

  // 13 个键**全部**要给(契约如此):没读到的填 null,由 parseOverviewSample 落成
  // 「页面未提供」。**不拿别的指标去顶替** —— 那会让上层以为某项有数。
  const metrics = Object.fromEntries(
    (Object.keys(OVERVIEW_LABELS) as OverviewKey[]).map((key) => [key, parseOverviewSample(key, found[key] ?? null)]),
  ) as CreatorOverview["metrics"];
  // 至少一项要有值,否则这次读取等于什么都没拿到(契约也要求如此)
  if (!Object.values(metrics).some((s) => s.value !== null)) return undefined;

  const end = new Date();
  const start = new Date(end.getTime() - 29 * 86_400_000);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  return {
    channel: "zhihu",
    sourceAccountId: slug,
    capturedAt: Date.now(),
    period: { start: ymd(start), end: ymd(end), days: 30, rawText: "近30日" },
    // 知乎没有小红书那种「获赞与收藏」合计卡 —— 留成缺失,不拿别的数顶
    combinedLikesFavorites: parseVisibleCount(null),
    metrics,
  };
}

/**
 * 从内容页文本里抠出单条内容的数据。
 *
 * 知乎的赞同/评论渲染在正文下方,纯文本化后形如:「赞同 123」「评论 45」。
 */
export function parseZhihuNoteMetrics(text: string): Omit<NoteMetrics, "capturedAt"> {
  const pick = (label: string): number | undefined => {
    const m = new RegExp(`${label}\\s*[:：]?\\s*([\\d,]+)`).exec(text);
    if (!m) return undefined;
    const n = Number(m[1].replace(/,/g, ""));
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    likes: pick("赞同"),
    comments: pick("评论"),
    // 知乎的「收藏」与「喜欢」不是同一回事,这里按收藏算 —— 与 xhs 的 favorites 语义对齐
    favorites: pick("收藏"),
  };
}

/** 知乎入口与选择器集中表 */
const ZHIHU = {
  homeUrl: "https://www.zhihu.com",
  pinCreateUrl: "https://www.zhihu.com/pin/create",
  articleCreateUrl: "https://zhuanlan.zhihu.com/write",
  /** 创作中心的数据分析(周期统计在这里;实测四个页签,见 ZHIHU_OVERVIEW_TABS) */
  analyticsUrl: "https://www.zhihu.com/creator/analytics/work/all",

  /** 登录态:顶栏头像。未登录时知乎顶栏渲染的是「登录」按钮 */
  loggedIn: [".TopNav--avatarImg", ".AppHeader-userInfo", ".UserAvatar", "img.Avatar"],

  pin: {
    // 正文 contenteditable;多候选是因为知乎在不同入口/状态下用的 class 不同
    editor: [
      ".DraftEditor-root [contenteditable='true']",
      ".WriteIndex-content [contenteditable='true']",
      "[contenteditable='true'][role='textbox']",
    ],
  },

  article: {
    title: ['textarea[placeholder*="标题"]', ".WriteIndex-titleInput textarea"],
    editor: [".DraftEditor-root [contenteditable='true']", ".public-editor-content"],
  },
} as const;

/** 轮询等第一个命中的选择器;都没有则返回 null(**不抛**,由调用方决定怎么报) */
async function pickFirst(
  page: Page,
  selectors: readonly string[],
  timeoutMs: number,
): Promise<ReturnType<Page["locator"]> | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    for (const sel of selectors) {
      const loc = page.locator(sel).first();
      if (await loc.count().catch(() => 0)) return loc;
    }
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 300));
  }
}

/**
 * 往 contenteditable 写正文。
 *
 * 用 `evaluate` 直接设 innerText 再派发 InputEvent,**不用** `locator.fill()`:
 * fill 在 contenteditable 上会走输入法路径,中文会被 IME 截断/乱序;直接写 DOM 再手动
 * 派发 input 事件,React 的受控组件才收得到变更。(这个坑在未合并的 feat/automation-v2
 * 分支上踩过,搬过来。)
 */
async function fillContentEditable(page: Page, locator: ReturnType<Page["locator"]>, text: string): Promise<void> {
  await locator.click();
  // `ControlOrMeta` 而不是 `Meta`:后者是 mac 专用的 ⌘,在 Windows 上按下的是 Win 键 ——
  // 全选不会发生,这一步静默变成空操作。(眼下影响小,下面是整段覆写 innerText;
  // 但「mac 上有效、Windows 上悄悄没做」这种差异不该留在自动化路径里。)
  await page.keyboard.press("ControlOrMeta+A").catch(() => {});
  await locator.evaluate((el, value) => {
    const node = el as HTMLElement;
    node.innerText = value;
    node.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }, text);
}

export class ZhihuAdapter implements PlatformAdapter {
  readonly channel: Channel = "zhihu";

  /**
   * 登录态判定:顶栏是头像(已登录)还是「登录」按钮(未登录)。
   * 打开首页看,比先 goto 一个创作页再看跳转更稳 —— 知乎的登录拦截方式不止一种。
   */
  private async checkLoggedIn(page: Page): Promise<AdapterResult<true>> {
    if (await pickFirst(page, ZHIHU.loggedIn, 8_000)) return { ok: true, value: true };
    return { ok: false, needsUserAction: "未检测到知乎登录态,请在打开的窗口中登录后再试" };
  }

  async ensureSession(ctx: DesktopAdapterContext): Promise<AdapterResult<true>> {
    const page = await ctx.context.newPage();
    try {
      await page.goto(ZHIHU.homeUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await humanSleep(800, 1600);
      return await this.checkLoggedIn(page);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * 辅助发布预填(半自动):填好表单但**故意不点发布**,窗口留给用户复核后自己点。
   *
   * 这是 M2 的既定口径(docs/03-Roadmap.md 决策 5:合规必须人工复核 —— 用户在平台上发
   * 违禁内容会封号),所以知乎也走这条,不走全自动的 publishNote。
   *
   * 知乎是**第一个「一个渠道多种形态」的渠道**,所以这里要按 `input.format` 分支
   * (小红书只有"笔记"一种,以前不需要)。
   */
  async prefillNote(ctx: DesktopAdapterContext, input: PublishJobPayload): Promise<AdapterResult<true>> {
    const format = input.format ?? "note";

    // ⚠️ 「回答」目前**做不了,而且不该猜**:知乎的回答必须落在**某个问题**下,但
    // PublishJobPayload 里没有「目标问题」这个信息 —— 生成引擎产出的 answer 只是
    // "回答体裁的正文",不含问题。
    //
    // 补它要先由产品定「问题从哪来」(选题里带?用户手填?从赛道推荐里挑?)。在那之前
    // **不做静默降级**:默默发到想法页,用户会以为自己答了题、实际上帖子挂在另一个地方。
    if (format === "answer") {
      return {
        ok: false,
        needsUserAction:
          "知乎「回答」需要先确定目标问题;当前版本请手动在知乎作答,或改用文章 / 想法形态",
      };
    }

    const isArticle = format === "article";
    const page = await ctx.context.newPage();
    try {
      await page.goto(isArticle ? ZHIHU.articleCreateUrl : ZHIHU.pinCreateUrl, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      await humanSleep(1500, 3000);

      // 先判登录:否则后面会在「找不到编辑器」上白等,而且给出的提示会指错方向
      const login = await this.checkLoggedIn(page);
      if (!login.ok) return login;

      if (isArticle) {
        // 文章多一个**必填**的标题框 —— 不填的话「发布」按钮是灰的,用户会以为是没填好
        const title = await pickFirst(page, ZHIHU.article.title, 20_000);
        if (!title) {
          return { ok: false, needsUserAction: "没找到知乎文章标题框(可能页面改版);请手动发布这一篇" };
        }
        await title.fill(input.title.slice(0, 100));
        await humanSleep(400, 900);
      }

      const editor = await pickFirst(
        page,
        isArticle ? ZHIHU.article.editor : ZHIHU.pin.editor,
        30_000,
      );
      if (!editor) {
        return {
          ok: false,
          needsUserAction: `没找到知乎${isArticle ? "文章" : "想法"}编辑器(可能页面改版);请手动发布这一条`,
        };
      }

      await fillContentEditable(page, editor, input.body);
      await humanSleep(500, 1200);

      return { ok: true, value: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    // 成功路径**不关页面**:窗口留给用户复核后手动点发布(与 xhs prefillNote 同约定)。
    // 关掉就等于把用户刚填好的表单销毁了。
  }

  // ── 以下尚未接通,行为与原先的 ZhihuAdapterStub 一致(返回「即将开放」)──
  // 逐个替换即可,调用方(registry / publisher / commentCollect)不用改。

  /** TODO:全自动发布。半自动已由 prefillNote 覆盖,这条按需再做 */
  async publishNote(
    _ctx: DesktopAdapterContext,
    _input: PublishJobPayload,
  ): Promise<AdapterResult<{ noteUrl: string }>> {
    return NOT_READY;
  }

  /**
   * 账号绑定:强制出登录态 → 轮询等用户登录 → cookie 落盘。
   *
   * 与 `ensureSession` 的分工(同 xhs 的约定):
   * - `ensureSession`:快速 check cookie 还在不在(快、用完关 page)
   * - `loginAndBind`:**真绑定**(慢,页面一直开着等用户操作,默认 5 分钟)
   *
   * **删 profileDir 是有意的**:本机浏览器若已登录过知乎,访问首页会直接复用 session
   * (知乎的登录是**弹框**不是跳转),用户看不到任何需要操作的东西 —— 于是拿到一个假的
   * 「已绑定」。连根删掉 + clearCookies 才能保证真的出登录态。
   *
   * 安全性:profileDir 是**账号级**的(`accountBind` 为每个账号建一个目录),
   * 所以这里删不到别的账号(例如小红书的)登录态。
   */
  async loginAndBind(
    ctx: DesktopAdapterContext,
    opts?: { timeoutMs?: number; onUrl?: (url: string) => void },
  ): Promise<AdapterResult<{ cookiePath: string; profileUrl: string }>> {
    const timeoutMs = opts?.timeoutMs ?? 5 * 60_000;
    const page = await ctx.context.newPage();
    const identity = watchBindingIdentity(page, "zhihu");
    try {
      await ctx.context.clearCookies({ domain: ".zhihu.com" });

      // 知乎未登录访问首页是**弹登录框**,不跳转 —— 所以不能像 xhs 那样靠 URL 判成功,
      // 只能轮询顶栏头像(与 checkLoggedIn 同一判据)。
      await page.goto(ZHIHU.homeUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
      opts?.onUrl?.(page.url());

      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if ((await this.checkLoggedIn(page)).ok) {
          // cookie 由 playwright 的 persistent context 自动落盘到 userDataDir
          // (DesktopAdapterContext 是 core AdapterContext 的扩展 → 字段叫 userDataDir,不是 profileDir)
          return { ok: true, value: { cookiePath: ctx.userDataDir, profileUrl: await identity.read() } };
        }
        await humanSleep(1500, 2500);
      }
      return { ok: false, needsUserAction: "5 分钟内没检测到知乎登录,请重试" };
    } catch (err) {
      return { ok: false, error: `绑定失败:${err instanceof Error ? err.message : String(err)}` };
    } finally {
      identity.dispose();
      await page.close().catch(() => {});
    }
  }

  /**
   * 单条内容指标(24h / 72h 健康监测用)。
   *
   * 知乎的回答 / 想法 / 文章三种形态的**数据都在各自的内容页上**,所以直接开 noteUrl 抓,
   * 不像 xhs 那样有独立的创作后台页。
   *
   * ⚠️ **选择器为经验值,首次接通必须实测** —— 本仓库还没在真实知乎账号上跑过这条路径。
   */
  async readNoteMetrics(
    ctx: DesktopAdapterContext,
    noteUrl: string,
  ): Promise<AdapterResult<NoteMetrics>> {
    const page = await ctx.context.newPage();
    try {
      await page.goto(noteUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await humanSleep(1200, 2500);

      const login = await this.checkLoggedIn(page);
      if (!login.ok) return notLoggedIn<NoteMetrics>(login);

      const text = await page.locator("body").innerText();
      return { ok: true, value: { ...parseZhihuNoteMetrics(text), capturedAt: Date.now() } };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * 账号级指标。入口是知乎**创作中心**。
   *
   * ⚠️ **URL 与选择器为经验值,首次接通必须实测** —— 本仓库还没在真实知乎账号上跑过
   * 这条路径。失效时按文件头的排查顺序处理。
   */
  /**
   * 读账号级数据 —— **打开的是该账号的个人主页,不是创作中心**(理由见 `parseZhihuProfileStats`)。
   *
   * 所以本方法**依赖 `opts.profileUrl`**:没有它就不知道该打开谁的主页。缺链接时明确报错
   * 并指向补链接的入口,而不是退回去读创作中心 —— 那条路能"读出数",但读出来的是错的。
   */
  async readAccountStats(
    ctx: DesktopAdapterContext,
    opts?: { profileUrl?: string | null },
  ): Promise<AdapterResult<AccountStats>> {
    const slug = zhihuId(opts?.profileUrl ?? null, "account");
    if (!slug) {
      return {
        ok: false,
        error: "请先保存该知乎账号的本人主页链接(数据中心 → 浏览器采集 → 用于核对身份的账号主页)",
      };
    }

    const page = await ctx.context.newPage();
    try {
      // 用**规范化后的地址**:用户填的原串可能带 query / 跟踪参数,别直接丢给 goto
      await page.goto(`https://www.zhihu.com/people/${slug}`, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      await humanSleep(1500, 3000);

      const login = await this.checkLoggedIn(page);
      if (!login.ok) return notLoggedIn<AccountStats>(login);

      const text = await page.locator("body").innerText();
      // 周期统计是**附加**的:读不到不该让这次刷新失败(累计值那一半仍然有效)。
      // 读得到就一起带回去,读不到就留空 —— 上层会保留旧快照,不会用空值覆盖。
      const creatorOverview = await readZhihuOverview(page, slug);
      return { ok: true, value: { ...parseZhihuProfileStats(text), capturedAt: Date.now(), creatorOverview } };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * 读取一条内容下的评论(roadmap §7:LLM 聚类 / 高意向 → AI 回复草稿)。
   *
   * 与 xhs 的差别:知乎的评论直接展开在内容页下方,不需要先点开评论面板。
   * 但知乎**没有 `data-id` 这类稳定 id**,所以按契约允许的 fallback 用「作者 + 正文」的
   * hash —— **绝不能用 DOM 下标**:滚动后顺序会变,那会让同一批评论每次都被算成新的,
   * 上层去重就失效了(契约注释里点名了这件事)。
   *
   * ⚠️ **选择器为经验值,首次接通必须实测。**
   */
  async readComments(
    ctx: DesktopAdapterContext,
    noteUrl: string,
    opts?: ReadCommentsOptions,
  ): Promise<AdapterResult<CommentsPage>> {
    const maxItems = opts?.maxItems ?? 100;
    const scrollIntervalMs = opts?.scrollIntervalMs ?? 1500;
    const maxScrollRounds = opts?.maxScrollRounds ?? 20;

    const page = await ctx.context.newPage();
    try {
      await page.goto(noteUrl, { waitUntil: "networkidle", timeout: 30_000 });
      await humanSleep(1200, 2400);

      const login = await this.checkLoggedIn(page);
      if (!login.ok) return notLoggedIn<CommentsPage>(login);

      const collected = new Map<string, CommentItem>();

      for (let round = 0; round < maxScrollRounds; round++) {
        const before = collected.size;
        const batch = await page.evaluate((): CommentItem[] => {
          // ⚠️ helper 必须定义在 callback **内**:Playwright 会把整个函数序列化后送进页面,
          // outer-scope 的绑定在那里不存在(会报 `xxx is not defined`)。xhs 那边踩过这个坑。
          function hashText(s: string): number {
            let h = 0;
            for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
            return Math.abs(h);
          }
          function parseRelativeTime(s: string): number | null {
            if (!s) return null;
            const absolute = Date.parse(s);
            if (!Number.isNaN(absolute)) return absolute;
            const m = s.match(/(\d+)\s*(秒|分钟|小时|天|周|月)前/);
            if (!m) return null;
            const unitMs: Record<string, number> = {
              秒: 1000,
              分钟: 60_000,
              小时: 3_600_000,
              天: 86_400_000,
              周: 604_800_000,
              月: 2_592_000_000,
            };
            return Date.now() - Number(m[1]) * (unitMs[m[2]] ?? 0);
          }

          const out: CommentItem[] = [];
          const nodes = document.querySelectorAll(
            ".CommentItem, .Comments-item, .CommentList-item",
          );
          nodes.forEach((node) => {
            const el = node as HTMLElement;
            const body = (
              el.querySelector(".CommentContent, .RichText, .CommentItem-body")?.textContent ?? ""
            ).trim();
            if (!body) return;
            const author = (
              el.querySelector(".CommentItem-author, .UserLink-link, .AuthorInfo")?.textContent ?? ""
            ).trim();
            const likes = (
              el.querySelector(".CommentItemVote, .VoteButton")?.textContent ?? ""
            ).replace(/[^\d]/g, "");
            const time = (
              el.querySelector(".CommentItem-time, time, .CommentItem-date")?.textContent ?? ""
            ).trim();

            out.push({
              id: `zh_${hashText(`${author}|${body}`)}`,
              authorName: author || "知乎用户",
              bodyText: body,
              createdAt: parseRelativeTime(time) ?? Date.now(),
              likesCount: likes ? Number(likes) : undefined,
            });
          });
          return out;
        });

        for (const c of batch) collected.set(c.id, c);
        if (collected.size >= maxItems) break;
        if (collected.size === before) break; // 本轮没新增 → 到底了

        // 知乎的评论在页面下方继续展开,滚到底即可(xhs 要多滚一次评论容器,知乎不用)
        await page.evaluate(() => {
          window.scrollTo({
            top: document.body.scrollHeight,
            behavior: "instant" as ScrollBehavior,
          });
        });
        await humanSleep(scrollIntervalMs, scrollIntervalMs * 1.5);
      }

      const items = [...collected.values()].slice(0, maxItems);
      return {
        ok: true,
        value: {
          items,
          hasMore: collected.size >= maxItems,
          truncated: items.length >= maxItems,
        },
      };
    } catch (err) {
      return { ok: false, error: `读评论失败:${err instanceof Error ? err.message : String(err)}` };
    } finally {
      await page.close().catch(() => {});
    }
  }
}

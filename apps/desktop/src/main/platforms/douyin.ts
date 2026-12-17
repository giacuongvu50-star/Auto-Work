// 引力场 Gravity · 抖音平台适配器(desktop 端)
//
// 已实现扫码绑定和本人主页累计账号数据读取。预填发布、评论等方法仍走 stub。
//
// ## 那句「需要企业资质认证」拦错了东西
//
// stub 里所有方法(含 `loginAndBind`)统一返「抖音需要企业资质认证,商业评估后立项」——
// 但**企业资质说的是抖音开放平台 API 的门槛**,与「在自己的浏览器里扫码登录」毫无关系。
// 后果是抖音连账号都绑不上:`AccountsCenter` 按 `adapter` 能力位分叉,没有它就只能手填
// 主页链接。而手填的主页链接正是发布时 `expectedAccountId` 的唯一来源(服务端
// `extensionPublishRepo` 用 `idParserFor(channel).account(profileUrl)` 算),填错一个字符,
// 身份闸门就会在真机上报「账号不一致」,而没人会想到问题出在几天前的绑定表单里。
//
// ## 登录形态(2026-09-28 实机确认,不是推测)
//
// - 未登录访问 `https://creator.douyin.com/`:**地址不变**,页面上出现二维码;
// - 扫码之后**还要一次短信验证码**确认;
// - 登录成功后跳到 `https://creator.douyin.com/creator-micro/home`。
//
// 所以「登录成功」用 **URL 判据**(与小红书同款,比知乎那种弹框登录好判):
// 路径从 `/` 变成 `/creator-micro/*` 就是成了。

import { douyinId, type Channel } from "@gravity/core";
import { douyinProfileUrlOf, douyinSecUidFromRequestUrl } from "@gravity/core/platforms/douyin-identity";
import { DouyinAdapterStub } from "@gravity/core/platforms/douyin";
import type { AccountStats, AdapterResult } from "@gravity/core/platforms/adapter";
import type { PlatformAdapter } from "@gravity/core/platforms/adapter";
import type { DesktopAdapterContext } from "./adapter-runtime";
import type { Response } from "playwright-core";
import { readDouyinPeriod } from './creator-period';

/** 登录入口。未登录时这一页直接显示二维码,不跳转 —— 所以不存在「专门的 /login 页」 */
const DOUYIN_LOGIN_URL = "https://creator.douyin.com/";
const DOUYIN_MAIN_URL = "https://www.douyin.com/";
const DOUYIN_SELF_PROFILE_PATH = "/aweme/v1/web/user/profile/self/";
/** 登录成功后的落点前缀(实机:`/creator-micro/home`) */
const CREATOR_MICRO_PREFIX = "/creator-micro/";
/**
 * 登录判成功之后,**再给那条身份请求多少时间**。
 *
 * 用户这时已经扫完码、过完短信,浏览器还开着,多等十几秒不碍事;而等不到的代价是
 * 主页链接空着,发布时身份闸门没有对照物(2026-09-28 实机就是这么空的)。
 */
const IDENTITY_WAIT_MS = 15_000;
const MAIN_SITE_WAIT_MS = 60_000;

/** 主站只接受明确标为“我”的账号入口，不按侧栏位置猜测本人。 */
const SELF_PROFILE_SELECTOR = "a[href*='/user/']";

function mainSiteProfileUrl(hrefs: string[]): string | null {
  const ids = new Set(hrefs.map((href) => douyinId(href, "account")).filter((id): id is string => Boolean(id)));
  return ids.size === 1 ? douyinProfileUrlOf([...ids][0]) : null;
}

function profileCount(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  if (typeof value !== "string") return undefined;
  const match = value.trim().replaceAll(",", "").match(/^(\d+(?:\.\d+)?)\s*(万|亿)?$/);
  if (!match) return undefined;
  const count = Math.round(Number(match[1]) * (match[2] === "亿" ? 100_000_000 : match[2] === "万" ? 10_000 : 1));
  return Number.isSafeInteger(count) ? count : undefined;
}

/** 只接收与登记主页 sec_uid 完全一致的用户资料响应。 */
function accountStatsFromProfilePayload(payload: unknown, expectedId: string): Omit<AccountStats, "capturedAt"> | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as { status_code?: unknown; user?: Record<string, unknown> };
  const user = body.user;
  if (body.status_code !== 0 || !user || (user.sec_uid ?? user.secUid) !== expectedId) return null;
  const stats = {
    followerCount: profileCount(user.follower_count),
    followingCount: profileCount(user.following_count),
    noteCount: profileCount(user.aweme_count),
    totalLikes: profileCount(user.total_favorited),
  };
  return Object.values(stats).some(value => value !== undefined) ? stats : null;
}

/** 页面可见的「关注 / 粉丝 / 获赞」三连数字才作为后备来源，避免拾取推荐作品的数据。 */
function accountStatsFromProfileText(text: string): Omit<AccountStats, "capturedAt"> | null {
  const header = text.slice(0, 1500);
  const triplet = header.match(/关注\s*([\d,.]+\s*(?:万|亿)?)\s*粉丝\s*([\d,.]+\s*(?:万|亿)?)\s*获赞\s*([\d,.]+\s*(?:万|亿)?)/);
  if (!triplet) return null;
  const followingCount = profileCount(triplet[1]);
  const followerCount = profileCount(triplet[2]);
  const totalLikes = profileCount(triplet[3]);
  if (followingCount === undefined || followerCount === undefined || totalLikes === undefined) return null;
  const works = header.match(/(?:^|\n)作品\s*([\d,.]+\s*(?:万|亿)?)/);
  return { followingCount, followerCount, totalLikes, ...(works ? { noteCount: profileCount(works[1]) } : {}) };
}

/** /user/self 是所有登录用户共用的别名；只保存接口确认的真实 sec_uid。 */
export function douyinProfileUrlFromSelfPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as { status_code?: unknown; user?: { sec_uid?: unknown; secUid?: unknown } };
  if (body.status_code !== 0 || !body.user || typeof body.user !== "object") return null;
  const secUid = body.user.sec_uid ?? body.user.secUid;
  return typeof secUid === "string" ? douyinProfileUrlOf(secUid) : null;
}

/** 从那条请求的 URL 里取出本人主页链接;不是那条、或形状不对就返 null(不猜)。
 *
 * 判据在 core 的 `douyin-identity.ts`(**扩展那侧也用它**)—— 两边各写一份的话,
 * 平台哪天换了路径就会出现「绑定时认得出、发布时认不出」这种最难查的不一致。 */
export function douyinProfileUrlFromRequest(url: string): string | null {
  return douyinProfileUrlOf(douyinSecUidFromRequestUrl(url));
}

export class DouyinAdapter extends DouyinAdapterStub implements PlatformAdapter {
  readonly channel: Channel = "douyin";

  async readAccountStats(ctx: DesktopAdapterContext, opts?: { profileUrl?: string | null }): Promise<AdapterResult<AccountStats>> {
    const ownId = douyinId(opts?.profileUrl ?? null, "account");
    if (!ownId) return { ok: false, error: "请先确认并保存该抖音账号的本人主页链接" };
    const page = ctx.context.pages()[0] ?? await ctx.context.newPage();
    let fromResponse: Omit<AccountStats, "capturedAt"> | null = null;
    const pending = new Set<Promise<void>>();
    const onResponse = (response: Response) => {
      let url: URL;
      try { url = new URL(response.url()); } catch { return; }
      if (url.origin !== DOUYIN_MAIN_URL.slice(0, -1) || !url.pathname.includes("/user/profile/") || !response.ok()) return;
      const job = response.json().then(payload => {
        fromResponse = accountStatsFromProfilePayload(payload, ownId) ?? fromResponse;
      }).catch(() => {});
      pending.add(job);
      void job.finally(() => pending.delete(job));
    };
    ctx.context.on("response", onResponse);
    try {
      await page.goto(douyinProfileUrlOf(ownId)!, { waitUntil: "domcontentloaded", timeout: 45_000 });
      if (douyinId(page.url(), "account") !== ownId) return { ok: false, error: "抖音未打开所选账号的主页，请检查登录状态后重试" };
      for (let i = 0; i < 60 && !fromResponse; i++) {
        if (accountStatsFromProfileText(await page.locator("body").innerText())) break;
        if (i === 30) await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 });
        await page.waitForTimeout(500);
      }
      await Promise.allSettled([...pending]);
      const visible = accountStatsFromProfileText(await page.locator("body").innerText());
      const stats = fromResponse || visible ? { ...visible, ...Object.fromEntries(Object.entries(fromResponse ?? {}).filter(([, value]) => value !== undefined)) } : null;
      if (!stats) return { ok: false, error: "已打开抖音主页，但没有读到可确认的粉丝等数据；请检查页面是否完成加载" };
      const creatorOverview = await readDouyinPeriod(ctx.context, ownId);
      return { ok: true, value: { ...stats, creatorOverview, capturedAt: Date.now() } };
    } catch (err) {
      return { ok: false, error: `读取抖音账号数据失败：${err instanceof Error ? err.message : String(err)}` };
    } finally {
      ctx.context.off("response", onResponse);
    }
  }

  /**
   * 扫码绑定:开登录页 → 等用户扫码 + 过短信验证 → cookie 由 persistent context 自落盘。
   *
   * **启动浏览器前清空 profile**(由 accountBind 调用 launchContext 时执行):本机若登录过抖音,
   * 直接访问创作中心会复用 session,用户什么都不用做就「绑定成功」了 —— 那是个**假阳性**,
   * 拿到的是上一个账号的登录态。不能在浏览器启动后删除它正在使用的目录。
   */
  async loginAndBind(
    ctx: DesktopAdapterContext,
    // `identityWaitMs` 只是给测试用的旋钮(接口里没有,调用方不必知道)——
    // 真跑的时候用默认的 15 秒；mainSiteWaitMs 也仅用于测试缩短等待
    opts?: { timeoutMs?: number; onUrl?: (url: string) => void; identityWaitMs?: number; mainSiteWaitMs?: number },
  ): Promise<AdapterResult<{ cookiePath: string; profileUrl?: string }>> {
    // 调用方(`accountBind.ts`)目前恒传 5 分钟。抖音比另外两家多一步短信验证,时间更紧,
    // 所以超时文案里要**说明还有短信这一步**,否则用户只会以为是扫码没扫上。
    const timeoutMs = opts?.timeoutMs ?? 5 * 60_000;
    // 复用第一个 page 而不是 newPage():后者会开一个用户看不见的后台 tab,
    // 表现成「浏览器弹出来了,但二维码在另一个标签页里」
    const pages = ctx.context.pages();
    const page = pages[0] ?? (await ctx.context.newPage());
    for (let i = 1; i < pages.length; i++) await pages[i].close().catch(() => {});

    // 在导航前监听整个 context：页面请求及 service worker 请求都可能带这条身份 URL。
    // 只接受 core 中严格限定的 check/user 路径，不从普通作品/作者请求猜本人身份。
    let profileUrl: string | null = null;
    const onRequest = (req: { url: () => string }) => {
      if (!profileUrl) profileUrl = douyinProfileUrlFromRequest(req.url());
    };
    const onResponse = async (response: Response) => {
      if (profileUrl) return;
      try {
        const url = new URL(response.url());
        if (url.origin !== "https://www.douyin.com" || url.pathname !== DOUYIN_SELF_PROFILE_PATH || !response.ok()) return;
        profileUrl = douyinProfileUrlFromSelfPayload(await response.json());
      } catch { /* 非 JSON 或页面离开时忽略，后续继续探测 */ }
    };
    ctx.context.on?.("request", onRequest);
    ctx.context.on?.("response", onResponse);
    page.on("request", onRequest);

    // 页面导航时若监听器错过了早期请求，从已加载页面的资源记录补读；不发新请求。
    const readResourceEntries = async () => {
      try {
        const urls = await page.evaluate(() =>
          performance.getEntriesByType("resource").map((entry) => entry.name),
        );
        for (const url of urls) {
          const found = douyinProfileUrlFromRequest(url);
          if (found) { profileUrl = found; break; }
        }
      } catch { /* 页面可能正处在扫码后的导航中，下一轮再读 */ }
    };

    let lastSelfProbeAt = 0;
    const readMainSiteSelfLink = async (): Promise<string | null> => {
      for (const sitePage of ctx.context.pages()) {
        try {
          if (new URL(sitePage.url()).origin !== "https://www.douyin.com") continue;
          if (Date.now() - lastSelfProbeAt >= 3_000) {
            lastSelfProbeAt = Date.now();
            // 同源只读的“当前用户资料”接口，可把 /user/self 解析成真实账号 ID。
            const payload = await sitePage.evaluate(async (path) => {
              const controller = new AbortController();
              const timeout = setTimeout(() => controller.abort(), 5_000);
              try {
                const response = await fetch(path, { credentials: "include", signal: controller.signal });
                return response.ok ? await response.json() : null;
              } catch { return null; }
              finally { clearTimeout(timeout); }
            }, DOUYIN_SELF_PROFILE_PATH);
            const selfProfile = douyinProfileUrlFromSelfPayload(payload);
            if (selfProfile) return selfProfile;
          }
          // 地址栏的 /user/<id> 可能是任意视频作者，不能单凭导航后的 URL 判本人。
          const hrefs = await sitePage.evaluate((selector) => {
            if (location.origin !== "https://www.douyin.com") return [];
            const byLabel = [...document.querySelectorAll<HTMLAnchorElement>(selector)].filter((anchor) =>
              /^(我|我的|我的主页|个人主页)$/.test(
                (anchor.getAttribute("aria-label") || anchor.getAttribute("title") || anchor.textContent || "").trim(),
              ),
            );
            return byLabel.map((anchor) => anchor.href);
          }, SELF_PROFILE_SELECTOR);
          const found = mainSiteProfileUrl(hrefs);
          if (found) return found;
        } catch { /* 页面可能正在跳转，下一轮再读 */ }
      }
      return null;
    };

    try {
      await ctx.context.clearCookies({ domain: ".douyin.com" });

      await page.goto(DOUYIN_LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
      opts?.onUrl?.(page.url());
      if (!profileUrl) await readResourceEntries();

      // 判据只看地址,不看 DOM:平台改版换 class 名是常态,而小红书那条把「登录成功」绑在
      // class 名上的兜底 2026-09-17 就失效过一次 —— 扫码明明成功了,判定永不通过,
      // 5 分钟后账号被标 autoDisabled,用户看到的是「超时」。
      //
      // 假阳性由启动前重置 profile + `clearCookies` 兜底:未登录访客到不了 `/creator-micro/*`。
      const ok = await page
        .waitForFunction(
          (prefix: string) => {
            const h = location.hostname.toLowerCase();
            if (h !== "creator.douyin.com") return false;
            return location.pathname.toLowerCase().startsWith(prefix);
          },
          CREATOR_MICRO_PREFIX,
          { timeout: timeoutMs, polling: 1000 },
        )
        .then(() => true)
        .catch(() => false);

      if (!ok) {
        return {
          ok: false,
          needsUserAction: `${Math.round(timeoutMs / 60_000)} 分钟内没检测到抖音登录成功。扫码之后可能还需要一次短信验证码，请重试并留意手机`,
        };
      }
      opts?.onUrl?.(page.url());
      // **登录判成功之后还要再等那条请求** —— 2026-09-28 实机:账号绑上了(`autoDisabled=false`)
      // 而 `profile_url` 是空的。原因是时序:地址一进 `/creator-micro/*` 判据就通过了,
      // 而 `check/user` 是 SPA 启动之后才发的,那时我们已经 return 了。
      //
      // 有界等待,等不到就算了 —— **认不出主页链接不该让绑定失败**(用户仍可在数据中心补填),
      // 但也不能不等:不等的话这个功能在真机上等于不存在。
      const identityDeadline = Date.now() + (opts?.identityWaitMs ?? IDENTITY_WAIT_MS);
      while (!profileUrl && Date.now() < identityDeadline) {
        await readResourceEntries();
        if (!profileUrl) await new Promise((resolve) => setTimeout(resolve, 500));
      }
      // 第二跳：创作者中心确认登录后，用同一浏览器上下文打开抖音主站。
      // 已拿到 sec_uid 时直达本人主页；否则从主站的“我的”入口或用户进入的主页找链接。
      // 主站可能要求再次登录，或改版后不再暴露该入口；这时保留绑定但不写猜测的链接。
      if (profileUrl) {
        await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
        opts?.onUrl?.(page.url());
      } else {
        try {
          await page.goto(DOUYIN_MAIN_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
          opts?.onUrl?.(page.url());
          const mainSiteDeadline = Date.now() + (opts?.mainSiteWaitMs ?? MAIN_SITE_WAIT_MS);
          while (!profileUrl && Date.now() < mainSiteDeadline) {
            profileUrl = await readMainSiteSelfLink();
            if (!profileUrl) await new Promise((resolve) => setTimeout(resolve, 500));
          }
          if (profileUrl) {
            await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
            opts?.onUrl?.(page.url());
          }
        } catch { /* 主站打不开不影响已经完成的扫码绑定 */ }
      }
      // cookie 由 playwright 的 persistent context 自动落盘到 userDataDir
      return { ok: true, value: { cookiePath: ctx.userDataDir, ...(profileUrl ? { profileUrl } : {}) } };
    } catch (err) {
      return { ok: false, error: `绑定失败:${err instanceof Error ? err.message : String(err)}` };
    } finally {
      ctx.context.off?.("request", onRequest);
      ctx.context.off?.("response", onResponse);
      page.off?.("request", onRequest);
      await page.close().catch(() => {});
    }
  }
}

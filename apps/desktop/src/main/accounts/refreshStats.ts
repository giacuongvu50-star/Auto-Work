import type { Channel } from "@gravity/core";
import { hasCapability } from "@gravity/core/platforms/registry";
import { collectionBrowser, refreshAccountViaExtension } from "../collection";
import { readEmbeddedProfileStats } from "../collection/embeddedReads";
import { apiV1 } from "../apiClient";
import { chromium } from "playwright-core";
import { getAdapter } from "../platforms/registry";
import { makeDesktopContext, type DesktopAdapterContext } from "../platforms/adapter-runtime";
import { ensureChromiumProfileDir } from "./credentials";
import { launchContext } from "../publish/delivery/publisher";
import { updateMediaAccount, listMediaAccounts } from "../repo";

export interface RefreshAccountStatsResult {
  ok: boolean;
  /** 刷新后的 followerCount(成功时);undefined = 读不到这个字段(平台/页面没这数据) */
  followerCount?: number;
  followingCount?: number;
  noteCount?: number;
  totalLikes?: number;
  /** 失败原因(用户可读中文) */
  error?: string;
  message?: string;
}

/**
 * 这个渠道的账号刷新**走哪条路** —— `blocked` 表示现在读不到,连浏览器都不该开。
 *
 * 抽成纯函数是因为原先这里只有一句 `channel === "xiaohongshu"`,**其余一律走适配器** ——
 * 没有任何能力判断。抖音因此会:先弹出一个 Chromium 窗口(`headless: false`),再调
 * stub,最后把「抖音需要企业资质认证」甩给用户(2026-09-28 实机)。三件事都错:
 *
 * 1. 明知读不到还**把浏览器开出来**;
 * 2. 那句话是**错位**的 —— 企业资质说的是开放平台 API,与「读账号数据」无关
 *    (与 `loginAndBind` 上次栽的是同一个坑);
 * 3. 判据靠渠道名而不是能力位,每接一个渠道都要来这里改一处,必漏。
 */
export type RefreshRoute = "extension" | "adapter" | { blocked: string };

export function refreshRouteFor(channel: Channel): RefreshRoute {
  // 小红书与抖音复用已配对插件的登录态，不另开 Playwright 浏览器。
  if (channel === "xiaohongshu" || channel === "douyin") return "extension";
  // 其他渠道继续按独立的账号数据能力位选择适配器，发布能力另行判定。
  if (hasCapability(channel, "accountStats")) return "adapter";
  return {
    blocked:
      "这个渠道的账号数据读取还没实现；这不影响已完成的账号绑定。" +
      "粉丝数等数据请到平台上自行查看。",
  };
}

/**
 * 拉一次账号级数据并写回 DB。
 *
 * 同步:等读取与保存完成后返回。UI 可以 await,也可以 fire-and-forget。
 * 失败不抛(返 ok:false),调用方按需 toast/红框。
 */
const pendingStatsContexts = new Map<string, import("playwright-core").BrowserContext>();

export async function refreshAccountStats(accountId: string): Promise<RefreshAccountStatsResult> {
  const account = (await listMediaAccounts()).find((a) => a.id === accountId);
  if (!account) {
    return { ok: false, error: "账号不存在" };
  }
  if (account.id.startsWith("demo_offline_")) return { ok: false, error: "演示账号只展示本地模拟数据" };
  if (account.autoDisabled) {
    return { ok: false, error: "账号已停用,跳过刷新" };
  }

  const route = refreshRouteFor(account.channel);
  if (route === "extension") return refreshAccountViaExtension(accountId);
  if (typeof route === "object") return { ok: false, error: route.blocked };

  let context: import("playwright-core").BrowserContext | null = pendingStatsContexts.get(accountId) ?? null;
  let keepOpen = false;
  try {
    const contextKey = apiV1.getContextKey();
    let stats;
    if (collectionBrowser() === 'embedded' && (account.channel === 'zhihu' || account.channel === 'bilibili')) {
      stats = await readEmbeddedProfileStats(account, account.channel);
    } else {
      let profileDir: string;
      if (context) {
        profileDir = ensureChromiumProfileDir(account.id);
      } else if (account.channel === "douyin" || account.channel === "bilibili") {
        const launched = await launchContext(account);
        context = launched.context;
        profileDir = launched.profileDir;
      } else {
        profileDir = ensureChromiumProfileDir(account.id);
        context = await chromium.launchPersistentContext(profileDir, {
          headless: false,
          channel: "chrome",
          viewport: { width: 1280, height: 900 },
          locale: "zh-CN",
        });
      }
      const desktop: DesktopAdapterContext = makeDesktopContext(context, profileDir);
      // 把登记的主页链接传下去:知乎的账号数据在**个人主页**上(创作中心首页已经没有了,
      // 详见 zhihu.ts 的 parseZhihuProfileStats),adapter 需要它才知道该打开哪个页面。
      // 小红书不需要它(走创作者后台),传了也会被忽略。
      const result = await getAdapter(account.channel).readAccountStats(desktop, {
        profileUrl: account.profileUrl,
      });
      if (!result.ok || !result.value) {
        keepOpen = true;
        pendingStatsContexts.set(accountId, context);
        context.once("close", () => pendingStatsContexts.delete(accountId));
        await context.pages()[0]?.bringToFront().catch(() => {});
        return { ok: false, error: `${result.error ?? "读账号数据失败"}。页面已保留，请完成登录或检查页面后再次读取` };
      }
      stats = result.value;
    }
    const latest = (await listMediaAccounts()).find(a => a.id === accountId);
    if (apiV1.getContextKey() !== contextKey || !latest || latest.autoDisabled || latest.profileId !== account.profileId || latest.profileUrl !== account.profileUrl || latest.channel !== account.channel) throw Error('档案或账号绑定已变化，请重新读取');
    // 只写实际读到的字段，避免页面未提供某项时抹掉以前的累计数据。
    await updateMediaAccount(accountId, {
      ...(stats.followerCount !== undefined ? { followerCount: stats.followerCount } : {}),
      ...(stats.followingCount !== undefined ? { followingCount: stats.followingCount } : {}),
      ...(stats.noteCount !== undefined ? { noteCount: stats.noteCount } : {}),
      ...(stats.totalLikes !== undefined ? { totalLikes: stats.totalLikes } : {}),
      lastStatsSyncAt: stats.capturedAt,
      // 周期统计:**读到了才写** —— 留空会让 `?? null` 把服务端已有的旧快照抹掉,
      // 而「这次没读到」与「平台上没有这段数据」是两回事(前者不该毁掉后者)。
      // 数据中心那块面板显示的就是这个,不是上面那几个累计值。
      ...(stats.creatorOverview ? { creatorOverview: stats.creatorOverview } : {}),
    });
    return {
      ok: true,
      followerCount: stats.followerCount,
      followingCount: stats.followingCount,
      noteCount: stats.noteCount,
      totalLikes: stats.totalLikes,
    };
  } catch (err) {
    return {
      ok: false,
      error: `刷新账号数据异常:${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    if (context && !keepOpen) { pendingStatsContexts.delete(accountId); await context.close().catch(() => {}); }
  }
}

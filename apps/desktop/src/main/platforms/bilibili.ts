// 引力场 Gravity · B站平台适配器(desktop 端)
import { bilibiliId, type Channel } from "@gravity/core";
import { BilibiliAdapterStub } from "@gravity/core/platforms/bilibili";
import type { AccountStats, AdapterResult, PlatformAdapter } from "@gravity/core/platforms/adapter";
import type { DesktopAdapterContext } from "./adapter-runtime";
import { readBilibiliPeriod } from './creator-period';

const BILIBILI_CREATOR_URL = "https://member.bilibili.com/platform/home";

/**
 * 登录页跳回创作中心只是必要条件。还要有本次清空 Cookie 后重新获得的账号身份，
 * 才能把账号标为绑定成功；不能只靠“不在 passport 页”推断。
 */
export function bilibiliCreatorPage(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === "https://member.bilibili.com" && parsed.pathname.startsWith("/platform/");
  } catch {
    return false;
  }
}

/** 只从当前会话的身份 Cookie 生成本人主页，不读取页面上可能属于其他 UP 主的链接。 */
export function bilibiliProfileUrlFromCookies(cookies: readonly { name: string; value: string }[]): string | null {
  const mids = cookies.filter((cookie) => cookie.name === "DedeUserID").map((cookie) => cookie.value);
  const sessions = cookies.filter((cookie) => cookie.name === "SESSDATA" && cookie.value);
  // 同名 Cookie 可因 domain/path 不同返回多条；只有 mid 值冲突才构成身份歧义。
  if (!mids.length || new Set(mids).size !== 1 || !sessions.length || !/^\d{1,20}$/.test(mids[0]!)) return null;
  const url = `https://space.bilibili.com/${mids[0]}`;
  return bilibiliId(url, "account") === mids[0] ? url : null;
}

/** 个人空间导航栏的两项累计数据；只接受唯一标签和可解析的非负数。 */
export function bilibiliProfileStatsFromItems(items: readonly { label: string; value: string }[]): Omit<AccountStats, "capturedAt"> | null {
  const count = (label: string): number | null => {
    const matches = items.filter(item => item.label.trim() === label);
    if (matches.length !== 1) return null;
    const raw = matches[0]!.value.trim().replaceAll(",", "");
    const match = /^(\d+(?:\.\d+)?)\s*(万|亿)?$/.exec(raw);
    if (!match) return null;
    const value = Math.round(Number(match[1]) * (match[2] === "亿" ? 100_000_000 : match[2] === "万" ? 10_000 : 1));
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  };
  const followingCount = count("关注数");
  const followerCount = count("粉丝数");
  return followingCount === null || followerCount === null ? null : { followingCount, followerCount };
}

export class BilibiliAdapter extends BilibiliAdapterStub implements PlatformAdapter {
  readonly channel: Channel = "bilibili";

  async readAccountStats(ctx: DesktopAdapterContext, opts?: { profileUrl?: string | null }): Promise<AdapterResult<AccountStats>> {
    const mid = bilibiliId(opts?.profileUrl ?? null, "account");
    if (!mid) return { ok: false, error: "请先确认并保存该 B 站账号的本人主页链接" };
    const page = ctx.context.pages()[0] ?? await ctx.context.newPage();
    try {
      await page.goto(`https://space.bilibili.com/${mid}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      if (bilibiliId(page.url(), "account") !== mid) return { ok: false, error: "B 站未打开所选账号的主页，已停止读取" };
      await page.locator(".nav-statistics__item-num").first().waitFor({ state: "visible", timeout: 15_000 });
      const items = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".nav-statistics__item")].map(item => ({
        label: item.querySelector<HTMLElement>(".nav-statistics__item-text")?.textContent?.trim() ?? "",
        value: item.querySelector<HTMLElement>(".nav-statistics__item-num")?.getAttribute("title") || item.querySelector<HTMLElement>(".nav-statistics__item-num")?.textContent?.trim() || "",
      })));
      const stats = bilibiliProfileStatsFromItems(items);
      if (!stats) return { ok: false, error: "已打开 B 站主页，但未找到唯一的粉丝数和关注数，已停止写入" };
      const creatorOverview = await readBilibiliPeriod(ctx.context, mid);
      return { ok: true, value: { ...stats, creatorOverview, capturedAt: Date.now() } };
    } catch (err) {
      return { ok: false, error: `读取 B 站账号数据失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }

  async loginAndBind(
    ctx: DesktopAdapterContext,
    opts?: { timeoutMs?: number; onUrl?: (url: string) => void },
  ): Promise<AdapterResult<{ cookiePath: string; profileUrl?: string }>> {
    const timeoutMs = opts?.timeoutMs ?? 5 * 60_000;
    const pages = ctx.context.pages();
    const page = pages[0] ?? (await ctx.context.newPage());
    for (let i = 1; i < pages.length; i++) await pages[i].close().catch(() => {});

    try {
      // accountBind 为每个账号分配独立 profile。重绑时先清 Cookie，避免旧账号自动通过。
      await ctx.context.clearCookies();
      await page.goto(BILIBILI_CREATOR_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
      opts?.onUrl?.(page.url());

      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (bilibiliCreatorPage(page.url())) {
          const cookies = await ctx.context.cookies("https://member.bilibili.com");
          const profileUrl = bilibiliProfileUrlFromCookies(cookies);
          if (profileUrl) {
            opts?.onUrl?.(page.url());
            return { ok: true, value: { cookiePath: ctx.userDataDir, profileUrl } };
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return {
        ok: false,
        needsUserAction: "未能确认 B站创作中心登录身份。请完成扫码及可能出现的验证后重试；未确认前不会绑定账号",
      };
    } catch (err) {
      return { ok: false, error: `B站绑定失败:${err instanceof Error ? err.message : String(err)}` };
    } finally {
      await page.close().catch(() => {});
    }
  }
}

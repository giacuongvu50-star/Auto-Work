import { CHANNEL_LABELS, genId, idParserFor, normalizeExternalWork, type MediaAccount } from "@gravity/core";
import type { Response } from "playwright-core";
import { apiMode, apiV1 } from "../../apiClient";
import { launchContext } from "../../publish/delivery/publisher";
import { addPublishRecord, getActiveProfileId, listMediaAccounts, listPublishOverview } from "../../repo";
import { attachPublishRecordAccount } from "../../localRepo";

export interface ExternalWorkCandidate { url: string; title?: string }

async function ownAccount(accountId: string): Promise<MediaAccount> {
  const profileId = await getActiveProfileId();
  const account = (await listMediaAccounts()).find(a => a.id === accountId && a.profileId === profileId);
  if (!account) throw new Error("请选择当前档案中的媒体账号");
  if (!idParserFor(account.channel)?.account(account.profileUrl)) throw new Error(`请先确认并保存${CHANNEL_LABELS[account.channel]}本人主页链接`);
  return account;
}

async function discoverDouyin(account: MediaAccount): Promise<ExternalWorkCandidate[]> {
  const ownId = idParserFor("douyin")!.account(account.profileUrl)!;
  const ctx = await launchContext(account);
  const page = ctx.context.pages()[0] ?? await ctx.context.newPage();
  const found = new Map<string, ExternalWorkCandidate>();
  const add = (url: string, title?: string) => {
    const work = normalizeExternalWork("douyin", url);
    if (work && !found.has(work.noteId)) found.set(work.noteId, { url: work.url, title: title?.trim().slice(0, 200) || undefined });
  };
  const pending = new Set<Promise<void>>();
  const onResponse = (response: Response) => {
    let u: URL;
    try { u = new URL(response.url()); } catch { return; }
    if (u.origin !== "https://www.douyin.com" || !u.pathname.includes("/aweme/post/") || !response.ok()) return;
    const job = response.json().then((body: { aweme_list?: Array<{ aweme_id?: string; desc?: string; author?: { sec_uid?: string } }> }) => {
      for (const item of body.aweme_list ?? []) {
        if (item.author?.sec_uid !== ownId || !/^\d{18,20}$/.test(item.aweme_id ?? "")) continue;
        add(`https://www.douyin.com/video/${item.aweme_id}`, item.desc);
      }
    }).catch(() => {});
    pending.add(job);
    void job.finally(() => pending.delete(job));
  };
  ctx.context.on("response", onResponse);
  try {
    await page.goto(account.profileUrl!, { waitUntil: "domcontentloaded", timeout: 45_000 });
    const selfId = await page.evaluate(async () => {
      try {
        const response = await fetch("/aweme/v1/web/user/profile/self/", { credentials: "include" });
        const data = await response.json() as { status_code?: number; user?: { sec_uid?: string } };
        return data.status_code === 0 ? data.user?.sec_uid ?? null : null;
      } catch { return null; }
    });
    if (selfId && selfId !== ownId) throw new Error("扫描窗口登录的是另一个抖音账号。请在抖音主站切换到所选账号后重试");
    for (let n = 0; n < 8 && found.size < 100; n++) {
      const links = await page.locator("a[href*='/video/'], a[href*='/note/'], a[href*='modal_id=']").evaluateAll((els) =>
        els.map(el => ({ url: (el as HTMLAnchorElement).href, title: el.getAttribute("title") ?? el.textContent ?? "" })));
      for (const link of links) if (idParserFor("douyin")!.account(link.url) === ownId) add(link.url, link.title);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(900);
    }
    await Promise.allSettled([...pending]);
    return [...found.values()].slice(0, 100);
  } finally {
    ctx.context.off("response", onResponse);
    await ctx.context.close().catch(() => {});
  }
}

/** 只访问已绑定账号的作品列表页；候选仍由用户核对后确认导入。 */
async function discoverProfileWorks(account: MediaAccount): Promise<ExternalWorkCandidate[]> {
  const channel = account.channel;
  const ownId = idParserFor(channel)!.account(account.profileUrl)!;
  const routes = channel === "xiaohongshu"
    ? [`https://www.xiaohongshu.com/user/profile/${ownId}`]
    : channel === "bilibili"
      ? [`https://space.bilibili.com/${ownId}/video`, `https://space.bilibili.com/${ownId}/upload/video`]
      : [`https://www.zhihu.com/people/${ownId}/answers`, `https://www.zhihu.com/people/${ownId}/posts`, `https://www.zhihu.com/people/${ownId}/pins`];
  const ctx = await launchContext(account);
  const page = ctx.context.pages()[0] ?? await ctx.context.newPage();
  const found = new Map<string, ExternalWorkCandidate>();
  const add = (url: string, title?: string) => {
    const work = normalizeExternalWork(channel, url);
    if (work && !found.has(work.noteId)) found.set(work.noteId, { url: work.url, title: title?.trim().slice(0, 200) || undefined });
  };
  const pending = new Set<Promise<void>>();
  const onResponse = (response: Response) => {
    if (channel !== "bilibili" || !response.ok()) return;
    let url: URL;
    try { url = new URL(response.url()); } catch { return; }
    if (url.hostname !== "api.bilibili.com" || !url.pathname.includes("/x/space/wbi/arc/search") || url.searchParams.get("mid") !== ownId) return;
    const job = response.json().then((body: { code?: number; data?: { list?: { vlist?: Array<{ bvid?: string; title?: string; mid?: number }> } } }) => {
      if (body.code !== 0) return;
      for (const item of body.data?.list?.vlist ?? []) {
        if (item.mid !== undefined && String(item.mid) !== ownId) continue;
        if (item.bvid) add(`https://www.bilibili.com/video/${item.bvid}`, item.title);
      }
    }).catch(() => {});
    pending.add(job);
    void job.finally(() => pending.delete(job));
  };
  ctx.context.on("response", onResponse);
  try {
    for (const route of routes) {
      if (found.size >= 100) break;
      await page.goto(route, { waitUntil: "domcontentloaded", timeout: 45_000 });
      const ownPath = channel === "xiaohongshu" ? `/user/profile/${ownId}` : channel === "bilibili" ? `/${ownId}` : `/people/${ownId}`;
      if (channel === "xiaohongshu" && new URL(page.url()).pathname === "/login") {
        try {
          // 创作者中心与小红书主站可能使用不同登录态。保留窗口等用户完成主站扫码。
          await page.waitForURL(url => url.hostname === "www.xiaohongshu.com" && url.pathname === ownPath, { timeout: 5 * 60_000 });
        } catch {
          throw new Error("小红书主站尚未登录。请在扫描窗口完成登录，成功回到本人主页后重试");
        }
      }
      const onOwnPage = () => {
        const current = new URL(page.url());
        return current.hostname === new URL(route).hostname && (current.pathname === ownPath || current.pathname.startsWith(`${ownPath}/`));
      };
      // 知乎等 SPA 会在 domcontentloaded 后继续换 document；先给页面短暂稳定时间。
      for (let wait = 0; wait < 6 && !onOwnPage(); wait++) await page.waitForTimeout(500);
      if (!onOwnPage()) throw new Error(`${CHANNEL_LABELS[channel]}未打开所选账号的主页，当前页面：${page.url()}`);
      for (let n = 0; n < 8 && found.size < 100; n++) {
        // B站只接收带所选 mid 的投稿列表响应；空间页还会出现推荐视频，不能把它们算作本人作品。
        let scanned = false;
        for (let retry = 0; retry < 5 && !scanned; retry++) {
          try {
            if (!onOwnPage()) throw new Error(`${CHANNEL_LABELS[channel]}已离开所选账号主页，当前页面：${page.url()}`);
            if (channel !== "bilibili") {
              const selector = channel === "zhihu"
                ? ".Profile-mainColumn .List-item a[href], .Profile-main .List-item a[href], main .List-item a[href]"
                : ".notes-container .note-item a[href], #userPageContainer .note-item a[href]";
              const links = await page.locator(selector).evaluateAll(els =>
                els.map(el => ({ url: (el as HTMLAnchorElement).href, title: el.getAttribute("title") ?? el.textContent ?? "" })));
              for (const link of links) add(link.url, link.title);
            }
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
            scanned = true;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (!/Execution context was destroyed|navigation|Frame was detached/i.test(message) || retry === 4) throw error;
            await page.waitForTimeout(600);
          }
        }
        await page.waitForTimeout(900);
      }
    }
    await Promise.allSettled([...pending]);
    return [...found.values()].slice(0, 100);
  } finally {
    ctx.context.off("response", onResponse);
    await ctx.context.close().catch(() => {});
  }
}

export async function discoverExternalWorks(accountId: string): Promise<ExternalWorkCandidate[]> {
  const account = await ownAccount(accountId);
  return account.channel === "douyin" ? discoverDouyin(account) : discoverProfileWorks(account);
}

export async function importExternalWorks(accountId: string, works: ExternalWorkCandidate[]): Promise<{ imported: number; skipped: number }> {
  const account = await ownAccount(accountId);
  if (!works.length || works.length > 100) throw new Error("请选择 1 至 100 条作品");
  const ownId = idParserFor(account.channel)!.account(account.profileUrl)!;
  const normalized = works.map(work => {
    const parsed = normalizeExternalWork(account.channel, work.url);
    if (!parsed) throw new Error(`请填写完整的${CHANNEL_LABELS[account.channel]}作品链接`);
    if (parsed.authorId && parsed.authorId !== ownId) throw new Error("作品链接中的作者与所选账号不一致");
    return { ...parsed, title: work.title?.trim().slice(0, 200) };
  });
  if (apiMode()) return apiV1.importExternalWorks(accountId, normalized);
  const previous = await listPublishOverview();
  const conflicts = previous.find(item => item.record.channel === account.channel && item.record.accountId && item.record.accountId !== accountId && normalized.some(work => normalizeExternalWork(account.channel, item.record.url)?.noteId === work.noteId));
  if (conflicts) throw new Error(`已有作品属于另一个${CHANNEL_LABELS[account.channel]}账号`);
  const seen = new Set<string>();
  let imported = 0, skipped = 0;
  for (const work of normalized) {
    if (seen.has(work.noteId)) { skipped++; continue; }
    seen.add(work.noteId);
    const existing = previous.find(item => item.record.channel === account.channel && normalizeExternalWork(account.channel, item.record.url)?.noteId === work.noteId);
    if (existing) {
      if (!existing.record.accountId) attachPublishRecordAccount(existing.record.id, accountId, work.noteId);
      skipped++;
      continue;
    }
    await addPublishRecord({ id: genId("pub"), taskId: `external:${accountId}:${work.noteId}`, accountId, channel: account.channel, url: work.url, source: "external", title: work.title, platformNoteId: work.noteId, publishedAt: Date.now() });
    imported++;
  }
  return { imported, skipped };
}

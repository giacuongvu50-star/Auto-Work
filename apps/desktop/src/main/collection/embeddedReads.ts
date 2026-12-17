import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { idParserFor, parseVisibleCount, validateCollectionBatch, type MediaAccount, type CreatorOverview, type CollectionBatch, type CollectionTask, type ReferenceListTask } from '@gravity/core';
import { ACCOUNT_KEYS, type AccountReadTask } from '@gravity/core';
import type { PublishedNoteTask } from '@gravity/core';
import { douyinAccountMetrics, readDouyinAccount } from '../../../../extension/src/platforms/douyin-account';
import { collectZhihuOverview, parseZhihuProfileStats } from '../platforms/zhihu';
import { bilibiliProfileStatsFromItems } from '../platforms/bilibili';
import { bilibiliPeriodFromText } from '../platforms/creator-period';
import { activeBrowserWorkspace } from '../browserWorkspace';
import { runEmbeddedVision, type EmbeddedPage } from '../embeddedBrowserVision';
import { publishSites, verifyEmbeddedAccount } from './embeddedPlatformPublish';

export interface ReadScope { accountId: string; profileId: string; recordUrl?: string }
type Page = Pick<EmbeddedPage, 'contents' | 'signal' | 'check'>;
const zhihuManage = 'https://www.zhihu.com/creator/manage/creation/all?type=article';
async function scopedWorkspace(scope: ReadScope) {
  const workspace = await activeBrowserWorkspace();
  if (workspace.profileId !== scope.profileId) throw Error('采集档案已变化，请重新读取');
  return workspace;
}
async function readPage(page: Page, url: string, method: 'workMetrics' | 'favorites' | 'published' | 'accountStats', task: object, identity: string) {
  const source = await readFile(join(__dirname, 'embedded-receipt.js'), 'utf8');
  const target = new URL(url);
  const check = async () => {
    await page.check();
    const actual = new URL(page.contents.getURL());
    if (actual.origin !== target.origin || (actual.pathname.replace(/\/$/, '') !== target.pathname.replace(/\/$/, '') && !(target.origin === 'https://www.douyin.com' && target.pathname === '/user/self' && actual.pathname === '/user/' + encodeURIComponent(identity)))
        || [...target.searchParams].some(([k, v]) => actual.searchParams.get(k) !== v)) throw Error('页面已离开目标，请在内置浏览器确认登录或验证后重试');
  };
  await check();
  const call = 'gravityReceipt.' + method + '(' + JSON.stringify(task) + ',' + JSON.stringify(identity) + ')';
  const code = 'if (!globalThis.gravityReceipt) {' + source + '}\n' +
    'Promise.resolve().then(() => ' + call + ').then(value => ({value}), err => ({error: String(err.message || err).slice(0, 500)}))';
  const result = await page.contents.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
  await check();
  if (result.error) throw Error(result.error);
  return result.value;
}
async function readWorkPage(page: Page, url: string, task: CollectionTask) {
  const verify = () => verifyEmbeddedAccount(page, { channel: task.platform, expectedAccountId: task.expectedAccountId }, true);
  await verify();
  for (let attempt = 0; ; attempt++) {
    try {
      const result = validateCollectionBatch(await readPage(page, url, 'workMetrics', task, task.expectedAccountId));
      await verify();
      return result;
    } catch (error) {
      await page.check();
      if (attempt >= 5 || /账号|登录|离开|验证/.test(String(error))) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
}
export async function readEmbeddedWork(task: CollectionTask, signal: AbortSignal, background: boolean) {
  const workspace = await scopedWorkspace(task);
  const urls = {
    douyin: 'https://creator.douyin.com/creator-micro/work-management/work-detail/' + encodeURIComponent(task.noteId) + '?enter_from=content&tabKey=overview&metricKey=view_count',
    xiaohongshu: publishSites.xiaohongshu.receipts[0]!,
    bilibili: 'https://www.bilibili.com/video/' + encodeURIComponent(task.noteId),
    zhihu: zhihuManage.replace('=article', task.url.includes('/answer/') ? '=answer' : task.url.includes('/pin/') ? '=pin' : '=article'),
  };
  const url = urls[task.platform];
  const work = async (page: Page) => {
    let batch: CollectionBatch | undefined;
    try { batch = await readWorkPage(page, url, task); }
    catch (error) {
      if (!['douyin','bilibili'].includes(task.platform) || /账号|身份|登录|验证|离开|暂停/.test(String(error))) throw error;
    }
    const fallback = task.platform === 'douyin' ? task.url : task.platform === 'bilibili' ? publishSites.bilibili.receipts[0]! : undefined;
    if (fallback && (!batch || Object.values(batch.metrics).some(sample => sample.value === null))) {
      await page.check();
      try {
        await page.contents.loadURL(fallback);
        const other = await readWorkPage(page, fallback, task);
        if (!batch) return other;
        for (const key of ['views','likes','comments','favorites'] as const) {
          if (batch.metrics[key]?.value == null && other.metrics[key]) batch.metrics[key] = other.metrics[key]!;
        }
      } catch (error) {
        await page.check();
        if (!batch || /不一致|身份|登录|验证|离开|暂停/.test(String(error))) throw error;
      }
    }
    if (!batch) throw Error('没有读到可核对的作品指标');
    return validateCollectionBatch(batch);
  };
  return background ? workspace.receipt(url, task.accountId, signal, work) : workspace.task(url, task.accountId, signal, work, { reuse: "exact", refresh: true });
}
export async function readEmbeddedStats(task: AccountReadTask, scope: ReadScope) {
  const workspace = await scopedWorkspace(scope);
  const channel = task.platform ?? 'xiaohongshu';
  const url = channel === 'douyin' ? 'https://www.douyin.com/user/self' : 'https://creator.xiaohongshu.com/new/home';
  return workspace.task(url, scope.accountId, AbortSignal.timeout(90_000), async page => {
    const verify = async () => {
      if (![new URL(url).pathname, ...(channel === 'douyin' ? ['/user/' + encodeURIComponent(task.expectedAccountId)] : [])].includes(new URL(page.contents.getURL()).pathname)) throw Error('请在本人账号统计页面读取');
      return verifyEmbeddedAccount(page, { channel, expectedAccountId: task.expectedAccountId }, true);
    };
    const body = await verify();
    if (channel === 'douyin') {
      const metrics = douyinAccountMetrics(body);
      if (metrics && ACCOUNT_KEYS.some(key => metrics[key].precision === "exact")) return readDouyinAccount(url, task, { id: task.expectedAccountId, metrics });
    } else {
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          const result = await readPage(page, url, 'accountStats', task, task.expectedAccountId);
          await verify();
          return result;
        } catch (error) {
          await page.check();
          if (/账号|登录|身份|验证|离开/.test(String(error))) throw error;
          if (attempt < 5) await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
    }
    const data = await runEmbeddedVision(page, { mode: 'read', fields: {}, allowedOrigins: [new URL(url).origin], verify: async () => { await verify(); },
      goal: '读取当前本人主页累计统计。只抄数字原文，保留万、亿，缺失填 null。返回 followerCount 粉丝、followingCount 关注、noteCount 作品、totalLikes 获赞；获赞与收藏合计或周期新增填 null。' });
    await verify();
    const metrics = Object.fromEntries(ACCOUNT_KEYS.map(key => [key, parseVisibleCount(typeof data[key] === 'string' && !(channel === 'xiaohongshu' && (key === 'totalLikes' || key === 'noteCount')) ? data[key] as string : null)]));
    return { protocolVersion: task.protocolVersion, ...(task.platform ? { platform: task.platform } : {}), taskId: task.taskId, loggedAccountId: task.expectedAccountId, sourceAccountId: task.expectedAccountId, metrics };
  }, { reuse: "exact", refresh: true });
}
export async function readEmbeddedFavorites(task: ReferenceListTask, scope: ReadScope) {
  const workspace = await scopedWorkspace(scope);
  const url = task.platform === 'xiaohongshu' ? 'https://www.xiaohongshu.com/user/profile/' + encodeURIComponent(task.expectedAccountId) + '?tab=fav&subTab=note'
    : 'https://www.douyin.com/user/self?from_tab_name=main&showTab=favorite_collection';
  return workspace.task(url, scope.accountId, AbortSignal.timeout(60_000), async page => {
    const verify = () => verifyEmbeddedAccount(page, { channel: task.platform, expectedAccountId: task.expectedAccountId }, true);
    await verify();
    const result = await readPage(page, url, 'favorites', task, task.expectedAccountId);
    await verify();
    if (result.loggedAccountId && result.loggedAccountId !== task.expectedAccountId) throw Error('收藏页面与登录账号不一致');
    return { items: result.items, sourcePage: result.sourcePage, capturedAt: result.capturedAt, adapterVersion: result.adapterVersion, protocolVersion: task.protocolVersion, platform: task.platform, taskId: task.taskId, loggedAccountId: task.expectedAccountId, sourceAccountId: task.expectedAccountId, loginState: 'logged-in', nextCursor: null };
  }, { reuse: "exact", refresh: true });
}
export async function readEmbeddedLink(task: PublishedNoteTask, scope: ReadScope) {
  const workspace = await scopedWorkspace(scope);
  const state = workspace.state();
  const parser = idParserFor(task.channel)!;
  const active = state.tabs.find(tab => tab.id === state.activeId && tab.accountId === scope.accountId);
  const activeId = active && parser.content(active.url);
  const selectedUrl = activeId && !task.excludedNoteIds?.includes(activeId) ? active!.url : undefined;
  const url = task.channel === 'zhihu' ? zhihuManage
    : selectedUrl ?? (task.channel === 'xiaohongshu' ? publishSites.xiaohongshu.receipts[0] : scope.recordUrl);
  if (!url) throw Error('请在 Gravity 内置浏览器用所选账号打开本次发布的作品详情页');
  return workspace.task(url, scope.accountId, AbortSignal.timeout(60_000), async page => {
    await verifyEmbeddedAccount(page, task, true);
    const result = await readPage(page, url, 'published', task, task.expectedAccountId);
    await verifyEmbeddedAccount(page, task, true);
    return result;
  }, { reuse: "exact" });
}

export async function readEmbeddedProfileStats(account: MediaAccount, channel: 'zhihu' | 'bilibili') {
  const id = idParserFor(channel)!.account(account.profileUrl);
  if (!id) throw Error('请先保存本人主页链接');
  const workspace = await scopedWorkspace({ profileId: account.profileId, accountId: account.id });
  const url = channel === 'zhihu' ? 'https://www.zhihu.com/people/' + encodeURIComponent(id) : 'https://space.bilibili.com/' + id;
  return workspace.task(url, account.id, AbortSignal.timeout(90_000), async page => {
    const verify = () => verifyEmbeddedAccount(page, { channel, expectedAccountId: id }, true);
    const evaluate = async (target: string, code: string) => {
      await page.check();
      const actual = new URL(page.contents.getURL());
      if (actual.origin + actual.pathname.replace(/\/$/, '') !== target.replace(/\/$/, '')) throw Error('账号统计页面已跳转');
      return page.contents.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
    };
    await verify();
    const readStats = async () => {
      if (channel === 'zhihu') return parseZhihuProfileStats(await evaluate(url, 'document.body.innerText'));
      const items = await evaluate(url, `[...document.querySelectorAll(".nav-statistics__item")].map(el => ({
        label: el.querySelector(".nav-statistics__item-text")?.textContent || "",
        value: el.querySelector(".nav-statistics__item-num")?.getAttribute("title") || el.querySelector(".nav-statistics__item-num")?.textContent || ""
      }))`);
      return bilibiliProfileStatsFromItems(items);
    };
    let stats = await readStats();
    for (let attempt = 0; attempt < 15 && stats?.followingCount == null && stats?.followerCount == null; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      stats = await readStats();
    }
    if (!stats || stats.followingCount == null && stats.followerCount == null) throw Error('未读到本人主页的账号统计');
    await verify();
    const analytics = channel === 'zhihu' ? 'https://www.zhihu.com/creator/analytics/work/all' : 'https://member.bilibili.com/platform/data-up/video/';
    await page.contents.loadURL(analytics);
    await verify();
    let creatorOverview: CreatorOverview | undefined;
    if (channel === 'zhihu') {
      creatorOverview = await collectZhihuOverview(id, label => evaluate(analytics, `(() => {
        const el = [...document.querySelectorAll("div,span,a,button,li")].filter(el => el.getClientRects().length && el.textContent.trim() === ${JSON.stringify(label)}).pop();
        if (el) el.click();
        return !!el;
      })()`), () => evaluate(analytics, 'document.body.innerText'));
    } else {
      for (let attempt = 0; attempt < 40 && !creatorOverview; attempt++) {
        await evaluate(analytics, 'true');
        const frame = page.contents.mainFrame.framesInSubtree.find(f => f.url.startsWith('https://member.bilibili.com/york/data-center-web/dataCenter/video'));
        if (frame) {
          const text = await frame.executeJavaScript('document.body.innerText');
          if (typeof text === 'string') creatorOverview = bilibiliPeriodFromText(text, id) ?? undefined;
        }
        if (!creatorOverview) await new Promise(resolve => setTimeout(resolve, 750));
      }
      if (!creatorOverview) throw Error('B 站创作者中心周期数据尚未加载，请确认登录后重试');
    }
    await verify();
    return { ...stats, creatorOverview, capturedAt: Date.now() };
  }, { reuse: "exact", refresh: true });
}

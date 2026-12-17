import { OVERVIEW_LABELS, parseOverviewSample, parseVisibleCount, validateCreatorOverview, type CreatorOverview, type OverviewKey } from '@gravity/core';
import { douyinSecUidFromRequestUrl, douyinSelfAccountIdFromPayload } from '@gravity/core/platforms/douyin-identity';
import type { BrowserContext } from 'playwright-core';

/** Only the dated account overview section is eligible; lifetime values never enter it. */
export function douyinPeriodFromText(text: string, sourceAccountId: string): CreatorOverview | null {
  const date = /统计周期[：:]\s*(\d{4}\.\d{2}\.\d{2})-(\d{4}\.\d{2}\.\d{2})/.exec(text);
  if (!date) return null;
  const start = date[1]!.replaceAll('.', '-'), end = date[2]!.replaceAll('.', '-');
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  if (days !== 7 && days !== 30) return null;
  const section = text.slice(text.indexOf('账号总览', date.index)).split('互动管理')[0]!;
  if (!section.includes(`近${days}日`)) return null;
  const labels: Partial<Record<OverviewKey, string>> = { views:'播放量', profileVisitors:'主页访问量', likes:'作品点赞', shares:'作品分享', comments:'作品评论', netFollowers:'净增粉丝' };
  const metrics = Object.fromEntries((Object.keys(OVERVIEW_LABELS) as OverviewKey[]).map(key => {
    const matches = labels[key] ? [...section.matchAll(new RegExp(`(?:^|\\n)${labels[key]}\\s*\\n([+-]?[\\d,]+(?:\\.\\d+)?[万亿]?)(?=\\s|$)`, 'g'))] : [];
    return [key, parseOverviewSample(key, matches.length === 1 ? matches[0]![1]!.replace(/^\+/, '') : null)];
  })) as CreatorOverview['metrics'];
  if (metrics.views.value === null) return null;
  return validateCreatorOverview({ channel:'douyin', sourceAccountId, capturedAt:Date.now(), period:{start,end,days,rawText:date[0]}, combinedLikesFavorites:parseVisibleCount(null), metrics });
}

export async function readDouyinPeriod(context: BrowserContext, expectedId: string): Promise<CreatorOverview> {
  const page = await context.newPage();
  let identity: string | null = null;
  const onResponse = async (response: import('playwright-core').Response) => {
    if (!response.ok()) return;
    identity = douyinSecUidFromRequestUrl(response.url()) ?? identity;
    const url = new URL(response.url());
    if (url.origin === 'https://creator.douyin.com' && url.pathname === '/web/api/media/user/info/') {
      try { identity = douyinSelfAccountIdFromPayload(await response.json()) ?? identity; } catch { /* Navigation may discard a response. */ }
    }
  };
  context.on('response', onResponse);
  try {
    await page.goto('https://creator.douyin.com/creator-micro/home', {waitUntil:'domcontentloaded',timeout:45000});
    await page.bringToFront();
    const deadline = Date.now() + 45000;
    let latest: CreatorOverview | null = null;
    while (Date.now() < deadline) {
      const urls = await page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name)).catch(() => [] as string[]);
      for (const url of urls) identity = douyinSecUidFromRequestUrl(url) ?? identity;
      if (identity && identity !== expectedId) throw Error('抖音创作者后台账号与所选账号不一致');
      const snapshot = douyinPeriodFromText(await page.locator('body').innerText(), expectedId);
      if (snapshot && identity === expectedId) {
        latest = snapshot;
        if ((['views','profileVisitors','likes','shares','comments','netFollowers'] as const).every(key => snapshot.metrics[key].value !== null)) {
          await page.close(); return snapshot;
        }
      }
      await page.waitForTimeout(750);
    }
    if (latest && identity === expectedId) { await page.close(); return latest; }
    throw Error('抖音周期数据或后台身份尚未确认，请在保留的创作者页面完成登录后重试');
  } finally { context.off('response', onResponse); }
}

export function bilibiliPeriodFromText(text: string, sourceAccountId: string, capturedAt = Date.now()): CreatorOverview | null {
  const section = text.split('核心数据概览')[1]?.split('收益数据')[0];
  if (!section) return null;
  const date = /更新至(\d{1,2})月(\d{1,2})日/.exec(section);
  const range = /时间选择\s*\n近(7|30)天/.exec(section);
  if (!date || !range) return null;
  const localDate = new Date(capturedAt + 8 * 3600000);
  let endAt = Date.UTC(localDate.getUTCFullYear(), Number(date[1])-1, Number(date[2]));
  if (endAt > capturedAt + 8 * 3600000) endAt = Date.UTC(localDate.getUTCFullYear()-1, Number(date[1])-1, Number(date[2]));
  const days = Number(range[1]) as 7 | 30;
  const end = new Date(endAt).toISOString().slice(0,10), start = new Date(endAt-(days-1)*86400000).toISOString().slice(0,10);
  const labels: Partial<Record<OverviewKey,string>> = {views:'播放量',profileVisitors:'空间访客',netFollowers:'净增粉丝',likes:'点赞',favorites:'收藏',comments:'评论',shares:'分享'};
  const metrics = Object.fromEntries((Object.keys(OVERVIEW_LABELS) as OverviewKey[]).map(key => {
    const matches = labels[key] ? [...section.matchAll(new RegExp(`(?:^|\\n)${labels[key]}\\s*\\n([+-]?[\\d,]+(?:\\.\\d+)?[万亿]?)(?=\\s|$)`,'g'))] : [];
    return [key,parseOverviewSample(key,matches.length === 1 ? matches[0]![1]!.replace(/^\+/, '') : null)];
  })) as CreatorOverview['metrics'];
  if (metrics.views.value === null) return null;
  return validateCreatorOverview({channel:'bilibili',sourceAccountId,capturedAt,period:{start,end,days,rawText:`${date[0]} · 近${days}天`},combinedLikesFavorites:parseVisibleCount(null),metrics});
}

export async function readBilibiliPeriod(context: BrowserContext, expectedId: string): Promise<CreatorOverview> {
  const page = await context.newPage();
  await page.goto('https://member.bilibili.com/platform/data-up/video/',{waitUntil:'domcontentloaded',timeout:45000});
  await page.bringToFront();
  const deadline = Date.now()+60000;
  while(Date.now()<deadline) {
    const cookies = await context.cookies('https://member.bilibili.com');
    const ids = new Set(cookies.filter(c=>c.name==='DedeUserID').map(c=>c.value));
    if(ids.size && (ids.size!==1 || !ids.has(expectedId))) throw Error('B 站后台账号与所选账号不一致');
    const frame = page.frames().find(f=>f.url().startsWith('https://member.bilibili.com/york/data-center-web/dataCenter/video'));
    if(frame && ids.has(expectedId) && cookies.some(c=>c.name==='SESSDATA' && c.value)) {
      const text = await frame.locator('body').innerText({timeout:3000}).catch(()=>'');
      const snapshot = bilibiliPeriodFromText(text,expectedId);
      if(snapshot){await page.close();return snapshot;}
    }
    await page.waitForTimeout(750);
  }
  throw Error('B 站周期数据尚未加载完成，请在保留的数据中心页面完成登录后重试');
}

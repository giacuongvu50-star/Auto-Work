import { PLATFORM_ID_PATTERNS, parseVisibleCount, type CollectablePlatform, type MetricSample } from '../../collection/accounts/collection';
export const OVERVIEW_LABELS = { impressions:'曝光数', views:'观看数', coverClickRate:'封面点击率', videoCompletionRate:'视频完播率', likes:'点赞数', comments:'评论数', favorites:'收藏数', shares:'分享数', netFollowers:'净涨粉', newFollowers:'新增关注', lostFollowers:'取消关注', profileVisitors:'主页访客' } as const;
export type OverviewKey = keyof typeof OVERVIEW_LABELS;
export interface OverviewSample { value: number | null; rawText: string | null; }
export interface CreatorOverview {
  /**
   * 采集自哪个渠道。**2026-09-23 加** —— 在这之前这份快照的形状是照小红书写的:
   * `sourceAccountId` 要求 24 位 hex、周期原文要求「统计周期 MM-DD 至 MM-DD」,
   * 两条都是**小红书页面特有**的形态,知乎的 slug(`77-83-6-35-27`)与小红的
   * 页面文案一个都不满足。加渠道之后校验才知道该用哪套判据。
   *
   * **可选**:这个字段之前写下的行没有它。新写入一律带上(校验会强制)。
   */
  channel?: CollectablePlatform;
  sourceAccountId: string;
  capturedAt: number;
  period: { start: string; end: string; days: 7 | 30; rawText: string };
  combinedLikesFavorites: MetricSample;
  metrics: Record<OverviewKey, OverviewSample>;
}
export function parseOverviewSample(key: OverviewKey, rawText: string | null): OverviewSample {
  let value: number | null = null;
  if (rawText !== null) {
    const text = rawText.trim();
    if (key === 'coverClickRate' || key === 'videoCompletionRate') {
      if (/^\d+(?:\.\d+)?%$/.test(text)) { const n=Number(text.slice(0,-1)); if(n<=100) value=n; }
    } else if (key === 'netFollowers' && /^-\d+$/.test(text)) {
      const n=Number(text); if(Number.isSafeInteger(n)) value=n;
    } else { const parsed=parseVisibleCount(text); if(parsed.precision==='exact') value=parsed.value; }
  }
  return { value, rawText };
}
/**
 * 各渠道**周期原文**的形态。
 *
 * 这张表有意留成 `Partial`:页面怎么写就怎么记,不存在的渠道 = 该渠道还没有周期统计
 * 。小红书那句「统计周期 09-01 至 09-30」是它页面上的原文;知乎用的是
 * 切换器文字「近7日 / 近30日」,页面里**没有**日期区间那句话 —— 所以知乎的
 * start/end 是按「近 N 日」推出来的,下面也不再拿原文去核对日期。
 */
const PERIOD_RAW_TEXT: Partial<Record<CollectablePlatform, RegExp>> = {
  xiaohongshu: /^统计周期\s*(\d{2}-\d{2})\s*至\s*(\d{2}-\d{2})$/,
  zhihu: /^近(7|30)日$/,
  douyin: /^统计周期[：:]\s*(\d{4}\.\d{2}\.\d{2})-(\d{4}\.\d{2}\.\d{2})$/,
  bilibili: /^更新至(\d{1,2})月(\d{1,2})日 · 近(7|30)天$/,
};

function exact(value: unknown, keys: string[]): value is Record<string, any> {
  return !!value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k));
}
export function validateCreatorOverview(raw: unknown): CreatorOverview {
  if (!exact(raw,['channel','sourceAccountId','capturedAt','period','combinedLikesFavorites','metrics'])) throw Error('账号总体快照不合法');
  const channel = raw.channel as CollectablePlatform;
  const periodPattern = PERIOD_RAW_TEXT[channel];
  if (!periodPattern) throw Error('该渠道暂不支持账号周期统计');
  // 账号 id 的形状**按渠道判** —— 小红书是 24 位 hex,知乎是 slug(`77-83-6-35-27`)。
  // 原先这里写死 hex,知乎的快照一律被判「不合法」。
  if (typeof raw.sourceAccountId!=='string' || !PLATFORM_ID_PATTERNS[channel].account.test(raw.sourceAccountId) || !Number.isSafeInteger(raw.capturedAt) || raw.capturedAt<=0 || raw.capturedAt>Date.now()+300000) throw Error('账号总体快照不合法');
  const p=raw.period;
  if(!exact(p,['start','end','days','rawText']) || ![7,30].includes(p.days) || typeof p.rawText!=='string' || p.rawText.length>80 || !periodPattern.test(p.rawText)) throw Error('统计周期不合法');
  for(const key of ['start','end']) if(typeof p[key]!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(p[key])||!Number.isFinite(Date.parse(p[key]))||new Date(p[key]).toISOString().slice(0,10)!==p[key]) throw Error('统计日期不合法');
  if((Date.parse(p.end)-Date.parse(p.start))/86400000+1!==p.days || Date.parse(p.end)>raw.capturedAt+8*3600000) throw Error('统计区间与周期不一致');
  // 原文里**带了日期**的渠道(小红书)才拿它核对 —— 知乎那种「近30日」没有日期可对
  const rawDates=p.rawText.match(periodPattern);
  if(channel === 'xiaohongshu' && rawDates?.[2] !== undefined && (rawDates[1]!==p.start.slice(5) || rawDates[2]!==p.end.slice(5))) throw Error('统计区间与页面原文不一致');
  if(channel === 'douyin' && (rawDates?.[1]?.replaceAll('.', '-') !== p.start || rawDates?.[2]?.replaceAll('.', '-') !== p.end)) throw Error('统计区间与页面原文不一致');
  if(channel === 'bilibili' && (Number(rawDates?.[1]) !== Number(p.end.slice(5,7)) || Number(rawDates?.[2]) !== Number(p.end.slice(8)) || Number(rawDates?.[3]) !== p.days)) throw Error('统计区间与页面原文不一致');
  const combined=raw.combinedLikesFavorites;
  if(!exact(combined,['value','rawText','precision','missingReason']) || (combined.rawText!==null&&(typeof combined.rawText!=='string'||combined.rawText.length>64))) throw Error('合计指标格式不合法');
  const parsed=parseVisibleCount(combined.rawText);
  if(['value','precision','missingReason'].some(k=>parsed[k as keyof MetricSample]!==combined[k])) throw Error('合计指标与原文不一致');
  if(!exact(raw.metrics,Object.keys(OVERVIEW_LABELS))) throw Error('总体指标字段不合法');
  for(const key of Object.keys(OVERVIEW_LABELS) as OverviewKey[]) {
    const s=raw.metrics[key];
    if(!exact(s,['value','rawText']) || (s.rawText!==null&&(typeof s.rawText!=='string'||s.rawText.length>64)) || parseOverviewSample(key,s.rawText).value!==s.value) throw Error('总体指标与原文不一致');
  }
  if(!Object.values(raw.metrics).some((s:any)=>s.value!==null)) throw Error('页面尚未显示总体指标');
  return raw as unknown as CreatorOverview;
}

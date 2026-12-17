import { ACCOUNT_KEYS, ACCOUNT_READ_VERSION, type AccountReadResult, type AccountReadTask } from '../../../../packages/core/src/collection/accounts/account-collection';
import { parseVisibleCount } from '../../../../packages/core/src/collection/accounts/collection';
import { verifyXhsCollectionAccount } from './xhs-collection-access';
import { OVERVIEW_LABELS, parseOverviewSample, validateCreatorOverview, type CreatorOverview, type OverviewKey } from '../../../../packages/core/src/accounts/coaching/creator-overview';
function visible(el: Element) { for(let n:Element|null=el;n;n=n.parentElement){ if(n.hasAttribute('hidden')||n.getAttribute('aria-hidden')==='true')return false;const s=el.ownerDocument.defaultView!.getComputedStyle(n);if(s.display==='none'||s.visibility==='hidden')return false;}return true; }
function unique(root: ParentNode, selector: string) { const els=[...root.querySelectorAll(selector)].filter(visible);return els.length===1?els[0]:null; }
export function readCreatorHome(doc: Document, url: string, task: AccountReadTask, identity: string | null, now=Date.now()): AccountReadResult {
  verifyXhsCollectionAccount(doc, task.expectedAccountId, identity);
  const location=new URL(url);
  if(location.origin!=='https://creator.xiaohongshu.com'||location.pathname!=='/new/home')throw Error('请打开小红书创作者首页');
  // 「请等待首页加载」是错的：后台已经重试 40 次 × 500ms(见 background/readAccount.ts)，
  // 这条报错出现在重试全部走完之后 —— 再等不会有结果，得让用户去查登录态和页面。
  if(!identity)throw Error('未读取到当前登录账号的身份，请确认该浏览器已登录此账号，刷新创作者首页后重试');
  if(identity!==task.expectedAccountId)throw Error('创作者当前账号与 Gravity 所选账号不一致');
  const header=unique(doc,'.static.description-text');
  const headerMetric=(label:string)=>{
    const labels=header?[...header.querySelectorAll('span')].filter(e=>e.textContent?.trim()===label&&visible(e)):[];
    const number=labels.length===1?unique(labels[0].parentElement!,'.numerical'):null;
    return parseVisibleCount(number?.textContent?.trim()??null);
  };
  const metrics=Object.fromEntries(ACCOUNT_KEYS.map(key=>[key,key==='followerCount'?headerMetric('粉丝数'):key==='followingCount'?headerMetric('关注数'):parseVisibleCount(null)])) as AccountReadResult['metrics'];
  const grid=unique(doc,'.grouped-note-data');
  const panel=grid?.parentElement;
  if(!panel)throw Error('首页笔记数据总览尚未加载');
  const periodEl=unique(panel,'.time-scope'),segment=unique(panel,'.d-segment-item.active');
  const rawText=periodEl?.textContent?.trim()??'';
  const dates=rawText.match(/统计周期\s*(\d{2}-\d{2})\s*至\s*(\d{2}-\d{2})/);
  const days=segment?.textContent?.trim()==='近7日'?7:segment?.textContent?.trim()==='近30日'?30:null;
  if(!dates||!days)throw Error('无法确认总体数据的统计周期');
  const today=new Date(now+8*3600000).toISOString().slice(0,10);let year=Number(today.slice(0,4));
  let end=`${year}-${dates[2]}`;if(end>today)end=`${--year}-${dates[2]}`;
  const start=`${dates[1]>dates[2]?year-1:year}-${dates[1]}`;
  const periodMetrics=Object.fromEntries((Object.keys(OVERVIEW_LABELS) as OverviewKey[]).map(key=>{
    const blocks=[...grid.querySelectorAll('.creator-block')].filter(block=>visible(block)&&unique(block,'.title')?.textContent?.trim()===OVERVIEW_LABELS[key]);
    const value=blocks.length===1?unique(blocks[0],'.number-container .number'):null;
    const unit=blocks.length===1?unique(blocks[0],'.number-container .unit')?.textContent?.trim()??'':'';
    return [key,parseOverviewSample(key,value ? (value.textContent?.trim()??'')+unit : null)];
  })) as CreatorOverview['metrics'];
  // channel 是 2026-09-23 加的必填项:快照的形状各渠道不同(账号 id 形态、周期原文),
  // 校验要靠它选判据
  const creatorOverview=validateCreatorOverview({channel:'xiaohongshu',sourceAccountId:identity,capturedAt:now,period:{start,end,days,rawText},combinedLikesFavorites:headerMetric('获赞与收藏'),metrics:periodMetrics});
  return {protocolVersion:ACCOUNT_READ_VERSION,taskId:task.taskId,sourceAccountId:identity,loggedAccountId:identity,metrics,creatorOverview};
}

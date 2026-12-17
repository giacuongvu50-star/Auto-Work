import { ACCOUNT_KEYS, validateAccountReadResult, type AccountReadResult, type AccountReadTask } from '../../../../packages/core/src/collection/accounts/account-collection';
import { parseVisibleCount, PLATFORM_ID_PATTERNS } from '../../../../packages/core/src/collection/accounts/collection';
import { runVisualBrowser, type VisualPlanner } from './visualBrowser';
import type { CollectionReadOptions } from './collection-read-options';

export function visualAccountMetrics(data: Record<string, unknown>): AccountReadResult['metrics'] {
  if (Object.keys(data).length !== ACCOUNT_KEYS.length || !ACCOUNT_KEYS.every(key => Object.hasOwn(data, key))) throw Error('截图统计字段不完整或包含额外数据');
  return Object.fromEntries(ACCOUNT_KEYS.map(key => {
    const raw = data[key];
    if (raw !== null && (typeof raw !== 'string' || raw.length > 64)) throw Error('截图统计缺少可核对的数字原文');
    return [key, parseVisibleCount(raw as string | null)];
  })) as AccountReadResult['metrics'];
}

export async function readVisualAccount(task: AccountReadTask, decide: VisualPlanner, options: CollectionReadOptions = {}): Promise<AccountReadResult> {
  const platform = task.platform ?? 'xiaohongshu';
  if (!['xiaohongshu', 'douyin'].includes(platform) || !PLATFORM_ID_PATTERNS[platform].account.test(task.expectedAccountId)
    || !/^[\w-]{1,128}$/.test(task.taskId) || (platform === 'douyin' ? task.protocolVersion !== 'account-v2' : task.protocolVersion !== 'account-v1')) throw Error('账号任务不合法');
  const url = platform === 'douyin' ? 'https://www.douyin.com/user/self' : 'https://creator.xiaohongshu.com/new/home';
  if (options.signal?.aborted) throw Error('任务已取消');
  const tab = await chrome.tabs.create({ url, active: true });
  if (tab.id === undefined) throw Error('无法打开账号页面');
  const tabId = tab.id;
  let identityVerified = false;
  const verify = async () => {
    if (options.signal?.aborted) throw Error('任务已取消');
    const page = await chrome.tabs.get(tabId);
    if (!identityVerified && (!page.url || page.url === 'about:blank' || page.status === 'loading')) throw Error('本人主页尚未加载完成，请稍后重试');
    if (!page.url || !isVisualAccountPage(page.url, platform)) throw Error('页面已离开本人账号统计页，请重新刷新');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let response: { id?: string };
    try {
      response = await Promise.race([
        chrome.tabs.sendMessage(tabId, { type: 'VISUAL_IDENTITY', platform }) as Promise<{ id?: string }>,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('账号身份核对超时，请重新刷新')), 1500); }),
      ]);
    } finally { clearTimeout(timer); }
    if (options.signal?.aborted) throw Error('任务已取消');
    if (!response?.id) throw Error('尚未确认登录账号，请在页面完成登录后重试');
    if (response.id !== task.expectedAccountId) throw Error('浏览器账号与本次任务不一致，请切换账号后重试');
    identityVerified = true;
  };
  try {
    // Identity comes from the existing session observer, never inferred from a screenshot/name.
    const deadline = Date.now() + 30_000;
    while (true) {
      if (options.signal?.aborted) throw Error('任务已取消');
      try { await verify(); break; }
      catch (error) {
        if (Date.now() >= deadline || /不一致|离开|取消/.test(String(error))) throw error;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    const data = await runVisualBrowser(tabId, { mode: 'read', origins: [new URL(url).origin], signal: options.signal, verify,
      progress: message => options.progress?.('collecting', message),
      goal: '读取当前本人账号累计统计，必要时上下滚动。done.data 必须包含四个键：followerCount（粉丝）、followingCount（关注）、noteCount（作品/笔记）、totalLikes（累计获赞）。值只抄页面数字原文字符串，包括万/亿单位；页面未显示用 null。不要把最近7日/30日新增、单个作品或推荐账号的数据当成本人累计统计。',
    }, decide);
    await verify();
    const metrics = visualAccountMetrics(data);
    // 小红书首页没有累计笔记数，只有“获赞与收藏”合计。
    // 不依赖模型遵守口径：这两个字段在此页面一律缺失，不能用周期数据或合计补零。
    if (platform === 'xiaohongshu') {
      metrics.noteCount = parseVisibleCount(null);
      metrics.totalLikes = parseVisibleCount(null);
    }
    if (!ACCOUNT_KEYS.some(key => metrics[key].value !== null)) throw Error('画面没有可读取的账号统计，请在页面核对');
    const result = validateAccountReadResult({ protocolVersion: task.protocolVersion, ...(task.protocolVersion === 'account-v2' ? { platform } : {}), taskId: task.taskId,
      sourceAccountId: task.expectedAccountId, loggedAccountId: task.expectedAccountId, metrics });
    await chrome.tabs.remove(tabId).catch(() => {});
    return result;
  } catch (error) {
    if (options.signal?.aborted) await chrome.tabs.remove(tabId).catch(() => {});
    else await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    throw error;
  }
}

/** 登录身份不代表当前页面归属；只读取本轮打开的本人统计页面。 */
export function isVisualAccountPage(raw: string, platform: 'xiaohongshu' | 'douyin'): boolean {
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.protocol !== 'https:') return false;
    const path = url.pathname.replace(/\/$/, '');
    return platform === 'douyin'
      ? url.origin === 'https://www.douyin.com' && path === '/user/self'
      : url.origin === 'https://creator.xiaohongshu.com' && path === '/new/home';
  } catch { return false; }
}

import { ACCOUNT_KEYS, validateAccountReadResult, type AccountReadResult, type AccountReadTask } from '../../../../packages/core/src/collection/accounts/account-collection';
import { parseVisibleCount } from '../../../../packages/core/src/collection/accounts/collection';
import { douyinSelfAccountIdFromPayload } from '../../../../packages/core/src/platforms/douyin-identity';

/** 只提取本人资料响应的四项累计数；不转发原始响应或把缺失字段当成零。 */
export function douyinAccountMetrics(payload: unknown): AccountReadResult['metrics'] | null {
  if (!douyinSelfAccountIdFromPayload(payload)) return null;
  const user = (payload as { user: Record<string, unknown> }).user;
  const fields = { followerCount: 'follower_count', followingCount: 'following_count', noteCount: 'aweme_count', totalLikes: 'total_favorited' };
  return Object.fromEntries(ACCOUNT_KEYS.map(key => {
    const value = user[fields[key]];
    const raw = typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value)
      : typeof value === 'string' && /^\d{1,15}$/.test(value) ? value : null;
    return [key, parseVisibleCount(raw)];
  })) as AccountReadResult['metrics'];
}

export function readDouyinAccount(url: string, task: AccountReadTask, snapshot: { id: string; metrics: AccountReadResult['metrics'] } | null): AccountReadResult {
  const page = new URL(url);
  if (page.origin !== 'https://www.douyin.com' || page.pathname.replace(/\/$/, '') !== '/user/self') throw new Error('请打开抖音本人主页后刷新账号');
  if (task.protocolVersion !== 'account-v2' || task.platform !== 'douyin') throw new Error('抖音账号任务不兼容，请更新 Gravity 与插件');
  if (!snapshot) throw new Error('尚未读取到抖音本人资料，请完成登录或验证后重试');
  if (snapshot.id !== task.expectedAccountId) throw new Error('浏览器登录的抖音账号与 Gravity 所选账号不一致');
  const result = validateAccountReadResult({ protocolVersion: 'account-v2', platform: 'douyin', taskId: task.taskId, sourceAccountId: snapshot.id, loggedAccountId: snapshot.id, metrics: snapshot.metrics });
  if (!ACCOUNT_KEYS.some(key => result.metrics[key].precision === 'exact')) throw new Error('抖音本人资料未提供精确账号统计，请稍后重试');
  return result;
}

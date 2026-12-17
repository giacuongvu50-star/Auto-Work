import type { PublishJob, PublishRecord } from '../../types';
import { idParserFor } from '../../collection/accounts/collection';
import { safeReferenceUrl } from '../../creative/materials/asset-input';

export type AdapterRecovery = { outcome: 'published' | 'not_published'; confirmed: true; url?: string };
export function adapterRecovery(job: Pick<PublishJob,'id'|'taskId'|'accountId'|'channel'|'payload'> & {status:string}, raw: unknown) {
  const input = raw as Partial<AdapterRecovery> | null;
  if (!input || input.confirmed !== true || !['published','not_published'].includes(input.outcome ?? '')) throw new Error('请先核对当前账号的作品列表并确认结果');
  if (job.payload.extension || job.status !== 'waiting_user_action') throw new Error('发布状态已变化，请刷新台账后核对');
  if (input.outcome === 'not_published') return { outcome: 'not_published' as const };
  const url = safeReferenceUrl(input.url);
  if (!url || !idParserFor(job.channel)?.content(url)) throw new Error('请填写当前渠道的完整作品链接，不能使用主页或其他渠道链接');
  const record: PublishRecord = {id:`pub_recovery_${job.id}`,taskId:job.taskId,accountId:job.accountId,channel:job.channel,
    url,title:job.payload.title,variantId:job.payload.variantId,publishedAt:Date.now()};
  return { outcome:'published' as const, record };
}

/** 分享参数变化不应把同一作品重复登记。 */
export function samePublishedWork(channel: PublishJob['channel'], a:unknown, b:unknown):boolean {
  const left=safeReferenceUrl(a),right=safeReferenceUrl(b),parser=idParserFor(channel);
  if(!left||!right||!parser)return false;
  const id=parser.content(left);
  return Boolean(id&&id===parser.content(right));
}

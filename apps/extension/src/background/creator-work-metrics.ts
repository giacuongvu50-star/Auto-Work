import { COLLECTION_ADAPTER_VERSIONS, COLLECTION_VERSION, validateCollectionBatch, type CollectionBatch, type CollectionTask, type CollectionSamples } from '../../../../packages/core/src/collection/accounts/collection';
import { readDouyinCreatorIdentity } from './douyin-creator-identity-read';

/** 独立进入本人后台，验证身份和唯一作品 ID；失败不制造数值。 */
export async function readCreatorWorkMetrics(task: CollectionTask): Promise<CollectionBatch | null> {
  if (task.platform !== 'zhihu' && task.platform !== 'douyin') return null;
  let verifiedId: string | null = null;
  if (task.platform === 'douyin') {
    verifiedId = await readDouyinCreatorIdentity(60_000, true);
    if (!verifiedId) throw Error('暂未确认抖音创作者后台登录身份，请先到媒体账号中心完成登录后重新读取播放量');
    if (verifiedId !== task.expectedAccountId) throw Error('抖音后台登录账号与 Gravity 所选账号不一致');
  }
  const kind = task.url.includes('/p/') ? 'article' : task.url.includes('/answer/') ? 'answer' : 'pin';
  const url = task.platform === 'zhihu' ? `https://www.zhihu.com/creator/manage/creation/all?type=${kind}` : `https://creator.douyin.com/creator-micro/work-management/work-detail/${task.noteId}?enter_from=content&tabKey=overview&metricKey=view_count`;
  const previous = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
  const tab = await chrome.tabs.create({ url, active: true });
  if (tab.id === undefined) return null;
  let loginRequired = false;
  try {
    const deadline = Date.now() + 45_000;
    let refreshed = false;
    while (Date.now() < deadline) {
      try {
        const result = await chrome.tabs.sendMessage(tab.id, { type: 'CREATOR_WORK_METRICS', task }) as { metrics?: CollectionSamples; loggedId?: string; loginRequired?: boolean; error?: string };
        if (result?.error?.includes('账号')) throw Error(result.error);
        if (result?.loginRequired) { loginRequired = true; throw Error('创作者后台需要登录或验证，请先到媒体账号中心完成后重新读取'); }
        const identity = task.platform === 'douyin' ? verifiedId : result?.loggedId;
        if (identity && identity !== task.expectedAccountId) throw Error('后台登录账号与 Gravity 所选账号不一致');
        if (result?.metrics && identity) return validateCollectionBatch({ protocolVersion: COLLECTION_VERSION, taskId: task.taskId, batchId: '1', profileId: task.profileId, accountId: task.accountId, publishRecordId: task.publishRecordId, platform: task.platform, sourceAccountId: identity, loggedAccountId: identity, noteId: task.noteId, capturedAt: Date.now(), adapterVersion: COLLECTION_ADAPTER_VERSIONS[task.platform], scope: 'lifetime', metrics: result.metrics });
      } catch (error) {
        if (loginRequired || error instanceof Error && error.message.includes('账号')) throw error;
        if (!refreshed && Date.now() > deadline - 20_000) { refreshed = true; await chrome.tabs.reload(tab.id).catch(() => {}); }
      }
      await new Promise(resolve => setTimeout(resolve, 750));
    }
    return null;
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {}); if (previous !== undefined) await chrome.tabs.update(previous, { active: true }).catch(() => {});
  }
}

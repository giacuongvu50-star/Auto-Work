import { COLLECTION_ADAPTER_VERSIONS, COLLECTION_VERSION, ID_PARSERS, PLATFORM_ID_PATTERNS, parseVisibleCount, validateCollectionBatch, type CollectionBatch, type CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';
import { runVisualBrowser, type VisualPlanner } from './visualBrowser';
import type { CollectionReadOptions } from './collection-read-options';

const keys = ['views', 'likes', 'comments', 'favorites'] as const;
export function visualNoteMetrics(data: Record<string, unknown>, title: string): CollectionBatch['metrics'] {
  if (Object.keys(data).length !== 5 || data.title !== title || !keys.every(k => Object.hasOwn(data, k))) throw Error('截图指标字段或作品标题不一致');
  return Object.fromEntries(keys.map(key => {
    const raw = data[key];
    if (raw !== null && (typeof raw !== 'string' || raw.length > 64)) throw Error('截图指标必须保留数字原文');
    const sample = parseVisibleCount(raw as string | null);
    if (raw !== null && sample.value === null) throw Error('截图数字格式无法识别');
    return [key, sample];
  })) as CollectionBatch['metrics'];
}

/** Zhihu metrics are read exclusively from screenshots; DOM is identity-only. */
export async function readVisualNote(task: CollectionTask, decide: VisualPlanner, options: CollectionReadOptions = {}): Promise<CollectionBatch> {
  if (task.platform !== 'zhihu' || task.protocolVersion !== COLLECTION_VERSION || !PLATFORM_ID_PATTERNS.zhihu.account.test(task.expectedAccountId)
    || ID_PARSERS.zhihu.content(task.url) !== task.noteId || ![task.taskId, task.profileId, task.accountId, task.publishRecordId].every(id => /^[\w-]{1,128}$/.test(id))) throw Error('知乎视觉采集任务无效');
  const kind = task.url.includes('/p/') ? 'article' : task.url.includes('/answer/') ? 'answer' : 'pin';
  const url = `https://www.zhihu.com/creator/manage/creation/all?type=${kind}`;
  const checkCancelled = () => { if (options.signal?.aborted) throw Error('视觉采集已取消'); };
  checkCancelled();
  const tab = await chrome.tabs.create({ url, active: true });
  if (tab.id === undefined) throw Error('无法打开知乎作品管理页');
  const tabId = tab.id;
  let title: string | undefined;
  const verify = async () => {
    checkCancelled();
    const page = await chrome.tabs.get(tabId);
    if (!title && (!page.url || page.url === 'about:blank' || page.status === 'loading')) throw Error('作品管理页尚未加载');
    const current = new URL(page.url ?? 'about:blank');
    if (current.origin !== 'https://www.zhihu.com' || current.pathname !== '/creator/manage/creation/all' || current.searchParams.get('type') !== kind) throw Error('页面已离开目标作品管理页');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: { loggedId?: string; noteId?: string; title?: string; error?: string };
    try {
      result = await Promise.race([
        chrome.tabs.sendMessage(tabId, { type: 'VISUAL_WORK_IDENTITY', task }) as Promise<typeof result>,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('作品身份核对超时')), 1500); }),
      ]);
    } finally { clearTimeout(timer); }
    checkCancelled();
    if (result?.error) throw Error(result.error);
    if (!result?.loggedId || !result.title) throw Error('尚未确认账号与作品身份');
    if (result.loggedId !== task.expectedAccountId || result.noteId !== task.noteId || (title && title !== result.title)) throw Error('账号或作品身份不一致');
    title = result.title;
  };
  try {
    await options.progress?.('collecting', '正在核对知乎账号与作品，随后通过截图识别指标');
    const deadline = Date.now() + 30_000;
    while (true) {
      try { await verify(); break; }
      catch (error) {
        if (Date.now() >= deadline || /不一致|离开|同名|取消/.test(String(error))) throw error;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    const data = await runVisualBrowser(tabId, { mode: 'read', origins: ['https://www.zhihu.com'], signal: options.signal, verify,
      fields: { title: title! }, progress: message => options.progress?.('collecting', `知乎作品指标截图识别：${message}`),
      goal: '只读取知乎作品管理列表中标题与 fields.title 完全一致的那一张作品卡片的累计指标，必要时上下滚动。其他作品、账号汇总、周期新增均不能使用。看不到目标标题或标题无法完整区分时返回 blocked。done.data 只含 title（截图中目标标题原文）、views（阅读）、likes（赞同）、comments（评论）、favorites（收藏）。每项指标只返回与该卡片对应标签明确关联的数字原文字符串（保留万/亿单位），明确显示 0 才填 "0"；未显示数字或无法确定归属填 null，不能把按钮没有数字解释为零。不得点击、输入、发布或读取推荐内容。',
    }, decide);
    await verify();
    const metrics = visualNoteMetrics(data, title!);
    const batch = validateCollectionBatch({ protocolVersion: COLLECTION_VERSION, taskId: task.taskId, batchId: '1', profileId: task.profileId,
      accountId: task.accountId, publishRecordId: task.publishRecordId, platform: 'zhihu', sourceAccountId: task.expectedAccountId,
      loggedAccountId: task.expectedAccountId, noteId: task.noteId, title, capturedAt: Date.now(),
      adapterVersion: COLLECTION_ADAPTER_VERSIONS.zhihu, scope: 'lifetime', metrics });
    await chrome.tabs.remove(tabId).catch(() => {});
    return batch;
  } catch (error) {
    if (options.signal?.aborted) await chrome.tabs.remove(tabId).catch(() => {});
    else await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    throw error;
  }
}

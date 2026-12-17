// Bundled for Electron's isolated world. Only the existing receipt readers are exposed.
import type { PublishCommand } from '../../../../packages/core/src/publishing/schedule/extension-publish';
import { pageFor } from './publish-page';
import { selectBilibiliReceiptFilter } from './bilibili-publish';

export function inspect(command: PublishCommand, accountId: string) {
  const adapter = pageFor(location.origin, location.pathname);
  if (!adapter) throw Error('当前页面不是作品管理页');
  if (command.channel === 'bilibili') selectBilibiliReceiptFilter(document);
  return adapter.inspect(document, command, { creatorId: () => accountId });
}

import { readCreatorNote } from './creator-note';
import { bilibiliCreatorMetrics } from './bilibili-creator-metrics';
import { douyinDetailMetrics, zhihuCreatorMetrics } from './creator-work-metrics';
import { readBilibili } from './bilibili';
import { readDouyin } from './douyin';
import { readReferencePage } from './reference-list';
import { readPublishedNoteWhenReady } from './published-note';
import { idParserFor, COLLECTION_ADAPTER_VERSIONS, COLLECTION_VERSION, validateCollectionBatch, type CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';
import type { AccountReadTask } from '../../../../packages/core/src/collection/accounts/account-collection';
import type { ReferenceListTask } from '../../../../packages/core/src/media/reference/reference-list';
import { validatePublishedNote, type PublishedNoteTask } from '../../../../packages/core/src/publishing/schedule/published-note';
import { readCreatorHome } from './creator-home';

export function workMetrics(task: CollectionTask, identity: string) {
  if (task.platform === 'xiaohongshu') return readCreatorNote(document, location.href, task, () => identity);
  if (task.platform === 'bilibili' && location.origin === 'https://www.bilibili.com') return readBilibili(document, location.href, task, true, identity);
  if (task.platform === 'douyin' && location.origin === 'https://www.douyin.com') return readDouyin(document, location.href, task, () => identity);
  const metrics = task.platform === 'douyin' ? douyinDetailMetrics(document, location.href, task)
    : task.platform === 'zhihu' ? zhihuCreatorMetrics(document, task, identity)
    : bilibiliCreatorMetrics(document, task, identity);
  if (!metrics) throw Error('当前页面尚未显示该作品的累计指标');
  return validateCollectionBatch({ protocolVersion: COLLECTION_VERSION, taskId: task.taskId, batchId: '1',
    profileId: task.profileId, accountId: task.accountId, publishRecordId: task.publishRecordId, platform: task.platform,
    sourceAccountId: identity, loggedAccountId: identity, noteId: task.noteId, capturedAt: Date.now(),
    adapterVersion: COLLECTION_ADAPTER_VERSIONS[task.platform], scope: 'lifetime', metrics });
}
export function accountStats(task: AccountReadTask, identity: string) {
  return readCreatorHome(document, location.href, task, identity);
}
export function favorites(task: ReferenceListTask) { return readReferencePage(document, task); }
export function published(task: PublishedNoteTask, identity: string) {
  if (task.channel === 'bilibili' || task.channel === 'douyin') {
    const parser = idParserFor(task.channel)!;
    const id = parser.content(location.href);
    if (!id) throw Error('请打开目标作品详情页');
    const bili = task.channel === 'bilibili';
    const regions = [...document.querySelectorAll("[data-e2e='detail-video-info'][data-e2e-aweme-id]")].filter(el => el.getClientRects().length && el.getAttribute('data-e2e-aweme-id') === id);
    if (!bili && regions.length !== 1) throw Error('无法定位抖音当前作品');
    const root = bili ? document : regions[0].closest("[data-e2e='video-detail']");
    if (!root) throw Error('作品详情尚未加载');
    const authors = new Set([...root.querySelectorAll<HTMLAnchorElement>(bili ? ".up-info a[href], .up-name[href], .video-owner a[href]" : "[data-e2e='user-info'] a[href*='/user/']")].filter(el => el.getClientRects().length).map(el => parser.account(el.href)).filter(Boolean));
    const titles = new Set([...root.querySelectorAll(bili ? 'h1.video-title, .video-info-title h1' : "h1, [data-e2e='video-desc']")].filter(el => el.getClientRects().length).map(el => el.textContent?.trim()).filter(Boolean));
    if (authors.size !== 1 || titles.size !== 1) throw Error('无法唯一确认作品作者或标题');
    const url = bili ? location.href : 'https://www.douyin.com/video/' + id;
    return validatePublishedNote({ requestId: task.requestId, loggedAccountId: identity, sourceAccountId: [...authors][0], title: [...titles][0], url }, task, { requireTitle: !task.tolerateTitleMismatch });
  }
  return readPublishedNoteWhenReady(document, location.href, task, () => identity);
}

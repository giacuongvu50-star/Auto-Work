import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CHANNEL_PUBLISH_URLS, type PublishCommand } from '@gravity/core';
import { douyinSelfAccountIdFromPayload } from '@gravity/core/platforms/douyin-identity';
import { parseCreatorIdentity } from '../../../../extension/src/platforms/creator-identity';
import type { EmbeddedPage } from '../embeddedBrowserVision';

type ReceiptPage = Pick<EmbeddedPage, 'contents' | 'signal' | 'check'>;
const biliManage = 'https://member.bilibili.com/platform/upload-manager/article';
export const publishSites = {
  xiaohongshu: { editor: CHANNEL_PUBLISH_URLS.xiaohongshu, receipts: ['https://creator.xiaohongshu.com/new/note-manager'] },
  douyin: { editor: 'https://creator.douyin.com/creator-micro/content/upload', receipts: ['https://creator.douyin.com/creator-micro/content/manage'] },
  bilibili: { editor: CHANNEL_PUBLISH_URLS.bilibili, receipts: ['pubed', 'is_pubing', 'not_pubed'].map(group => biliManage + '?group=' + group + '&page=1') },
};
export async function verifyEmbeddedAccount(page: ReceiptPage, command: Pick<PublishCommand, 'channel' | 'expectedAccountId'>, publicPage = false) {
  await page.check();
  const channel = command.channel;
  const origin = new URL(page.contents.getURL()).origin;
  const allowed = channel === 'zhihu' ? ['https://www.zhihu.com', 'https://zhuanlan.zhihu.com'] : [new URL(publishSites[channel].editor).origin];
  if (publicPage && channel !== 'zhihu') allowed.push({ xiaohongshu: 'https://www.xiaohongshu.com', douyin: 'https://www.douyin.com', bilibili: 'https://www.bilibili.com' }[channel]);
  if (publicPage && channel === 'bilibili') allowed.push('https://space.bilibili.com');
  if (!allowed.includes(origin)) throw Error('页面已离开目标创作中心');
  const urls = {
    zhihu: 'https://www.zhihu.com/api/v4/me',
    bilibili: 'https://api.bilibili.com/x/web-interface/nav',
    douyin: 'https://www.douyin.com/aweme/v1/web/user/profile/self/',
    xiaohongshu: 'https://creator.xiaohongshu.com/api/galaxy/user/info',
  };
  const response = await page.contents.session.fetch(urls[channel], { credentials: 'include', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.any([page.signal, AbortSignal.timeout(10000)]) });
  const body = response.ok ? await response.json().catch(() => null) : null;
  const id = channel === 'xiaohongshu' ? parseCreatorIdentity(body)
    : channel === 'zhihu' ? body?.url_token
    : channel === 'douyin' ? douyinSelfAccountIdFromPayload(body)
    : body?.code === 0 && body.data?.isLogin === true ? String(body.data.mid) : null;
  await page.check();
  if (!id) throw Error('请在 Gravity 内置浏览器登录目标平台账号，再继续任务');
  if (id !== command.expectedAccountId) throw Error('内置浏览器登录账号与 Gravity 绑定账号不一致');
  if (new URL(page.contents.getURL()).origin !== origin) throw Error('核对账号期间网页已跳转');
  return body;
}
export async function inspectEmbeddedReceipt(page: ReceiptPage, command: PublishCommand) {
  if (command.channel === 'zhihu' || !command.submittedAt) throw Error('缺少本次投稿时间，无法核对作品');
  const source = await readFile(join(__dirname, 'embedded-receipt.js'), 'utf8');
  for (const url of publishSites[command.channel].receipts) {
    await page.check();
    if (page.contents.getURL() !== url) await page.contents.loadURL(url);
    const target = new URL(url);
    const onReceiptPage = () => {
      const current = new URL(page.contents.getURL());
      return current.origin === target.origin && current.pathname.replace(/\/$/, '') === target.pathname
        && [...target.searchParams].every(([key, value]) => current.searchParams.get(key) === value);
    };
    for (let attempt = 0; attempt < 5; attempt++) {
      await verifyEmbeddedAccount(page, command);
      if (!onReceiptPage()) throw Error('作品管理页已跳转，请核对页面');
      const result = await page.contents.executeJavaScriptInIsolatedWorld(1001, [{ code:
        'if (!globalThis.gravityReceipt) {' + source + '}\ngravityReceipt.inspect(' + JSON.stringify(command) + ',' + JSON.stringify(command.expectedAccountId) + ')' }]);
      await page.check();
      if (result && ['published', 'reviewing', 'needs_action'].includes(result.phase)) {
        await verifyEmbeddedAccount(page, command);
        if (!onReceiptPage()) throw Error('核对回执期间页面已变化');
        return result as { phase: string; message?: string; noteUrl?: string };
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  throw Error('作品管理页尚未找到与本次投稿匹配的唯一回执，请稍后核对');
}

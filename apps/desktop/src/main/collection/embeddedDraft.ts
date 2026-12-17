import { app } from 'electron';
import { realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative } from 'node:path';
import { idParserFor, publishBody, type MediaAccount, type PublishJobPayload } from '@gravity/core';
import { activeBrowserWorkspace } from '../browserWorkspace';
import { listAssets } from '../repo';
import { runEmbeddedVision } from '../embeddedBrowserVision';
import { publishSites, verifyEmbeddedAccount } from './embeddedPlatformPublish';

export async function prefillEmbeddedDraft(account: MediaAccount, payload: PublishJobPayload) {
  const channel = account.channel;
  if (channel !== 'xiaohongshu' && channel !== 'zhihu') throw Error('请从任务看板准备该平台的投稿');
  if (channel === 'zhihu' && payload.format === 'answer') throw Error('知乎回答需要先选择目标问题');
  const expectedAccountId = idParserFor(channel)?.account(account.profileUrl ?? '');
  if (!expectedAccountId) throw Error('请先填写发布账号的标准主页链接');
  const workspace = await activeBrowserWorkspace();
  if (workspace.profileId !== account.profileId) throw Error('发布档案已变化');
  const pin = channel === 'zhihu' && payload.format !== 'article';
  const editor = channel === 'xiaohongshu' ? publishSites.xiaohongshu.editor : pin ? 'https://www.zhihu.com/pin/create' : 'https://zhuanlan.zhihu.com/write';
  const files: Record<string, string> = {};
  if (payload.coverPaths.length) {
    const assets = await listAssets();
    const root = await realpath(join(app.getPath('userData'), 'assets'));
    for (const path of payload.coverPaths) {
      if (!assets.some(asset => !asset.deletedAt && asset.filePath === path && ['image', 'screenshot'].includes(asset.type))) throw Error('请选择当前档案的图片素材');
      const canonical = await realpath(path), rel = relative(root, canonical);
      if (rel.startsWith('..') || isAbsolute(rel)) throw Error('素材不在当前档案目录');
      files['image-' + Object.keys(files).length + extname(canonical)] = canonical;
    }
  }
  await workspace.task(editor, account.id, new AbortController().signal, async page => {
    const fields: Record<string, string> = { body: channel === 'zhihu' ? payload.body : publishBody(payload) };
    if (!pin) fields.title = payload.title.slice(0, channel === 'zhihu' ? 100 : 20);
    const result = await runEmbeddedVision(page, { mode: 'edit', fields, files, allowedOrigins: [new URL(editor).origin],
      verify: () => verifyEmbeddedAccount(page, { channel, expectedAccountId }),
      goal: '准备用户复核的草稿。按顺序上传提供的素材，原样填写给定字段，核对已填内容后返回 done.data {"ready":true}。遇到需要人工选择的项目停下。禁止发布或提交。' });
    if (result.ready !== true) throw Error('草稿尚未填好，请在内置浏览器核对');
  });
}

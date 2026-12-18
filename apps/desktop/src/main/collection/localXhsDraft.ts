import { app } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { publishBody, type PublishCommand } from '@gravity/core';
import { parseCreatorIdentity } from '../../../../extension/src/platforms/creator-identity';
import { checkedAssetPath } from '../assets/library/assetOpen';
import { getPlanTask, getContent, listAssets } from '../repo';

export async function creatorSession(session: Electron.Session) {
  const res = await session.fetch('https://creator.xiaohongshu.com/api/galaxy/user/info', {
    credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  const info = res.ok ? await res.json().catch(() => null) : null;
  const id = parseCreatorIdentity(info);
  const name = info?.data?.userName;
  if (!id || typeof name !== 'string' || !name.trim()) throw Error('请先在内置浏览器登录小红书创作服务平台');
  return { id, name: name.trim() };
}

export async function loadLocalNote(profileId: string, taskId: string, variantId: string) {
  const task = await getPlanTask(taskId);
  if (!task || task.profileId !== profileId || task.status !== 'ready' || task.channel !== 'xiaohongshu' || !task.contentId)
    throw Error('请选择当前档案中已审核的小红书图文任务');
  const content = await getContent(task.contentId);
  const variant = content?.variants.find(v => v.id === variantId);
  if (!content || content.taskId !== taskId || content.channel !== task.channel || content.format !== 'note' ||
    !content.compliance?.passed || variant?.mediaKind !== 'images') throw Error('请重新核对图文并审核通过');
  const ids = content.usedAssetIds;
  if (!ids.length || ids.length > 9 || new Set(ids).size !== ids.length) throw Error('请选择 1–9 张不重复的图片');
  const title = variant.title.trim(), body = publishBody(variant);
  if (!title || Array.from(title).length > 20 || !body.trim() || Array.from(body).length > 1000)
    throw Error('请核对标题和正文长度，标题最多 20 字，正文含话题最多 1000 字');
  const assets = await listAssets();
  const images: PublishCommand['images'] = [];
  const data: string[] = [];
  let total = 0;
  for (const id of ids) {
    const asset = assets.find(a => a.id === id && !a.deletedAt && a.profileId === profileId &&
      a.taskId === taskId && a.type === 'image');
    if (!asset?.filePath) throw Error('配图不属于当前任务或已移除，请重新核对');
    const path = await checkedAssetPath(join(app.getPath('userData'), 'assets', profileId), asset.filePath, 'media');
    const ext = extname(path).toLowerCase();
    const { size } = await stat(path);
    total += size;
    if (!/^\.(png|jpe?g|webp)$/.test(ext) || size > 20 * 1024 * 1024 || total > 48 * 1024 * 1024)
      throw Error('请使用 PNG、JPEG 或 WebP 配图，单张限 20 MB，合计限 48 MB');
    images.push({ name: 'note-' + (images.length + 1) + ext, mime: 'image/' + (ext === '.jpg' ? 'jpeg' : ext.slice(1)), size });
    data.push((await readFile(path)).toString('base64'));
  }
  return { title, body, images, data };
}

export async function fillLocalNote(wc: Electron.WebContents, account: { id: string; name: string },
  note: Awaited<ReturnType<typeof loadLocalNote>>) {
  const source = await readFile(join(__dirname, 'embedded-xhs-draft.js'), 'utf8');
  const { data, ...fields } = note;
  const command: PublishCommand = { ...fields, jobId: 'local-draft', executionId: 'fill-only',
    channel: 'xiaohongshu', expectedAccountId: account.id };
  const code = `(async () => {
    if (location.origin !== 'https://creator.xiaohongshu.com' || location.pathname !== '/publish/publish')
      throw Error('小红书登录或编辑页面已变化');
    ${source}
    try { return await gravityXhsDraft.fill(...${JSON.stringify([command, account.name, data])}); }
    catch (error) { return String(error.message).slice(0, 240); }
  })()`;
  const count = await wc.executeJavaScriptInIsolatedWorld(1002, [{ code }]);
  if (count !== fields.images.length) throw Error(typeof count === 'string' ? count : '配图数量不符，请核对页面');
  return count as number;
}

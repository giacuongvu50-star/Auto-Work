import { randomUUID } from 'node:crypto';
import { COLLECTION_ADAPTER_VERSIONS, COLLECTION_VERSION, ID_PARSERS, parseVisibleCount, validateCollectionBatch, type CollectionBatch, type CollectionTask, type PublishCommand } from '@gravity/core';
import { activeBrowserWorkspace } from '../browserWorkspace';
import { apiV1 } from '../apiClient';
import { inspectEmbeddedReceipt, publishSites, verifyEmbeddedAccount } from './embeddedPlatformPublish';
import { publishPoint, runEmbeddedVision, type EmbeddedPage } from '../embeddedBrowserVision';

const manage = 'https://www.zhihu.com/creator/manage/creation/all?type=article';
type Link = { url: string; text: string };
export function articleLinks(raw: Link[]) {
  return raw.flatMap(link => {
    const id = ID_PARSERS.zhihu.content(link.url);
    const title = link.text.replace(/\s+/g, ' ').trim().match(/^文章\s*(.+?)\s*发布于\s*.+$/)?.[1]?.trim();
    return id && title && title.length <= 200 && new URL(link.url).pathname.startsWith('/p/') ? [{ id, title, url: `https://zhuanlan.zhihu.com/p/${id}` }] : [];
  });
}
export function matchingArticle(raw: Link[], title: string, id?: string) {
  const links = articleLinks(raw);
  const matches = links.filter(link => link.title === title && (!id || link.id === id));
  if (!matches.length || new Set(links.filter(link => link.title === title).map(link => link.id)).size !== 1) throw Error('未找到唯一的目标文章，请在内置浏览器显示该作品后重试');
  return matches[0];
}
export function screenshotMetrics(data: Record<string, unknown>, title: string): CollectionBatch['metrics'] {
  const keys = ['views', 'likes', 'comments', 'favorites'];
  if (Object.keys(data).length !== 5 || data.title !== title || !keys.every(k => Object.hasOwn(data, k))) throw Error('截图指标字段或文章标题不一致');
  return Object.fromEntries(keys.map(key => {
    const raw = data[key];
    if (raw !== null && (typeof raw !== 'string' || raw.length > 64)) throw Error('截图指标必须保留数字原文');
    const sample = parseVisibleCount(raw as string | null);
    if (raw !== null && sample.value === null) throw Error('截图数字格式无法识别');
    return [key, sample];
  })) as CollectionBatch['metrics'];
}
function identity(page: EmbeddedPage, expectedAccountId: string) {
  return verifyEmbeddedAccount(page, { channel: 'zhihu', expectedAccountId });
}
async function links(page: EmbeddedPage): Promise<Link[]> {
  await page.check();
  const url = new URL(page.contents.getURL());
  if (url.origin !== 'https://www.zhihu.com' || url.pathname !== '/creator/manage/creation/all' || url.searchParams.get('type') !== 'article') throw Error('页面已离开知乎文章管理页');
  // A fixed identity-only read, never model-supplied code. Metrics and editor controls are visual.
  return page.contents.executeJavaScript(`Array.from(document.querySelectorAll('a[href]'), a => ({url:a.href,text:a.textContent || ''})).filter(a => a.url.startsWith('https://zhuanlan.zhihu.com/p/'))`, false);
}
async function navigate(page: EmbeddedPage, url: string) {
  await page.check(); await page.contents.loadURL(url); await page.check();
  await new Promise(resolve => setTimeout(resolve, 1500));
}
const verifyGoal = '只读核对投稿页：标题与 fields.title 一致，正文已填写，素材上传和转码已完成，没有验证或错误提示。找到可用的最终发布按钮，返回 done.data {"ready":true,"x":0.5,"y":0.5,"label":"按钮原文"}，坐标为截图归一化中心点。灰色按钮不能返回 ready。未就绪返回 blocked；不要点击。';

/** Internal protocol transport: keeps the existing durable publish/collection state machines. */
export class EmbeddedBrowserTasks {
  private lastMetrics = new Map<string, string>();
  private active: { id: string; controller: AbortController; committed: boolean; jobId?: string } | null = null;
  private pending = new Map<string, { resolve(value: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  constructor(private publishReceive: (message: unknown) => Promise<void>, private collectReceive: (message: unknown) => Promise<void>) {}
  busy() { return !!this.active; }
  send = (raw: unknown) => {
    const m = raw as any;
    if (m.type === 'PUBLISH_REPLY') {
      const pending = this.pending.get(m.id);
      if (pending) { clearTimeout(pending.timer); this.pending.delete(m.id); m.error ? pending.reject(Error(m.error)) : pending.resolve(m.result); }
    } else if (m.type === 'PUBLISH_START') void this.publish(m.command);
    else if (m.type === 'START_TASK') void this.collect(m.task);
    else if (m.type === 'CANCEL_TASK' && this.active && this.active.id === m.taskId) this.active.controller.abort();
    else if (m.type === 'PUBLISH_CANCEL') {
      const active = this.active;
      const ok = !!active && active.id === m.executionId && active.jobId === m.jobId && !active.committed;
      if (ok) active!.controller.abort();
      void this.publishReceive({ type: 'PUBLISH_CANCEL_RESULT', executionId: m.executionId, ok, reason: ok ? undefined : '已进入提交核对，不能撤回；请核对平台结果' });
    }
  };
  private rpc(c: PublishCommand, phase: string, more: Record<string, unknown> = {}) {
    return this.request(c, { op: 'event', phase, ...more });
  }
  private request(c: PublishCommand, operation: Record<string, unknown>) {
    const id = randomUUID();
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error('任务回执超时，请核对平台结果')); }, 30_000);
      this.pending.set(id, { resolve, reject, timer });
      void this.publishReceive({ type: 'PUBLISH_RPC', id, jobId: c.jobId, executionId: c.executionId, ...operation }).catch(error => { clearTimeout(timer); this.pending.delete(id); reject(error); });
    });
  }
  private async publish(c: PublishCommand) {
    if (this.active) { await this.rpc(c, c.submittedAt ? 'unknown' : 'needs_action', { message: '内置浏览器正在执行另一项任务，请稍后继续' }); return; }
    const active = { id: c.executionId, jobId: c.jobId, controller: new AbortController(), committed: !!c.submittedAt };
    this.active = active;
    try {
      if (c.channel === 'zhihu' && (c.images.length || c.articleCoverIndex !== undefined || (c.format !== undefined && c.format !== 'article'))) throw Error('内置浏览器目前支持知乎纯文案文章，请移除图片或封面后继续');
      const { job } = await apiV1.extensionPublish({ action: 'get', jobId: c.jobId });
      if (job.payload.extension?.executionId !== c.executionId || job.channel !== c.channel) throw Error('发布任务已变化');
      const workspace = await activeBrowserWorkspace();
      if (workspace.profileId !== job.profileId) throw Error('发布档案已变化');
      const site = c.channel === 'zhihu' ? null : publishSites[c.channel];
      const receiptOnly = !!(c.inspectOnly || c.submittedAt);
      let submittedAt = c.submittedAt;
      if (site && c.backgroundInspect && receiptOnly) {
        await workspace.receipt(site.receipts[0]!, job.accountId, active.controller.signal, async page => {
          const { phase, ...receipt } = await inspectEmbeddedReceipt(page, c);
          await this.rpc(c, phase, receipt);
        });
        return;
      }
      await workspace.task(receiptOnly ? site?.receipts[0] ?? manage : site?.editor ?? 'https://zhuanlan.zhihu.com/write', job.accountId, active.controller.signal, async page => {
        let expectedNoteId = !site && c.noteUrl ? ID_PARSERS.zhihu.content(c.noteUrl) : null;
        const verify = () => verifyEmbeddedAccount(page, c);
        const allowedOrigins = site ? [new URL(site.editor).origin] : undefined;
        if (site && receiptOnly) {
          const { phase, ...receipt } = await inspectEmbeddedReceipt(page, c);
          await this.rpc(c, phase, receipt);
          return;
        }
        await verify();
        if (!c.inspectOnly && !c.submittedAt) {
          await this.rpc(c, 'uploading', { message: '正在 Gravity 内置浏览器准备投稿' });
          const files = c.images.length ? (await this.request(c, { op: 'visual-files' })).files as Record<string, string> : {};
          if (!files || Object.keys(files).length !== c.images.length) throw Error('投稿素材尚未就绪');
          let lastProgress = Date.now();
          const verifyEditing = async () => {
            await verify();
            if (Date.now() - lastProgress > 30_000) {
              await this.rpc(c, 'uploading', { message: '正在内置浏览器核对投稿页面和素材' });
              lastProgress = Date.now();
            }
          };
          const result = await runEmbeddedVision(page, { mode: 'edit', allowedOrigins, files,
            fields: { title: c.title, body: c.body, ...(c.hashtags?.length ? { tags: c.hashtags.join(' ') } : {}) }, verify: verifyEditing,
            goal: `准备${c.channel}的${c.images.some(i => i.kind === 'video') ? '视频' : c.images.length ? '图文' : '文章'}投稿。按顺序上传 files 中的素材，等待转码和预览完成。files 为空则无需上传。用 type 原样填写标题、正文和提供的标签。${c.bilibili ? '选择分区「' + c.bilibili.category + '」与声明「' + c.bilibili.declaration + '」。' : ''}核对截图中的填写结果。禁止点击发布。准备完成返回 done.data {"ready":true}。` });
          if (result.ready !== true) throw Error('投稿尚未完成填写');
          if (c.manualSubmit) {
            publishPoint(await runEmbeddedVision(page, { mode: 'read', allowedOrigins, fields: { title: c.title }, verify, goal: verifyGoal }));
            active.committed = true;
            const permit = await this.rpc(c, 'submitting');
            if (!Number.isFinite(permit.submittedAt)) throw Error('缺少提交许可');
            await this.rpc(c, 'unknown', { message: '文案已在内置浏览器填好，请亲手点击发布，然后核对结果。' }); return;
          }
          await runEmbeddedVision(page, { mode: 'read', allowedOrigins, fields: { title: c.title }, verify, goal: verifyGoal,
            commit: async data => {
              if (active.committed) throw Error('已申请过提交许可，不能重复提交');
              active.committed = true;
              const permit = await this.rpc(c, 'submitting');
              if (!Number.isFinite(permit.submittedAt)) throw Error('服务端没有返回提交许可');
              submittedAt = permit.submittedAt;
              return { x: data.x as number, y: data.y as number };
            } });
          await new Promise(resolve => setTimeout(resolve, 3000));
          if (site) return; // Preserve the submission page; read receipts in a separate tab.
          // Verification/captcha can remain on the editor. Never navigate away from that handoff.
          if (/\/write/.test(new URL(page.contents.getURL()).pathname)) throw Error('提交后仍在编辑页，请先处理页面验证，再核对结果');
          const landed = new URL(page.contents.getURL());
          expectedNoteId = landed.origin === 'https://zhuanlan.zhihu.com' && /^\/p\/\d+\/?$/.test(landed.pathname) ? ID_PARSERS.zhihu.content(landed.href) : null;
          if (!expectedNoteId) throw Error('尚未取得本次提交的公开文章链接，请核对现场；不会按同名旧作品认领成功');
          await navigate(page, manage);
        }
        await verify();
        if (!expectedNoteId) throw Error('尚未绑定本次提交的作品链接，请在原投稿页核对；不会按标题猜测发布成功');
        const target = matchingArticle(await links(page), c.title, expectedNoteId);
        const result = await runEmbeddedVision(page, { mode: 'read', fields: { title: c.title },
          verify: async () => { await verify(); matchingArticle(await links(page), c.title, target.id); },
          goal: '只读核对知乎作品管理页中标题与 fields.title 完全一致的唯一文章卡片。明确显示已发布或发布于时间且没有审核/失败提示时返回 done.data {"title":"完整标题","published":true}。审核、同名、未显示或不确定均返回 blocked。不要点击。' });
        if (result.published !== true || result.title !== c.title) throw Error('尚未确认平台发布成功');
        await this.rpc(c, 'published', { noteUrl: target.url, message: '已在内置浏览器通过画面和作品身份核对发布结果' });
      }, { reuse: receiptOnly });
      if (site && !receiptOnly && !c.manualSubmit && submittedAt) {
        await workspace.receipt(site.receipts[0]!, job.accountId, active.controller.signal, async page => {
          const { phase, ...receipt } = await inspectEmbeddedReceipt(page, { ...c, submittedAt });
          await this.rpc(c, phase, receipt);
        });
      }
    } catch (error) {
      await this.rpc(c, active.committed ? 'unknown' : 'needs_action', { message: (error instanceof Error ? error.message : '内置浏览器任务中断').slice(0, 240) }).catch(() => {});
    } finally { if (this.active === active) this.active = null; }
  }
  private async collect(task: CollectionTask) {
    if (this.active) { await this.collectReceive({ type: 'TASK_ERROR', taskId: task.taskId, error: '内置浏览器正在执行另一项任务，请稍后重试' }); return; }
    const active = { id: task.taskId, controller: new AbortController(), committed: false }; this.active = active;
    try {
      if (task.platform !== 'zhihu' || task.protocolVersion !== COLLECTION_VERSION || !task.url.includes('/p/') || ID_PARSERS.zhihu.content(task.url) !== task.noteId) throw Error('内置浏览器目前支持知乎文章数据刷新');
      const workspace = await activeBrowserWorkspace();
      if (workspace.profileId !== task.profileId) throw Error('档案已变化');
      await workspace.task(manage, task.accountId, active.controller.signal, async page => {
        await identity(page, task.expectedAccountId);
        let raw = await links(page);
        for (let attempt = 0; attempt < 8 && !articleLinks(raw).some(a => a.id === task.noteId); attempt++) {
          await new Promise(resolve => setTimeout(resolve, 500));
          await identity(page, task.expectedAccountId);
          raw = await links(page);
        }
        const title = articleLinks(raw).find(a => a.id === task.noteId)?.title;
        if (!title) throw Error('当前文章列表未找到这条作品，请核对作品是否仍可访问、是否属于此账号；如在后续页，请先显示目标作品后重试');
        matchingArticle(raw, title, task.noteId);
        const verify = async () => { await identity(page, task.expectedAccountId); matchingArticle(await links(page), title, task.noteId); };
        const read = () => runEmbeddedVision(page, { mode: 'read', fields: { title }, verify,
          goal: '只读知乎文章列表中标题与 fields.title 完全一致的唯一作品卡片的累计指标。可以滚动。done.data 只含 title（完整标题）、views（阅读）、likes（赞同）、comments（评论）、favorites（收藏）。数字保留原文字符串及万/亿单位，只有明确显示0才填"0"；未显示或归属不明填null。不能读取其他作品、周期新增或账号汇总。不要点击或输入。' });
        const key = JSON.stringify([apiV1.getContextKey(), task.profileId, task.accountId, task.noteId]);
        let data = await read();
        let metrics = screenshotMetrics(data, title);
        const previous = this.lastMetrics.get(key);
        if (previous === JSON.stringify(metrics)) {
          page.progress('数据与上次一致，正在刷新原页面后再核对一次');
          await navigate(page, page.contents.getURL());
          await verify(); data = await read(); metrics = screenshotMetrics(data, title);
        }
        await verify();
        const batch = validateCollectionBatch({ protocolVersion: COLLECTION_VERSION, taskId: task.taskId, batchId: '1', profileId: task.profileId, accountId: task.accountId,
          publishRecordId: task.publishRecordId, platform: 'zhihu', sourceAccountId: task.expectedAccountId, loggedAccountId: task.expectedAccountId, noteId: task.noteId,
          title, capturedAt: Date.now(), adapterVersion: COLLECTION_ADAPTER_VERSIONS.zhihu, scope: 'lifetime', metrics });
        await page.check(); await this.collectReceive({ type: 'DATA_BATCH', batch });
        this.lastMetrics.set(key, JSON.stringify(metrics));
        if (this.lastMetrics.size > 100) this.lastMetrics.delete(this.lastMetrics.keys().next().value!);
      }, { reuse: true });
    } catch (error) { await this.collectReceive({ type: 'TASK_ERROR', taskId: task.taskId, error: error instanceof Error ? error.message : '内置浏览器读取失败' }).catch(() => {}); }
    finally { if (this.active === active) this.active = null; }
  }
}

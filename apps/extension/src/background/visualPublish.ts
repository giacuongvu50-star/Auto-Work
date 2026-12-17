import type { PublishCommand } from '../../../../packages/core/src/publishing/schedule/extension-publish';
import { runVisualBrowser, type VisualPlanner } from './visualBrowser';

export const VISUAL_PUBLISH_ORIGINS: Record<PublishCommand['channel'], string[]> = {
  xiaohongshu: ['https://creator.xiaohongshu.com'],
  douyin: ['https://creator.douyin.com'],
  zhihu: ['https://zhuanlan.zhihu.com', 'https://www.zhihu.com'],
  bilibili: ['https://member.bilibili.com'],
};

/** Platform facts remain data; finding controls and checking their state is visual. */
export class VisualPublishPage {
  private clicked = false;
  constructor(private command: PublishCommand, private tabId: number, private decide: VisualPlanner,
    private identity: () => Promise<void>, private files: () => Promise<Record<string, string>>,
    private progress: (message: string) => void | Promise<void>, private signal: AbortSignal) {}
  async prepare() { await this.identity(); }
  async fill() {
    const c = this.command;
    // Article inline placement requires editing a structured document; do not silently flatten it.
    if (c.channel === 'zhihu' && c.images.length) throw Error('含正文配图的知乎文章暂需在页面核对图片位置，已保留草稿；不会改用旧脚本发布');
    const files = c.images.length ? await this.files() : {};
    // Zhihu's article editor has no native hashtag input (the stable adapter also
    // does not map task hashtags). Do not send the planner hunting for one.
    const hasTags = c.channel !== 'zhihu' && !!c.hashtags?.length;
    const data = await runVisualBrowser(this.tabId, {
      mode: 'edit', origins: VISUAL_PUBLISH_ORIGINS[c.channel], fields: { title: c.title, body: c.body,
        ...(hasTags ? { tags: c.hashtags!.join(' ') } : {}) }, files,
      verify: this.identity, signal: this.signal, progress: this.progress,
      goal: `在当前${c.channel}创作页准备${c.images.some(i => i.kind === 'video') ? '视频' : '图文/文章'}。${c.images.length ? '先选择正确的上传入口，上传本任务素材一次，等待上传或转码完成。' : '本任务没有图片或视频，不需要上传。'}使用 type 动作将 fields.title 原样填入标题、fields.body 原样填入正文/简介。${hasTags ? '将 fields.tags 填入标签区。' : ''}${c.bilibili ? `选择分区「${c.bilibili.category}」和声明「${c.bilibili.declaration}」。` : ''}禁止点击发布/提交。每次输入后观察新截图，核对值与输入内容相符；发现截断、错误或还在上传不能完成。完成时 done.data 返回 {"ready":true}。`,
    }, this.decide);
    if (data.ready !== true) throw Error('页面尚未完成填写，请核对现场');
  }
  async verify(submit = false) {
    if (submit && (this.clicked || this.command.manualSubmit || !Number.isFinite(this.command.submittedAt))) throw Error('缺少本次提交许可或已经提交');
    const point = (data: Record<string, unknown>) => {
      if (data.ready !== true || typeof data.x !== 'number' || typeof data.y !== 'number' || typeof data.label !== 'string'
        || !/^(发布|投稿|立即发布|提交|发布笔记|发布文章|发布视频|投递|publish|submit)$/i.test(data.label.trim())) throw Error('未能确认可用的发布按钮，请核对页面');
      return { x: data.x, y: data.y };
    };
    const data = await runVisualBrowser(this.tabId, { mode: 'read', origins: VISUAL_PUBLISH_ORIGINS[this.command.channel],
      fields: { title: this.command.title }, signal: this.signal, verify: this.identity, progress: this.progress,
      goal: '只读核对待发布页面：标题必须与 fields.title 一致，素材已上传且没有转码、验证或错误提示。找到当前可用的最终发布/投稿按钮，返回 done.data {"ready":true,"x":0.5,"y":0.5,"label":"按钮原文"}，坐标为当前截图归一化中心点；灰色不可用按钮不能返回 ready。未就绪返回 blocked。不要点击任何按钮。',
      ...(submit ? { commitPoint: (result: Record<string, unknown>) => { const p = point(result); this.clicked = true; return p; } } : {}),
    }, this.decide);
    point(data);
  }
}

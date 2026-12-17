import { getActiveNodeVersion, type CanvasDetail } from '@gravity/core';
import { currentProvider, hasRealProvider } from '../../llmProvider';
import { getActiveProfile } from '../../repo';
import { deliverCanvasFinalCutToReview } from './canvasExecutor';
import { getCanvasRepo } from './canvasRepo';

export type CopyPackChannel = 'xiaohongshu' | 'douyin' | 'zhihu';

export interface CanvasPlatformCopyVariant {
  channel: CopyPackChannel;
  label: string;
  title: string;
  body: string;
  hashtags: string[];
}

export interface CanvasCopyPackResult {
  variants: CanvasPlatformCopyVariant[];
  usedLlm: boolean;
}

const CHANNEL_META: Record<CopyPackChannel, { label: string; defaultTags: string[] }> = {
  xiaohongshu: { label: '小红书种草版', defaultTags: ['效率工具', '实用干货', '生活记录', '好物分享', '真实体验'] },
  douyin: { label: '抖音图文版', defaultTags: ['图文种草', '实用技巧', '日常效率', '涨知识'] },
  zhihu: { label: '知乎干货版', defaultTags: ['效率提升', '工具推荐', '个人管理'] },
};

function extractSlideBriefs(canvas: CanvasDetail): string[] {
  const notes = canvas.nodes
    .filter((n) => n.type === 'TextNote' && (n.data?.params?.prompt || '').trim())
    .map((n) => (n.data?.params?.prompt || '').trim());
  const slides = canvas.nodes
    .filter((n) => n.type === 'ImageGenNode' || n.type === 'ImageCard' || n.type === 'SequenceGridNode')
    .filter((n) => Boolean(getActiveNodeVersion(n)?.url || n.data?.snapshot?.media_url || n.data?.params?.prompt))
    .map((n, idx) => {
      const name = (n.data?.snapshot?.name || `图 ${idx + 1}`).trim();
      const prompt = (n.data?.params?.prompt || '').trim();
      return prompt ? `${name}（${prompt.slice(0, 80)}）` : name;
    });
  return [...notes.slice(0, 3), ...slides.slice(0, 6)];
}

export function buildFallbackCanvasCopyPack(
  topic: string,
  slideBriefs: string[],
  profileName?: string
): CanvasPlatformCopyVariant[] {
  const cleanTopic = topic.replace(/^.*?[｜|]\s*/, '').trim() || '实用效率分享';
  const bulletList =
    slideBriefs.length > 0
      ? slideBriefs
          .slice(0, 4)
          .map((item, idx) => `${idx + 1}. ${item.replace(/（.*?）/g, '').trim()}`)
          .join('\n')
      : '1. 拆解核心痛点，先看清卡在哪里\n2. 用固定流程减少重复回忆成本\n3. 手机与电脑同步归档，随查随用';
  const brandHint = profileName ? `结合「${profileName}」的日常实测，` : '';

  return [
    {
      channel: 'xiaohongshu',
      label: CHANNEL_META.xiaohongshu.label,
      title: `别再靠脑子硬记了！这套「${cleanTopic.slice(0, 14)}」直接省一半时间`,
      body: `${brandHint}整理了一组可直接照抄的 ${Math.max(3, slideBriefs.length)} 张图文步骤👇\n\n【本组图重点】\n${bulletList}\n\n我自己坚持用了一周，最明显的感受是：不用再满手机翻记录、反复确认细节了。\n\n评论区聊聊：你平时最容易忘掉哪一类琐事？看到都会回～`,
      hashtags: CHANNEL_META.xiaohongshu.defaultTags,
    },
    {
      channel: 'douyin',
      label: CHANNEL_META.douyin.label,
      title: `3 分钟看懂「${cleanTopic.slice(0, 16)}」，建议先收藏！`,
      body: `很多人不是不够努力，而是每天都在重复找资料、记琐事。\n\n左滑看这组实拍拆解：\n${bulletList}\n\n照着做一遍就能跑通，觉得有用点个小红心＋收藏，下期继续拆实操细节！`,
      hashtags: CHANNEL_META.douyin.defaultTags,
    },
    {
      channel: 'zhihu',
      label: CHANNEL_META.zhihu.label,
      title: `如何低成本搭建「${cleanTopic.slice(0, 22)}」工作流？附实操步骤`,
      body: `${brandHint}针对高频遗忘与信息分散问题，本文以可视化步骤梳理一套轻量可落地的执行方案：\n\n一、核心执行清单\n${bulletList}\n\n二、落地建议\n先固定一个统一记录入口，再按周做轻量复盘，避免工具堆砌带来的维护疲劳。欢迎在评论区交流你的实践方式。`,
      hashtags: CHANNEL_META.zhihu.defaultTags,
    },
  ];
}

function parseCopyPackJson(raw: string): CanvasPlatformCopyVariant[] | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as {
      variants?: Array<{ channel?: string; title?: string; body?: string; hashtags?: unknown }>;
    };
    if (!Array.isArray(parsed.variants)) return null;
    const out: CanvasPlatformCopyVariant[] = [];
    for (const ch of ['xiaohongshu', 'douyin', 'zhihu'] as const) {
      const hit = parsed.variants.find((v) => v?.channel === ch);
      if (!hit || typeof hit.title !== 'string' || typeof hit.body !== 'string') continue;
      const tags = Array.isArray(hit.hashtags)
        ? hit.hashtags.map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean).slice(0, 6)
        : CHANNEL_META[ch].defaultTags;
      out.push({
        channel: ch,
        label: CHANNEL_META[ch].label,
        title: hit.title.trim().slice(0, 60),
        body: hit.body.trim().slice(0, 2400),
        hashtags: tags.length > 0 ? tags : CHANNEL_META[ch].defaultTags,
      });
    }
    return out.length === 3 ? out : null;
  } catch {
    return null;
  }
}

export async function generateCanvasCopyPackAction(canvasId: string): Promise<CanvasCopyPackResult> {
  const canvas = await getCanvasRepo(canvasId);
  if (!canvas) throw new Error('画布不存在');
  const profile = await getActiveProfile().catch(() => null);
  const slideBriefs = extractSlideBriefs(canvas);
  const fallback = buildFallbackCanvasCopyPack(canvas.name, slideBriefs, profile?.name);

  if (!hasRealProvider()) {
    return { variants: fallback, usedLlm: false };
  }

  try {
    const provider = currentProvider();
    const prompt = [
      `你是资深多平台内容运营编辑。请根据以下画布主题与配图要点，一次性输出小红书、抖音、知乎 3 个平台风格迥异的原生发帖文案（禁止机械复制同一段正文）。`,
      `账号/品牌背景：${profile?.name || '创作者账号'}`,
      `画布主题：${canvas.name}`,
      `配图/脚本要点：\n${slideBriefs.map((s, i) => `${i + 1}. ${s}`).join('\n') || '多图图文套图'}`,
      `严格返回 JSON：{"variants":[{"channel":"xiaohongshu","title":"20字以内吸睛标题","body":"小红书分段口语正文+互动提问","hashtags":["标签1","标签2","标签3","标签4"]},{"channel":"douyin","title":"短平快钩子标题","body":"抖音图文短句节奏+引导收藏评论","hashtags":["标签1","标签2","标签3"]},{"channel":"zhihu","title":"问题/方法论型标题","body":"知乎结构化实操正文","hashtags":["标签1","标签2","标签3"]}]}`,
    ].join('\n\n');

    const res = await Promise.race([
      provider.complete({
        messages: [
          { role: 'system', content: '只返回合法 JSON，不要 markdown 代码块和多余解释。' },
          { role: 'user', content: prompt },
        ],
        tier: 'flash',
        temperature: 0.6,
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('配文生成超时')), 25_000)),
    ]);
    const parsed = parseCopyPackJson(res.content || '');
    if (parsed) {
      return { variants: parsed, usedLlm: true };
    }
  } catch {
    // 任意 LLM 异常平滑降级为结构化本地草稿，不阻断创作流程
  }

  return { variants: fallback, usedLlm: false };
}

export async function deliverCanvasMultiPlatformReviewAction(
  canvasId: string,
  variants: Array<{ channel: CopyPackChannel; title: string; body: string; hashtags: string[] }>
): Promise<{ deliveredCount: number; items: Array<{ channel: CopyPackChannel; contentId: string }> }> {
  const items: Array<{ channel: CopyPackChannel; contentId: string }> = [];
  for (const item of variants) {
    const res = await deliverCanvasFinalCutToReview(canvasId, {
      channel: item.channel,
      title: item.title,
      body: item.body,
      hashtags: item.hashtags,
    });
    items.push({ channel: item.channel, contentId: res.contentId });
  }
  return { deliveredCount: items.length, items };
}

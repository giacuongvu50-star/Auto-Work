import type { Channel, ContentFormat, PublishJobPayload } from "../../types";
import { materialSlots } from "../../creative/materials/material-slots";

/**
 * 各渠道的**插件直发**约束。
 *
 * 这些是平台规则的差异,不是我们的取舍 —— 小红书标题就 20 字上限、图文笔记必须带图;
 * 知乎文章标题长得多、封面可选。**不能共用一套**:原先这里写死小红书那套,知乎的长文
 * 在服务端校验就被拒了(标题 21 字以上直接 400)。
 *
 * **表里没有该渠道 = 不支持插件直发** —— 与 `CHANNEL_CAPABILITIES.extensionPublish`
 * 是同一件事的两面(那边给 UI 看,这边给校验用),有一条测试盯着两者一致。
 *
 * B站只收视频，上传与封面步骤由独立页面适配器执行。
 *
 * 抖音同时有图文与视频约束；视频使用下方独立的 `video` 字段。
 */
export interface PublishConstraints {
  maxTitleChars: number;
  /** 正文 + 话题合计的字数上限 */
  maxBodyChars: number;
  minImages: number;
  maxImages: number;
  videoOnly?: boolean;
  /**
   * **该渠道发视频时的约束。缺省 = 这个渠道不支持发视频。**
   *
   * 为什么不把视频塞进上面那四个字段:`minImages`/`maxImages` 是**图文形状** ——
   * 描述的是「选几张图」,而视频是「一个文件 + 可选封面」,语义对不上。
   * 硬套的结果是要么拦不住、要么误拦(比如给视频也要求「至少 1 张图」)。
   */
  video?: {
    /** 封面图张数上限。**0 = 该渠道不收封面**(与「最多 0 张」是同一个意思,不另设开关) */
    maxCoverImages: number;
  };
}

/** 2026-10-06 投稿页实测；声明由用户选择，不能从文案推断。 */
export const BILIBILI_DECLARATIONS = ["内容无需标注", "含AI生成内容", "含虚构演绎内容", "内容含营销信息", "个人观点，仅供参考", "内容为转载"] as const;
export const BILIBILI_CATEGORIES = ["影视", "娱乐", "音乐", "舞蹈", "动画", "绘画", "鬼畜", "游戏", "资讯", "知识", "人工智能", "科技数码", "汽车", "时尚美妆", "家装房产", "户外潮流", "健身", "体育运动", "手工", "美食", "小剧场", "旅游出行", "三农", "动物", "亲子", "健康", "情感", "vlog", "生活兴趣", "生活经验"] as const;
export interface BilibiliPublishOptions {
  category: typeof BILIBILI_CATEGORIES[number];
  declaration: typeof BILIBILI_DECLARATIONS[number];
}

export function validateBilibiliOptions(value: unknown): BilibiliPublishOptions {
  const options = value as BilibiliPublishOptions | undefined;
  if (!options || !BILIBILI_CATEGORIES.includes(options.category) || !BILIBILI_DECLARATIONS.includes(options.declaration))
    throw new Error("请选择 B 站分区和创作声明");
  // 转载需要额外来源字段，本阶段不能按自制稿件提交。
  if (options.declaration === "内容为转载") throw new Error("B 站转载稿件的来源填写尚未接入，请在 B 站手动投稿");
  return { category: options.category, declaration: options.declaration };
}

export const PUBLISH_CONSTRAINTS: Partial<Record<Channel, PublishConstraints>> = {
  // 小红书图文笔记:标题 20 字上限,正文+话题 1000 字,必须带图(1~9 张)
  xiaohongshu: { maxTitleChars: 20, maxBodyChars: 1000, minImages: 1, maxImages: 9, video: { maxCoverImages: 0 } },
  /** 知乎专栏文章允许正文配图；图片数必须与正文中的素材位置一致。 */
  zhihu: { maxTitleChars: 100, maxBodyChars: 20000, minImages: 0, maxImages: 20 },
  bilibili: { maxTitleChars: 80, maxBodyChars: 2000, minImages: 0, maxImages: 0, videoOnly: true, video: { maxCoverImages: 0 } },
  /**
   * 抖音图文(docs/39 P1-t)。
   *
   * ⚠️ **这四个数值全部是「宽上限」,不是实测值。** 没有真实创作者账号,拿不到一手限制,
   * 所以刻意取**偏宽**而不是偏窄:
   * - 取宽:超限由抖音自己拒 —— 用户看得见,且我们**不会误拦**合法内容;
   * - 取窄:我们会在用户还没提交前就拒掉本来发得出去的内容,而且**用户无从判断是平台限制还是我们的 bug**。
   *
   * 实测回来后按真实值收紧,并把来源记进 `docs/39` §8(验收要求「每个数值都能指到实测来源」)。
   */
  douyin: {
    maxTitleChars: 55,
    maxBodyChars: 2200,
    minImages: 1,
    maxImages: 35,
    // 视频:封面**先按 0 张收口**。抖音视频有封面这回事,但「插件能不能把封面填对」
    // 完全没实测过 —— 允许 0~1 张却传不上去,等于给用户一个假选项(与 zhihu 当初
    // 「封面可选但上传要另写一套」同一个取舍:宁可先不支持,验证过再放开)。
    video: { maxCoverImages: 0 },
  },
};

/** 某渠道是否支持插件直发 */
export function canExtensionPublish(channel: Channel): boolean {
  return Object.hasOwn(PUBLISH_CONSTRAINTS, channel);
}

export type PublishPhase = "preparing" | "uploading" | "submitting" | "reviewing" | "published" | "needs_action" | "unknown";
export interface ExtensionPublishMeta {
  executionId: string;
  phase: PublishPhase;
  expectedAccountId: string;
  updatedAt: number;
  /** 用户手动发布后，由插件核对作品的时间；不冒充自动提交时间。 */
  manualRecoveredAt?: number;
  deletionConfirmedAt?: number;
  deletionRetired?: boolean;
  deletedSubmissions?: { executionId: string; submittedAt: number; confirmedAt: number; noteUrl?: string }[];
  submittedAt?: number;
  noteUrl?: string;
  message: string;
}
export interface PublishCommand {
  jobId: string;
  executionId: string;
  /**
   * 目标渠道。插件据此选**创作页入口**、**正文写入方式**和**回执核对方式** ——
   * 这三样各渠道都不同(小红书 creator.xiaohongshu.com + ProseMirror + 笔记列表;
   * 知乎 zhuanlan.zhihu.com/write + Draft.js + 文章列表)。
   *
   * 原先没有这个字段,渠道靠 `creator.xiaohongshu.com` 这类硬编码推断 —— 加第二个渠道
   * 就会静默走错分支。
   */
  channel: Channel;
  expectedAccountId: string;
  title: string;
  body: string;
  bilibili?: BilibiliPublishOptions;
  /** B 站标签单独写入标签框，不拼进简介。 */
  hashtags?: string[];
  /**
   * 要传给插件的素材描述符(字节由插件按索引分块拉,见 `ExtensionPublisher`)。
   *
   * `kind` 从 **v2** 起才有 —— v1 的扩展只认图片,所以它缺省即为 `"image"`。
   * 发视频**要求扩展声明 v2**(版本闸门在 `ExtensionPublisher`):老扩展不认识这个字段,
   * 放过去它会拿着一个 mp4 当图片塞进 `input[type=file][accept*=image]`。
   */
  images: { name: string; mime: string; size: number; kind?: "image" | "video" }[];
  /** v3:每次从桌面取的媒体字节数。旧版缺省 8192,由双方协商后才设 65536。 */
  mediaChunkBytes?: 65536;
  /** v6: 知乎独立封面在媒体列表中的索引，正文图片不包含此项。 */
  articleCoverIndex?: number;
  /** 内容形态(知乎一个渠道多种形态);缺省时该渠道用自己的默认 */
  format?: ContentFormat;
  submittedAt?: number;
  inspectOnly?: boolean;
  /** v5: read-only receipt refresh in a background workspace. */
  backgroundInspect?: boolean;
  /** v7: never click submit; hand off the prepared editor. */
  manualSubmit?: boolean;
  noteUrl?: string;
}
export const PUBLISH_LABELS: Record<PublishPhase, string> = {
  preparing: "正在准备", uploading: "正在上传", submitting: "正在提交", reviewing: "审核中", published: "发布成功", needs_action: "需要处理", unknown: "结果待确认",
};
/**
 * 校验一条要经插件发布的内容。
 *
 * `channel` 必填 —— 约束按渠道不同(见 `PUBLISH_CONSTRAINTS`),不能有默认值:
 * 给个「默认小红书」等于让漏传的调用方**静默**用错规则,而错的那一侧是知乎长文被拒。
 */
export function validatePublishPayload(value: unknown, channel: Channel): PublishJobPayload {
  const limits = PUBLISH_CONSTRAINTS[channel];
  if (!limits) throw new Error("该渠道暂不支持插件直接发布");
  if (!value || typeof value !== "object") throw new Error("发布内容不合法");
  const p = value as PublishJobPayload;
  // 知乎回答不是「文章换个标题」:回答必须挂在某个已有问题下,而载荷里没有目标问题,
  // 插件侧也只有文章编辑器(`zhuanlan.zhihu.com/write`)。放过去会把回答**悄悄发成一篇独立文章**,
  // 而且不可撤销。2026-11-09 实机选中的任务正是这个形态,必须在创建发布任务前拦住。
  if (channel === "zhihu" && p.format === "answer") {
    throw new Error("知乎问答需要先指定目标问题，插件暂不支持代发；请改为长文，或在知乎手动发布后回填链接");
  }
  if (typeof p.title === "string" && [...p.title].length > limits.maxTitleChars) throw new Error(`标题共${[...p.title].length}字，最多${limits.maxTitleChars}字，请缩短后重新排期`);
  if (typeof p.variantId !== "string" || !p.variantId || p.variantId.length > 128 || typeof p.title !== "string" || !p.title.trim() || [...p.title].length > limits.maxTitleChars || typeof p.body !== "string" || (channel !== "douyin" && !p.body.trim()) || !Array.isArray(p.hashtags) || p.hashtags.length > 20 || p.hashtags.some(t => typeof t !== "string" || t.length > 40)) throw new Error(`请检查标题（最多${limits.maxTitleChars}字）、正文和话题`);
  if ([...(channel === "bilibili" ? p.body : publishBody(p))].length > limits.maxBodyChars) throw new Error(`正文和话题合计不能超过${limits.maxBodyChars}字`);
  const bilibili = channel === "bilibili" ? validateBilibiliOptions(p.bilibili) : undefined;
  if (bilibili && (p.hashtags.length > 10 || p.hashtags.some(t => !t.replace(/^#/, "").trim() || [...t.replace(/^#/, "")].length > 20) || new Set(p.hashtags.map(t => t.replace(/^#/, "").trim())).size !== p.hashtags.length)) throw new Error("B 站标签最多 10 个，每个最多 20 字且不能重复");
  const badPaths = (paths: unknown): boolean =>
    !Array.isArray(paths) || paths.some(v => typeof v !== "string" || !v || v.length > 2048);

  // ── 媒体:**视频与图文互斥**,走哪条由 videoPath 有没有值决定 ──
  //
  // 两条路的校验规则不同(图文按张数、视频按「1 个文件 + 可选封面」),所以必须分开 ——
  // 混在一起写就会出现「给视频也要求至少 1 张图」这类误拦。
  const videoPath = typeof p.videoPath === "string" && p.videoPath ? p.videoPath : undefined;
  if (channel === 'xiaohongshu') {
    if (p.format !== undefined && p.format !== 'note' && p.format !== 'video_script') throw new Error('小红书内容形式必须为图文或视频');
    if (p.format === 'video_script' && !videoPath || p.format === 'note' && videoPath) throw new Error('小红书任务形式与发布素材不一致，请核对图文或视频');
  }
  if (limits.videoOnly && !videoPath) throw new Error("B 站投稿需要选择一段视频");
  if (videoPath) {
    if (!limits.video) throw new Error("该渠道暂不支持发布视频,请改用图文");
    if (videoPath.length > 2048) throw new Error("视频素材路径不合法");
    if (badPaths(p.coverPaths) || p.coverPaths.length > limits.video.maxCoverImages) {
      throw new Error(
        limits.video.maxCoverImages === 0
          ? "该渠道的视频不支持封面,请移除封面图"
          : `视频封面最多${limits.video.maxCoverImages}张`,
      );
    }
  } else if (badPaths(p.coverPaths) || p.coverPaths.length < limits.minImages || p.coverPaths.length > limits.maxImages) {
    throw new Error(limits.maxImages === 0 ? "该渠道暂不支持配图,请移除已选图片" : `请选择${limits.minImages}至${limits.maxImages}张素材图片`);
  }
  if (channel === "zhihu" && materialSlots(p.body).length !== p.coverPaths.length) {
    throw new Error("知乎正文中的每个素材位置都要选一张图片；图片必须对应正文位置");
  }
  if (p.articleCoverPath !== undefined && (channel !== "zhihu" || typeof p.articleCoverPath !== "string" || !p.articleCoverPath.trim() || p.articleCoverPath.length > 2048)) {
    throw new Error("独立文章封面仅支持知乎，请选择有效的素材图片");
  }
  if (p.manualSubmit !== undefined && (typeof p.manualSubmit !== 'boolean' || !['xiaohongshu', 'bilibili', 'douyin'].includes(channel))) throw new Error('手动提交仅支持小红书、B站和抖音');
  // `format` 一并带出去:知乎一个渠道有多种形态,插件要按它选编辑器入口。
  // 原先这里把它丢了 —— 小红书只有一种形态所以没暴露,加知乎就会撞上。
  return { variantId: p.variantId, title: p.title.trim(), body: p.body, hashtags: p.hashtags, coverPaths: p.coverPaths, ...(p.articleCoverPath ? { articleCoverPath: p.articleCoverPath } : {}), ...(p.manualSubmit ? { manualSubmit: true } : {}), videoPath, format: p.format, ...(bilibili ? { bilibili } : {}) };
}
export function publishBody(p: Pick<PublishJobPayload, "body" | "hashtags">) {
  const tags = p.hashtags.map(t => t.startsWith("#") ? t : `#${t}`).join(" ");
  return p.body + (tags ? (p.body.trim() ? "\n\n" : "") + tags : "");
}

export function canPublishTransition(from: PublishPhase, to: PublishPhase): boolean {
  const next: Record<PublishPhase, PublishPhase[]> = {
    preparing: ["uploading", "needs_action"], uploading: ["uploading", "submitting", "needs_action"],
    submitting: ["reviewing", "published", "unknown", "needs_action"],
    reviewing: ["reviewing", "published", "unknown", "needs_action"],
    unknown: ["reviewing", "published", "unknown", "needs_action"],
    needs_action: ["reviewing", "published", "unknown", "needs_action"], published: ["published"],
  };
  return next[from].includes(to);
}

/** 视频上传与转码使用更长失联期限，服务端与桌面端保持一致。 */
export function extensionPublishInactivityMs(payload: Pick<PublishJobPayload, "videoPath">): number {
  return payload.videoPath ? 20 * 60_000 : 5 * 60_000;
}

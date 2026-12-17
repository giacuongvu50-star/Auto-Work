/**
 * Video Provider 抽象(2026-09-23 改成**异步任务**形态,接 MiniMax H3)。
 *
 * 与 image 的区别是根本性的:图片是「发一次请求,同步拿字节」,而 H3 是**异步任务** ——
 * 提交拿到 `task_id`,再按官方建议的 10 秒间隔轮询,成功后才给成片下载地址(限时,要立刻拉回来)。
 * 所以这里没有沿用 `ImageProvider` 的签名,而是:
 *
 *   - `generate()` 内部完成「提交 → 轮询 → 下载」全流程(调用方仍然 await 一个 Promise);
 *   - 轮询过程中的状态通过 **`onProgress` 回调**往外冒(宿主把它转成 IPC 事件,provider 不碰 UI);
 *   - 结果带回 `taskId` 与平台回读的时长/分辨率 —— 失败排查与「7 天内回查」都要它。
 *
 * **为什么进度要走回调而不是让调用方轮询**:轮询间隔、退避、超时都该由 provider 决定
 * (那是平台契约的一部分),调用方只该知道「现在排队中 / 生成中、已经等了多久」。
 *
 * 分工(与 image 一致):core 只放**契约 + mock + 模型清单**;真 provider(要 Key、要网络)
 * 在宿主 `apps/desktop/src/main/videoProviders/` 里。
 *
 * ⚠️ **Electron 内置 Chromium 不含 H.264 专利 codec**,平台返回的成片是 H.264 mp4,
 * 应用内 `<video>` 解码会 `onError`。所以 UI 的预览口径是「**用系统播放器打开**」
 * (`shell.openPath`),不是内嵌播放 —— 别在渲染层摆一个必然失败的播放器。
 */

/**
 * 分辨率。**各家支持的不一样,别从这里读可用值** —— 那要看具体模型的 `presets`
 * (H3:768P / 2K;海螺 2.3:768P / 1080P)。
 */
export type VideoResolution = "480P" | "720P" | "768P" | "1080P" | "2K";

/**
 * 生成状态 —— 与平台的任务状态对齐(只暴露过程态)。
 *
 * 终态不走这里:成功是一次 `generate()` 的正常返回,失败是一次抛错。
 * 把终态塞进进度回调会让调用方要在两条路径上处理同一件事。
 */
export interface VideoProgress {
  status: "queued" | "running";
  /** 从提交算起的已等待毫秒数 —— UI 靠它显示「已等 1 分 20 秒」 */
  elapsedMs: number;
}

export interface VideoGenerateRequest {
  prompt: string;
  /** Wan 原生音频开关；false 表示完全静音。 */
  audio?: boolean;
  /** 已由宿主校验并转码的无声参考片段，仅支持 H3。 */
  referenceVideoDataUrl?: string;
  /** 宿主校验的参考图，按提示词中的顺序提交；当前仅H3参考模式支持。 */
  referenceImageDataUrls?: string[];
  /** H3 文生视频可选择画幅；海螺旧接口暂不提供该参数。 */
  ratio?: "16:9" | "9:16";
  /** 不传 = `VIDEO_MODEL_DEFAULT` */
  modelId?: VideoModelId;
  /** 不传 = `VIDEO_DEFAULT_RESOLUTION` */
  resolution?: VideoResolution;
  /** 秒;不传 = 该模型 + 该分辨率下的默认档。合法值见 `VIDEO_MODELS` 的 presets */
  duration?: number;
  /** 轮询过程中的进度(可选;不传就只是安静地等) */
  onProgress?: (p: VideoProgress) => void;
}

export interface VideoGenerateResult {
  buffer: Uint8Array;
  mimeType: "video/mp4";
  prompt: string;
  /** 平台侧任务 id —— 记进日志,失败时用户能拿它去找平台排查 */
  taskId: string;
  /** 平台**回读**的时长与分辨率(不假设等于请求值) */
  durationSec: number;
  resolution: string;
}

export interface VideoProvider {
  readonly name: string;
  generate(req: VideoGenerateRequest): Promise<VideoGenerateResult>;
}

/**
 * 可选模型。**id 直接用平台侧的模型名**(`MiniMax-H3`)——
 * 自己再编一层别名,只会多出一张要同步的映射表。
 *
 * 分辨率与时长是**平台契约的一部分**,所以跟模型写在一起、由数据驱动校验。
 */
export interface VideoModelInfo {
  id: VideoModelId;
  displayName: string;
  note: string;
  /**
   * 「分辨率 × 该分辨率下的可选时长」。
   *
   * **为什么不是 `resolutions[] + min/max`**:这两家卡的是不同的形状 ——
   * H3 是「768P/2K,4~15 秒任意整数」,海螺 2.3 是「768P 只能 6 或 10 秒、1080P 只能 6 秒」
   * (而且它的定价就是按 (分辨率, 时长) 组合报的:768P 6s ¥2 / 10s ¥4 / 1080P 6s ¥3.5)。
   * 用区间表达离散档会**放行平台不接受的组合**,白花一次调用换一个 2013。
   */
  presets: VideoPreset[];
}

/** 某个分辨率下的合法时长:要么是连续区间,要么是离散档 */
export type VideoDurations = { min: number; max: number } | { oneOf: number[] };

export interface VideoPreset {
  resolution: VideoResolution;
  durations: VideoDurations;
}

export const h3Models = ["MiniMax-H3", "MiniMax-H3-Lite", "MiniMax-H3-Highspeed", "MiniMax-H3-Max"] as const;
export function isH3Model(id: string): id is typeof h3Models[number] {
  return h3Models.some(model => model === id);
}
export type VideoModelId = typeof h3Models[number] | "MiniMax-Hailuo-2.3" | "wan3.0-video";

export const VIDEO_MODELS: VideoModelInfo[] = [
  // 保持旧默认回退顺序，Wan 在清单末尾追加。
  {
    id: "MiniMax-Hailuo-2.3",
    displayName: "海螺 2.3(Hailuo 2.3)",
    // 放在第一个 = 默认档:它在**视频资源包的覆盖范围内**(H3 要单独按量开通),
    // 价格也更低(768P 6 秒 ¥2),对多数账号是「装上就能用」的那个。
    // 另外它支持 `[推进]` 这类运镜指令(见官方 t2v 文档),写进提示词里能控镜头。
    note: "在视频资源包覆盖内;768P 可 6 / 10 秒,1080P 只能 6 秒。提示词里可用 [推进] [左摇] 这类运镜指令。",
    presets: [
      { resolution: "768P", durations: { oneOf: [6, 10] } },
      { resolution: "1080P", durations: { oneOf: [6] } },
    ],
  },
  {
    id: "MiniMax-H3",
    displayName: "MiniMax H3",
    // 「按量购买」这半句是 2026-09-23 真机踩出来的:TokenPlan / 视频资源包**都不含 H3**,
    // 账号没单独开通时平台会以 `400 + 2013 invalid params` 回绝(文案见 minimaxH3.ts 的
    // PLAN_LIMIT_RE)。写在面板上,用户就不会点完才发现要去充值。
    note: "时长更自由(4~15 秒任意整数),但需账号单独开通 H3 按量购买(TokenPlan / 视频资源包不含它);生成通常要几分钟。",
    presets: [
      { resolution: "768P", durations: { min: 4, max: 15 } },
      { resolution: "2K", durations: { min: 4, max: 15 } },
    ],
  },
];

VIDEO_MODELS.push({
  id: "MiniMax-H3-Lite",
  displayName: "MiniMax H3 Lite",
  note: "快速预览默认使用 480P。",
  presets: [
    { resolution: "480P", durations: { min: 4, max: 15 } },
    { resolution: "768P", durations: { min: 4, max: 15 } },
  ],
});

for (const id of ["MiniMax-H3-Highspeed", "MiniMax-H3-Max"] as const) {
  const min = id === "MiniMax-H3-Max" ? 5 : 4;
  VIDEO_MODELS.push({ id, displayName: id, note: `支持 480P / 768P，每镜 ${min}–15 秒。`,
    presets: [{resolution:"480P", durations:{min,max:15}}, {resolution:"768P", durations:{min,max:15}}] });
}

VIDEO_MODELS.push({id:'wan3.0-video',displayName:'Wan 3.0 · UniRouter',note:'原生音画生成，2–30 秒；通过 UniRouter 调用。参考视频镜头最长 15 秒。',presets:[{resolution:'720P',durations:{min:2,max:30}},{resolution:'480P',durations:{min:2,max:30}},{resolution:'1080P',durations:{min:2,max:30}}]});

export const VIDEO_MODEL_DEFAULT = "MiniMax-H3-Lite";
/** 新视频默认使用 H3 Lite 快速预览档。 */
export const VIDEO_DEFAULT_RESOLUTION: VideoResolution = "480P";

export function resolveVideoModel(id?: string): VideoModelId {
  return toVideoModelId(id) ?? VIDEO_MODEL_DEFAULT;
}

export function videoModelOf(id: VideoModelId): VideoModelInfo {
  return VIDEO_MODELS.find((m) => m.id === id) ?? VIDEO_MODELS.find(m => m.id === VIDEO_MODEL_DEFAULT)!;
}

/** 白名单:把外部传进来的字符串收成 `VideoModelId`,不认识给 undefined(调用方据此报错) */
export function toVideoModelId(id: string | undefined): VideoModelId | undefined {
  return VIDEO_MODELS.find((m) => m.id === id)?.id;
}

/** 某模型可选的分辨率(按清单顺序,第一个即默认) */
export function videoResolutions(modelId: VideoModelId): VideoResolution[] {
  return videoModelOf(modelId).presets.map((p) => p.resolution);
}

/** 某模型在**指定分辨率**下的可选时长(下拉直接渲染它;区间会展开成逐秒) */
export function videoDurations(modelId: VideoModelId, resolution: string): number[] {
  const preset = videoModelOf(modelId).presets.find((p) => p.resolution === resolution);
  if (!preset) return [];
  const d = preset.durations;
  if ("oneOf" in d) return [...d.oneOf];
  const out: number[] = [];
  for (let n = d.min; n <= d.max; n++) out.push(n);
  return out;
}

/** 分辨率是否被该模型支持 */
export function isVideoResolutionValid(modelId: VideoModelId, resolution: string): boolean {
  return videoResolutions(modelId).includes(resolution as VideoResolution);
}

/**
 * 时长在该模型 + 该分辨率下是否合法。
 * **两个参数一起判**:海螺 2.3 的 1080P 只吃 6 秒,单看模型或单看时长都会放行非法组合。
 */
export function isVideoDurationValid(modelId: VideoModelId, resolution: string, duration: number): boolean {
  if (!Number.isInteger(duration)) return false; // 平台只收整数秒
  return videoDurations(modelId, resolution).includes(duration);
}

/** 给定模型 + 分辨率,返一个合法的默认时长(调用方切换参数时用它兜底) */
export function defaultVideoDuration(modelId: VideoModelId, resolution: string): number {
  const options = videoDurations(modelId, resolution);
  // 优先 6 秒(Hailuo 的起步档、H3 的常用档),没有就取最近的合法值
  if (options.includes(6)) return 6;
  return options[0] ?? 6;
}

/**
 * 1KB 占位 mp4(全零字节)。
 *
 * **故意不生成合法视频**:它只是让「写盘 → 写库 → 素材库 → 发布链路」端到端能跑通的占位物,
 * 而任何一个真播放器都放不出画面 —— 这正是素材库要按 `placeholder` tag 明说「没有可看的内容」
 * 的原因(见 docs/30 §5.4 附近的占位处理)。
 */
const MOCK_1KB_MP4: Uint8Array = new Uint8Array(1024);

/** mock provider:契约与真 provider 完全一致(含进度回调),只是不发网络请求 */
export function createMockVideoProvider(): VideoProvider {
  return {
    name: "mock",
    async generate(req: VideoGenerateRequest): Promise<VideoGenerateResult> {
      const started = Date.now();
      req.onProgress?.({ status: "queued", elapsedMs: 0 });
      // 视频 mock 给 500ms latency(比 image 长,假装有点处理时间)
      await new Promise((r) => setTimeout(r, 500));
      req.onProgress?.({ status: "running", elapsedMs: Date.now() - started });
      const modelId = req.modelId ?? VIDEO_MODEL_DEFAULT;
      const resolution = req.resolution ?? videoResolutions(modelId)[0] ?? VIDEO_DEFAULT_RESOLUTION;
      return {
        buffer: MOCK_1KB_MP4,
        mimeType: "video/mp4",
        prompt: req.prompt,
        taskId: "mock-task",
        durationSec: req.duration ?? defaultVideoDuration(modelId, resolution),
        resolution,
      };
    },
  };
}

/**
 * Provider 注册表:未知名称一律回落 mock(同 `createImageProvider`)。
 *
 * 真 provider(`minimax-h3`)不在 core —— 它要 Key、要网络,归宿主主进程装配
 * (与图片的 `imageProviders/minimax.ts` 同一分工)。
 */
export function createVideoProvider(name: string): VideoProvider {
  switch (name) {
    case "mock":
    default:
      return createMockVideoProvider();
  }
}

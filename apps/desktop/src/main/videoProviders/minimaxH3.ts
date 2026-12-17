import {minimaxFetch,MediaServiceError} from '../media/providers/minimaxTransport';
/**
 * MiniMax H3 视频生成 provider(v2 异步任务:提交 → 轮询 → 下载)。
 *
 * 官方契约(2026-09-23 核对 platform.minimaxi.com 文档 + 无效 key 实测):
 *   - 提交:`POST /v2/video_generation` → `{ task_id }`
 *   - 查询:`GET  /v2/query/video_generation/{task_id}` → `{ task: { id, status, content: { url }, error? } }`
 *   - 状态:`queued` / `running` / `succeeded` / `failed` / `cancelled`
 *   - 成片:`task.content.url`(**限时下载**,官方说「过期后可重新查询获取」)
 *
 * ⚠️ **与图片接口、也与海螺接口不是一套错误约定**:H3 走**标准 HTTP 状态码** +
 * `{ error: { type, message, http_code } }`;图片与海螺走 `HTTP 200 + base_resp.status_code`。
 * 实测:无效 key → `HTTP 401` + `error.message = "login fail: ... (1004)"`。
 *
 * ⚠️ 另一处实测差异:这条 v2 路由在**国内端 `api.minimaxi.com` 上是通的**(与图片同域),
 * 而文档里写的 server 是 `api.minimax.cn`。两者都能用,沿用图片已经校准过的那个域名。
 *
 * 轮询骨架(间隔 / 超时 / 容忍抖动)在 `pollVideoTask.ts` 里,与海螺共用。
 */

import {
  isH3Model,
  VIDEO_DEFAULT_RESOLUTION,
  VIDEO_MODEL_DEFAULT,
  defaultVideoDuration,
  videoModelOf,
  prepareVideoVisualPrompt,
  type VideoGenerateRequest,
  type VideoGenerateResult,
  type VideoProvider,
} from "@gravity/core";
import { explainMinimaxHttpError } from "../media/providers/minimaxErrors";
import { pollVideoTask } from "./pollVideoTask";

const MINIMAX_BASE = "https://api.minimaxi.com";
const CREATE_PATH = "/v2/video_generation";
const QUERY_PATH = "/v2/query/video_generation";

/** 官方建议的轮询间隔(指南原话:「推荐的轮询间隔为 10 秒,以避免对服务器造成不必要的压力」) */
const DEFAULT_POLL_INTERVAL_MS = 10_000;

/**
 * 总超时。官方没给上限,但一次生成正常是几分钟 —— 15 分钟还没完,继续等下去只是
 * 把钱和面板一起挂着。超时报错时**带上 task_id**:7 天内可以用它去平台查结果。
 */
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

export interface MinimaxH3Options {
  resumeTaskId?: string;
  onSubmitted?: (taskId:string) => void;
  referenceImageUrl?: string;
  referenceAudioUrl?: string;
  /** 轮询间隔(测试注入更短的值;生产用官方建议的 10 秒) */
  pollIntervalMs?: number;
  /** 总超时 */
  timeoutMs?: number;
}

/** v2 的错误信封(实测形状) */
interface V2Error {
  type?: string;
  message?: string;
  http_code?: string;
}

interface QueryTaskResponse {
  task?: {
    id?: string;
    status?: string;
    content?: { url?: string };
    error?: { code?: string; message?: string };
    resolution?: string;
    duration?: number;
  };
}

/** 从 v2 的错误信封里抠出能给人看的话(拿不到就退回落原始文本) */
function v2ErrorMessage(status: number, raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: V2Error };
    const msg = parsed.error?.message;
    if (msg) return msg;
  } catch {
    // 不是 JSON(网关 502 之类)—— 落到下面用原文
  }
  return raw.slice(0, 200) || `HTTP ${status}`;
}

/**
 * 建一个 MiniMax H3 视频 provider。apiKey 必传 —— 调用方先查 `getMiniMaxKey()`,
 * 没配就不该走到这里(没配时走 mock 占位,见 ipc 的 `video:generate`)。
 */
export function createMinimaxVideoProvider(apiKey: string, opts: MinimaxH3Options = {}): VideoProvider {
  const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    name: "minimax-h3",

    async generate(req: VideoGenerateRequest): Promise<VideoGenerateResult> {
      const model = videoModelOf(req.modelId ?? VIDEO_MODEL_DEFAULT);
      const resolution = req.resolution ?? model.presets[0]?.resolution ?? VIDEO_DEFAULT_RESOLUTION;
      const duration = req.duration ?? defaultVideoDuration(model.id, resolution);
      const visualPrompt = prepareVideoVisualPrompt(req.prompt);

      if(req.referenceVideoDataUrl && (!isH3Model(model.id)||!/^data:video\/mp4;base64,[A-Za-z0-9+/]+=*$/.test(req.referenceVideoDataUrl)||Buffer.byteLength(req.referenceVideoDataUrl)>28*1024*1024))throw Error('参考视频格式或大小不符合 H3 要求');
      if(req.referenceImageDataUrls && (!Array.isArray(req.referenceImageDataUrls)||req.referenceImageDataUrls.length>2||req.referenceImageDataUrls.some(url=>typeof url!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(url)||Buffer.byteLength(url)>7*1024*1024)))throw Error('参考图格式或大小不符合 H3 要求');
      let taskId=opts.resumeTaskId;
      if(taskId && !/^[a-zA-Z0-9_-]{1,200}$/.test(taskId))throw Error('保存的视频任务编号无效');
      if(!taskId) {
      // --- 步骤 1:提交任务 ---
      let createRes: Response;
      try {
        createRes = await minimaxFetch(apiKey,`${MINIMAX_BASE}${CREATE_PATH}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: model.id,
            content: [
              { type: "text", text: visualPrompt },
              ...(req.referenceVideoDataUrl ? [{type:"video_url",video_url:{url:req.referenceVideoDataUrl},role:"reference_video"}] : []),
              ...(req.referenceImageDataUrls ?? []).map(url=>({type:"image_url",image_url:{url},role:"reference_image"})),
              ...(opts.referenceImageUrl ? [{ type: "image_url", image_url: { url: opts.referenceImageUrl }, role: "reference_image" }] : []),
              ...(opts.referenceAudioUrl ? [{ type: "audio_url", audio_url: { url: opts.referenceAudioUrl }, role: "reference_audio" }] : []),
            ],
            resolution,
            duration,
            // 文生视频场景 ratio **必填且不能是 adaptive**(图生视频才是 adaptive,由首帧决定)。
            // 抖音任务可明确请求 9:16；其他任务保持原来的 16:9 默认。
            ratio: req.ratio ?? "16:9",
          }),
        });
      } catch (err) {
        if(err instanceof MediaServiceError)throw err;
        throw new Error(`MiniMax 请求失败(网络或超时):${err instanceof Error ? err.message : String(err)}`);
      }

      if (!createRes.ok) {
        throw new Error(explainMinimaxHttpError(createRes.status, v2ErrorMessage(createRes.status, await createRes.text().catch(() => ""))));
      }

      const created = (await createRes.json().catch(() => null)) as { task_id?: string } | null;
      taskId = created?.task_id;
      if (!taskId) throw new Error("MiniMax 没有返回 task_id(响应里没有这个字段)");

      opts.onSubmitted?.(taskId);
      }
      // --- 步骤 2:轮询到终态(骨架见 pollVideoTask)---
      const outcome = await pollVideoTask<{ url: string; resolution: string; durationSec: number }>({
        intervalMs: pollIntervalMs,
        timeoutMs,
        onProgress: req.onProgress,
        describeGiveUp: (lastError) =>
          `MiniMax 视频生成查询连续失败:${lastError}(任务 id:${taskId})—— 任务可能仍在平台侧运行,` +
          "7 天内可以用这个 id 在 MiniMax 控制台查结果。",
        describeTimeout: (elapsedMs) =>
          `MiniMax 视频生成超时(已等 ${Math.round(elapsedMs / 60_000)} 分钟)。任务 id:${taskId} —— ` +
          "它可能还在平台侧继续跑,7 天内可以用这个 id 在 MiniMax 控制台查结果;本次不计入额度。",
        query: async () => {
          const q = await minimaxFetch(apiKey,`${MINIMAX_BASE}${QUERY_PATH}/${encodeURIComponent(taskId)}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
          });
          // 非 2xx 直接抛 —— 那是「这次查询失败」,由骨架计数重试(平台那边任务还在跑)
          if (!q.ok) {
            throw new Error(explainMinimaxHttpError(q.status, v2ErrorMessage(q.status, await q.text().catch(() => ""))));
          }

          const body = (await q.json()) as QueryTaskResponse;
          const task = body.task ?? {};

          if (task.status === "succeeded") {
            if (!task.content?.url) {
              return { kind: "failed", reason: `MiniMax 报告成功但没给下载地址(任务 id:${taskId})` };
            }
            return {
              kind: "done",
              payload: {
                url: task.content.url,
                // 时长与分辨率以**平台回读**为准,不假设等于请求值
                resolution: task.resolution ?? resolution,
                durationSec: typeof task.duration === "number" ? task.duration : duration,
              },
            };
          }
          if (task.status === "failed" || task.status === "cancelled") {
            const why = task.error?.message ?? task.error?.code ?? "平台没有给出原因";
            return { kind: "failed", confirmed:true, reason: `MiniMax 视频生成失败(${task.status}):${why}(任务 id:${taskId})` };
          }
          return { kind: "pending", status: task.status === "running" ? "running" : "queued" };
        },
      });

      // --- 步骤 3:立刻下载(链接限时)---
      let videoRes: Response;
      try {
        videoRes = await fetch(outcome.url);
      } catch (err) {
        throw new Error(`下载成片失败:${err instanceof Error ? err.message : String(err)}(任务 id:${taskId})`);
      }
      if (!videoRes.ok) {
        throw new Error(`下载成片失败:HTTP ${videoRes.status}(任务 id:${taskId})`);
      }

      const buffer = new Uint8Array(await videoRes.arrayBuffer());
      return {
        buffer,
        mimeType: "video/mp4",
        prompt: visualPrompt,
        taskId,
        durationSec: outcome.durationSec,
        resolution: outcome.resolution,
      };
    },
  };
}

import {minimaxFetch,MediaServiceError} from '../media/providers/minimaxTransport';
/**
 * MiniMax 海螺(Hailuo 2.3)视频生成 provider —— **v1 接口,与 H3 那套 v2 不是一回事**。
 *
 * 官方契约(2026-09-23 核对文档):
 *   - 提交:`POST /v1/video_generation` → `{ task_id, base_resp }`
 *   - 查询:`GET  /v1/query/video_generation?task_id=...` → `{ status, file_id, base_resp }`
 *     状态是**首字母大写**的 `Preparing` / `Processing` / `Success` / `Fail`
 *   - **多一步**:成功只给 `file_id`,还要 `GET /v1/files/retrieve?file_id=...` 换 `download_url`
 *     (有效期 1 小时)——H3 的 v2 是直接给成片地址。
 *
 * 两处容易踩错、已实测确认的差异:
 *   1. **错误约定不同**:v1 是 `HTTP 200 + base_resp.status_code`(同图片),不是 H3 的
 *      `HTTP 4xx + { error }`。照 H3 那套写会把所有失败都当成功。
 *   2. **时长档位是离散的**:768P 只能 6 / 10 秒,1080P 只能 6 秒(官方按 (分辨率, 时长)
 *      组合定价)。校验交给 core 的 `presets`,这里只负责按用户传的值发出去。
 *
 * 为什么值得有这一档:H3 要单独开通按量购买,而**海螺在视频资源包覆盖范围内** ——
 * 对多数账号是「装上就能用」的那个。
 */

import {


  defaultVideoDuration,
  videoModelOf,
  prepareVideoVisualPrompt,
  type VideoGenerateRequest,
  type VideoGenerateResult,
  type VideoProvider,
} from "@gravity/core";
import { explainMinimaxBusinessError, explainMinimaxHttpError } from "../media/providers/minimaxErrors";
import { pollVideoTask } from "./pollVideoTask";

const MINIMAX_BASE = "https://api.minimaxi.com";
const CREATE_PATH = "/v1/video_generation";
const QUERY_PATH = "/v1/query/video_generation";
const RETRIEVE_PATH = "/v1/files/retrieve";

/** 官方建议的轮询间隔(H3 那份指南的 10 秒同样适用;测试注入更短的值) */
const DEFAULT_POLL_INTERVAL_MS = 10_000;
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

export interface MinimaxHailuoOptions {
  resumeTaskId?:string;
  onSubmitted?:(id:string)=>void;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

interface BaseResp {
  status_code?: number;
  status_msg?: string;
}

/** v1 的响应都是 200 + base_resp;这里把「业务错」统一抛出来 */
function throwIfBaseRespError(base: BaseResp | undefined): void {
  const code = base?.status_code ?? 0;
  if (code !== 0) throw new Error(explainMinimaxBusinessError(code, base?.status_msg));
}

/** v1 加了 base_resp,HTTP 层仍可能有错(网关 / 鉴权),两者都要看 */
async function readJsonOrThrow(res: Response): Promise<Record<string, unknown>> {
  if (!res.ok) {
    throw new Error(explainMinimaxHttpError(res.status, (await res.text().catch(() => "")).slice(0, 200)));
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw new Error("MiniMax 响应解析失败(不是 JSON)");
  throwIfBaseRespError(body.base_resp as BaseResp | undefined);
  return body;
}

export function createMinimaxHailuoProvider(apiKey: string, opts: MinimaxHailuoOptions = {}): VideoProvider {
  const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    name: "minimax-hailuo",

    async generate(req: VideoGenerateRequest): Promise<VideoGenerateResult> {
      if(req.referenceImageDataUrls?.length)throw Error('当前海螺接口不支持这些参考图，请选择 H3');
      if(req.referenceVideoDataUrl)throw Error('当前海螺接口不支持参考视频，请选择 H3');
      const model = videoModelOf(req.modelId ?? "MiniMax-Hailuo-2.3");
      const resolution = req.resolution ?? "768P";
      const duration = req.duration ?? defaultVideoDuration(model.id, resolution);
      const visualPrompt = prepareVideoVisualPrompt(req.prompt);

      // --- 步骤 1:提交 ---
      let taskId=opts.resumeTaskId;
      if(!taskId){
      const createRes = await minimaxFetch(apiKey,`${MINIMAX_BASE}${CREATE_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: model.id, prompt: visualPrompt, prompt_optimizer: false, duration, resolution }),
      }).catch((err: unknown) => {
        if(err instanceof MediaServiceError)throw err;
        throw new Error(`MiniMax 请求失败(网络或超时):${err instanceof Error ? err.message : String(err)}`);
      });

      const created = await readJsonOrThrow(createRes);
      taskId = created.task_id as string | undefined;
      if (!taskId) throw new Error("MiniMax 没有返回 task_id(响应里没有这个字段)");

      opts.onSubmitted?.(taskId);
      }
      // --- 步骤 2:轮询到终态(骨架见 pollVideoTask)---
      const fileId = await pollVideoTask<string>({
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
          const res = await minimaxFetch(apiKey,`${MINIMAX_BASE}${QUERY_PATH}?task_id=${encodeURIComponent(taskId)}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
          });
          const body = await readJsonOrThrow(res);
          const status = body.status as string | undefined;

          if (status === "Success") {
            const id = body.file_id as string | undefined;
            if (!id) return { kind: "failed", reason: `MiniMax 报告成功但没给 file_id(任务 id:${taskId})` };
            return { kind: "done", payload: id };
          }
          if (status === "Fail") {
            return { kind: "failed", confirmed:true, reason: `MiniMax 视频生成失败(任务 id:${taskId},平台未给具体原因)` };
          }
          // Preparing / Processing —— 其余未知状态也按「还没完」处理:宁可多等一轮,
          // 也别把平台新加的状态名当成失败(那样用户会看到「生成失败」但其实还在跑)
          return { kind: "pending", status: status === "Processing" ? "running" : "queued" };
        },
      });

      // --- 步骤 3:file_id → 限时下载链接 → 立刻下载 ---
      const retrieveRes = await minimaxFetch(apiKey,`${MINIMAX_BASE}${RETRIEVE_PATH}?file_id=${encodeURIComponent(fileId)}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const retrieved = await readJsonOrThrow(retrieveRes);
      const downloadUrl = (retrieved.file as { download_url?: string } | undefined)?.download_url;
      if (!downloadUrl) throw new Error(`拿不到下载链接(任务 id:${taskId})`);

      const videoRes = await fetch(downloadUrl).catch((err: unknown) => {
        throw new Error(`下载成片失败:${err instanceof Error ? err.message : String(err)}(任务 id:${taskId})`);
      });
      if (!videoRes.ok) throw new Error(`下载成片失败:HTTP ${videoRes.status}(任务 id:${taskId})`);

      return {
        buffer: new Uint8Array(await videoRes.arrayBuffer()),
        mimeType: "video/mp4",
        prompt: visualPrompt,
        taskId,
        // v1 的查询不回读时长 / 分辨率 —— 就按请求值报(它是我们校验过的合法组合)
        durationSec: duration,
        resolution,
      };
    },
  };
}

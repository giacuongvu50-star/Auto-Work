import {minimaxFetch} from '../media/providers/minimaxTransport';
/**
 * MiniMax(海螺)图像生成 provider。
 *
 * 契约:`ImageProvider`(`packages/core/src/providers/image.ts`)—— 返字节 +
 * MIME,由调用方(ipc.ts)写盘;失败**抛错**(core 的 ImageGenerateResult 没有
 * error 字段,错误只能走异常)。
 *
 * 这份实现来自 2026-08-31 起在另一条分支上做、并由**真机校准过**的版本:
 *   - endpoint 从 api.minimax.io(全球)改成 api.minimaxi.com(国内,两个 i)
 *   - aspect_ratio 透传比值字符串,不再转像素(转像素会吃 2013 invalid params)
 *   - 按官方文档对齐响应字段(base_resp.status_code / data.image_base64)
 * 逻辑照搬,外壳按 main 的契约改造。
 *
 * 中国大陆用户的 TokenPlanMax / pay-as-you-go 都在国内端;全球版(api.minimax.io)
 * 是另一个集群,**同一把 key 只能在签发它的端点上用**。等真出现全球账户需求时,
 * 再把 endpoint 抽成设置项。
 */

import { resolveImageModel } from "@gravity/core";
import type { ImageAspectRatio, ImageGenerateRequest, ImageGenerateResult, ImageProvider, ImageStyle } from "@gravity/core";

const MINIMAX_ENDPOINT = "https://api.minimaxi.com/v1/image_generation";

/**
 * 画风参数的形状。**已对过官方文档**(`platform.minimaxi.com/docs/api-reference/image-generation-t2i`
 * → `components.schemas.StyleObject`):`style_type` 取 `漫画` / `元气` / `中世纪` / `水彩`
 * —— 与 core 的 `IMAGE_STYLES` 逐字相同,`style_weight` 范围 `(0, 1]`、默认 `0.8`。
 *
 * 上一笔(ef75bdb)写的时候官方站点抓不到,形状来自第三方对同一接口的定义,当时留了
 * 「真机报 2013 就改这里」的退路;2026-09-22 站点已可访问,原样对上,悬念解除。
 * 以后改这里的字面量要连着 core 的 `IMAGE_STYLES` 一起改(枚举是两边对齐的契约)。
 *
 * style_weight 取文档给的默认值 0.8(越高风格越强)。
 */
function stylePayload(style: ImageStyle): { style_type: string; style_weight: number } {
  return { style_type: style, style_weight: 0.8 };
}

/** Base64 → 字节。用全局 atob(不引 Buffer),与 core 的 mock provider 一致。 */
function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * 业务错误码的含义(官方 `BaseResp.status_code`,见上面文生图文档页)。
 *
 * ⚠️ 这些码是**跟着 HTTP 200 回来的**,不是 HTTP 状态码 —— 包括「Key 有问题」。
 * 2026-09-22 实测:带一把无效 key POST,拿到的就是 `HTTP 200` +
 * `base_resp.status_code: 1004`。所以判断 Key 有问题只能在这里判,等 401 是等不到的。
 */
const MINIMAX_ERR_MEANING: Record<number, string> = {
  1002: "触发限流",
  1004: "账号鉴权失败",
  1008: "账号余额不足",
  1026: "图片描述涉及敏感内容",
  2013: "传入参数异常",
  2049: "无效的 API Key",
};

/** 按 magic bytes 判 MIME —— MiniMax 返回的多半是 jpeg,但不写死 */
function mimeOf(bytes: Uint8Array, fallbackContentType?: string | null): "image/png" | "image/jpeg" {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (fallbackContentType?.includes("png")) return "image/png";
  return "image/jpeg";
}

/** MiniMax 的 aspect_ratio 只认比值字符串(不是 "1024x1024" 这种像素值)。 */
function aspectRatioOf(req: ImageGenerateRequest): ImageAspectRatio {
  return req.aspectRatio ?? "1:1";
}

/**
 * 建一个 MiniMax 图像 provider。apiKey 必传 —— 调用方(ipc)先查
 * `getMiniMaxKey()`,没配就不该走到这里。
 */
export function createMiniMaxImageProvider(apiKey: string): ImageProvider {
  return {
    name: "minimax",

    async generate(req: ImageGenerateRequest): Promise<ImageGenerateResult> {
      // response_format 用 base64 一次拿全字节:url 形式给的是 24h 失效的临时地址,
      // 落到本地才算数,多一次拉取也不划算。
      //
      // 模型:用户在面板上直选,没选就用默认档;给了画风则以画风为准 —— 只有
      // image-01-live 认 style,这时模型必须是它,不然画风会被平台**静默忽略**。
      // 规则收在 core 的 `resolveImageModel` 里:ipc 记用量时也算同一件事,不能各写一遍。
      // 画风与自定义尺寸互斥,image-01-live 不传 width/height；标准模型单独请求高清尺寸。
      const style = req.style;
      const model = resolveImageModel(req.modelId, style);
      const sizes: Record<ImageAspectRatio, [number, number]> = {
        "1:1": [2048, 2048],
        "3:4": [1536, 2048],
        "4:3": [2048, 1536],
        "16:9": [2048, 1152],
        "9:16": [1152, 2048],
      };
      const [width,height] = sizes[aspectRatioOf(req)];
      const body = {
        model,
        prompt: req.prompt,
        ...(req.referenceImageDataUrl ? { subject_reference: [{ type: "character", image_file: req.referenceImageDataUrl }] } : {}),
        aspect_ratio: aspectRatioOf(req),
        ...(model === "image-01" ? { width, height } : {}),
        response_format: "base64",
        ...(style ? { style: stylePayload(style) } : {}),
      };

      let res: Response;
      try {
        res = await minimaxFetch(apiKey,MINIMAX_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(body),
        });
      } catch (err) {
        throw new Error(`MiniMax 请求失败(网络或超时):${err instanceof Error ? err.message : String(err)}`);
      }

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        if (res.status === 401 || res.status === 403) {
          throw new Error(`MiniMax API Key 无效(${res.status})。请到设置页重新填写。`);
        }
        if (res.status === 429) {
          throw new Error(`MiniMax 限流或配额用完(429):${text.slice(0, 200)}`);
        }
        throw new Error(`MiniMax API ${res.status}:${text.slice(0, 200)}`);
      }

      const json = (await res.json().catch(() => null)) as {
        base_resp?: { status_code?: number; status_msg?: string };
        data?: { image_base64?: string[]; image_urls?: string[] };
        // 被内容安全拦掉的张数(官方示例里是字符串 '0',所以下面用 Number 兜一层)
        metadata?: { success_count?: number | string; failed_count?: number | string };
      } | null;
      if (!json) throw new Error("MiniMax 响应解析失败(不是 JSON)");

      // MiniMax 用 base_resp.status_code === 0 表示成功;非 0 是业务错。
      const status = json.base_resp?.status_code ?? -1;
      if (status !== 0) {
        const detail = json.base_resp?.status_msg;
        // Key 用不了(1004 鉴权失败 / 2049 无效 key)单独说清楚去哪改:实测这两种都是
        // HTTP 200 + 业务码回来,走不到上面的 401/403 分支,不在这里接就只剩平台那句英文。
        if (status === 1004 || status === 2049) {
          throw new Error(`MiniMax API Key 无效(${status})。请到设置页重新填写。`);
        }
        const meaning = MINIMAX_ERR_MEANING[status];
        throw new Error(
          `MiniMax 返回错误(${status}${meaning ? ` ${meaning}` : ""})${detail ? `:${detail}` : ""}`,
        );
      }

      const data = json.data ?? {};
      if (data.image_base64?.length) {
        const buffer = b64ToBytes(data.image_base64[0]!);
        return { buffer, mimeType: mimeOf(buffer), prompt: req.prompt };
      }

      // 兜底:万一响应格式与预期不符给了 url,直接拉回来落本地(同样 24h 失效)
      if (data.image_urls?.length) {
        let r2: Response;
        try {
          r2 = await fetch(data.image_urls[0]!);
        } catch (err) {
          throw new Error(`拉取 MiniMax 图片失败:${err instanceof Error ? err.message : String(err)}`);
        }
        if (!r2.ok) throw new Error(`拉取 MiniMax 图片失败:HTTP ${r2.status}`);
        const buffer = new Uint8Array(await r2.arrayBuffer());
        return { buffer, mimeType: mimeOf(buffer, r2.headers.get("content-type")), prompt: req.prompt };
      }

      // 一张都没回来:先看是不是被内容安全拦掉的(那时 data 是空的、failed_count ≥ 1)。
      // 「生成失败」和「你的描述被拦了,换个说法」对用户是两件事。
      const failed = Number(json.metadata?.failed_count ?? 0);
      if (failed > 0) {
        throw new Error(
          `MiniMax 拦掉了这次生成(${failed} 张):描述可能涉及敏感内容,换个说法再试。`,
        );
      }

      throw new Error("MiniMax 响应里既没有 image_base64 也没有 image_urls");
    },
  };
}

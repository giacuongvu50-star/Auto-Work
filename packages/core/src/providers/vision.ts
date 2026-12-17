/**
 * 视觉定位 provider（PoC 阶段）。
 *
 * 硬约束：模型与提示词逻辑只放在 core/providers；core 不读环境变量、不碰密钥，
 * baseUrl / model / Key 由桌面主进程注入。
 *
 * 这里只做「看图找控件」一件事：输入截图 + 目标描述，输出归一化坐标。
 * 不负责点击、不负责判断发布结果 —— 点击与坐标校验在宿主侧完成。
 */
import { describeFetchError, isAbortError } from "../network";

export type VisionTarget = "image-upload-entry" | "title-input" | "body-editor" | "publish-button";

export interface VisionImage {
  /** data:image/png;base64,... */
  dataUrl: string;
  width: number;
  height: number;
}

export interface VisionViewport {
  width: number;
  height: number;
  devicePixelRatio: number;
}

export interface VisionLocateRequest {
  target: VisionTarget;
  image: VisionImage;
  viewport: VisionViewport;
  hint?: string;
}

export interface VisionLocateResult {
  found: boolean;
  /** 归一化中心坐标，相对截图左上角，范围 0..1 */
  x?: number;
  y?: number;
  label?: string;
  confidence?: number;
  reason?: string;
}

export interface VisionProviderDeps {
  /** OpenAI 兼容接口的 base URL，例如 https://dashscope.aliyuncs.com/compatible-mode/v1 */
  baseUrl: string;
  model: string;
  getApiKey: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface VisionProvider {
  readonly name: string;
  readonly model: string;
  locate(req: VisionLocateRequest): Promise<VisionLocateResult>;
}

const TARGET_DESCRIPTIONS: Record<VisionTarget, string> = {
  "image-upload-entry": "「上传图文」或「上传图片」页签/按钮，或图片上传区域",
  "title-input": "笔记标题输入框（不是正文编辑区）",
  "body-editor": "正文/描述编辑区（不是标题输入框）",
  "publish-button": "页面上的「发布」按钮",
};

export const VISION_SYSTEM_PROMPT = [
  "你是浏览器界面定位器。根据截图和用户给出的目标，返回目标元素的可点击中心点。",
  "要求：",
  "1. 只输出一个 JSON 对象，不要输出 Markdown、代码块、解释或任何额外文字。",
  "2. 坐标 x/y 是相对截图左上角的归一化值，范围 0~1；不能用像素。",
  '3. 找到时输出 {"found":true,"x":0.5,"y":0.3,"label":"界面上可见的文字或控件的可访问名称","confidence":0.86}。',
  '4. 找不到、或截图里没有该控件时输出 {"found":false,"reason":"简短原因"}。',
  "5. 不要猜；不确定时宁可 found:false。",
].join("\n");

export function visionLocatePrompt(req: VisionLocateRequest): string {
  return [
    `目标：${TARGET_DESCRIPTIONS[req.target]}`,
    `截图尺寸：${req.image.width}x${req.image.height}`,
    `页面视口：${req.viewport.width}x${req.viewport.height} CSS px（devicePixelRatio=${req.viewport.devicePixelRatio}）`,
    req.hint ? `补充：${req.hint}` : "",
    "只定位一个元素，返回 JSON。",
  ].filter(Boolean).join("\n");
}

export function visionContentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map(part => {
    if (typeof part === "string") return part;
    if (part && typeof part === "object" && "text" in part) return String((part as { text?: unknown }).text ?? "");
    return "";
  }).join("");
}

/** 解析模型输出；不信任模型一定返回干净 JSON。 */
export function parseVisionLocateResult(content: string): VisionLocateResult {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return { found: false, reason: "模型没有返回 JSON" };
  let value: unknown;
  try {
    value = JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return { found: false, reason: "模型返回的 JSON 无法解析" };
  }
  if (!value || typeof value !== "object") return { found: false, reason: "模型返回格式无效" };
  const object = value as Record<string, unknown>;
  if (object.found === false) {
    return {
      found: false,
      reason: typeof object.reason === "string" ? object.reason.slice(0, 200) : "模型没有找到目标",
    };
  }
  const x = Number(object.x);
  const y = Number(object.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
    return { found: false, reason: "模型返回的坐标无效" };
  }
  const confidence = Number(object.confidence);
  return {
    found: true,
    x,
    y,
    label: typeof object.label === "string" ? object.label.slice(0, 80) : undefined,
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : undefined,
  };
}

/** OpenAI 兼容的视觉接口。候选：Qwen-VL / GLM-4V / Doubao Vision / 其他兼容端点。 */
export function createOpenAIVisionProvider(deps: VisionProviderDeps): VisionProvider {
  const baseUrl = deps.baseUrl.trim().replace(/\/+$/, "");
  const model = deps.model.trim();
  // 云端必须 https；本机自托管模型允许 http://localhost / 127.0.0.1 / [::1]。
  const isHttps = /^https:\/\//i.test(baseUrl);
  const isLocalHttp = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(baseUrl);
  if (!isHttps && !isLocalHttp) throw new Error("视觉模型 base URL 必须是 https 地址（本机地址可用 http）");
  if (!model) throw new Error("未配置视觉模型名称");
  const doFetch = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 30_000;

  return {
    name: "openai-compatible-vision",
    model,

    async locate(req: VisionLocateRequest): Promise<VisionLocateResult> {
      const apiKey = await deps.getApiKey();
      if (!apiKey) {
        throw new Error("未配置视觉模型 API Key，请设置 GRAVITY_VISION_API_KEY（或在设置中配置视觉服务）");
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await doFetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_tokens: 400,
            messages: [
              { role: "system", content: VISION_SYSTEM_PROMPT },
              {
                role: "user",
                content: [
                  { type: "text", text: visionLocatePrompt(req) },
                  { type: "image_url", image_url: { url: req.image.dataUrl } },
                ],
              },
            ],
          }),
          signal: controller.signal,
        }).catch((error: unknown) => {
          if (isAbortError(error) || controller.signal.aborted) throw new Error("视觉模型请求超时，请检查网络或稍后重试");
          const detail = describeFetchError(error).replaceAll(apiKey, "[密钥已隐藏]");
          throw new Error(`无法连接视觉模型服务，请检查网络与 base URL。原因：${detail}`, { cause: error });
        });

        if (!res.ok) {
          const detail = await res.text().catch(() => "");
          if (res.status === 401) throw new Error("视觉模型 API Key 无效（401），请检查配置");
          if (res.status === 402) throw new Error("视觉模型账户余额不足（402）");
          if (res.status === 429) throw new Error("视觉模型请求过于频繁（429），请稍后重试");
          throw new Error(`视觉模型请求失败 HTTP ${res.status}：${detail.slice(0, 300)}`);
        }

        const json = await res.json() as {
          choices?: { message?: { content?: unknown } }[];
          error?: { message?: string };
        };
        if (json.error?.message) throw new Error(`视觉模型返回错误：${json.error.message.slice(0, 300)}`);
        const content = visionContentText(json.choices?.[0]?.message?.content);
        if (!content) return { found: false, reason: "视觉模型返回了空内容" };
        return parseVisionLocateResult(content);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

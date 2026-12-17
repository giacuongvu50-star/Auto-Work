/**
 * 内嵌发布 PoC 的视觉定位（截图 → VLM → 坐标校验 → 内嵌视图操作）。
 *
 * 边界：
 * - 只发送当前内嵌视图的可见区域，不发整屏、不读取其他标签；
 * - 每次视觉动作前都弹确认，截图只用于这一次定位；
 * - 发布按钮只允许高亮，绝不通过视觉点击；
 * - 坐标必须通过 `elementFromPoint` 校验，低置信度/标签不一致直接停。
 */
import { app, dialog, type BrowserWindow, type WebContentsView } from "electron";
import {
  createOpenAIVisionProvider,
  type VisionLocateRequest,
  type VisionLocateResult,
  type VisionTarget,
} from "@gravity/core";
import { apiBaseUrl, getApiToken } from "../../apiClient";
import { validateApiBaseUrl } from "../../apiTransport";

export type VisionOutcome = "clicked" | "highlighted" | "cancelled" | "failed";

export interface VisionLocateOptions {
  /** 点击后用 insertText 填入的测试文字（标题/正文） */
  fillText?: string;
  /** 校验通过后直接点击，不再弹第二次确认（用于「视觉兜底填写」） */
  autoClick?: boolean;
  /** 只高亮，不点击（发布按钮） */
  highlightOnly?: boolean;
  /** 自动化测试用：跳过截图上传确认，不弹任何对话框 */
  skipConsent?: boolean;
  quiet?: boolean;
  /** 仅用于「发布测试图文」这个已获用户确认的动作：允许视觉定位后点击一次发布按钮 */
  allowPublishClick?: boolean;
}

const TARGET_LABELS: Record<VisionTarget, string> = {
  "image-upload-entry": "上传图文入口",
  "title-input": "标题输入框",
  "body-editor": "正文编辑区",
  "publish-button": "发布按钮",
};

interface ByokVisionConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

/**
 * BYOK 仅作为开发期显式兜底，不再出现在用户可见路径。
 * 打包版始终 false；开发版也要 GRAVITY_VISION_BYOK=1 才启用。
 */
function byokVisionConfig(): ByokVisionConfig | null {
  if (app.isPackaged || process.env.GRAVITY_VISION_BYOK !== "1") return null;
  const apiKey = process.env.GRAVITY_VISION_API_KEY?.trim();
  if (!apiKey) return null;
  const baseUrl = process.env.GRAVITY_VISION_BASE_URL?.trim()
    || "https://dashscope.aliyuncs.com/compatible-mode/v1";
  const model = process.env.GRAVITY_VISION_MODEL?.trim()
    || "qwen3-vl-plus";
  return { baseUrl, model, apiKey };
}

interface ServerVisionConnection {
  base: string;
  token: string;
}

/** 未配置 BYOK 时走 Gravity 服务端代理；Key 留在服务端，桌面只带登录令牌。 */
function serverVisionConnection(): ServerVisionConnection | null {
  const base = validateApiBaseUrl(apiBaseUrl() ?? "");
  const token = getApiToken();
  return base && token ? { base, token } : null;
}

async function locateViaServer(
  connection: ServerVisionConnection,
  request: VisionLocateRequest,
): Promise<VisionLocateResult> {
  let response: Response;
  try {
    response = await fetch(`${connection.base}/api/v1/proxy/vision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${connection.token}`,
      },
      redirect: "error",
      signal: AbortSignal.timeout(65_000),
      body: JSON.stringify(request),
    });
  } catch {
    throw new Error("视觉服务连接中断，请检查 Gravity 服务后重试");
  }
  if (response.status === 401) throw new Error("Gravity 登录已过期，请重新登录后再试");
  if (response.status === 429) throw new Error("视觉请求过于频繁，请稍后重试");
  if (response.status === 404) throw new Error("视觉服务未启用（开发期 PoC 路由）");
  if (!response.ok) throw new Error(`视觉服务暂不可用（HTTP ${response.status}）`);
  const body = await response.json().catch(() => null) as { result?: VisionLocateResult } | null;
  const result = body?.result;
  if (!result || typeof result.found !== "boolean") throw new Error("视觉服务返回格式无效");
  if (result.found && (typeof result.x !== "number" || typeof result.y !== "number")) {
    throw new Error("视觉服务返回的坐标无效");
  }
  return result;
}

interface HitTestResult {
  ok: boolean;
  reason?: string;
  tag?: string;
  role?: string;
  text?: string;
  aria?: string;
  disabled?: boolean;
  editable?: boolean;
}

async function hitTest(view: WebContentsView, cssX: number, cssY: number): Promise<HitTestResult> {
  return await view.webContents.executeJavaScript(`(() => {
    const x = ${cssX};
    const y = ${cssY};
    let element = document.elementFromPoint(x, y);
    if (!element) return { ok: false, reason: "坐标处没有可命中的元素" };
    // 同源 iframe：坐标在 iframe 内部，主文档命中的只是 iframe 元素；再向内找一层。
    if (element.tagName === "IFRAME") {
      try {
        const frame = element;
        const rect = frame.getBoundingClientRect();
        const inner = frame.contentDocument?.elementFromPoint(x - rect.left, y - rect.top);
        if (inner) element = inner;
      } catch { /* 跨域 iframe 读不到，保留外层命中 */ }
    }
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { ok: false, reason: "命中元素不可见" };
    const text = (element.innerText || element.textContent || element.getAttribute("placeholder") || element.getAttribute("title") || "").replace(/\\s+/g, " ").trim().slice(0, 120);
    const aria = (element.getAttribute("aria-label") || "").trim().slice(0, 120);
    const role = element.getAttribute("role") || element.tagName.toLowerCase();
    const disabled = !!element.closest("[disabled], [aria-disabled='true'], [inert]");
    const editable = element.matches("input, textarea, [contenteditable='true']")
      || !!element.closest("[contenteditable='true']");
    return { ok: true, tag: element.tagName.toLowerCase(), role, text, aria, disabled, editable };
  })()`, false) as HitTestResult;
}

function normalizeLabel(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, "").toLowerCase();
}

/** 模型标签和命中元素文字至少要有一边包含另一边；空标签不算匹配失败。 */
export function visionLabelMatches(label: string | undefined, hit: HitTestResult): boolean {
  const expected = normalizeLabel(label);
  const observed = normalizeLabel(`${hit.text ?? ""} ${hit.aria ?? ""}`);
  if (!expected || !observed) return true;
  return observed.includes(expected) || expected.includes(observed);
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** 主窗口被遮住/尚未显示时 capturePage 会失败；重试几次并给出可读错误。 */
async function captureView(view: WebContentsView) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const image = await view.webContents.capturePage();
      if (!image.isEmpty()) return image;
      lastError = new Error("截图为空");
    } catch (error) {
      lastError = error;
    }
    await sleep(350);
  }
  throw new Error(
    `截图失败：内嵌视图当前不可见或尚未完成绘制。请把 Gravity 主窗口放到前台后重试。${lastError instanceof Error ? `（${lastError.message}）` : ""}`,
  );
}

async function clickAt(view: WebContentsView, cssX: number, cssY: number): Promise<void> {
  const x = Math.max(0, Math.round(cssX));
  const y = Math.max(0, Math.round(cssY));
  view.webContents.sendInputEvent({ type: "mouseMove", x, y });
  view.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  view.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
  await sleep(350);
}

async function highlightAt(view: WebContentsView, cssX: number, cssY: number): Promise<void> {
  await view.webContents.executeJavaScript(`(() => {
    const element = document.elementFromPoint(${cssX}, ${cssY});
    if (!element) return false;
    const previousOutline = element.style.outline;
    const previousOffset = element.style.outlineOffset;
    element.style.outline = "3px solid #ff3b30";
    element.style.outlineOffset = "2px";
    setTimeout(() => {
      element.style.outline = previousOutline;
      element.style.outlineOffset = previousOffset;
    }, 4000);
    return true;
  })()`, false);
}

function configHint(): string {
  return [
    "请先在 Gravity 登录，使用管理员在后台配置的 Qwen 视觉服务。",
    "Key 保存在服务端，不会下发到桌面。",
  ].join("\n");
}

/**
 * 一次视觉定位：截图 → 模型 → 坐标校验 → 用户确认 → 点击/高亮。
 * 返回结果供「视觉兜底填写」决定是否继续。
 */
export async function runVisionLocate(
  win: BrowserWindow,
  view: WebContentsView,
  target: VisionTarget,
  options: VisionLocateOptions = {},
): Promise<VisionOutcome> {
  // 首选管理员在 Gravity 后台配置的 Qwen；只有未登录时才回退 BYOK。
  const admin = serverVisionConnection();
  const byok = admin ? null : byokVisionConfig();
  if (!admin && !byok) {
    if (options.quiet) {
      console.error("[poc][vision] no vision service configured");
    } else {
      await dialog.showMessageBox(win, {
        type: "info",
        message: "视觉模型尚未配置",
        detail: configHint(),
        buttons: ["知道了"],
      });
    }
    return "failed";
  }
  const modelLabel = admin ? "Qwen（管理员配置）" : byok!.model;
  const endpointLabel = admin ? admin.base : byok!.baseUrl;

  if (!options.skipConsent) {
    const consent = await dialog.showMessageBox(win, {
      type: "question",
      message: `把当前发布页截图发给视觉模型，定位「${TARGET_LABELS[target]}」？`,
      detail: [
        `模式：${admin ? "Gravity 服务端 · 管理员配置的 Qwen" : "BYOK"}`,
        `模型：${modelLabel}`,
        `地址：${endpointLabel}`,
        "只发送当前内嵌视图的可见区域；不发整屏、不读取其他标签。",
        "这次截图只用于本次定位，不落盘、不进入日志。",
      ].join("\n"),
      buttons: ["取消", "继续"],
      defaultId: 0,
      cancelId: 0,
    });
    if (consent.response !== 1) return "cancelled";
  }

  try {
    const startedAt = Date.now();
    // 主窗口在后台/被遮挡时 Chromium 不提供可截取的绘制面；先显示并置前。
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.moveTop();
    await sleep(250);
    const image = await captureView(view);
    // 视觉只需要看清控件，不需要 Retina 原图；缩到 1600px + JPEG 控制上传体积与成本。
    const originalSize = image.getSize();
    const scaled = originalSize.width > 1600
      ? image.resize({ width: 1600, quality: "good" })
      : image;
    const size = scaled.getSize();
    const dataUrl = `data:image/jpeg;base64,${scaled.toJPEG(85).toString("base64")}`;
    const viewport = await view.webContents.executeJavaScript(
      "({ width: innerWidth, height: innerHeight, devicePixelRatio: devicePixelRatio })",
      false,
    ) as { width: number; height: number; devicePixelRatio: number };

    const locateRequest: VisionLocateRequest = {
      target,
      image: { dataUrl, width: size.width, height: size.height },
      viewport,
    };
    const result = admin
      ? await locateViaServer(admin, locateRequest)
      : await createOpenAIVisionProvider({
          baseUrl: byok!.baseUrl,
          model: byok!.model,
          getApiKey: async () => byok!.apiKey,
        }).locate(locateRequest);
    console.log("[poc][vision]", {
      target,
      mode: admin ? "admin" : "byok",
      model: modelLabel,
      found: result.found,
      confidence: result.confidence,
      ms: Date.now() - startedAt,
    });

    if (!result.found || result.x === undefined || result.y === undefined) {
      if (options.quiet) {
        console.error("[poc][vision] target not found", result.reason || "found:false");
      } else {
        await dialog.showMessageBox(win, {
          type: "info",
          message: "视觉模型没有找到目标",
          detail: result.reason || "模型返回了 found:false。",
          buttons: ["知道了"],
        });
      }
      return "failed";
    }

    const cssX = result.x * viewport.width;
    const cssY = result.y * viewport.height;
    const hit = await hitTest(view, cssX, cssY);
    // 缺少置信度按「不确定」处理：不提供点击，避免模型不报 confidence 时被当成可信。
    const confident = result.confidence !== undefined && result.confidence >= 0.5;
    const editableTarget = target === "title-input" || target === "body-editor";
    const labelMatches = hit.ok && (editableTarget && hit.editable ? true : visionLabelMatches(result.label, hit));
    const publishTarget = target === "publish-button";
    // 普通视觉菜单里发布按钮永远只高亮；只有显式发布动作（用户已确认）才允许点一次。
    const safeToClick = hit.ok && !hit.disabled && confident && labelMatches
      && !options.highlightOnly && (!publishTarget || options.allowPublishClick === true);

    const detail = [
      `目标：${TARGET_LABELS[target]}`,
      `模型：${modelLabel}`,
      `置信度：${result.confidence === undefined ? "未提供（按不确定处理）" : result.confidence.toFixed(2)}`,
      `归一化坐标：(${result.x.toFixed(3)}, ${result.y.toFixed(3)})`,
      `CSS 坐标：(${cssX.toFixed(1)}, ${cssY.toFixed(1)})`,
      hit.ok
        ? `命中：<${hit.tag}>${hit.role && hit.role !== hit.tag ? ` role=${hit.role}` : ""}${hit.disabled ? "（不可用）" : ""}`
        : `校验失败：${hit.reason ?? "未知原因"}`,
      hit.ok ? `页面文字：${hit.text || hit.aria || "（无文字）"}` : "",
      hit.ok && result.label && !labelMatches ? `⚠ 模型标签「${result.label}」与命中元素不一致` : "",
      !confident ? "⚠ 置信度缺失或低于 0.5，不提供点击" : "",
      publishTarget
        ? options.allowPublishClick
          ? "本次是已确认的发布动作，允许视觉定位后点击一次。"
          : "发布按钮只允许高亮，不允许视觉点击。"
        : "",
    ].filter(Boolean).join("\n");

    if (options.autoClick) {
      if (!safeToClick) {
        if (options.quiet) {
          console.error("[poc][vision] auto click refused", detail);
        } else {
          await dialog.showMessageBox(win, {
            type: "warning",
            message: "视觉定位未通过校验，未点击",
            detail,
          });
        }
        return "failed";
      }
      await clickAt(view, cssX, cssY);
      if (options.fillText) {
        await view.webContents.insertText(options.fillText);
      }
      return "clicked";
    }

    if (options.quiet) {
      console.error("[poc][vision] quiet mode requires autoClick");
      return "failed";
    }

    const buttons = publishTarget
      ? (hit.ok ? ["取消", "高亮该位置"] : ["取消"])
      : safeToClick
        ? ["取消", options.fillText ? "点击并填入测试内容" : "点击该位置"]
        : ["取消"];

    const answer = await dialog.showMessageBox(win, {
      type: safeToClick ? "question" : "warning",
      message: safeToClick ? "视觉定位结果" : "视觉定位未通过校验",
      detail,
      buttons,
      defaultId: 0,
      cancelId: 0,
    });

    if (answer.response !== 1) return "cancelled";

    if (publishTarget) {
      await highlightAt(view, cssX, cssY);
      return "highlighted";
    }

    await clickAt(view, cssX, cssY);
    if (options.fillText) {
      await view.webContents.insertText(options.fillText);
      await sleep(300);
    }
    return "clicked";
  } catch (error) {
    if (options.quiet) {
      console.error("[poc][vision] failed", error instanceof Error ? error.message : String(error));
    } else {
      await dialog.showMessageBox(win, {
        type: "error",
        message: "视觉定位失败",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
    return "failed";
  }
}

/**
 * 开发期 PoC：视觉定位代理。
 *
 * - 使用服务端已配置的 `qwen` AI 服务，Key 不下发客户端；
 * - 默认只在非 production 启用；production 需显式 `GRAVITY_VISION_POC=1`，
 *   且启用前必须补配额/计费（当前 PoC 不计费）；
 * - 只接受一张截图与一个目标，不做批量、不落盘、不记录图片。
 */
import { requireAuth } from '@/lib/api/requireAuth';
import { sharedRateLimitGate } from '@/lib/api/sharedRateLimit';
import { resolveAIService } from '@/lib/ai/serviceConfig';
import { requestVisionLocate, visionPocModel } from '@/lib/ai/qwenVision';
import type { VisionLocateRequest, VisionTarget, VisionViewport } from '@gravity/core';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_BODY_BYTES = 4_000_000;
const MAX_IMAGE_CHARS = 3_500_000;
const TARGETS = new Set<VisionTarget>([
  'image-upload-entry',
  'title-input',
  'body-editor',
  'publish-button',
]);

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function pocEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.GRAVITY_VISION_POC === '1';
}

function integerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function parseInput(body: unknown): VisionLocateRequest | null {
  if (!body || typeof body !== 'object') return null;
  const input = body as Record<string, unknown>;
  if (typeof input.target !== 'string' || !TARGETS.has(input.target as VisionTarget)) return null;
  const image = input.image as Record<string, unknown> | undefined;
  if (!image || typeof image.dataUrl !== 'string' || image.dataUrl.length > MAX_IMAGE_CHARS) return null;
  const dataUrl = image.dataUrl;
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return null;
  const imageWidth = image.width;
  const imageHeight = image.height;
  if (!integerInRange(imageWidth, 1, 10_000) || !integerInRange(imageHeight, 1, 10_000)) return null;
  const viewport = input.viewport as Record<string, unknown> | undefined;
  if (!viewport) return null;
  const viewportWidth = viewport.width;
  const viewportHeight = viewport.height;
  if (!integerInRange(viewportWidth, 1, 10_000) || !integerInRange(viewportHeight, 1, 10_000)) return null;
  const dpr = Number(viewport.devicePixelRatio);
  if (!Number.isFinite(dpr) || dpr < 0.5 || dpr > 5) return null;
  const hint = typeof input.hint === 'string' ? input.hint.slice(0, 500) : undefined;
  return {
    target: input.target as VisionTarget,
    image: {
      dataUrl,
      width: imageWidth,
      height: imageHeight,
    },
    viewport: {
      width: viewportWidth,
      height: viewportHeight,
      devicePixelRatio: dpr,
    },
    ...(hint ? { hint } : {}),
  };
}

export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ('response' in auth) return auth.response;
  if (!pocEnabled()) return json({ available: false }, 404);
  let available = false;
  let model: string | null = null;
  try {
    available = !!(await resolveAIService('qwen'));
    if (available) model = visionPocModel();
  } catch {
    available = false;
    model = null;
  }
  return json({ available, mode: 'poc', model });
}

export async function POST(req: Request) {
  if (!pocEnabled()) return json({ error: 'Not found' }, 404);
  const auth = await requireAuth(req);
  if ('response' in auth) return auth.response;
  const denied = await sharedRateLimitGate('vision-poc:' + auth.user.id, 10, 60_000);
  if (denied) return denied;

  const declared = Number(req.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return json({ error: '截图过大' }, 413);
  let text: string;
  try {
    text = await req.text();
  } catch {
    return json({ error: '请求读取失败' }, 400);
  }
  if (text.length > MAX_BODY_BYTES) return json({ error: '截图过大' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: '请求格式无效' }, 400);
  }
  const input = parseInput(body);
  if (!input) return json({ error: '视觉定位参数无效' }, 400);

  let config: { key: string; baseUrl: string } | null;
  try {
    config = await resolveAIService('qwen');
  } catch {
    config = null;
  }
  if (!config) return json({ error: '视觉服务暂不可用，请稍后再试' }, 503);

  const controller = new AbortController();
  const abort = () => controller.abort();
  req.signal.addEventListener('abort', abort, { once: true });
  if (req.signal.aborted) abort();
  const timer = setTimeout(abort, 55_000);
  try {
    const result = await requestVisionLocate(config.key, config.baseUrl, input, controller.signal);
    return json({ result, model: visionPocModel() });
  } catch {
    return json(
      { error: controller.signal.aborted ? '视觉定位超时，请稍后重试' : '视觉定位服务暂不可用，请稍后重试' },
      controller.signal.aborted ? 504 : 502,
    );
  } finally {
    clearTimeout(timer);
    req.signal.removeEventListener('abort', abort);
  }
}

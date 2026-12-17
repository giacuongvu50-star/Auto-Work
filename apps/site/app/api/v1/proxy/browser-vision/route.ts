import { requireAuth } from '@/lib/api/requireAuth';
import { sharedRateLimitGate } from '@/lib/api/sharedRateLimit';
import { resolveAIService } from '@/lib/ai/serviceConfig';
import { checkAnalysisBaseUrl } from '@/lib/ai/qwenVideo';
import { visionPocModel } from '@/lib/ai/qwenVision';
import { BROWSER_VISION_SYSTEM, validateBrowserVisionRequest, parseBrowserVisionDecision, visionContentText } from '@gravity/core';

export const runtime = 'nodejs';
export const maxDuration = 60;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** Same service credentials as visual locate; screenshots are transient, never logged/stored. */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ('response' in auth) return auth.response;
  const denied = await sharedRateLimitGate('browser-vision:' + auth.user.id, 24, 60_000);
  if (denied) return denied;
  if (Number(req.headers.get('content-length')) > 4_000_000) return json({ error: '截图过大' }, 413);
  let input;
  try {
    const text = await req.text();
    if (text.length > 4_000_000) return json({ error: '截图过大' }, 413);
    input = validateBrowserVisionRequest(JSON.parse(text));
  } catch { return json({ error: '视觉任务参数无效' }, 400); }
  const failed = (code: string, error: string, status: number) => {
    // Only fixed diagnostic codes; never record screenshots, text or provider bodies.
    console.warn('[browser-vision]', code);
    return json({ code, error }, status);
  };
  try {
    const config = await resolveAIService('qwen');
    if (!config) return json({ error: '视觉服务尚未配置' }, 503);
    const { image, ...task } = input;
    const response = await fetch(checkAnalysisBaseUrl(config.baseUrl) + '/chat/completions', {
      method: 'POST', redirect: 'error',
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(55_000)]),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.key },
      body: JSON.stringify({ model: visionPocModel(), temperature: 0, max_tokens: 1800,
        messages: [{ role: 'system', content: BROWSER_VISION_SYSTEM }, { role: 'user', content: [
          { type: 'text', text: JSON.stringify({ ...task, viewport: { width: image.width, height: image.height } }) }, { type: 'image_url', image_url: { url: image.dataUrl } },
        ] }] }),
    });
    if (!response.ok) return failed('VISION_UPSTREAM', '视觉服务暂不可用', 502);
    const result = await response.json();
    if (result.choices?.[0]?.finish_reason !== 'stop') return failed('VISION_INCOMPLETE', '视觉模型未返回完整动作', 422);
    const text = visionContentText(result.choices?.[0]?.message?.content).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return failed('VISION_JSON', '视觉模型返回的动作格式无效', 422); }
    try { return json({ result: parseBrowserVisionDecision(raw, input) }); }
    catch { return failed('VISION_ACTION', '视觉动作未通过校验，未执行任何操作', 422); }
  } catch (error) {
    if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) return failed('VISION_TIMEOUT', '视觉识别已超时或取消', 504);
    return failed('VISION_CONNECTION', '视觉服务连接或响应异常', 502);
  }
}

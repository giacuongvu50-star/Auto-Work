/**
 * PoC：用平台已配置的 Qwen（百炼）服务做视觉定位。
 *
 * Key 只在服务端由 `resolveAIService('qwen')` 解出，不下发客户端、不写日志。
 * 这是开发期 PoC 路由的底层调用；生产启用前必须先接配额/计费。
 */
import {
  parseVisionLocateResult,
  visionContentText,
  visionLocatePrompt,
  VISION_SYSTEM_PROMPT,
  type VisionLocateRequest,
  type VisionLocateResult,
} from '@gravity/core';
import { checkAnalysisBaseUrl } from './qwenVideo';

export const DEFAULT_VISION_POC_MODEL = 'qwen3-vl-plus';

export function visionPocModel(): string {
  const model = process.env.GRAVITY_VISION_POC_MODEL?.trim() || DEFAULT_VISION_POC_MODEL;
  if (!/^[a-z0-9][a-z0-9.-]{1,80}$/i.test(model)) throw new Error('视觉模型名称无效');
  return model;
}

export async function requestVisionLocate(
  key: string,
  baseUrl: string,
  request: VisionLocateRequest,
  signal: AbortSignal,
): Promise<VisionLocateResult> {
  if (!key) throw new Error('缺少视觉服务密钥');
  const endpoint = checkAnalysisBaseUrl(baseUrl);
  const model = visionPocModel();
  let response: Response;
  try {
    response = await fetch(endpoint + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      redirect: 'error',
      signal,
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 400,
        messages: [
          { role: 'system', content: VISION_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: visionLocatePrompt(request) },
              { type: 'image_url', image_url: { url: request.image.dataUrl } },
            ],
          },
        ],
      }),
    });
  } catch {
    throw new Error('视觉服务连接失败');
  }
  if (!response.ok) {
    // 路由层会吞掉细节只回通用错误；这里保留上游原因给服务端日志/本地探测用。
    const detail = await response.text().catch(() => '');
    throw new Error(`视觉服务未完成（HTTP ${response.status}）${detail ? `：${detail.slice(0, 300)}` : ''}`);
  }
  let body: { choices?: { message?: { content?: unknown } }[]; error?: unknown };
  try {
    body = await response.json() as typeof body;
  } catch {
    throw new Error('视觉服务返回格式无效');
  }
  if (body.error) throw new Error('视觉服务返回错误');
  const content = visionContentText(body.choices?.[0]?.message?.content);
  if (!content) throw new Error('视觉服务返回空内容');
  return parseVisionLocateResult(content);
}

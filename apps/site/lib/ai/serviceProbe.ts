import type { AIService } from './serviceCatalog';

export interface AIServiceProbeOutcome {
  ok: boolean;
  message: string;
}

const PROBE_TIMEOUT_MS = 10_000;
const AUTH_FAIL_RE = /login fail|invalid api key|unauthorized|authentication|invalid token|invalid_api_key/i;

/**
 * 识别已知的密钥套餐/能力不匹配（零费用本地预检）。
 * MiniMax Coding Plan 密钥（sk-cp-）仅限编程套餐，不支持按量生图/视频/语音（调用会返回 1008）。
 */
export function detectKeyPlanMismatch(id: AIService, key: string): string | null {
  const trimmed = key.trim();
  if (id === 'minimax' && /^sk-cp-/i.test(trimmed)) {
    return '检测到 MiniMax Coding Plan 订阅密钥（sk-cp-）：仅支持编程套餐，不支持按量生图（Image-01）、视频（Hailuo/H3）与语音接口（实际调用会报 1008 余额不足）。请更换为开放平台「接口密钥」中的按量 API Key（sk-api- 开头）。';
  }
  return null;
}

function probeEndpoint(id: AIService, baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (id === 'minimax') return `${clean}/v1/files/list?purpose=t2a_async_input`;
  if (id === 'deepseek') return `${clean}/models`;
  if (id === 'qwen') return `${clean}/models`;
  return `${clean}/v1/models`;
}

/**
 * 管理员后台 AI 服务零费用只读连通性探测。
 * - 不发起文本/图片/视频生成，不消耗额度；
 * - 统一处理标准 HTTP 状态码与 MiniMax HTTP 200 + base_resp.status_code 信封；
 * - 鉴权失败时明确提示核对地域与官方接口地址。
 */
export async function probeAIService(
  input: { id: AIService; key: string; baseUrl: string },
  fetcher: typeof fetch = fetch,
): Promise<AIServiceProbeOutcome> {
  const key = input.key.trim();
  if (!key) {
    return { ok: false, message: '尚未填写或保存 API Key，无法测试连接。' };
  }
  const mismatch = detectKeyPlanMismatch(input.id, key);
  if (mismatch) {
    return { ok: false, message: mismatch };
  }
  const url = probeEndpoint(input.id, input.baseUrl);
  let res: Response;
  try {
    res = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      message: isTimeout ? '连接超时（10 秒内未响应），请检查服务器出网与接口地址。' : '网络请求失败，请检查服务器出网环境或接口地址。',
    };
  }

interface ProbeEnvelope {
  base_resp?: { status_code?: number; status_msg?: string };
  error?: { message?: string };
}

  const rawText = await res.text().catch(() => '');
  let parsed: ProbeEnvelope | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as ProbeEnvelope;
    } catch {
      parsed = null;
    }
  }

  const mmCode = parsed?.base_resp?.status_code;
  const errMsg = parsed?.base_resp?.status_msg ?? parsed?.error?.message ?? '';

  if (
    res.status === 401 ||
    res.status === 403 ||
    mmCode === 1004 ||
    mmCode === 2049 ||
    AUTH_FAIL_RE.test(errMsg)
  ) {
    const regionHint =
      input.id === 'minimax'
        ? '请确认密钥与国内站（api.minimaxi.com）/ 国际站（api.minimax.io）地址匹配。'
        : input.id === 'qwen'
          ? '请确认百炼 Key 与对应地域的 /compatible-mode/v1 地址一致。'
          : '请检查 API Key 是否复制完整或已失效。';
    return { ok: false, message: `鉴权失败：${regionHint}` };
  }

  if (res.status === 402 || mmCode === 1008) {
    return { ok: false, message: '密钥已通过鉴权，但账号余额不足（402/1008），请先充值。' };
  }

  if (res.status === 429 || mmCode === 1002) {
    return { ok: true, message: '连接成功，密钥有效（当前接口短暂限流，本次未产生费用）。' };
  }

  if (!res.ok) {
    return {
      ok: false,
      message: `服务返回 HTTP ${res.status}${errMsg ? `（${errMsg.slice(0, 100)}）` : ''}，请核对接口地址。`,
    };
  }

  if (input.id === 'minimax' && typeof mmCode === 'number' && mmCode !== 0) {
    return {
      ok: false,
      message: `MiniMax 返回异常（${mmCode}）${errMsg ? `：${errMsg.slice(0, 100)}` : ''}`,
    };
  }

  return { ok: true, message: '连接成功，密钥与接口地址均有效（只读探测，未产生费用）。' };
}

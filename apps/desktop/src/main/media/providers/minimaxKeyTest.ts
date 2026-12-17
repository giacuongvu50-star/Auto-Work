/**
 * MiniMax 国内站 API Key 零费用连通性检测。
 *
 * 使用只读文件列表接口（GET /v1/files/list?purpose=t2a_async_input）：
 * - 不发起图片/视频/配音生成，不消耗额度；
 * - 同时兼容 MiniMax 的 HTTP 状态码错误与 HTTP 200 + base_resp.status_code 信封；
 * - 鉴权失败时明确提醒区分国内站（platform.minimaxi.com）与国际站（minimax.io）。
 */

export interface MiniMaxKeyTestResult {
  ok: boolean;
  message: string;
}

const MINIMAX_TEST_URL = "https://api.minimaxi.com/v1/files/list?purpose=t2a_async_input";
const TEST_TIMEOUT_MS = 12_000;

interface MiniMaxEnvelope {
  base_resp?: {
    status_code?: number;
    status_msg?: string;
  };
  error?: {
    message?: string;
  };
}

const AUTH_FAIL_RE = /login fail|invalid api key|unauthorized|authentication|invalid token/i;

export async function testMiniMaxKey(
  apiKey: string | null | undefined,
  fetcher: typeof fetch = fetch,
  sanitizeError?: (err: unknown) => string,
): Promise<MiniMaxKeyTestResult> {
  const key = apiKey?.trim();
  if (!key) {
    return { ok: false, message: "未配置 MiniMax Key" };
  }

  let res: Response;
  try {
    res = await fetcher(MINIMAX_TEST_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
  } catch (err) {
    const detail = sanitizeError
      ? sanitizeError(err)
      : err instanceof Error
        ? err.message
        : String(err);
    return { ok: false, message: `网络错误：${detail}` };
  }

  const rawText = await res.text().catch(() => "");
  let parsed: MiniMaxEnvelope | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as MiniMaxEnvelope;
    } catch {
      parsed = null;
    }
  }

  const statusCode = parsed?.base_resp?.status_code;
  const statusMsg = parsed?.base_resp?.status_msg ?? parsed?.error?.message ?? "";

  if (
    res.status === 401 ||
    res.status === 403 ||
    statusCode === 1004 ||
    statusCode === 2049 ||
    AUTH_FAIL_RE.test(statusMsg)
  ) {
    return {
      ok: false,
      message:
        "国内站（api.minimaxi.com）鉴权失败：Key 无效，或误填了国际站（minimax.io）密钥，请核对后重新保存。",
    };
  }

  if (res.status === 402 || statusCode === 1008) {
    return {
      ok: false,
      message:
        "Key 已通过国内站鉴权，但账号余额不足（1008），请先到 platform.minimaxi.com 充值后再生成图片或视频。",
    };
  }

  if (res.status === 429 || statusCode === 1002) {
    return {
      ok: true,
      message: "国内站连接成功，Key 有效（当前接口短暂限流，稍后可正常生成）。",
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      message: `连接异常：HTTP ${res.status}${statusMsg ? `（${statusMsg.slice(0, 120)}）` : ""}`,
    };
  }

  if (typeof statusCode === "number" && statusCode !== 0) {
    return {
      ok: false,
      message: `国内站返回异常（${statusCode}）${statusMsg ? `：${statusMsg.slice(0, 120)}` : ""}`,
    };
  }

  return {
    ok: true,
    message: "连接成功，国内站（api.minimaxi.com）Key 有效（本次检测未产生费用）",
  };
}

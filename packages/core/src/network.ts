/**
 * 网络层错误的可读化工具(纯字符串处理,不碰 Node / Electron API)。
 *
 * 为什么需要:undici(Node / Electron 主进程的 fetch)对外只抛一句
 * `TypeError: fetch failed`,真实原因(ECONNREFUSED / ENOTFOUND / 证书过期 / 超时)埋在
 * `cause` 里 —— 不挖出来,用户看到的就永远是一句无从下手的「fetch failed」。
 *
 * 两个调用方(2026-09-18):core 的平台代理 provider、desktop 的 apiClient.request()。
 * 抽出来共用是因为「挖 cause」这件事有形状坑(见 describeCause),抄第二遍就会漏。
 */

/** fetch 的网络层错误 → `fetch failed(connect ECONNREFUSED 127.0.0.1:3000)` 这样的可读串 */
export function describeFetchError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const detail = describeCause((err as { cause?: unknown }).cause);
  return detail ? `${err.message}(${detail})` : err.message;
}

/** cause 可能是字符串 / Error / AggregateError(见下),逐个形状取,取不到返回空串 */
function describeCause(cause: unknown): string {
  if (typeof cause === "string") return cause;
  if (!(cause instanceof Error)) return "";
  const errors = (cause as { errors?: unknown[] }).errors;
  // 最常见的一种:`localhost` 同时解析出 ::1 与 127.0.0.1,两个都连不上时 Node 抛
  // AggregateError(message 为空)把两条包在 errors 里 —— 只看 cause.message 会拿到空串,
  // 等于白挖。
  if (Array.isArray(errors) && errors.length > 0) {
    return errors.map((e) => (e instanceof Error ? e.message : String(e))).join(" / ");
  }
  return cause.message || (cause as { code?: string }).code || "";
}

/** 取消(AbortError)不是「服务端不可用」,调用方据此把取消原样抛给上层 */
export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

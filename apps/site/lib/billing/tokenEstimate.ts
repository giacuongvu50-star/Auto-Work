/**
 * token 估算 —— **v1 简化的唯一出处**。
 *
 * 为什么集中到一个文件:预扣(`consumeQuota`)与「中途断连补记」(route 的 `cancel()` 分支)
 * 必须按同一口径估算,两处各写一份迟早会漂,而对账恰好是拿这两边的数比。
 *
 * 口径(沿用 docs/24 §7.3 的既有说明):1 token ≈ 4 char(英文主导场景;中文会低估,
 * v1 不区分)。估算只用于「超额检查」与「断连补记」,正常完成路径永远以上游 usage 帧为准。
 */

/** 字符数 → token 估算 */
export function estimateTokensFromChars(chars: number): number {
  return Math.max(0, Math.ceil(Math.max(0, chars) / 4));
}

/** 请求侧(提示词)估算:至少 1 —— `consumeQuota` 对 totalTokens <= 0 会直接抛错 */
export function estimatePromptTokens(messages: { content: string }[]): number {
  const chars = messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
  return Math.max(1, estimateTokensFromChars(chars));
}

/**
 * 客户端中途断连、拿不到上游 usage 帧时的结算口径。
 *
 * - prompt 用**预扣时那一份**估算:那是已经扣过的数,补记要跟扣的对得上;
 * - completion 按**已回传的内容字符**估算 —— 这些是真送达到客户端的部分;一个字都没回传
 *   就是 0,别凭空记 1 个 token。
 */
export function estimateInterruptedUsage(
  promptTokens: number,
  forwardedContentChars: number,
): { promptTokens: number; completionTokens: number } {
  return {
    promptTokens,
    completionTokens: forwardedContentChars > 0 ? estimateTokensFromChars(forwardedContentChars) : 0,
  };
}

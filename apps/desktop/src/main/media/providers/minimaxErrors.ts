// 引力场 Gravity · MiniMax 的错误话术(图片 / 视频共用,2026-09-23 抽)
//
// 为什么要抽:这个服务商有**三套错误信封**——
//   - 图片 + v1 视频:`HTTP 200` + `base_resp.status_code`(1002/1004/1008/2013…)
//   - v2 视频(H3):标准 HTTP 状态码 + `{ error: { message } }`
// 信封不同,但**该告诉用户什么是一样的**。所以这里按「手上有什么信息」分两个入口,
// 文案只写一份 —— 否则同一个 1004 在三处会写出三种说法,用户看到三种「Key 无效」。
//
// 真机教训(2026-09-23):平台把「**账号套餐不支持这个模型**」也报成 `400 + 2013 invalid params`
// (原话「TokenPlan 或 Credit 暂不支持 MiniMax-H3 系列模型」)。照参数报会让人去翻请求体,
// 而真正该做的是去平台开通 —— 所以这类消息要单独识别。

/** 业务错误码含义(官方 BaseResp 表,图片与 v1 视频通用) */
export const MINIMAX_ERR_MEANING: Record<number, string> = {
  1002: "触发限流",
  1004: "账号鉴权失败",
  1008: "账号余额不足",
  1026: "内容涉及敏感信息",
  2013: "传入参数异常",
  2049: "无效的 API Key",
};

/**
 * 「账号套餐不支持这个模型」的识别。**必须窄**:参数错里也会出现「不支持」三个字
 * (比如「ratio 暂不支持 adaptive」),误判会把人引到充值页去查一个参数错。
 */
const PLAN_LIMIT_RE = /TokenPlan|Credit|套餐|暂不支持\s*MiniMax|不支持.{0,12}模型/;

/** 这一句单独写:它要给出**去哪办**、以及「哪一档归哪个套餐」这个容易踩的事实 */
function planLimitText(detail: string): string {
  return (
    `MiniMax 账号当前套餐不支持这个模型:${detail} —— ` +
    "视频模型里,**海螺系列在视频资源包里,H3 需要单独开通按量购买**(TokenPlan / Credit 两者都不含)。" +
    "请到 MiniMax 控制台开通后再试。"
  );
}

/**
 * 处理**业务错误码**(HTTP 200 + `base_resp.status_code`,图片与 v1 视频走这条)。
 * 认不出来就原样带出,别吞掉平台的话。
 */
export function explainMinimaxBusinessError(code: number, detail?: string): string {
  const msg = detail ?? "";
  if (PLAN_LIMIT_RE.test(msg)) return planLimitText(msg);
  // Key 用不了(1004 鉴权失败 / 2049 无效 key)单独说清去哪改 —— 这是最可能遇到的一类
  if (code === 1004 || code === 2049) return `MiniMax API Key 无效(${code})。请到设置页重新填写。`;
  const meaning = MINIMAX_ERR_MEANING[code];
  return `MiniMax 返回错误(${code}${meaning ? ` ${meaning}` : ""})${msg ? `:${msg}` : ""}`;
}

/**
 * 处理 **HTTP 错误码**(v2 视频走这条:401 / 402 / 429 / 400…)。
 * 同样是「认不出来就原样带出」——网关 502 返回 HTML 时也要让人看见原文。
 */
export function explainMinimaxHttpError(status: number, detail: string): string {
  if (status === 401 || status === 403) {
    return `MiniMax API Key 无效或没有该模型的权限(${status}):${detail}。请到设置页重新填写,并确认账号已开通对应模型的计费。`;
  }
  if (status === 402) {
    return `MiniMax 账号余额不足(402):${detail}。请先在平台充值。`;
  }
  if (status === 429) {
    return `MiniMax 限流或配额用完(429):${detail}`;
  }
  if (PLAN_LIMIT_RE.test(detail)) return planLimitText(detail);
  if (status === 400 || status === 422) {
    return `MiniMax 拒绝了这次的参数(${status}):${detail}`;
  }
  return `MiniMax 接口失败(${status}):${detail}`;
}

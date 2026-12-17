// 引力场 Gravity · 对话 / 工具调用超时常量(评审 #154 真实 dogfooding)
//
// 旧实现(`service.ts` L149 CONVERSATION_TIMEOUT_MS = 60_000)是**整轮对话总预算**,
/// 在 `sendMessage` 开头建 timer,工具循环里不重置 → 60s 真到了就 abort。
// deepseek 拥塞时单次结构化调用就 35~180s,60s 整轮预算 = 永远 abort 不到结果。
//
// 拆为两个独立超时,语义清晰:
// - `CONVERSATION_TIMEOUT_MS` 看门狗:每个 provider.complete / executeTool 前重置,
//   **流式增量(onDelta / onReasoningDelta)到达时也续命**,60s 没动静才 abort
//   (让长 LLM 调用有足够时间)
// - `TURN_BUDGET_MS` 整轮硬上限:sendMessage 开头无条件起,兜住「永不收敛」的循环
//
// 2026-09-21(#329):上面「流式也续命」那半句是补的。此前只有动作开始前重置,于是注释写的
// 「60s 没动静」实际是「单次调用 60s 硬上限」—— 慢生成被拦腰砍断,而按注释去排查找不到地方。

/** 流式对话 / 工具循环的空闲看门狗(60s 没动静 → abort) */
export const CONVERSATION_TIMEOUT_MS = 60_000;

/**
 * 整轮硬上限 —— 看门狗的兜底,不是实际约束。
 *
 * 原名 STRUCTURED_TIMEOUT_MS = 180s,但它其实是在 sendMessage 开头无条件起的
 * **整轮**定时器,和"结构化调用"没关系,名字会误导人。更要命的是数值:
 * 单个工具的空闲窗口就是 180s,整轮上限也是 180s —— 一个慢工具就能吃掉整轮预算,
 * 评审 #175 说的「35s~180s 静默 × 最多 6 轮」照样死在这里,只是从 60s 总预算
 * 换成了 180s 总预算,语义问题没解决。
 *
 * 抬到 600s:看门狗负责「卡死了」,这条只负责「一直有动静但永远不收敛」。
 * 它应该几乎永不命中 —— 命中说明循环真的失控了。
 */
export const TURN_BUDGET_MS = 600_000;

/**
 * 工具执行阶段的空闲窗口。
 *
 * 与 CONVERSATION_TIMEOUT_MS 分开的原因:看门狗在**工具开始前**重置,所以工具
 * 拿到的是一整个窗口。抓页 / 结构化生成的静默期实测 35~180s,若沿用 60s,
 * 一个跑 90s 的正常工具照样被主进程杀掉 —— 心跳只让渲染层不误杀,救不了主进程。
 * 取 180s:结构化调用本身就是最慢的那类工具。
 */
export const TOOL_IDLE_TIMEOUT_MS = 180_000;

/** 长工具执行期间发心跳的间隔(让渲染层 60s 计时器持续重置) */
export const TOOL_HEARTBEAT_MS = 10_000;
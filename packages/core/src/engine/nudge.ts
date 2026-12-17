/**
 * 引力场 Gravity · 催更模式识别(评审 §3 段 — 批量催更调度增强)
 *
 * 「催更」即受众要求创作者更新:小红书求笔记、B 站求下一期、知乎求更细的拆解。
 * 共性:同 recordId 下短时间内多条类似评论 —— 用 1 次
 * LLM 调用合成 1 条聚合草稿 = 套餐式 reply,比逐条生成省 N-1 次调用。
 *
 * 设计取舍:
 * - patterns 与 HIGH_INTENT 是两个集合:催更是 high_intent 的子集(都算高意向),
 *   但催更具有「按 recordId 高度聚集」特征,所以单独标记做批处理
 * - isNudgeComment 故意宽松,over-detect 让分组充分(后续高强度 prompt 再校准)
 * - 拒答场景(谩骂/涉政)优先级高于催更 —— 永不进催更分组,即使字面匹配
 */

/** 催更高频词 + 句式(通用句式为主,辅以 B 站 / 知乎的场景特色) */
export const NUDGE_PATTERNS: readonly RegExp[] = [
  // 通用
  /催更/,
  /快更/,
  /快点更新/,
  /赶紧更新/,
  /求更新/,
  /求下一/,  // 下一集 / 下一篇 / 下一章
  /什么.*时候.*更/,  // 什么时候更新
  /什么.*时候.*出/,
  /啥时候.*更/,
  /啥时候.*出/,
  /几时.*更/,
  /等更新/,
  /等你更新/,
  /加更/,
  /(?:更新|出).*吗/,  // 更新吗 / 出了吗
  // B 站特色
  /(?:求|等).*(?:第.*期|下.*期|下.*集|下.*话|下.*话)/,
  /催.*(?:第|下)/,
  // 知乎特色
  /求.*(?:细化|展开|深挖|更多细节)/,
  /能不能.*(?:细讲|展开|详细)/,
  // 长文 / 连载场景(下一篇 / 下篇 / 后续)—— 不限渠道,任一渠道的长内容都适用
  /什么时候.*(?:更新|出.*下一篇)/,
  /求.*(?:下一篇|下篇|后续)/,
];

/** 拒答场景优先级高于催更:谩骂 / 涉政 / 涉黄即使字面有「催」字也不算催更 */
const REJECT_BEFORE_NUDGE: readonly RegExp[] = [
  /他妈的?/, /你妈的?/, /傻逼/, /滚/, /死/, /操/, /fuck/, /shit/,
  /习近平/, /李克强/, /政府/, /反动/,
  /黄片/, /约炮/, /一夜情/, /裸聊/,
  /打死/, /砍死/, /炸了/,
];

/**
 * 判断单条评论是否为「催更」型。
 * 拒答场景直接 false(优先级最高),然后看 NUDGE_PATTERNS 任一命中即 true。
 *
 * 注:故意宽松匹配,over-detect 优于 under-detect —— 漏判让催更走单条路径
 * (成本 N 次 LLM 调用,体验正常),误判让非催更走批量(1 次 LLM 调用,体验
 * 略奇怪但不损坏)。生产长期可调 patterns 收紧。
 */
export function isNudgeComment(content: string): boolean {
  if (!content) return false;
  if (REJECT_BEFORE_NUDGE.some((p) => p.test(content))) return false;
  return NUDGE_PATTERNS.some((p) => p.test(content));
}

/**
 * 把一组评论按 recordId 聚合催更分组:返回每组的 recordId + 该组所有评论。
 * 单条催更不在结果里 —— batch 路径要求 ≥2 条才值得合并(1 条走单条路径)。
 */
export interface NudgeGroup {
  recordId: string;
  comments: Array<{ id: string; content: string; authorName: string }>;
}

export function groupNudgeByRecord(
  comments: ReadonlyArray<{
    id: string;
    recordId: string;
    content: string;
    authorName: string;
  }>,
): NudgeGroup[] {
  const buckets = new Map<string, NudgeGroup>();
  for (const c of comments) {
    if (!isNudgeComment(c.content)) continue;
    let g = buckets.get(c.recordId);
    if (!g) {
      g = { recordId: c.recordId, comments: [] };
      buckets.set(c.recordId, g);
    }
    g.comments.push({ id: c.id, content: c.content, authorName: c.authorName });
  }
  return Array.from(buckets.values()).filter((g) => g.comments.length >= 2);
}

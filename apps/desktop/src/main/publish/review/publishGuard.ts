import {
  BLOCKING_COMPLIANCE_KINDS,
  checkCompliance,
  assessVariantCompliance,
  locateComplianceForVariant,
  reviewComplianceVariants,
  type Channel,
  type ComplianceIssue,
  type PublishJobPayload,
} from "@gravity/core";

/**
 * 自动发布链路的合规闸门(评审 #181 blocker 1)。
 *
 * 背景:②段把「确认发布」直接接到了真实平台发布上,但整条链一处合规检查都没有 ——
 * grep `compliance` 在 handlePickAccount / publish:enqueue / publisher 三处命中数都是 0。
 * 这比 #174 那次严重:那次绕过的后果是「进了待发布列表」,这次是**真的发到平台上**,
 * 极限词在广告法下有罚则(PRD §7 A3 把合规列为 dogfooding 硬前置,§6 对自动发布另有风控)。
 *
 * 三层拦截,缺一不可:
 *   1. 渲染层 ReviewCenter.handlePickAccount —— 防误操作,给用户看得懂的原因;
 *   2. 主进程 publish:enqueue —— 渲染层的检查防不住 IPC 被直接调用;
 *   3. publisher 真正发布前 —— 内容可能在入队之后被编辑过,入队时合规不代表此刻合规。
 */

/** 阻断性问题的口径统一在 core(见 BLOCKING_COMPLIANCE_KINDS 的注释),
 *  渲染层的审核中心用的是同一个集合。这里再导出一次,保持既有调用点不变。 */
export const BLOCKING_KINDS = BLOCKING_COMPLIANCE_KINDS;

/** 把发布载荷拼成送检文本:标题 + 正文 + 话题标签都会真的出现在平台上,都要查 */
function payloadText(payload: Pick<PublishJobPayload, "title" | "body" | "hashtags">): string {
  return [payload.title, payload.body, ...(payload.hashtags ?? [])].filter(Boolean).join("\n");
}

/** 载荷里各段及其人话名字,用来把命中词定位到具体某一段 */
function segments(payload: Pick<PublishJobPayload, "title" | "body" | "hashtags">): { field: string; text: string }[] {
  return [
    { field: "标题", text: payload.title },
    { field: "正文", text: payload.body },
    ...(payload.hashtags ?? []).map((tag) => ({ field: "话题标签", text: tag })),
  ].filter((s) => Boolean(s.text));
}

export interface BlockingIssue extends ComplianceIssue {
  /**
   * 命中词出现在**哪一段**(标题 / 正文 / 话题标签)。
   *
   * 定位不出来时为空(某些问题没有 `term`,只有一句 detail)—— 那时宁可不写位置,
   * 也不猜一个:说错了位置比不说更耽误事。
   */
  field?: string;
}

/**
 * 返回载荷中的阻断性合规问题;空数组代表放行。
 *
 * **送检文本仍是整段拼接的**(与原先完全一致)—— 先定位再检查会改变语义:某些规则
 * (如跨句的模式匹配)依赖上下文,逐段查会漏。这里只是查完之后**再回头看**命中的词
 * 落在哪一段,把位置补上。
 */
export function findBlockingIssues(
  payload: Pick<PublishJobPayload, "title" | "body" | "hashtags">,
  channel: Channel,
): BlockingIssue[] {
  const issues = checkCompliance(payloadText(payload), channel).issues.filter((i) => BLOCKING_KINDS.has(i.kind));
  const parts = segments(payload);
  return issues.map((issue) => ({
    ...issue,
    field: issue.term ? parts.find((s) => s.text.includes(issue.term!))?.field : undefined,
  }));
}

/** Reassess the actual outgoing text; never trust a renderer-supplied "approved" verdict. */
export async function findContextualBlockingIssues(
  payload: Pick<PublishJobPayload, "title" | "body" | "hashtags">,
  channel: Channel,
): Promise<BlockingIssue[]> {
  const variant = { id: "publish-check", title: payload.title, body: payload.body, hashtags: payload.hashtags ?? [] };
  if (!locateComplianceForVariant(variant, channel).findings.length) return [];
  const { currentProvider } = await import("../../llmProvider");
  const [reviewed] = await reviewComplianceVariants(currentProvider(), [variant], channel);
  const result = assessVariantCompliance(reviewed, channel);
  const issues: BlockingIssue[] = result.issues.filter(issue => BLOCKING_KINDS.has(issue.kind));
  if (result.pending) issues.push({ kind: "soft_ad_risk", detail: "AI 上下文检查尚未完成或无法确定，请稍后重新检查；这不代表关键词违规。" });
  return issues;
}

/**
 * 统一的拒绝文案:点名具体命中词**和它在哪一段**,别只说「不合规」让用户猜。
 *
 * 原先只给词。一篇文章几百上千字,用户得自己通读去找那个「万能」在哪 ——
 * 2026-09-23 实机反馈正是这样卡住的。
 */
export function complianceRejectMessage(issues: BlockingIssue[]): string {
  if (issues.some(issue => issue.kind === "soft_ad_risk")) return issues.map(issue => issue.detail).join("；");
  const parts = issues
    .map((issue) => {
      const text = issue.field ? issue.term ?? issue.detail : issue.detail;
      if (!text) return null;
      return issue.field ? `${issue.field}中出现「${text}」` : text;
    })
    .filter((part): part is string => part !== null);
  return `存在 ${issues.length} 项阻断性合规问题,不能发布:${parts.join("、")}`;
}

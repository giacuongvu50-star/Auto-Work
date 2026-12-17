import type { ComplianceIssue, ComplianceReport } from "../../types";

/** 无效存量报告按「尚未检查」处理，不能把缺失 issues 当作合规通过。 */
export function readableCompliance(raw: unknown): ComplianceReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string,unknown>;
  if (typeof value.passed !== "boolean" || !Array.isArray(value.issues) || value.issues.length > 200) return null;
  const issues: ComplianceIssue[] = [];
  for (const item of value.issues) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    if (!["banned_word","risky_claim","soft_ad_risk","ai_label"].includes(item.kind) || typeof item.detail !== "string" || item.detail.length > 5000) return null;
    if ((item.term !== undefined && (typeof item.term !== "string" || item.term.length > 1000)) || (item.suggestion !== undefined && (typeof item.suggestion !== "string" || item.suggestion.length > 5000))) return null;
    issues.push({kind:item.kind,detail:item.detail,...(item.term === undefined ? {} : {term:item.term}),...(item.suggestion === undefined ? {} : {suggestion:item.suggestion})});
  }
  return {passed:value.passed,issues,...(value.pending === true ? {pending:true} : {})};
}

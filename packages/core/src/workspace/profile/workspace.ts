import type { ChatMessage, ChatSession, Line, Profile } from "../../types";
import { PERSONAL_GREETING, PRODUCT_GREETING } from "../../prompts/discovery";

export interface WorkspaceStartInput { requestId: string; line: Line; recoverySessionId?: string }
export interface WorkspaceStartResult { profile: Profile; session: ChatSession }
export interface RecoverableWorkspace {
  sessionId: string; title: string; createdAt: number; messageCount: number; line: Line | null;
}

/** 可序列化的占位数据始终带 pending，不作为真实档案使用。 */
export function initialWorkspace(input: WorkspaceStartInput, now: number): WorkspaceStartResult & { greeting: ChatMessage } {
  const common = {
    id: `prof_${input.requestId}`, setupStatus: "pending" as const,
    name: input.line === "product" ? "未命名产品空间" : "未命名起号空间",
    createdAt: now, updatedAt: now,
  };
  const profile: Profile = input.line === "product"
    ? { ...common, kind: "product", problem: "", targetUsers: "", scenarios: "", differentiation: "", pricing: "" }
    : { ...common, kind: "personal", background: "", strengths: "", interests: "", timeBudgetHoursPerWeek: 0, resources: "", monetizationGoal: "" };
  const session: ChatSession = {
    id: input.recoverySessionId ?? `sess_${input.requestId}`, profileId: profile.id,
    title: input.line === "product" ? "推广我的产品" : "从零起一个号", createdAt: now,
  };
  return { profile, session, greeting: {
    id: `msg_${input.requestId}`, sessionId: session.id, role: "assistant", createdAt: now,
    content: input.line === "product" ? PRODUCT_GREETING : PERSONAL_GREETING,
  } };
}

export function recoveryLine(title: string): Line | null {
  return title === "推广我的产品" ? "product" : title === "从零起一个号" ? "personal" : null;
}

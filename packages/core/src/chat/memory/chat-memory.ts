import type { ChatMessage } from "../../types";

export const ARCHIVE_INTERVAL = 15 * 24 * 60 * 60 * 1000;
export type MemoryCategory = "goals" | "observations" | "decisions" | "operations" | "pending" | "rejected";
export const MEMORY_LABELS: Record<MemoryCategory, string> = {
  goals: "目标与偏好", observations: "用户的观察与判断", decisions: "用户明确决定",
  operations: "工具执行记录", pending: "待解决的问题", rejected: "已拒绝或替换的建议",
};
export interface MemoryItem { category: MemoryCategory; text: string; sourceId: string }
export interface ChatArchive {
  id: string; createdAt: number; startAt: number; endAt: number;
  messageIds: string[]; fingerprint: string; items: MemoryItem[];
  corrections: { text: string; createdAt: number }[];
}
export interface ChatMemory { revision: number; enabled: boolean; archives: ChatArchive[] }
export interface ChatMemorySnapshot { sessionId: string; createdAt: number; memory: ChatMemory; messages: ChatMessage[] }
export type MemoryCommand =
  | { kind: "configure"; revision: number; enabled: boolean }
  | { kind: "archive"; revision: number; messageIds: string[]; fingerprint: string }
  | { kind: "correct"; revision: number; archiveId: string; text: string }
  | { kind: "delete"; revision: number; archiveId: string };
export const emptyChatMemory = (): ChatMemory => ({ revision: 0, enabled: true, archives: [] });
export function liveMessages(snapshot: ChatMemorySnapshot): ChatMessage[] {
  const archived = new Set(snapshot.memory.archives.flatMap(a => a.messageIds));
  return snapshot.messages.filter(m => !archived.has(m.id));
}
export function nextArchiveAt(snapshot: ChatMemorySnapshot): number {
  return (snapshot.memory.archives.at(-1)?.createdAt ?? snapshot.messages[0]?.createdAt ?? snapshot.createdAt) + ARCHIVE_INTERVAL;
}
/** 留下最近两轮（含正在生成的一轮）；不在工具过程或用户消息中间切开。 */
export function archiveCandidates(snapshot: ChatMemorySnapshot): ChatMessage[] {
  const messages = liveMessages(snapshot);
  const turns = messages.flatMap((m, i) => m.role === "user" ? [i] : []);
  if (turns.length < 3) return [];
  const cutoff = turns[turns.length - 2];
  const prefix = messages.slice(0, cutoff);
  // 中断且没有助手回复的尾部留给后续，不冒充完整轮次。
  let end = prefix.length;
  while (end && prefix[end - 1].role !== "assistant") {
    let lastUser = end - 1;
    while (lastUser >= 0 && prefix[lastUser].role !== "user") lastUser--;
    end = lastUser < 0 ? 0 : lastUser;
  }
  return prefix.slice(0, end);
}
export async function messageFingerprint(messages: ChatMessage[]): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(messages.map(m =>
    [m.id, m.role, m.content, m.createdAt, m.toolName ?? null, m.viewContext ?? null])));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
}
/** 摘录式简要：只摘原话，不让模型把自己的建议改写成用户的决定。
 * 每类至多六条，完整原文始终保留；工具记录也只描述“记录”，不推断成功。 */
export function summarizeMessages(messages: ChatMessage[]): MemoryItem[] {
  const buckets = new Map<MemoryCategory, MemoryItem[]>();
  for (const m of messages) {
    if (m.role !== "user" && m.role !== "tool") continue;
    const category: MemoryCategory = m.role === "tool" ? "operations"
      : /不需要|不要|不采纳|不接受|放弃|取消|暂不/.test(m.content) ? "rejected"
      : /^(我)?(决定|确认采用|就按|选定赛道)/.test(m.content) ? "decisions"
      : /我觉得|我认为|反响|反馈/.test(m.content) ? "observations"
      : /希望|目标|喜欢|偏好|想要/.test(m.content) ? "goals"
      : /[？?]|怎么办|为什么|问题|待办/.test(m.content) ? "pending" : "observations";
    const items = buckets.get(category) ?? [];
    items.push({ category, text: m.content.slice(0, 240), sourceId: m.id });
    buckets.set(category, items.slice(-6));
  }
  return [...buckets.values()].flat();
}
/** 服务端/本地共用验证；调用者必须持有会话锁并原子写入 state 与删除原文。 */
export async function applyMemoryCommand(snapshot: ChatMemorySnapshot, command: MemoryCommand, now = Date.now()):
Promise<{ memory: ChatMemory; deleteIds: string[] }> {
  if (!command || !Number.isInteger(command.revision)) throw new Error("归档请求不合法");
  const memory = structuredClone(snapshot.memory);
  if (command.kind === "archive" && memory.archives.some(a => a.fingerprint === command.fingerprint)) {
    return { memory, deleteIds: [] }; // 相同冻结范围重试幂等
  }
  if (memory.revision !== command.revision) throw new Error("聊天归档已更新，请刷新后重试");
  let deleteIds: string[] = [];
  if (command.kind === "configure") {
    if (typeof command.enabled !== "boolean") throw new Error("设置不合法");
    memory.enabled = command.enabled;
  } else if (command.kind === "archive") {
    const source = archiveCandidates(snapshot);
    if (!source.length || !Array.isArray(command.messageIds) ||
        JSON.stringify(source.map(m => m.id)) !== JSON.stringify(command.messageIds) ||
        await messageFingerprint(source) !== command.fingerprint) throw new Error("聊天范围已变化，请刷新后重新归档");
    const items = summarizeMessages(source);
    if (!items.length) throw new Error("没有可归档的用户记录");
    memory.archives.push({
      id: `archive_${command.fingerprint.slice(0, 24)}`, createdAt: now,
      startAt: source[0].createdAt, endAt: source.at(-1)!.createdAt,
      messageIds: source.map(m => m.id), fingerprint: command.fingerprint, items, corrections: [],
    });
  } else if (command.kind === "correct" || command.kind === "delete") {
    const archive = memory.archives.find(a => a.id === command.archiveId);
    if (!archive) throw new Error("归档不存在");
    if (command.kind === "correct") {
      if (typeof command.text !== "string" || !command.text.trim() || command.text.length > 4000) throw new Error("修正简要须为 1–4000 字");
      archive.corrections.push({ text: command.text.trim(), createdAt: now });
    } else {
      deleteIds = archive.messageIds;
      memory.archives = memory.archives.filter(a => a.id !== archive.id);
    }
  } else throw new Error("未知归档操作");
  memory.revision++;
  return { memory, deleteIds };
}

export interface ProxyMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  reasoning_content?: string;
  tool_call_id?: string;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 200;

/** Tool results must match the immediately preceding assistant calls. */
export function validProxyMessages(messages: unknown): messages is ProxyMessage[] {
  if (!Array.isArray(messages) || !messages.length || messages.length > 100) return false;
  const pending = new Set<string>();
  for (const m of messages) {
    if (!object(m) || !["system", "user", "assistant", "tool"].includes(String(m.role))) return false;
    if (m.reasoning_content !== undefined && (m.role !== "assistant" || typeof m.reasoning_content !== "string")) return false;
    if (m.role === "tool") {
      if (typeof m.content !== "string" || !identifier(m.tool_call_id) || !pending.delete(m.tool_call_id) || m.tool_calls !== undefined) return false;
      continue;
    }
    if (pending.size || m.tool_call_id !== undefined) return false;
    if (m.tool_calls !== undefined) {
      if (m.role !== "assistant" || !Array.isArray(m.tool_calls) || !m.tool_calls.length || m.tool_calls.length > 128) return false;
      for (const call of m.tool_calls) {
        if (!object(call) || !identifier(call.id) || pending.has(call.id) || call.type !== "function" ||
            !object(call.function) || !identifier(call.function.name) || typeof call.function.arguments !== "string") return false;
        pending.add(call.id);
      }
    }
    if (typeof m.content !== "string" && !(m.role === "assistant" && pending.size > 0 && m.content === null)) return false;
  }
  return pending.size === 0;
}

export function validProxyTools(tools: unknown): boolean {
  if (tools === undefined) return true;
  if (!Array.isArray(tools) || tools.length > 128) return false;
  const names = new Set<string>();
  return tools.every(tool => {
    if (!object(tool) || tool.type !== "function" || !object(tool.function)) return false;
    const fn = tool.function;
    if (typeof fn.name !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(fn.name) || names.has(fn.name) ||
        (fn.description !== undefined && typeof fn.description !== "string") || !object(fn.parameters)) return false;
    names.add(fn.name);
    return true;
  });
}

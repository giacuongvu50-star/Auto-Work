import { TEXT_MODEL, TEXT_MODEL_LABEL } from "@gravity/core";

export async function checkDeepSeekRoute(key: string, request = fetch) {
  const res = await request("https://api.deepseek.com/chat/completions", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: TEXT_MODEL, messages: [{ role: "user", content: "Reply OK." }],
      max_tokens: 4, thinking: { type: "disabled" }, stream: false,
    }),
  });
  if (!res.ok) return { ok: false, message: res.status === 401 ? "密钥无效（401）" : `DeepSeek 请求失败（HTTP ${res.status}）` };
  const data = await res.json() as { model?: unknown; choices?: unknown[] };
  if (!Array.isArray(data?.choices) || !data.choices.length) return { ok: false, message: "未收到有效的对话响应" };
  const model = typeof data.model === "string" && /^[\w.-]{1,80}$/.test(data.model) ? data.model : "";
  const prefix = `官方直连请求 ${TEXT_MODEL}，返回 ${model || "未提供模型名"}。`;
  if (model.toLowerCase() === TEXT_MODEL_LABEL.toLowerCase().replaceAll(" ", "-"))
    return { ok: true, message: prefix + "与目标版本一致。" };
  if ([TEXT_MODEL, "deepseek-v4.1-flash"].includes(model.toLowerCase()))
    return { ok: true, message: prefix + "连接成功，响应未注明具体发布版本。" };
  return { ok: false, message: prefix + "无法确认目标版本。" };
}

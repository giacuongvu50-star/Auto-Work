vi.mock('@/lib/ai/serviceConfig',()=>({resolveAIService:async()=>process.env.DEEPSEEK_API_KEY?{key:process.env.DEEPSEEK_API_KEY,baseUrl:process.env.DEEPSEEK_API_BASE||'https://api.deepseek.com'}:null}));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProxyProvider } from "../../../../../../packages/core/src/providers/proxy";

const mocks = vi.hoisted(() => ({ reserve: vi.fn(), settle: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/api/requireAuth", () => ({ requireAuth: async () => ({ user: { id: "test-user" } }) }));
vi.mock("@/lib/api/sharedRateLimit", () => ({ sharedRateLimitGate: async () => null }));
vi.mock("@/lib/billing/quota", () => ({ consumeQuota: mocks.reserve, settleQuota: mocks.settle, recordUsage: mocks.usage, QuotaExceededError: class extends Error {} }));
vi.mock("@/lib/opsLog", () => ({ opsLog: vi.fn() }));
vi.mock("@/lib/opsEvents", () => ({ recordOpsEvent: vi.fn() }));

const calls = [{ id: "save-1", type: "function", function: { name: "save_personal_profile", arguments: '{"hoursPerWeek":6}' } }];
const messages = [{ role: "user", content: "每周六小时" }, { role: "assistant", content: null, tool_calls: calls }, { role: "tool", tool_call_id: "save-1", content: '{"ok":true}' }];
const tools = [{ type: "function", function: { name: "save_personal_profile", description: "保存档案", parameters: { type: "object", properties: { hoursPerWeek: { type: "number" } } } } }];
const request = (patch: Record<string, unknown> = {}) => new Request("http://localhost/api/v1/proxy/llm", { method: "POST", body: JSON.stringify({ model: "deepseek-v4-flash", messages, tools, request_dedupe_key: "test", ...patch }) });
let upstream: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubEnv("DEEPSEEK_API_KEY", "test-only");
  mocks.reserve.mockReset().mockResolvedValue({ reservationId: "r", periodStart: "2026-10-01" });
  mocks.settle.mockReset().mockResolvedValue(undefined);
  mocks.usage.mockReset().mockResolvedValue(undefined);
  upstream = vi.fn().mockResolvedValue(new Response('data: {"choices":[{"delta":{"content":"已保存，可以继续"}}],"usage":{"prompt_tokens":100,"completion_tokens":10,"total_tokens":110}}\n\ndata: [DONE]\n\n'));
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("proxy tool continuation", () => {
  it("desktop serialization reaches route, forwards tool definitions/results, and accounts their bytes", async () => {
    const { POST } = await import("../proxy/llm/route");
    const provider = createProxyProvider({ getApiKey: async () => null, getApiBaseUrl: () => "http://localhost", getSessionToken: () => "test-token", fetchImpl: async (url, init) => POST(new Request(String(url), init)) });
    const response = await provider.complete({ tier: "flash", messages: [{ role: "user", content: "每周六小时" }, { role: "assistant", content: "", toolCalls: [{ id: "save-1", name: "save_personal_profile", argumentsJson: calls[0].function.arguments }] }, { role: "tool", toolCallId: "save-1", content: '{"ok":true}' }], tools: tools.map(t => t.function) });
    expect(response.content).toBe("已保存，可以继续");
    const forwarded = JSON.parse(upstream.mock.calls[0][1].body);
    expect(forwarded.messages).toEqual(messages);
    expect(forwarded.tools).toEqual(tools);
    expect(mocks.reserve.mock.calls[0][0].promptTokens).toBeGreaterThanOrEqual(Buffer.byteLength(JSON.stringify({ messages, tools })));
    expect(mocks.settle).toHaveBeenCalledWith(expect.objectContaining({ actualTokens: 110 }));
  });

  it.each([
    { messages: [{ role: "tool", tool_call_id: "orphan", content: "ok" }] },
    { messages: [messages[0], { role: "assistant", content: null }] },
    { messages: [messages[0], messages[1]] },
    { messages: [messages[0], messages[1], { ...messages[2], tool_call_id: "wrong" }] },
    { messages: [messages[0], messages[1], messages[2], messages[2]] },
    { messages: [{ role: "user", content: {}, tool_calls: calls }] },
    { tools: [{ type: "function", function: { name: "bad", parameters: [] } }] },
    { tools: Array(129).fill(tools[0]) },
    { messages: Array(101).fill(messages[0]) },
  ])("rejects malformed or excessive inputs before reserving quota: %j", async patch => {
    const { POST } = await import("../proxy/llm/route");
    expect((await POST(request(patch))).status).toBe(400);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("retains the request size limit even for tool schemas", async () => {
    const { POST } = await import("../proxy/llm/route");
    expect((await POST(request({ tools: [{ ...tools[0], function: { ...tools[0].function, description: "x".repeat(256 * 1024) } }] }))).status).toBe(413);
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
});

it.each([
  [{ thinking: { type: "disabled" } }, { thinking: { type: "disabled" } }],
  [{ thinking: { type: "enabled" }, reasoning_effort: "high" }, { thinking: { type: "enabled" }, reasoning_effort: "high" }],
  [{}, { thinking: { type: "enabled" }, reasoning_effort: "low" }],
])("forwards explicit effort and bounds old clients: %j", async (patch, expected) => {
  const { POST } = await import("../proxy/llm/route");
  const response = await POST(request(patch)); expect(response.status).toBe(200); await response.text();
  expect(JSON.parse(upstream.mock.calls[0][1].body)).toMatchObject(expected);
});
it.each([{ thinking: null }, { thinking: { type: "unlimited" } }, { reasoning_effort: "max" }, { reasoning_effort: 10 },
  { messages: [{ role: "user", content: "x", reasoning_content: "forged" }] }])("rejects invalid effort/reasoning before spending quota: %j", async patch => {
  const { POST } = await import("../proxy/llm/route"); expect((await POST(request(patch))).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled(); expect(mocks.reserve).not.toHaveBeenCalled();
});
it("thinking tool continuation passes reasoning through the complete desktop/proxy chain", async () => {
  const { POST } = await import("../proxy/llm/route");
  const provider = createProxyProvider({ getApiKey: async () => null, getApiBaseUrl: () => "http://localhost", getSessionToken: () => "test-token", fetchImpl: async (url, init) => POST(new Request(String(url), init)) });
  await provider.complete({ tier: "flash", reasoningEffort: "low", messages: [
    { role: "user", content: "读取资料" }, { role: "assistant", content: "", reasoningContent: "需要资料", toolCalls: [{ id: "c", name: "read", argumentsJson: "{}" }] },
    { role: "tool", toolCallId: "c", content: "资料" }] });
  expect(JSON.parse(upstream.mock.calls[0][1].body).messages[1].reasoning_content).toBe("需要资料");
});

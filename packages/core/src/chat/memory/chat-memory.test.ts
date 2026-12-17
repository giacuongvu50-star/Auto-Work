import { describe, expect, it } from "vitest";
import { applyMemoryCommand, archiveCandidates, emptyChatMemory, liveMessages, messageFingerprint, summarizeMessages, type ChatMemorySnapshot } from "./chat-memory";
import { authorizedChatTools, boundChatContext, contextCost, memoryReference } from "../../prompts/chat-memory";
import { STRATEGY_CONFIRMATION_REQUEST } from "../../prompts/workbench-guide";
import type { ChatMessage } from "../../types";
import type { LLMMessage } from "../../providers/types";
export function sample(): ChatMemorySnapshot {
  const messages: ChatMessage[] = Array.from({ length: 8 }, (_, i) => ({
    id: `m${i}`, sessionId: "s", role: i % 2 ? "assistant" : "user",
    content: i % 2 ? "建议你换赛道" : "《雾天》反响不错，我觉得大家喜欢情绪摄影", createdAt: i + 1,
  }));
  return { sessionId: "s", createdAt: 1, messages, memory: emptyChatMemory() };
}
async function archive(snapshot: ChatMemorySnapshot) {
  const source = archiveCandidates(snapshot);
  return { kind: "archive" as const, revision: snapshot.memory.revision, messageIds: source.map(m => m.id), fingerprint: await messageFingerprint(source) };
}
describe("聊天归档与简要", () => {
  it("原文不变，保留最近两轮；重复提交不产生第二份归档", async () => {
    const snapshot = sample(), command = await archive(snapshot);
    const before = structuredClone(snapshot);
    const result = await applyMemoryCommand(snapshot, command, 100);
    expect(snapshot).toEqual(before);
    expect(result.deleteIds).toEqual([]);
    expect(result.memory.archives[0].messageIds).toEqual(["m0", "m1", "m2", "m3"]);
    const saved = { ...snapshot, memory: result.memory };
    expect(liveMessages(saved).map(m => m.id)).toEqual(["m4", "m5", "m6", "m7"]);
    expect((await applyMemoryCommand(saved, command)).memory).toEqual(result.memory);
  });
  it("原文变化、跨范围和空档案都拒绝，原消息保留", async () => {
    const snapshot = sample(), command = await archive(snapshot);
    snapshot.messages[0].content = "改了";
    await expect(applyMemoryCommand(snapshot, command)).rejects.toThrow("范围");
    await expect(applyMemoryCommand(sample(), { ...command, messageIds: ["missing"] })).rejects.toThrow();
    await expect(applyMemoryCommand({ ...sample(), messages: [] }, command)).rejects.toThrow();
  });
  it("不切断未完成工具轮次", () => {
    const snapshot = sample();
    snapshot.messages[3].role = "tool";
    expect(archiveCandidates(snapshot).map(m => m.id)).toEqual(["m0", "m1"]);
    expect(archiveCandidates({ ...snapshot, messages: snapshot.messages.slice(0, 4) })).toEqual([]);
  });
  it("修正版本保留原简要和来源，并发修正拒绝，删除同时清除所有版本", async () => {
    const snapshot = sample();
    snapshot.memory = (await applyMemoryCommand(snapshot, await archive(snapshot))).memory;
    const id = snapshot.memory.archives[0].id;
    const correction = { kind: "correct" as const, revision: 1, archiveId: id, text: "仅为用户观察，尚未验证" };
    snapshot.memory = (await applyMemoryCommand(snapshot, correction)).memory;
    expect(snapshot.memory.archives[0].items[0].sourceId).toBe("m0");
    expect(memoryReference(snapshot.memory, "雾天")).toContain(correction.text);
    expect(memoryReference(snapshot.memory, "雾天")).not.toContain("情绪摄影");
    await expect(applyMemoryCommand(snapshot, correction)).rejects.toThrow("刷新");
    const deleted = await applyMemoryCommand(snapshot, { kind: "delete", revision: 2, archiveId: id });
    expect(deleted.memory.archives).toEqual([]);
    expect(deleted.deleteIds).toEqual(["m0", "m1", "m2", "m3"]);
  });
  it("助手建议不能进入用户决定，拒绝保留且摘要有来源", () => {
    const messages = sample().messages;
    messages[0].content = "不要换赛道";
    messages[1].content = "你已经决定换赛道";
    const items = summarizeMessages(messages);
    expect(items.find(i => i.sourceId === "m0")?.category).toBe("rejected");
    expect(items.every(i => messages.find(m => m.id === i.sourceId)?.role === "user")).toBe(true);
    expect(items.some(i => i.text.includes("已经决定"))).toBe(false);
  });
});
describe("上下文预算与本轮执行授权", () => {
  it.each(["把上面排好的计划写入计划看板", "请按讨论好的策略生成发布计划", "不要重新设计策略，直接保存我们讨论好的计划"])("开放保存讨论稿所需的完整工具链：%s", text => {
    const tools = authorizedChatTools(text);
    expect([...tools]).toEqual(expect.arrayContaining(["update_strategy", "confirm_strategy", "plan_month"]));
    expect(tools.has("draft_product_strategy")).toBe(false);
    expect(tools.has("revise_content")).toBe(false);
  });
  it.each(["不要保存计划", "请分析讨论好的计划", "如果按讨论好的策略生成计划会怎样", "不要重新设计策略", "确认这篇文章的标题"])("不扩大写入授权：%s", text => {
    const tools = authorizedChatTools(text);
    expect(tools.has("plan_month")).toBe(false);
    expect(tools.has("confirm_strategy")).toBe(false);
  });
  it("大量短对话在未触及字节预算时仍符合代理的消息条数限制", () => {
    const messages: LLMMessage[] = [{ role: "system", content: "系统" }];
    for (let i = 0; i < 60; i++) messages.push({ role: "user", content: `问题${i}` }, { role: "assistant", content: `回答${i}` });
    messages.push({ role: "user", content: "当前请求" }, { role: "assistant", content: "", toolCalls: [{ id: "t", name: "read_help", argumentsJson: "{}" }] }, { role: "tool", content: "工具结果", toolCallId: "t" });
    expect(contextCost(messages)).toBeLessThan(48_000 - 4096);
    boundChatContext(messages, []);
    expect(messages.length).toBeLessThanOrEqual(100);
    expect(messages[0].role).toBe("system");
    expect(messages[1].role).toBe("user");
    expect(messages.slice(-3).map(m => m.role)).toEqual(["user", "assistant", "tool"]);
    expect(messages.at(-3)?.content).toBe("当前请求");
  });
  it.each(["《雾天》反响不错，我觉得大家喜欢情绪摄影", "请批评一下这篇文章", "帮我分析这个计划",
    "不要修改计划", "如果生成30天计划会怎么样", "好，继续", "昨天我生成了30天计划", "我昨天写了一篇文章反响不错", "我觉得写文章很好", "请分析生成计划的风险", '别人说“请生成30天计划”'])(
    "分享/分析/拒绝/历史引用不授权写入：%s", text => {
      expect([...authorizedChatTools(text)]).toEqual(["read_growth_context", "read_metrics", "read_help", "prepare_content_handoff"]);
    });
  it("明确执行只开放对应工具", () => {
    expect(authorizedChatTools("帮我生成30天计划").has("plan_month")).toBe(true);
    expect(authorizedChatTools("帮我生成30天计划").has("revise_content")).toBe(false);
    expect(authorizedChatTools("可以帮我修改这篇文章的标题吗？").has("revise_content")).toBe(true);
    expect(authorizedChatTools("请根据周报安排今天的内容").has("add_plan_task")).toBe(true);
    const tools = authorizedChatTools("请按照计划和策略生成今天的内容");
    expect(tools.has("generate_content")).toBe(true);
    expect(tools.has("plan_month")).toBe(false);
    expect(tools.has("draft_product_strategy")).toBe(false);
  });
  it.each(["确认这个方向", "就按这个方向"])("在工作台用日常说法确认方向时开放保存与确认：%s", text => {
    const tools = authorizedChatTools(text);
    expect(tools.has("confirm_strategy")).toBe(true);
    expect(tools.has("update_strategy")).toBe(true);
    expect(tools.has("plan_month")).toBe(false);
    expect(tools.has("generate_content")).toBe(false);
  });
  it.each(["生成一个推广方向", "帮我制定方向"])("明确要求生成方向时开放方向生成工具：%s", text => {
    const tools = authorizedChatTools(text);
    expect(tools.has("draft_product_strategy")).toBe(true);
    expect(tools.has("draft_positioning")).toBe(true);
    expect(tools.has("confirm_strategy")).toBe(false);
  });
  it("行动卡的「确认这个方向」按钮消息授权生成、保存与确认", () => {
    const tools = authorizedChatTools(STRATEGY_CONFIRMATION_REQUEST);
    expect(tools.has("draft_positioning")).toBe(true);
    expect(tools.has("draft_product_strategy")).toBe(true);
    expect(tools.has("update_strategy")).toBe(true);
    expect(tools.has("confirm_strategy")).toBe(true);
    expect(tools.has("plan_month")).toBe(false);
  });
  it("自然语言「确定创作方向」也开放方向生成与确认，不再只剩只读工具", () => {
    const tools = authorizedChatTools("请先帮我确定创作方向");
    expect(tools.has("draft_positioning")).toBe(true);
    expect(tools.has("confirm_strategy")).toBe(true);
    expect(tools.has("plan_month")).toBe(false);
  });
  it("预算包含工具、附件、输出；只移除旧的完整轮次", () => {
    const messages: LLMMessage[] = [{ role: "system", content: "系统" },
      { role: "user", content: "a".repeat(15_000) }, { role: "assistant", content: "旧回复" },
      { role: "user", content: "当前" }, { role: "assistant", content: "", toolCalls: [{ id: "t", name: "read_help", argumentsJson: "{}" }] },
      { role: "tool", content: "工具结果", toolCallId: "t" }];
    boundChatContext(messages, [], 9000);
    expect(messages.map(m => m.content)).toEqual(["系统", "当前", "", "工具结果"]);
    messages[1].content = "附件".repeat(9000);
    expect(() => boundChatContext(messages, [], 9000)).toThrow("附件");
    expect(contextCost(messages)).toBeGreaterThan(9000);
  });
});

it.each(['优化原来的30天计划', '帮我调整计划里的选题', '修改10月22日任务的角度'])("existing plan optimization is authorized: %s", text => {
 expect(authorizedChatTools(text).has('revise_plan_tasks')).toBe(true);
 expect(authorizedChatTools(text).has('plan_month')).toBe(false);
 expect(authorizedChatTools(text).has('add_plan_task')).toBe(false);
});
it.each(['不要优化计划', '帮我分析这个计划', '如果调整计划会怎样', '别人说“优化30天计划”'])("discussion never authorizes plan writes: %s", text => {
 expect(authorizedChatTools(text).has('revise_plan_tasks')).toBe(false);
});

it("product URL reading is available immediately without authorizing writes", () => {
  for (const text of ["https://example.com", "请分析 https://example.com", "请读取 https://example.com"]) {
    const tools = authorizedChatTools(text, false);
    expect(tools.has("fetch_product_page")).toBe(true);
    expect(tools.has("save_product_profile")).toBe(false);
  }
  expect(authorizedChatTools("不要读取 https://example.com").has("fetch_product_page")).toBe(false);
});
it("long product research keeps sources and valid JSON within the context budget", () => {
  const messages: import("../../providers/types").LLMMessage[] = [
    { role: "system", content: "系统" }, { role: "user", content: "请读取网址" },
    { role: "tool", content: JSON.stringify({ ok: true, pageText: "中".repeat(22000), sources: ["https://example.com/docs"] }), toolCallId: "read" },
  ];
  boundChatContext(messages, [], 16000);
  const data = JSON.parse(messages[2].content!);
  expect(data.sources).toEqual(["https://example.com/docs"]);
  expect(data.excerptTruncated).toBe(true);
  expect(contextCost(messages)).toBeLessThan(16000 - 4096);
});


it("旧历史不能挤掉本轮可完整保留的产品资料", () => {
  const pageText = "首页资料".repeat(1000) + "使用文档操作步骤".repeat(100);
  const messages: LLMMessage[] = [{ role: "system", content: "系统" }, { role: "user", content: "旧问题" },
    { role: "assistant", content: "旧回答".repeat(10000) }, { role: "user", content: "分析产品" },
    { role: "tool", content: JSON.stringify({ pageText }), toolCallId: "read" }];
  boundChatContext(messages, [], 24000);
  expect(JSON.parse(messages.at(-1)!.content!).pageText).toBe(pageText);
});
it("确需压缩时保留每个资料页的片段", () => {
  const pageText = [1, 2, 3, 4].map(i => `【资料 ${i}】https://example.com/${i}\n` + "正文".repeat(4000) + `页尾功能${i}`).join("\n\n");
  const messages: LLMMessage[] = [{ role: "user", content: "读取产品" }, { role: "tool", content: JSON.stringify({ pageText }), toolCallId: "read" }];
  boundChatContext(messages, [], 16000);
  const data = JSON.parse(messages.at(-1)!.content!);
  for (const i of [1, 2, 3, 4]) expect(data.pageText).toContain(`【资料 ${i}】https://example.com/${i}`);
  for (const i of [1, 2, 3, 4]) expect(data.pageText).toContain(`页尾功能${i}`);
  expect(contextCost(messages) + contextCost([]) + 4096).toBeLessThanOrEqual(16000);
});

it.each(['重新看看官网', '第2点首屏判断不对，请重新核实', '你能不能重新抓取网页？', '为什么说没有读取网站的能力？'])("follow-up website research is available without repeating URL: %s", text => {
 const allowed = authorizedChatTools(text);
 expect(allowed.has('fetch_product_page')).toBe(true);
 expect(allowed.has('save_product_profile')).toBe(false);
 expect(allowed.has('plan_month')).toBe(false);
});
it.each(['不要重新读取官网', '先不访问这个网站', '别人说“重新读取官网”'])("does not treat refusal or quoted research as authorization: %s", text => {
 expect(authorizedChatTools(text).has('fetch_product_page')).toBe(false);
});

it.each(['请确认这份策略是否合理', '帮我确认策略有没有问题', '确认策略是否已保存'])("核对问题不代表批准策略：%s", text => {
  expect([...authorizedChatTools(text)]).toEqual(['read_growth_context', 'read_metrics', 'read_help', 'prepare_content_handoff']);
});
it.each(['帮我生成30天计划', '请按现有策略生成计划', '请按照已经确认的策略生成今天的内容'])("未要求采用讨论稿时不扩大策略写权限：%s", text => {
  const allowed = authorizedChatTools(text);
  expect(allowed.has('confirm_strategy')).toBe(false);
  expect(allowed.has('update_strategy')).toBe(false);
});
it('按已讨论定位排计划不开放重新设计定位', () => {
  const allowed = authorizedChatTools('请按讨论好的定位生成发布计划');
  expect([...allowed]).toEqual(expect.arrayContaining(['update_strategy', 'confirm_strategy', 'plan_month']));
  expect(allowed.has('draft_positioning')).toBe(false);
});
it.each(['确认当前策略', '请采用这份定位', '我想确认策略', '我确认当前策略'])("明确批准仍可确认：%s", text => {
  expect(authorizedChatTools(text).has('confirm_strategy')).toBe(true);
});

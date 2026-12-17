import type { LLMProvider, LLMRequest, LLMResponse } from "./types";

/**
 * Mock Provider:无 Key 跑通全流程用。
 * 对话返回固定说明文本(带流式模拟);
 * 结构化环节(诊断 / 策略 / 计划 / 生成)由引擎层检测 provider.name === "mock"
 * 直接返回类型化的占位数据,不经过本 Provider(见 engine 各模块)。
 */

const MOCK_REPLY = [
  "(当前为 Mock 模式,未调用真实模型)\n\n",
  "我已经收到你的信息。在 Mock 模式下,我会用占位数据帮你把流程走通:",
  "建档、诊断、策略、30 天计划和内容生成都可以点,产出的是示例内容。\n\n",
  "想要真实效果,请到「设置」中填入 DeepSeek API Key 并切换到 deepseek 模式。",
].join("");

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function createMockProvider(): LLMProvider {
  return {
    name: "mock",

    async complete(req: LLMRequest): Promise<LLMResponse> {
      if (req.onDelta) {
        // 以小块模拟流式输出
        const chunkSize = 8;
        for (let i = 0; i < MOCK_REPLY.length; i += chunkSize) {
          req.onDelta(MOCK_REPLY.slice(i, i + chunkSize));
          await sleep(12);
        }
      }
      // 按字符数估算 token(中文 ~ 1.5 字/token,英文 ~ 4 字/token;取中庸 chars/4)
      const promptChars = req.messages.reduce((acc, m) => acc + m.content.length, 0);
      const completionChars = MOCK_REPLY.length;
      const usage = {
        prompt: Math.max(1, Math.round(promptChars / 4)),
        completion: Math.max(1, Math.round(completionChars / 4)),
        total: Math.max(1, Math.round((promptChars + completionChars) / 4)),
      };
      return { content: MOCK_REPLY, toolCalls: [], finishReason: "stop", usage };
    },
  };
}

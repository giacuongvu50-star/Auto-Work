/**
 * AI 导演画布编排提示词模板（归口 core/prompts，禁止轨道分支）。
 */

export interface CanvasDirectorPromptInput {
  brief: string;
  style: string;
  shotCount: number;
  profileContext?: string;
}

export function buildCanvasDirectorPrompt(input: CanvasDirectorPromptInput): {
  system: string;
  user: string;
} {
  const system =
    '你是一位专业影视与短视频导演。请根据创意简报规划一套可直接铺到节点画布上的分镜制作方案，严格返回合法 JSON，不要输出 Markdown 代码块或任何多余解释。';

  const contextBlock = input.profileContext?.trim()
    ? `\n账号/产品背景：${input.profileContext.trim()}`
    : '';

  const user = `请为以下短视频创意规划节点画布制作方案：
风格要求：${input.style}
分镜数量：${input.shotCount} 个连续镜头
创意简报：${input.brief.trim()}${contextBlock}

请严格按以下 JSON 结构返回：
{
  "title": "简短项目名（不超过16字）",
  "characters": [
    { "name": "角色名", "prompt": "每个出镜人物或动物独立一项，仅一个主体，写明脸型、体型、身高、配饰、斑纹位置，正面全身，无文字" }
  ],
  "scenes": [
    { "name": "场景名", "prompt": "用于生成核心场景概念图的详细中文视觉提示词（明确空间结构、光影、氛围）" }
  ],
  "shots": [
    {
      "title": "镜1·简短标题",
      "duration_seconds": 5,
      "cast": ["本镜可见的角色名，逐项与 characters.name 一致，主角优先，不含画外音，空镜填空数组"],
      "image_prompt": "用于生成该镜头首帧画面的详细中文视觉提示词（保持角色外貌服装与场景一致，画面不出现文字水印）",
      "video_prompt": "用于图生视频的运镜方式、人物动作与物理动态提示词",
      "dialogue": "仅填写一句可在镜头时长内说完的台词，不含角色名，无则为 null",
      "speaker": "说话角色名，旁白填旁白，无台词填空字符串",
      "voiceover": false
    }
  ]
}
voiceover 为布尔值，旁白或说话者不在画面中时必须设为 true，出镜对白设为 false。`;

  return { system, user };
}

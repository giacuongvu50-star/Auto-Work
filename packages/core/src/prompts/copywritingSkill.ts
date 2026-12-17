import { MARKETING_GROUNDING_RULES, ORIGINAL_VIDEO_MARKETING_RULES } from './marketingMethods';
import type { Channel, ContentFormat } from "../types";
import { channelSpecPrompt } from "./channels";
import { naturalWritingPrompt } from "./editorialReview";
import { GRAVITY_COPYWRITING_SKILL_SOURCE as skillSource } from "./gravity-copywriting/skillContent.generated";

const skillSections: Record<Channel | "common", string> = {
  common: "通用",
  xiaohongshu: "小红书",
  zhihu: "知乎",
  douyin: "抖音",
  bilibili: "B站",
};

function section(name: string): string {
  const source = skillSource.replace(/\r\n?/g, "\n");
  const heading = `## ${name}\n`;
  const start = source.indexOf(heading);
  if (start < 0) throw new Error(`Gravity 文案 Skill 缺少「${name}」章节`);
  const contentStart = start + heading.length;
  const next = source.indexOf("\n## ", contentStart);
  const content = source.slice(contentStart, next < 0 ? undefined : next).trim();
  if (!content) throw new Error(`Gravity 文案 Skill 的「${name}」章节为空`);
  return content;
}

/** 从 SKILL.md 生成的内嵌文本读取共用规则与目标平台规则，供模型调用。 */
export function copywritingSkillPrompt(channel: Channel, format?: ContentFormat): string {
  return `${MARKETING_GROUNDING_RULES}\n${format === 'video_script' ? ORIGINAL_VIDEO_MARKETING_RULES : ''}\nGravity 文案 Skill:\n${section(skillSections.common)}\n\n${channel === 'xiaohongshu' && format === 'video_script' ? '当前交付视频配文与分镜，不套用图文篇幅与配图结构。' : section(skillSections[channel])}\n\n${channelSpecPrompt(channel, format)}${channel === "xiaohongshu" ? `\n\n${naturalWritingPrompt}` : ""}`;
}

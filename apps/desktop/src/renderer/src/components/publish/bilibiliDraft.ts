import type { Asset, BilibiliPublishOptions, ContentVariant } from "@gravity/core";

const shotScript = /口播\s*[:：]|画面\s*[:：]|[【\[]\d{2}:\d{2}/;

/** Extract an opening, never send production instructions as the description. */
export function bilibiliDescription(body: string): string {
  if (!shotScript.test(body)) return body.slice(0, 2000);
  const speech = body.match(/口播\s*[:：]\s*([^\n]*)/)?.[1] ?? "";
  return speech.split(/(?:画面|字幕|镜头|音效|素材)\s*[:：]|[【\[]/)[0]
    .trim().replace(/^[“「"]|[”」"]$/g, "").slice(0, 2000);
}

/** Only recommend a category when title/tags provide an unambiguous signal. */
export function bilibiliCategory(variant: Pick<ContentVariant, "title" | "hashtags">): BilibiliPublishOptions["category"] | "" {
  const text = [variant.title, ...variant.hashtags].join(" ");
  const rules: [BilibiliPublishOptions["category"], RegExp][] = [
    ["科技数码", /技术选型|软件开发|软件测试|独立开发|小程序|编程|后端|前端|服务器|数码|手机评测/],
    ["人工智能", /人工智能|大模型|机器学习|提示词|\b(?:ChatGPT|LLM|AIGC)\b/i],
    ["美食", /菜谱|烹饪|美食|烘焙/],
    ["游戏", /游戏攻略|游戏实况|游戏评测/],
    ["旅游出行", /旅行攻略|旅游|自驾游/],
    ["健身", /健身|增肌|力量训练/],
  ];
  const matches = rules.filter(([, pattern]) => pattern.test(text));
  return matches.length === 1 ? matches[0][0] : "";
}

export function bilibiliDeclaration(asset?: Asset): BilibiliPublishOptions["declaration"] | "" {
  return asset?.type === "video" && asset.kind === "generated" ? "含AI生成内容" : "";
}

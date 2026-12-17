export const COPY_APPROACHES = [
  { id: "introduce", label: "介绍新东西", hint: "讲清是什么、有什么用", instruction: "像向别人介绍新东西，讲清是什么和一个具体用途；避免命令式教学，不强加步骤清单、行动号召或结尾的适用人群总结。" },
  { id: "experience", label: "分享体验", hint: "围绕真实经历来讲", instruction: "围绕资料中的真实使用经历、感受和取舍写；缺少体验资料时不写亲测，不编造故事或效果，在方案说明中指出缺少的资料。" },
  { id: "result", label: "展示成果", hint: "围绕截图、案例或产出", instruction: "围绕已有截图、案例或实际产出说明看点；没有成果证据时不声称已实现效果，不虚构对比数据，在方案说明中指出缺少的资料。" },
  { id: "method", label: "分享方法", hint: "介绍做法和步骤", instruction: "围绕一个具体问题介绍做法与必要步骤，写清适用条件；不编造操作入口或把建议说成人人必须遵守的规则。" },
] as const;
export const COPY_LENGTHS = [
  { id: "short", label: "简短说清", instruction: "正文优先控制在约100—200个中文字符，讲清一个用途即可；不为了结构完整补写总结、适用人群或重复的收尾。平台硬限制更短时遵守平台限制。" },
  { id: "medium", label: "适当展开", instruction: "围绕核心用途适当展开，补充必要说明或例子，不重复总结；遵守平台篇幅限制。" },
  { id: "long", label: "详细介绍", instruction: "在资料支持的范围内展开过程、依据和必要边界，避免凑字数；遵守平台篇幅限制。" },
] as const;

export type CopyGenerationContext = "product" | "personal" | "video";
const PERSONAL_APPROACHES = [
  { id: "daily", label: "记录日常", hint: "从自己的生活细节展开", instruction: "围绕用户提供的日常场景与细节展开，不套产品介绍结构，不编造用户经历。" },
  { id: "experience", label: "分享经历", hint: "讲清经历、感受与变化", instruction: "用已提供的真实经历组织内容，保留具体感受和变化；没有依据的经历不得代用户编造。" },
  { id: "opinion", label: "表达观点", hint: "说出看法与理由", instruction: "围绕用户的观点与已有依据展开，区分个人判断和可核验事实，不强加营销收尾。" },
  { id: "method", label: "分享经验", hint: "整理做法与遇到的问题", instruction: "基于已提供的经验讲做法、问题和适用条件，不编造亲测结果或操作入口。" },
] as const;
const VIDEO_APPROACHES = [
  { id: "daily", label: "生活记录", hint: "用生活片段与细节串联", instruction: "用已提供的生活场景组织镜头和声音，形成自然的观看顺序；不编造用户的实际经历。" },
  { id: "story", label: "故事叙事", hint: "围绕事件、变化与转折", instruction: "围绕用户提供的事件安排开头、发展和转折，用画面、动作与声音推进，不强加产品介绍或营销结尾。" },
  { id: "demo", label: "过程展示", hint: "拍清动作、步骤或变化", instruction: "用连续动作和关键细节展示过程，写明镜头衔接；不编造未经证实的操作效果。" },
  { id: "talk", label: "口播表达", hint: "以讲述为主，搭配画面", instruction: "以适合自然说出口的讲述组织脚本，注明辅助画面与声音，不把长文章直接充当口播。" },
] as const;
const PERSONAL_LENGTHS = [
  { id: "short", label: "简短记录", instruction: "简短呈现一个场景或观点，避免重复总结；遵守平台篇幅限制。" },
  { id: "medium", label: "适当展开", instruction: "围绕主题补充必要细节与感受，避免凑字数；遵守平台篇幅限制。" },
  { id: "long", label: "完整讲述", instruction: "在资料支持的范围内完整展开经历、过程或依据；遵守平台篇幅限制。" },
] as const;
const VIDEO_LENGTHS = [
  { id: "short", label: "15—30 秒", instruction: "脚本目标时长15—30秒，按实际动作与口播速度安排镜头，不用文章字数代替时长。" },
  { id: "medium", label: "30—60 秒", instruction: "脚本目标时长30—60秒，保留必要动作、停顿和镜头衔接。" },
  { id: "long", label: "1—3 分钟", instruction: "脚本目标时长1—3分钟，在资料支持的范围内展开，不用重复镜头凑时长。" },
] as const;
export function copyGenerationChoices(context:CopyGenerationContext) {
  return {approaches:context==='video'?VIDEO_APPROACHES:context==='personal'?PERSONAL_APPROACHES:COPY_APPROACHES,
    lengths:context==='video'?VIDEO_LENGTHS:context==='personal'?PERSONAL_LENGTHS:COPY_LENGTHS};
}
export function buildCopyGenerationInstruction(approach: string, length: string, note: string, context:CopyGenerationContext='product'): string {
  const choices=copyGenerationChoices(context);
  const style = choices.approaches.find(item => item.id === approach);
  const size = choices.lengths.find(item => item.id === length);
  const freeText = note.trim().slice(0, 1200);
  if (!style && !size && !freeText) return "";
  return [
    context==='product'?"本次文案方向：以下要求决定选材、语气与篇幅，优先于默认的完整推广结构；事实约束与平台硬性限制仍须遵守。":context==='video'?"本次视频脚本的可选调整：按用户创作想法和已提供资料安排画面、动作与声音；未读取或未分析的参考不可声称已理解，事实约束与平台限制仍须遵守。":"本次个人创作的可选调整：以用户想法和真实资料为依据，不强加产品介绍或营销结构；事实约束与平台限制仍须遵守。",
    ...(style ? [`表达方式「${style.label}」：${style.instruction}`] : []),
    ...(size ? [`${context==='video'?'时长':'篇幅'}「${size.label}」：${size.instruction}`] : []),
    ...(freeText ? [`用户手动补充（与上述选项冲突时，以此为准）：${freeText}`] : []),
  ].join("\n");
}

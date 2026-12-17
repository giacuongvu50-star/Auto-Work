import type { Profile } from '@gravity/core';
import { complianceFindingVerdict, reviseVariant, reviewComplianceVariants, type GeneratedContent, type LLMProvider, type PlanTask } from "@gravity/core";

export async function rewriteForCompliance(input: { taskId: string; contentId: string; variantId: string }, deps: {
  getTask(id: string): Promise<PlanTask | null>;
  getContent(id: string): Promise<GeneratedContent | null>;
  update(id: string, patch: { variants: GeneratedContent["variants"]; expectedRevision?: string }): Promise<unknown>;
  provider: LLMProvider;
  getProfile?: () => Promise<Profile | null>;
}) {
  const task = await deps.getTask(input.taskId);
  const content = await deps.getContent(input.contentId);
  const variant = content?.variants.find(v => v.id === input.variantId);
  if (!task || task.contentId !== input.contentId || !content || content.channel !== task.channel || !variant) throw new Error("任务或方案已变更，请重新打开后重试");
  const [assessed] = await reviewComplianceVariants(deps.provider, [variant], content.channel);
  const findings = assessed.complianceGuidance?.findings.filter(finding => complianceFindingVerdict(finding) === "risk" || complianceFindingVerdict(finding) === "suggestion") ?? [];
  if (!findings.length) throw new Error("当前方案没有需要改写的检查问题");
  const instruction = "根据以下上下文审阅建议生成一份修订方案，保留主题、事实、脚本结构及没有问题的段落，不新增未经证实的经历或承诺。不要机械删除关键词。只调整这些表述：\n" + findings.map(f => `${f.location}：${f.quote}；${f.aiExplanation}；${f.aiRewrite || f.suggestion}`).join("\n");
  const profile = await deps.getProfile?.();
  if(profile && task.profileId && profile.id !== task.profileId)throw Error('工作空间已切换，请重新打开任务');
  const revised = await reviseVariant(deps.provider, { channel: content.channel, variant, profile: profile ?? undefined, topic: task.topic, instruction });
  const [reviewed] = await reviewComplianceVariants(deps.provider, [revised], content.channel);
  const latestProfile = await deps.getProfile?.();
  if(deps.getProfile && (latestProfile?.id !== profile?.id || latestProfile?.updatedAt !== profile?.updatedAt))throw Error('档案已更新，未保存，请按最新资料重试');
  const latestTask = await deps.getTask(input.taskId);
  const latest = await deps.getContent(input.contentId);
  if (latestTask?.contentId !== content.id || !latest || JSON.stringify(latest.variants) !== JSON.stringify(content.variants)) throw new Error("生成期间原方案已变更，未保存，请重新打开后重试");
  await deps.update(content.id, { variants: [...latest.variants, reviewed], expectedRevision: latest.revision });
  return { ok: true, contentId: content.id, variantId: reviewed.id };
}

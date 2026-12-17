import { parsePlanPreferences, type PlanPreferences } from '../creative/planning/plan-preferences';
import { CHANNEL_SELECTABLE_FORMATS } from '../types';
import { PLAN_DISCUSSION_PROMPT } from '../prompts/planDiscussion';
import type { LLMProvider } from '../providers/types';
import { completeStructured } from './structured';

/** 只整理草案，必须经确认表单后才交给计划生成器。 */
export async function summarizePlanDiscussion(provider: LLMProvider, conversation: string, signal?: AbortSignal, referenceDate?: string): Promise<PlanPreferences> {
  if (!conversation.trim() || conversation.length > 12000) throw new Error('请先讨论内容安排，或使用手动创建入口');
  if (provider.name === 'mock') throw new Error('请先配置模型，再根据讨论整理计划');
  const parse = (raw: unknown): PlanPreferences => {
    if (!raw || typeof raw !== 'object') throw new Error('讨论整理结果无效');
    const data = Object.fromEntries(Object.entries(raw).filter(([,value]) => value !== null));
    const result = parsePlanPreferences({...data, directions: data.directions, instructions: data.instructions || '尚未确定具体内容方向，请补充后确认'});
    if (result.channels?.length && result.formats.length && result.channels.some(c => !result.formats.some(f => CHANNEL_SELECTABLE_FORMATS[c].includes(f)))) throw new Error('讨论中的平台与内容形式不一致');
    return {...result, instructions: typeof data.instructions === 'string' ? data.instructions : ''};
  };
  const raw = await completeStructured<unknown>({provider,tier:'flash',reasoningEffort:'low',maxTokens:1800,signal,
    system:PLAN_DISCUSSION_PROMPT,user:JSON.stringify({conversation,...(referenceDate ? {referenceDate} : {})}),mockFallback:null,
    validate:value=>{try{parse(value);return true;}catch{return false;}},
  });
  signal?.throwIfAborted();
  return parse(raw);
}

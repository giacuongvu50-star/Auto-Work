import { parseCreativePerspective, type CreativePerspective } from './creative-perspective';
export type CreativeAction = 'original' | 'reference_style' | 'reference_replica' | 'explain_reference' | 'clarify';
export interface CreativeUnderstanding {
  perspective?: CreativePerspective;
  action: CreativeAction;
  goal: string;
  subject: string;
  referenceFocus: string;
  keep: string[];
  change: string[];
  avoid: string[];
  needsReferenceUnderstanding: boolean;
  question: string;
}
export interface ContentGenerationResult {
  ok: boolean; contentId?: string; error?: string;
  materialQuestion?: string;
  understanding?: CreativeUnderstanding;
  nextAction?: 'reference_replica' | 'reference_analysis' | 'clarify';
}
function object(raw:string):Record<string,unknown>{
  if(raw.length>18000)throw Error('理解结果过长，请重新尝试');
  const value=JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('理解结果格式不完整');
  return value;
}
function text(value:unknown,max:number,required=false):string{
  if(typeof value!=='string'||value.length>max||required&&!value.trim())throw Error('理解结果缺少有效的创作目标');
  return value.trim();
}
function list(value:unknown):string[]{
  if(!Array.isArray(value)||value.length>8)throw Error('创作要求格式无效');
  return value.map(v=>text(v,240,true));
}
export function parseCreativeUnderstanding(raw:string):CreativeUnderstanding{
  const v=object(raw);
  if(!['original','reference_style','reference_replica','explain_reference','clarify'].includes(String(v.action))||typeof v.needsReferenceUnderstanding!=='boolean')throw Error('创作类型未识别，请重新尝试');
  const action=v.action as CreativeAction;
  return {...(v.perspective !== undefined ? {perspective:parseCreativePerspective(v.perspective)} : {}),action,goal:text(v.goal,600,true),subject:text(v.subject,300,true),referenceFocus:text(v.referenceFocus,400),keep:list(v.keep),change:list(v.change),avoid:list(v.avoid),
    needsReferenceUnderstanding:action==='reference_replica'||action==='explain_reference'||v.needsReferenceUnderstanding,
    question:text(v.question,240,action==='clarify')};
}
export function parseCreativeAlignment(raw:string):{matches:boolean;issues:string[]}{
  const v=object(raw);if(typeof v.matches!=='boolean')throw Error('未完成创作目标核对');
  const issues=list(v.issues);if(v.matches!==(issues.length===0))throw Error('创作目标核对结果矛盾');
  return {matches:v.matches,issues};
}
export function creativeUnderstandingNextAction(value:CreativeUnderstanding):ContentGenerationResult['nextAction']{
  if(value.action==='clarify')return 'clarify';
  if(value.action==='reference_replica')return 'reference_replica';
  if(value.needsReferenceUnderstanding)return 'reference_analysis';
  return undefined;
}

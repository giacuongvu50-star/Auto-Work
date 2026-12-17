import { miniProgramCostScene } from './mediaTaskContext';
import type { PlanTask } from '../types';

/** Fast local extraction for a reviewable brief; no model request or invented facts. */
export interface ImageBriefScan {
  subject: string;
  message: string;
  evidence: string[];
  visual: string;
  hasSource: boolean;
}
export function scanImageBrief(task: PlanTask, sourceText?: string): ImageBriefScan {
  const text = (sourceText ?? '').replace(/\[素材:[^\]]*\]/g, '');
  const sentences = text.split(/[\n。！？；]/).map(value => value.replace(/^(?:\d+秒钩子|口播|画面|标题|正文)\s*[:：]\s*/, '').trim()).filter(value => value.length > 8 && value !== task.topic);
  const cost = /小程序/.test(`${task.topic} ${text}`) && /多少钱|费用|价格|成本|预算/.test(`${task.topic} ${task.angle ?? ''}`);
  const message = sentences.find(value => /取决于|决定|影响|因为|关键|差在|不是|需要|先.*再/.test(value)) ?? sentences[0] ?? task.angle ?? task.topic;
  return {
    subject: cost ? '小程序软件开发服务，讨论开发费用与需求范围' : task.topic,
    message: message.slice(0, 160),
    evidence: sentences.filter(value => value !== message).slice(0, 5).map(value => value.slice(0, 160)),
    visual: cost ? miniProgramCostScene(text) : /部署|服务器|上线/.test(`${task.topic} ${text}`) ? '用文案里的设备、操作与步骤呈现真实流程或编辑插画。' : '从正文中的对象、动作或场景选择一个视觉主体，用关系、对照或动作表达观点。',
    hasSource: !!text.trim(),
  };
}

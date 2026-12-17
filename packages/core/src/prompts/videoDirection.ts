import {isH3Model} from '../providers/video';
import {VIDEO_DIRECTION_SKILL_PARTS as parts} from './gravity-video-direction/skillContent.generated';
export const VIDEO_OBSERVATION_METHOD=parts['references/observation.md'];
export const SCREENPLAY_PERFORMANCE_METHOD=parts['references/performance.md'];
export const VIDEO_CONTINUITY_METHOD=parts['references/continuity.md'];
export function videoModelMethod(model:string) {
  const method=isH3Model(model)?'h3':model==='wan3.0-video'?'wan':model==='MiniMax-Hailuo-2.3'?'hailuo':null;
  if(!method)throw Error('不支持的视频提示词模型');
  return parts[`references/${method}.md`];
}
export function videoDirectionMethod(model:string) {
  return '以下为当前任务所需方法正文，直接使用，不读取未附文件。\n'+parts['SKILL.md']+'\n'+videoModelMethod(model);
}

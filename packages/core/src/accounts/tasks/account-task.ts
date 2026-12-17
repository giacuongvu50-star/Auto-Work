import type { CreativeGuidance } from '../../creative/planning/creative-guidance';

export interface AccountTaskInput {
  profileId: string;
  requestId: string;
  topic: string;
  experience: string;
  audience: string;
  resources: string;
  minutes: number;
  date: string;
  platform: 'xiaohongshu' | 'douyin';
  presence: CreativeGuidance['presence'];
  sourceTaskId?: string;
  observation?: string;
  experiment?: 'opening' | 'answer' | 'continue';
  ideaSourceId?: string;
}
export interface AccountTaskContext {
  minutes: number;
  resources: string;
  reason: string;
  sourceTaskId?: string;
  observation?: string;
}
export function parseAccountTask(input: unknown): AccountTaskInput {
  const v = input as AccountTaskInput;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('请确认这次试做的信息');
  for (const key of ['profileId', 'requestId'] as const)
    if (typeof v[key] !== 'string' || !/^[\w-]{1,100}$/.test(v[key])) throw Error('工作空间或任务请求无效，请重新打开');
  for (const key of ['topic', 'experience', 'audience', 'resources'] as const)
    if (typeof v[key] !== 'string' || !v[key].trim() || v[key].length > (key === 'topic' ? 200 : 1000)) throw Error('请补充具体选题、真实经历、受众和已有材料');
  if (![15,30,45,60].includes(v.minutes) || !['xiaohongshu','douyin'].includes(v.platform) || !['hands','voice','face'].includes(v.presence)) throw Error('请选择有效的时间、平台和表达偏好');
  if (typeof v.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.date) || !Number.isFinite(Date.parse(v.date)) || new Date(v.date).toISOString().slice(0,10) !== v.date) throw Error('请选择有效的计划日期');
  if (v.sourceTaskId !== undefined && (typeof v.sourceTaskId !== 'string' || !/^[\w-]{1,100}$/.test(v.sourceTaskId))) throw Error('来源任务无效');
  if (v.ideaSourceId !== undefined && (typeof v.ideaSourceId !== 'string' || !/^[\w-]{1,100}$/.test(v.ideaSourceId))) throw Error('选题依据无效');
  if (v.observation !== undefined && (typeof v.observation !== 'string' || v.observation.length > 2000)) throw Error('观察请控制在2000字以内');
  if (v.experiment !== undefined && !['opening','answer','continue'].includes(v.experiment)) throw Error('请选择下一条要验证的变化');
  if (v.experiment === 'answer' && !v.observation?.trim()) throw Error('先记录要回应的真实问题，再安排回答');
  return {profileId:v.profileId,requestId:v.requestId,topic:v.topic.trim(),experience:v.experience.trim(),audience:v.audience.trim(),resources:v.resources.trim(),minutes:v.minutes,date:v.date,platform:v.platform,presence:v.presence,
    ...(v.sourceTaskId?{sourceTaskId:v.sourceTaskId}:{}),...(v.ideaSourceId?{ideaSourceId:v.ideaSourceId}:{}),...(v.observation?.trim()?{observation:v.observation.trim()}:{}),...(v.experiment?{experiment:v.experiment}:{})};
}
export function accountTaskGuidance(v: AccountTaskInput): CreativeGuidance {
  const change = v.experiment === 'answer' ? '回应用户记录的一个具体问题' : v.experiment === 'opening' ? '保留主题，只把开头讲得更具体' : '保留当前方向，完成一个小范围试做';
  return {purpose:'account',platform:v.platform,background:v.experience,audience:v.audience,goal:v.topic,resources:v.resources,presence:v.presence,direction:v.experiment==='answer'?'teach':'record',effect:'steps',
    preferences:`本次可投入 ${v.minutes} 分钟（制作时间，不是视频时长）。${v.minutes===15?'只讲一个步骤；图片优先单张，视频只用已有素材，不安排补拍。':'只完成一条内容，优先使用已有材料。'}${change}。缺少必要素材时先说明缺项，不承诺能完成。`};
}
export function accountTaskContext(v: AccountTaskInput): AccountTaskContext {
  return {minutes:v.minutes,resources:v.resources,reason:v.sourceTaskId?'根据上一条的观察安排一个试验，效果仍待验证':`来自你确认的经历：${v.experience}`,sourceTaskId:v.sourceTaskId,observation:v.observation};
}
